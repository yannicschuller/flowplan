// Visitors as contacts or records (#1657): a type may name a database
// (config.contact, off by default) in which whoever booked is entered, found
// again by their e-mail address so nobody is there twice.
//
//   - Entered as the member the booking is with (of several the first who
//     may), through the same commands as a click, so their rights at that
//     moment count, not those of whoever chose the database.
//   - Somebody who is there already keeps what is there: only an empty name
//     or phone number is filled. If the address was never confirmed (a type
//     without the e-mail), nothing that exists is touched at all: anybody can
//     type anybody's address.
//   - Not in the visitor's request: the booking notes that it is to be done
//     (appt_bookings.entry), and it is done right after the answer, else by
//     the appointments' round. So neither the answer nor how long it takes
//     says whether somebody was known.
//   - Encrypted databases and those behind a PIN are never a target: the
//     server cannot, or must not, write there without a person.
import { z } from "zod";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { all, lockFor, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { writable } from "@/modules/capture/capture";
import { cellText } from "@/modules/shared/cell-text";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { toPlain } from "@/modules/shared/inline-markdown";
import { titleMode } from "@/modules/database-model/title-input";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { runnerIdentity } from "@/modules/workflows/runner";
import { behindJournalPin } from "@/modules/workspaces/lock-ancestors";
import { fullMember } from "@/modules/calls/meetings";
import { readConfig } from "./config";
import { PHONE_QUESTION } from "./shared";
import { answersOf, bookingById, hostsOf, type Booking } from "./store";

const TRIES = 5;
const storedEntry = z.object({ pageId: z.string(), confirmed: z.boolean(), tries: z.number() });
type Entry = z.infer<typeof storedEntry>;
// The commands' work for after the commit; some of it is awaited (webhooks).
type After = (() => void | Promise<void>)[];
type Target = { page: Page; fields: Field[]; address: Field; unwritable: Set<string> };

// A database `user` may enter visitors in: they may add records, the
// property for the address is theirs to write, and the title is not it.
async function targetFor(user: Identity, workspaceId: string, pageId: string): Promise<Target | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND workspace_id=? AND kind='database' AND deleted_at IS NULL AND synced=0", pageId, workspaceId);
  if (!page || !(await fullMember(user, workspaceId)) || !(await writable(user, page)) || (await isEncryptedPage(page)) || (await behindJournalPin(page))) return null;
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id);
  const fields: Field[] = JSON.parse(raw?.fields || "[]");
  const unwritable = await unwritableFieldIds(user, page, fields);
  const address = fields.find((f, i) => i > 0 && f.type === "email" && !unwritable.has(f.id));
  return address ? { page, fields, address, unwritable } : null;
}
// What the type's settings offer.
export async function entryTargets(user: Identity, workspaceId: string): Promise<{ id: string; title: string }[]> {
  const out = [];
  for (const p of await all<{ id: string; title: string }>("SELECT p.id,p.title FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.kind='database' AND p.deleted_at IS NULL AND p.synced=0 AND d.fields LIKE '%\"email\"%' ORDER BY lower(p.title),p.id", workspaceId))
    if (await targetFor(user, workspaceId, p.id)) out.push({ id: p.id, title: p.title });
  return out;
}
export async function checkEntryTarget(user: Identity, workspaceId: string, pageId: string | undefined, before?: string) {
  if (pageId && pageId !== before && !(await targetFor(user, workspaceId, pageId)))
    throw new HttpError(400, "In diese Datenbank lassen sich keine Besucher eintragen. Sie braucht eine E-Mail-Eigenschaft, und du musst dort schreiben dürfen.");
}

// In the transaction that makes the booking firm.
export async function noteEntry(b: Booking, confirmed: boolean, now: number) {
  const type = b.type_id ? await one<{ config: string }>("SELECT config FROM appt_types WHERE id=?", b.type_id) : undefined;
  const contact = type && readConfig(type.config).contact;
  if (contact) await run("UPDATE appt_bookings SET entry=?,entry_at=? WHERE id=?", JSON.stringify({ pageId: contact.pageId, confirmed, tries: 0 } satisfies Entry), now, b.id);
}

