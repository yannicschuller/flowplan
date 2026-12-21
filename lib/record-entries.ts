// A record's own history entries (CRM, #1439/#1440): calls, meetings and
// notes typed on the record ("Anruf", "Treffen", "Notiz": when, what, who)
// and mails attached to it on purpose. An attached mail is stored as what a
// mail card shows (lib/mail-card.ts) – subject, sender, date, the excerpt
// the person chose and the reference's hashes – unencrypted in the
// workspace, visible to everyone who may read the record; the mail itself
// stays in the mailbox. Live mails with the record's addresses are never
// stored (lib/record-mail.ts).
//
// Reading follows the record (requireRow: page, journal PIN, private
// records); writing needs edit rights on it. Table record_entries
// (lib/db.ts migrateRecordEntries).
import { all, id, one, run } from "./db";
import { HttpError } from "./auth";
import { requireRow } from "./row-documents";
import { mailCardAttrs, type MailCardAttrs } from "./mail-card";
import { refreshRecordContacts } from "./record-contact-server";
import type { Identity } from "./types";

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

function present(e: Stored): RecordEntry | null {
  if (!(ENTRY_KINDS as readonly string[]).includes(e.kind)) return null;
  let mail: MailCardAttrs | null = null;
  if (e.kind === "mail") {
    try {
      mail = mailCardAttrs(JSON.parse(e.mail || "null"));
    } catch {}
    if (!mail) return null;
  }
  return {
    id: e.id,
    kind: e.kind as RecordEntryKind,
    at: new Date(Number(e.at)).toISOString(),
    text: e.text,
    ...(mail ? { mail } : {}),
    by: { id: e.user_id, name: e.name },
    createdAt: new Date(Number(e.created_at)).toISOString(),
  };
}

// The entries of a record, newest first (without a permission check: the
// caller read the record).
export async function storedEntries(rowId: string, limit = 500): Promise<RecordEntry[]> {
  const rows = await all<Stored>(
    "SELECT e.*,u.name FROM record_entries e LEFT JOIN users u ON u.id=e.user_id WHERE e.row_id=? ORDER BY e.at DESC,e.created_at DESC LIMIT ?",
    rowId,
    limit,
  );
  return rows.flatMap((e) => present(e) ?? []);
}

export async function recordEntries(user: Identity, pageId: string, rowId: string): Promise<RecordEntry[]> {
  await requireRow(user, pageId, rowId);
  return storedEntries(rowId);
}

const validAt = (at: unknown) => {
  const ms = typeof at === "string" ? Date.parse(at) : NaN;
  // Between 1900 and a year from now.
  if (!Number.isFinite(ms) || ms < -2208988800000 || ms > Date.now() + 366 * 864e5) throw new HttpError(400, "Ungültige Eingabe.");
  return ms;
};
const cleanText = (text: unknown) => {
  const value = typeof text === "string" ? text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim() : "";
  if (value.length > ENTRY_TEXT_MAX) throw new HttpError(400, "Ungültige Eingabe.");
  return value;
};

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
  const { page } = await requireRow(user, input.pageId, input.rowId, true);
  if (!["call", "meeting", "note"].includes(input.kind)) throw new HttpError(400, "Ungültige Eingabe.");
  const at = validAt(input.at);
  const text = cleanText(input.text);
  await assertRoom(input.rowId);
  const entryId = id();
  const now = Date.now();
  await run(
    "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,?,?,?)",
    entryId,
    page.id,
    input.rowId,
    input.kind,
    at,
    text,
    user.id,
    now,
    now,
  );
  await refreshRecordContacts(page.id, [input.rowId]);
  return present(await entryOf(input.rowId, entryId))!;
}

// A mail attached to a record on purpose ("An Eintrag anhängen"): the
// card's attributes; the same mail once per record.
export async function attachRecordMail(user: Identity, input: { pageId: string; rowId: string; card: Record<string, unknown> }): Promise<RecordEntry> {
  const { page } = await requireRow(user, input.pageId, input.rowId, true);
  const card = mailCardAttrs(input.card);
  if (!card) throw new HttpError(400, "Ungültige Eingabe.");
  for (const e of await all<{ id: string; mail: string | null }>("SELECT id,mail FROM record_entries WHERE row_id=? AND kind='mail'", input.rowId)) {
    let known: MailCardAttrs | null = null;
    try {
      known = mailCardAttrs(JSON.parse(e.mail || "null"));
    } catch {}
    if (known && known.account === card.account && known.folder === card.folder && (card.message ? known.message === card.message : known.uid === card.uid))
      return present(await entryOf(input.rowId, e.id))!;
  }
  await assertRoom(input.rowId);
  const entryId = id();
  const now = Date.now();
  const at = card.date ? Date.parse(card.date) : now;
  await run(
    "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,'mail',?,'',?,?,?,?)",
    entryId,
    page.id,
    input.rowId,
    at,
    JSON.stringify(card),
    user.id,
    now,
    now,
  );
  await refreshRecordContacts(page.id, [input.rowId]);
  return present(await entryOf(input.rowId, entryId))!;
}

// Changes the time or text of a call, meeting or note.
export async function updateRecordEntry(user: Identity, input: { pageId: string; rowId: string; entryId: string; at?: string; text?: string }): Promise<RecordEntry> {
  const { page } = await requireRow(user, input.pageId, input.rowId, true);
  const e = await entryOf(input.rowId, input.entryId);
  if (e.kind === "mail") throw new HttpError(400, "Ungültige Eingabe.");
  const at = input.at === undefined ? Number(e.at) : validAt(input.at);
  const text = input.text === undefined ? e.text : cleanText(input.text);
  await run("UPDATE record_entries SET at=?,text=?,updated_at=? WHERE id=?", at, text, Date.now(), e.id);
  await refreshRecordContacts(page.id, [input.rowId]);
  return present(await entryOf(input.rowId, e.id))!;
}

export async function deleteRecordEntry(user: Identity, input: { pageId: string; rowId: string; entryId: string }) {
  const { page } = await requireRow(user, input.pageId, input.rowId, true);
  const e = await entryOf(input.rowId, input.entryId);
  await run("DELETE FROM record_entries WHERE id=?", e.id);
  await refreshRecordContacts(page.id, [input.rowId]);
  return { ok: true };
}
