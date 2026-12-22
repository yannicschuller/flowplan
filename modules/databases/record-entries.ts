// A record's own history entries (CRM, #1439/#1440): calls, meetings and
// notes typed on the record ("Anruf", "Treffen", "Notiz": when, what, who)
// and mails attached to it on purpose. An attached mail is stored as what a
// mail card shows (modules/document-model/mail-card.ts) – subject, sender, date, the excerpt
// the person chose and the reference's hashes – unencrypted in the
// workspace, visible to everyone who may read the record; the mail itself
// stays in the mailbox. Live mails with the record's addresses are never
// stored (modules/database-model/record-mail.ts).
//
// Reading follows the record (requireRow: page, journal PIN, private
// records); writing needs edit rights on it. Table record_entries
// (modules/platform/db.ts migrateRecordEntries).
import { z } from "zod";
import { all, id, one, run, sql, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requireRow } from "@/modules/record-access/require-row";
import { mailCardAttrs, type MailCardAttrs } from "@/modules/document-model/mail-card";
import { refreshRecordContacts } from "./record-contact-server";
import type { Identity } from "@/modules/shared/types";

export const ENTRY_KINDS = ["call", "meeting", "note", "mail"] as const;
export type RecordEntryKind = (typeof ENTRY_KINDS)[number];
export const ENTRY_TEXT_MAX = 4000;
export const ENTRIES_PER_RECORD_MAX = 2000;

export type RecordEntry = {
  id: string;
  kind: RecordEntryKind;
  // ISO instant of when it happened (an attached mail: the mail's date).
  at: string;
  text: string;
  mail?: MailCardAttrs;
  by: { id: string | null; name: string | null };
  createdAt: string;
};

type Stored = { id: string; page_id: string; row_id: string; kind: string; at: number; text: string; mail: string | null; user_id: string | null; name: string | null; created_at: number };

const storedMail = z.looseObject({});
// The mail card kept as JSON; null when it cannot be read.
function cardOf(text: string | null): MailCardAttrs | null {
  try {
    return mailCardAttrs(storedMail.safeParse(JSON.parse(text || "null")).data);
  } catch {
    return null;
  }
}
function present(e: Stored): RecordEntry | null {
  const kind = ENTRY_KINDS.find((k) => k === e.kind);
  if (!kind) return null;
  const mail = kind === "mail" ? cardOf(e.mail) : null;
  if (kind === "mail" && !mail) return null;
  return {
    id: e.id,
    kind,
    at: new Date(Number(e.at)).toISOString(),
    text: e.text,
    ...(!!mail && { mail }),
    by: { id: e.user_id, name: e.name },
    createdAt: new Date(Number(e.created_at)).toISOString(),
  };
}

// The entries of a record, newest first (without a permission check: the
// caller read the record).
export async function storedEntries(rowId: string, limit = 500): Promise<RecordEntry[]> {
  const rows = await all<Stored>(
    "SELECT e.*,u.name FROM record_entries e LEFT JOIN users u ON u.id=e.user_id WHERE e.row_id=? ORDER BY e.at DESC,e.created_at DESC,e.id DESC LIMIT ?",
    rowId,
    limit,
  );
  return rows.flatMap((e) => present(e) ?? []);
}

export async function recordEntries(user: Identity, pageId: string, rowId: string): Promise<RecordEntry[]> {
  await requireRow(user, pageId, rowId);
  return storedEntries(rowId);
}

const validAt = (at: string) => {
  const ms = Date.parse(at);
  // Between 1900 and a year from now.
  if (!Number.isFinite(ms) || ms < -2208988800000 || ms > Date.now() + 366 * 864e5) throw new HttpError(400, "Ungültige Eingabe.");
  return ms;
};
const isControl = (c: string) => c === "\u007f" || (c < " " && c !== "\n" && c !== "\t");
const cleanText = (text: string) => {
  const value = Array.from(text.replace(/\r\n?/g, "\n")).filter((c) => !isControl(c)).join("").trim();
  if (value.length > ENTRY_TEXT_MAX) throw new HttpError(400, "Ungültige Eingabe.");
  return value;
};

// A change of a record's entries: the record stays where it is (not moved to
// another database, not trashed) and its rights hold until the commit.
async function changing<T>(user: Identity, input: { pageId: string; rowId: string }, change: (pageId: string) => Promise<T>): Promise<T> {
  return await transaction(async () => {
    await one(`SELECT id FROM rows WHERE id=?${sql.forUpdate()}`, input.rowId);
    const { page } = await requireRow(user, input.pageId, input.rowId, true);
    return await change(page.id);
  });
}

async function assertRoom(rowId: string) {
  const n = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM record_entries WHERE row_id=?", rowId))?.n || 0);
  if (n >= ENTRIES_PER_RECORD_MAX) throw new HttpError(409, "Dieser Eintrag hat zu viele Verlaufseinträge.");
}

async function entryOf(rowId: string, entryId: string) {
  const e = await one<Stored>("SELECT e.*,u.name FROM record_entries e LEFT JOIN users u ON u.id=e.user_id WHERE e.id=? AND e.row_id=?", entryId, rowId);
  if (!e) throw new HttpError(404, "Nicht gefunden.");
  return e;
}