export async function enterVisitors(now = Date.now()) {
  let done = 0;
  for (const row of await all<{ id: string; entry: string }>("SELECT id,entry FROM appt_bookings WHERE entry IS NOT NULL AND entry_at<=? ORDER BY entry_at LIMIT 50", now)) {
    const entry = storedEntry.parse(JSON.parse(row.entry));
    const after: After = [];
    try {
      await transaction(async () => {
        // Taken once, whoever comes first: this request, another, the round.
        if (!(await run("UPDATE appt_bookings SET entry=NULL,entry_at=NULL WHERE id=? AND entry=?", row.id, row.entry)).changes) return;
        const b = await bookingById(row.id);
        if (b?.state === "confirmed") await enter(b, entry, after);
        done++;
      });
      for (const job of after) await job();
    } catch (error) {
      console.error("Entering a visitor failed", error);
      const tries = entry.tries + 1;
      // Refused is refused; anything else may work in a moment.
      const over = tries >= TRIES || (error instanceof HttpError && error.status < 500 && error.status !== 409);
      await run("UPDATE appt_bookings SET entry=?,entry_at=? WHERE id=? AND entry=?", over ? null : JSON.stringify({ ...entry, tries }), over ? null : now + 60_000 * 2 ** tries, row.id, row.entry);
    }
  }
  return done;
}

const plain = (v: Row["cells"][string]) => toPlain(cellText(v)).trim();
async function enter(b: Booking, entry: Entry, after: After) {
  for (const id of await hostsOf(b)) {
    const user = await runnerIdentity(id);
    const target = user && (await targetFor(user, b.workspace_id, entry.pageId));
    if (!user || !target) continue;
    const command = registeredCommandRunner();
    await lockFor(`appointment-entry:${target.page.id}`);
    const cells = visitorCells(b, target);
    const known = await recordWith(b.visitor.email, target);
    if (!known) await command(user, { action: "row.create", pageId: target.page.id, cells }, true, undefined, after);
    else if (entry.confirmed) {
      const have: Row["cells"] = JSON.parse(known.cells);
      // A name in other properties than the title counts as one, too.
      const named = ["firstName", "lastName"].some((f) => plain(have[f]));
      const empty = Object.fromEntries(Object.entries(cells).filter(([f]) => !plain(have[f]) && !(named && f === target.fields[0].id)));
      if (Object.keys(empty).length) await command(user, { action: "row.update", pageId: target.page.id, rowId: known.id, version: known.version, cells: empty }, true, undefined, after);
    }
    return;
  }
}
// Name, address and the number the visitor gave to be called at.
function visitorCells(b: Booking, t: Target) {
  const cells: Record<string, string> = {};
  cells[t.address.id] = b.visitor.email;
  const title = t.fields[0];
  if (title && !t.unwritable.has(title.id) && titleMode(title) === "text") cells[title.id] = b.visitor.name;
  const number = answersOf(b.visitor).find((a) => a.id === PHONE_QUESTION)?.value;
  const phone = t.fields.find((f) => f.type === "phone" && !t.unwritable.has(f.id));
  if (number && phone) cells[phone.id] = number;
  return cells;
}
// The oldest record with the address in one of the e-mail properties,
// whether or not the member sees it: then nothing is entered twice, and
// what they may not write stays as it is.
async function recordWith(email: string, t: Target) {
  const like = `%${email.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const addresses = t.fields.filter((f) => f.type === "email");
  const rows = await all<{ id: string; cells: string; version: number }>("SELECT id,cells,version FROM rows WHERE page_id=? AND lower(cells) LIKE ? ESCAPE '\\' ORDER BY created_at,id", t.page.id, like);
  return rows.find((r) => {
    const cells: Row["cells"] = JSON.parse(r.cells);
    return addresses.some((f) => plain(cells[f.id]).toLowerCase() === email);
  });
}
