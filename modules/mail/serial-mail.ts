// Serial mail to a database view (#1441, docs/specs/mail.md "Serial mail"):
// "An diese Ansicht senden …" sends one mail per record of the view, from
// the person's browser over their own SMTP (modules/mail/ui/runtime.ts
// sendSerial), never with the others in To or Cc. This server never sees
// the mails: it lists the view's recipients (the records the person may
// read, with an address and not unsubscribed), hands out one unsubscribe
// link per mail, notes each mail once it went out – the record, who, when
// and the subject, so the record's timeline can show it – and ticks the
// unsubscribe checkbox when a recipient follows the link.
//
// POST /api/mail/serial { action: "list", pageId, viewId, query?, emailField?, unsubscribeField? }
//   → SerialList: the recipients with the cells placeholders read
// POST /api/mail/serial { action: "start", …the same, rowIds }
//   → { runId, unsubscribeField, sends: [{ rowId, sendId, address, unsubscribeUrl, oneClickUrl }] }
// POST /api/mail/serial { action: "sent", sendId, subject }
// GET  /api/mail/serial?page=<database>&row=<record>
//   → { sends: SerialSend[] } – the record's serial mails, for its timeline
// POST /api/mail/unsubscribe ({ token } or ?token= with the one-click body)
//   → { done: true, already: boolean } – no sign-in, the link is the key
//
// Limits ("Vorsichtig"): at most SERIAL_MAX recipients per run, a few runs
// per hour, the instance setting mailClientSerial (administrators switch it
// off), the mail client itself, and edit rights on the database. The pause
// between mails and the required unsubscribe line are the browser's (the
// dialog); the unsubscribe link is the server's.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { all, id, nowText, one, run, transaction } from "@/modules/platform/db";
import { hash } from "@/modules/auth/auth";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ct } from "@/modules/platform/content-locale";
import { database } from "@/modules/databases/database-row";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { requireRow } from "@/modules/record-access/require-row";
import { viewRowIds } from "@/modules/databases/view-rows";
import { workspaceMembers } from "@/modules/workspaces/bootstrap-pages";
import { requireMailClient } from "./mail-client-config";
import { ticketId } from "@/modules/database-model/ticket-ids";
import type { Field, Identity, Row } from "@/modules/shared/types";

export const SERIAL_MAX = 200;
// Records of a view looked at for one run: a larger view must be filtered.
export const SERIAL_SCAN_MAX = 5000;
const RUNS_PER_HOUR = 6;
const SUBJECT_MAX = 300;
// Mails never reported as sent are forgotten after this.
const UNSENT_KEEP_MS = 30 * 24 * 3600_000;