// "Anruf", "Treffen", "Notiz" on a record.
export async function addRecordEntry(user: Identity, input: { pageId: string; rowId: string; kind: "call" | "meeting" | "note"; at: string; text: string }): Promise<RecordEntry> {
  return await changing(user, input, async (pageId) => {
    if (!["call", "meeting", "note"].includes(input.kind)) throw new HttpError(400, "Ungültige Eingabe.");
    const at = validAt(input.at);
    const text = cleanText(input.text);
    await assertRoom(input.rowId);
    const entryId = id();
    const now = Date.now();
    await run(
      "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,?,?,?)",
      entryId,
      pageId,
      input.rowId,
      input.kind,
      at,
      text,
      user.id,
      now,
      now,
    );
    await refreshRecordContacts(pageId, [input.rowId]);
    return present(await entryOf(input.rowId, entryId))!;
  });
}

async function attachedMails(rowId: string) {
  return (await all<{ id: string; mail: string | null }>("SELECT id,mail FROM record_entries WHERE row_id=? AND kind='mail'", rowId)).flatMap((e) => {
    const card = cardOf(e.mail);
    return card ? [{ id: e.id, card }] : [];
  });
}
const sameMail = (a: MailCardAttrs, b: MailCardAttrs) => a.account === b.account && a.folder === b.folder && (b.message ? a.message === b.message : a.uid === b.uid);

// Two records become one (modules/contacts/contact-duplicates.ts): the entries follow, a
// mail attached to both stays once.
export async function mergeRecordEntries(from: string, to: string) {
  const kept = await attachedMails(to);
  for (const e of await attachedMails(from)) if (kept.some((k) => sameMail(k.card, e.card))) await run("DELETE FROM record_entries WHERE id=?", e.id);
  await run("UPDATE record_entries SET row_id=? WHERE row_id=?", to, from);
}

// A mail attached to a record on purpose ("An Eintrag anhängen"): the
// card's attributes; the same mail once per record.
export async function attachRecordMail(user: Identity, input: { pageId: string; rowId: string; card: Parameters<typeof mailCardAttrs>[0] }): Promise<RecordEntry> {
  return await changing(user, input, async (pageId) => {
    const card = mailCardAttrs(input.card);
    if (!card) throw new HttpError(400, "Ungültige Eingabe.");
    const known = (await attachedMails(input.rowId)).find((e) => sameMail(e.card, card));
    if (known) return present(await entryOf(input.rowId, known.id))!;
    await assertRoom(input.rowId);
    const entryId = id();
    const now = Date.now();
    const at = card.date ? Date.parse(card.date) : now;
    await run(
      "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,'mail',?,'',?,?,?,?)",
      entryId,
      pageId,
      input.rowId,
      at,
      JSON.stringify(card),
      user.id,
      now,
      now,
    );
    await refreshRecordContacts(pageId, [input.rowId]);
    return present(await entryOf(input.rowId, entryId))!;
  });
}

// Changes the time or text of a call, meeting or note.
export async function updateRecordEntry(user: Identity, input: { pageId: string; rowId: string; entryId: string; at?: string; text?: string }): Promise<RecordEntry> {
  return await changing(user, input, async (pageId) => {
    const e = await entryOf(input.rowId, input.entryId);
    if (e.kind === "mail") throw new HttpError(400, "Ungültige Eingabe.");
    const at = input.at === undefined ? Number(e.at) : validAt(input.at);
    const text = input.text === undefined ? e.text : cleanText(input.text);
    await run("UPDATE record_entries SET at=?,text=?,updated_at=? WHERE id=?", at, text, Date.now(), e.id);
    await refreshRecordContacts(pageId, [input.rowId]);
    return present(await entryOf(input.rowId, e.id))!;
  });
}

export async function deleteRecordEntry(user: Identity, input: { pageId: string; rowId: string; entryId: string }) {
  return await changing(user, input, async (pageId) => {
    const e = await entryOf(input.rowId, input.entryId);
    await run("DELETE FROM record_entries WHERE id=?", e.id);
    await refreshRecordContacts(pageId, [input.rowId]);
    return { ok: true };
  });
}

// ---- The workspace archive (modules/import-export/archive-extras.ts) ----

export const archivedEntrySchema = z.object({
  row_id: z.uuid(),
  kind: z.enum(ENTRY_KINDS),
  // What a Date can hold: another number would break reading the history.
  at: z.number().int().min(-8.64e15).max(8.64e15),
  text: z.string().max(ENTRY_TEXT_MAX).default(""),
  mail: z.record(z.string(), z.unknown()).optional(),
});
export type ArchivedEntry = z.infer<typeof archivedEntrySchema>;
export async function archivedEntries(pageId: string): Promise<ArchivedEntry[]> {
  return (await all<Stored>("SELECT *,NULL AS name FROM record_entries WHERE page_id=? ORDER BY at", pageId)).flatMap((e) => {
    const entry = present(e);
    return entry ? [{ row_id: e.row_id, kind: entry.kind, at: Number(e.at), text: entry.text, ...(!!entry.mail && { mail: { ...entry.mail } }) }] : [];
  });
}
// Imported entries belong to nobody: who noted them is not in the archive.
export async function importEntries(pageId: string, entries: readonly ArchivedEntry[], rows: ReadonlyMap<string, string>) {
  const now = Date.now();
  for (const e of entries) {
    const rowId = rows.get(e.row_id);
    const mail = e.kind === "mail" ? mailCardAttrs(e.mail) : null;
    if (!rowId || (e.kind === "mail" && !mail)) continue;
    await run(
      "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,NULL,?,?)",
      id(),
      pageId,
      rowId,
      e.kind,
      e.at,
      cleanText(e.text),
      mail ? JSON.stringify(mail) : null,
      now,
      now,
    );
  }
}