// The properties placeholders read (modules/mail/mail-app/placeholders.ts).
const READ = new Set(["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "person", "created_by", "updated_by", "created_at", "updated_at", "id"]);
const EMAIL = /^[^\s@<>()",;:\\]{1,64}@[^\s@<>()",;:\\.]+(\.[^\s@<>()",;:\\.]+)+$/;

export type SerialField = { id: string; name: string; type: string; noTime?: boolean; decimals?: number; unit?: string };
export type SerialRecipient = { rowId: string; title: string; address: string; cells: Row["cells"] };
export type SerialList = {
  fields: SerialField[];
  emailFields: { id: string; name: string }[];
  checkboxFields: { id: string; name: string }[];
  emailField: string;
  // The checkbox ticked by an unsubscribe; null: none yet (one named
  // "Abgemeldet"/"Unsubscribed" is created when the run starts).
  unsubscribeField: string | null;
  people: Record<string, string>;
  recipients: SerialRecipient[];
  skipped: { unsubscribed: number; noAddress: number; duplicate: number };
  max: number;
};
export type SerialSend = {
  id: string;
  runId: string;
  sentAt: number;
  subject: string;
  address: string;
  sentBy: { id: string; name: string } | null;
  unsubscribedAt: number | null;
};

const selection = z.object({
  pageId: z.uuid(),
  viewId: z.string().min(1).max(100),
  query: z.string().max(200).optional(),
  emailField: z.string().max(100).nullish(),
  unsubscribeField: z.string().max(100).nullish(),
});
export const serialMailInput = z.discriminatedUnion("action", [
  selection.extend({ action: z.literal("list") }),
  selection.extend({ action: z.literal("start"), rowIds: z.array(z.uuid()).min(1).max(SERIAL_MAX) }),
  z.object({ action: z.literal("sent"), sendId: z.uuid(), subject: z.string().max(2000) }),
]);

const UNSUBSCRIBE_NAMES = () => new Set(["abgemeldet", "unsubscribed", ct("Abgemeldet", "Unsubscribed").toLowerCase()]);

// Who may send serial mail at all: the mail client and the instance's switch.
async function requireSerial(user: Identity | null | undefined) {
  const policy = await requireMailClient(user);
  if (!policy.serial) throw new HttpError(403, "Serienmails sind auf dieser Instanz ausgeschaltet.");
  return user!;
}

const isText = (value: Row["cells"][string]): value is string => typeof value === "string";
const isNumber = (value: Row["cells"][string]): value is number => typeof value === "number";
function firstAddress(value: Row["cells"][string]): string {
  for (const item of Array.isArray(value) ? value : [value]) {
    if (!isText(item)) continue;
    for (const part of item.split(/[\s,;]+/)) {
      const address = part.trim().replace(/^mailto:/i, "").toLowerCase();
      if (address.length <= 254 && EMAIL.test(address)) return address;
    }
  }
  return "";
}
// The text outside of tags, without any "<" or ">" (one pass).
function withoutTags(value: string) {
  let out = "",
    inTag = false;
  for (const ch of value) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}
const titleText = (value: Row["cells"][string]) =>
  withoutTags(isText(value) ? value : isNumber(value) ? String(value) : "")
    .replace(/[*_~`[\]\\]/g, "")
    .split("\n")[0]
    .trim()
    .slice(0, 200);

type StoredRow = { id: string; number: number | null; created_at: string; updated_at: string; created_by: string; updated_by: string };
async function readRows(pageId: string, ids: string[]) {
  const byId = new Map<string, StoredRow & Pick<Row, "cells">>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const r of await all<StoredRow & { cells: string }>(
      `SELECT id,cells,number,created_at,updated_at,created_by,updated_by FROM rows WHERE page_id=? AND id IN (${chunk.map(() => "?").join(",")})`,
      pageId,
      ...chunk,
    ))
      byId.set(r.id, { ...r, cells: JSON.parse(r.cells) });
  }
  return ids.flatMap((rid) => (byId.has(rid) ? [byId.get(rid)!] : []));
}

// The view's recipients: in its order, filtered and searched as it shows,
// only records and properties the person may read.
export async function serialRecipients(user: Identity, input: z.infer<typeof selection>): Promise<SerialList> {
  const page = await requirePage(user, input.pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  if (await isEncryptedPage(page)) throw new HttpError(400, "Verschlüsselte Datenbanken können keine Serienmails senden.");
  const stored = await database(page.id);
  const fields = await visibleFields(user, page, stored.fields);
  const emailFields = fields.filter((f) => f.type === "email");
  if (!emailFields.length) throw new HttpError(400, "Diese Datenbank hat keine E-Mail-Eigenschaft.");
  const emailField = emailFields.find((f) => f.id === input.emailField) ?? emailFields[0];
  const checkboxFields = fields.filter((f) => f.type === "checkbox");
  const names = UNSUBSCRIBE_NAMES();
  const unsubscribe =
    (input.unsubscribeField && checkboxFields.find((f) => f.id === input.unsubscribeField)) || checkboxFields.find((f) => names.has(f.name.trim().toLowerCase())) || null;
  const ids = await viewRowIds(user, page.id, input.viewId, input.query || "");
  if (ids.length > SERIAL_SCAN_MAX) throw new HttpError(400, `Die Ansicht zeigt ${ids.length} Einträge. Filtere sie auf höchstens ${SERIAL_MAX} Empfänger.`);
  const rows = await readRows(page.id, ids);
  // An address that unsubscribed counts for every record of the database
  // that has it (two records of one person, a copy).
  const gone = new Set((await all<{ address: string }>("SELECT DISTINCT address FROM serial_mail_sends WHERE page_id=? AND unsubscribed_at IS NOT NULL", page.id)).map((r) => r.address));
  const read = fields.filter((f) => READ.has(f.type));
  const title = fields[0];
  const recipients: SerialRecipient[] = [];
  const skipped = { unsubscribed: 0, noAddress: 0, duplicate: 0 };
  const seen = new Set<string>();
  const people = new Set<string>();
  for (const row of rows) {
    if (unsubscribe && row.cells[unsubscribe.id] === true) {
      skipped.unsubscribed++;
      continue;
    }
    const address = firstAddress(row.cells[emailField.id]);
    if (!address) {
      skipped.noAddress++;
      continue;
    }
    if (gone.has(address)) {
      skipped.unsubscribed++;
      continue;
    }
    if (seen.has(address)) {
      skipped.duplicate++;
      continue;
    }
    seen.add(address);
    const cells: Row["cells"] = {};
    for (const f of read) {
      let value: Row["cells"][string] = Object.hasOwn(row.cells, f.id) ? row.cells[f.id] : undefined;
      if (f.type === "created_at" || f.type === "updated_at" || f.type === "created_by" || f.type === "updated_by") value = row[f.type];
      if (f.type === "id") value = ticketId(f, row.number ?? null);
      if (value === undefined || value === null || value === "") continue;
      cells[f.id] = value;
      if (f.type === "person" || f.type === "created_by" || f.type === "updated_by") for (const v of Array.isArray(value) ? value : [value]) people.add(String(v));
    }
    recipients.push({ rowId: row.id, title: title ? titleText(row.cells[title.id]) : "", address, cells });
  }
  const guest = !!(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", page.workspace_id, user.id));
  const { members } = people.size ? await workspaceMembers(user, page.workspace_id, guest) : { members: [] };
  return {
    fields: read.map((f) => ({ id: f.id, name: f.name, type: f.type, ...(f.noTime && { noTime: true }), ...(isNumber(f.decimals) && { decimals: f.decimals }), ...(!!f.unit && { unit: f.unit }) })),
    emailFields: emailFields.map((f) => ({ id: f.id, name: f.name })),
    checkboxFields: checkboxFields.map((f) => ({ id: f.id, name: f.name })),
    emailField: emailField.id,
    unsubscribeField: unsubscribe?.id ?? null,
    people: Object.fromEntries(members.filter((m) => people.has(m.id)).map((m) => [m.id, m.name])),
    recipients,
    skipped,
    max: SERIAL_MAX,
  };
}

// The checkbox an unsubscribe ticks: the chosen one, else a new one.
async function unsubscribeFieldFor(pageId: string, chosen: string | null) {
  const fields = (await database(pageId)).fields;
  if (chosen) {
    const field = fields.find((f) => f.id === chosen);
    if (!field || field.type !== "checkbox") throw new HttpError(400, "Die Eigenschaft für Abmeldungen muss ein Kontrollkästchen der Datenbank sein.");
    return field.id;
  }
  const field: Field = { id: id().slice(0, 8), name: ct("Abgemeldet", "Unsubscribed"), type: "checkbox" };
  await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify([...fields, field]), pageId);
  return field.id;
}

// The link in the mail's text (a page with a button) and the address of
// the one-click POST in its List-Unsubscribe header.
export const unsubscribeUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/unsubscribe?token=${token}`;
export const oneClickUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/api/mail/unsubscribe?token=${token}`;

async function start(user: Identity, input: z.infer<typeof selection> & { rowIds: string[] }) {
  if (!allow(`serial-mail:${user.id}`, RUNS_PER_HOUR, 3600_000)) throw new HttpError(429, "Zu viele Serienmails in kurzer Zeit. Bitte später erneut versuchen.");
  const list = await serialRecipients(user, input);
  const byRow = new Map(list.recipients.map((r) => [r.rowId, r]));
  const chosen = [...new Set(input.rowIds)];
  if (chosen.length > SERIAL_MAX) throw new HttpError(400, `Höchstens ${SERIAL_MAX} Empfänger je Lauf.`);
  const missing = chosen.filter((rid) => !byRow.has(rid));
  if (missing.length) throw new HttpError(409, "Die Ansicht hat sich geändert. Bitte die Empfänger neu laden.");
  const now = Date.now();
  const runId = id();
  return await transaction(async () => {
    const field = await unsubscribeFieldFor(input.pageId, list.unsubscribeField);
    await run("DELETE FROM serial_mail_sends WHERE user_id=? AND sent_at IS NULL AND created_at<?", user.id, now - UNSENT_KEEP_MS);
    const sends: { rowId: string; sendId: string; address: string; unsubscribeUrl: string; oneClickUrl: string }[] = [];
    for (const rid of chosen) {
      const recipient = byRow.get(rid)!;
      const token = randomBytes(24).toString("base64url");
      const sendId = id();
      await run(
        "INSERT INTO serial_mail_sends(id,run_id,page_id,row_id,user_id,address,token_hash,unsubscribe_field,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        sendId,
        runId,
        input.pageId,
        rid,
        user.id,
        recipient.address,
        hash(token),
        field,
        now,
      );
      sends.push({ rowId: rid, sendId, address: recipient.address, unsubscribeUrl: unsubscribeUrl(token), oneClickUrl: oneClickUrl(token) });
    }
    return { runId, unsubscribeField: field, sends };
  }, user);
}

export async function serialMailCommand(user: Identity | null | undefined, body: z.infer<typeof serialMailInput>) {
  const who = await requireSerial(user);
  if (body.action === "list") return await serialRecipients(who, body);
  if (body.action === "start") return await start(who, body);
  // "sent": the mail went out; its subject is noted for the record's timeline.
  const subject = body.subject.replace(/[\r\n]+/g, " ").trim().slice(0, SUBJECT_MAX);
  const changed = await run("UPDATE serial_mail_sends SET sent_at=?,subject=? WHERE id=? AND user_id=? AND sent_at IS NULL", Date.now(), subject, body.sendId, who.id);
  if (!changed.changes) throw new HttpError(404, "Nicht gefunden.");
  return { ok: true };
}

// The serial mails of a record, newest first: for anyone who may read the
// record (its timeline, #1440). Only mails that went out; by the record
// alone, so they stay with it when it moves to another database.
export async function serialMailHistory(user: Identity, pageId: string, rowId: string): Promise<SerialSend[]> {
  await requireRow(user, pageId, rowId);
  const rows = await all<{ id: string; run_id: string; sent_at: number; subject: string | null; address: string; user_id: string | null; name: string | null; unsubscribed_at: number | null }>(
    `SELECT s.id,s.run_id,s.sent_at,s.subject,s.address,s.user_id,u.name,s.unsubscribed_at FROM serial_mail_sends s LEFT JOIN users u ON u.id=s.user_id
     WHERE s.row_id=? AND s.sent_at IS NOT NULL ORDER BY s.sent_at DESC LIMIT 200`,
    rowId,
  );
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id,
    sentAt: Number(r.sent_at),
    subject: r.subject ?? "",
    address: r.address,
    sentBy: r.user_id ? { id: r.user_id, name: r.name ?? "" } : null,
    unsubscribedAt: r.unsubscribed_at === null ? null : Number(r.unsubscribed_at),
  }));
}

// A recipient followed the unsubscribe link (or their mail program sent
// the one-click POST): the record's checkbox is ticked, so later runs skip
// it. Works while serial mail or the mail client are switched off.
export async function unsubscribe(token: string): Promise<{ done: true; already: boolean }> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, "Dieser Abmeldelink gilt nicht.");
  const send = await one<{ id: string; page_id: string; row_id: string; user_id: string | null; unsubscribe_field: string; unsubscribed_at: number | null }>(
    "SELECT id,page_id,row_id,user_id,unsubscribe_field,unsubscribed_at FROM serial_mail_sends WHERE token_hash=?",
    hash(token),
  );
  if (!send) throw new HttpError(404, "Dieser Abmeldelink gilt nicht.");
  if (send.unsubscribed_at !== null) return { done: true, already: true };
  await transaction(async () => {
    const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", send.row_id, send.page_id);
    const fields = row ? (await database(send.page_id)).fields : [];
    if (row && fields.some((f) => f.id === send.unsubscribe_field && f.type === "checkbox")) {
      const cells: Row["cells"] = JSON.parse(row.cells);
      if (cells[send.unsubscribe_field] !== true) {
        cells[send.unsubscribe_field] = true;
        await run("UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?", JSON.stringify(cells), nowText(), send.user_id, send.row_id);
        await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), send.page_id);
      }
    }
    await run("UPDATE serial_mail_sends SET unsubscribed_at=? WHERE id=?", Date.now(), send.id);
  });
  return { done: true, already: false };
}
