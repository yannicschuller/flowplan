// Importing tickets from other tools through the API (#1263): what an
// importer may bring along that the app itself never sets – a record's
// original creation time, its existing ticket number (PRJ-17 → 17) and
// comments with their original time and author's name. Only API tokens with
// write access (Authorization: Bearer fp_…) may set them; the app's own
// requests and read tokens are refused. Used by row.create, rows.import and
// comment.create (modules/api/api.ts).
//
// Notes nested in the import (#1285): row.create and rows.import take each
// record's `notes` – its comment history – and add them as imported
// comments after the record was created or updated (importNotes below).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, audit, id, nowText, one, run } from "@/modules/platform/db";
import { lockStampFor } from "./comment-lock-server";
import { markdownComment } from "@/modules/document-model/comment-markdown";
import { raiseTicketCounter } from "@/modules/database-model/ticket-numbers";
import { parseTicketNumber, TICKET_MAX } from "@/modules/database-model/ticket-takeover";
import type { Identity } from "@/modules/shared/types";

// A minute of clock skew between the importer and the server.
const SKEW_MS = 60_000;
// ISO 8601: a day, or a day with a time (and optionally seconds, fractions
// and a zone; without a zone the time counts as UTC).
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

// A value of an API request's body, as the command gave it.
type BodyValue = z.core.$loose["in"][string];
// Control characters (C0 and DEL) in a name become spaces.
const CONTROL = new RegExp(String.raw`[\x00-\x1f\x7f]`, "g");

export function requireImportToken(user: Pick<Identity, "apiScope">) {
  if (user.apiScope !== "write") throw new HttpError(403, "Ursprüngliche Zeitpunkte und Autoren setzen nur API-Tokens mit Schreibrecht.");
}

// An imported point in time as milliseconds: not in the future, not before
// 1970.
export function importedTime(value: BodyValue, now = Date.now()): number {
  const given = z.string().safeParse(value).data;
  const m = given === undefined ? null : ISO.exec(given.trim());
  if (!m) throw new HttpError(400, "Der Zeitpunkt muss im Format ISO 8601 angegeben werden (z. B. 2024-03-01T09:30:00Z).");
  const [, y, mo, d, h = "00", mi = "00", s = "00", fraction = "", zone] = m;
  const text = `${y}-${mo}-${d}T${h}:${mi}:${s}${fraction.slice(0, 4)}${zone ? (zone === "Z" ? "Z" : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone) : "Z"}`;
  const ms = Date.parse(text);
  // Date.parse rolls 2024-02-31 over to March: the day must stay the day.
  if (!Number.isFinite(ms) || (!zone && new Date(ms).toISOString().slice(0, 10) !== `${y}-${mo}-${d}`))
    throw new HttpError(400, "Der Zeitpunkt muss im Format ISO 8601 angegeben werden (z. B. 2024-03-01T09:30:00Z).");
  if (ms < 0 || ms > now + SKEW_MS) throw new HttpError(400, "Der Zeitpunkt darf nicht in der Zukunft und nicht vor 1970 liegen.");
  return Math.min(ms, now);
}

// The name of an imported comment's author: shown as "Name (importiert)",
// never linked to a member.
export function importedAuthor(value: BodyValue): string {
  const given = z.string().safeParse(value).data;
  const name = given === undefined ? "" : given.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (!name || name.length > 100) throw new HttpError(400, "Der Name des Autors muss 1 bis 100 Zeichen lang sein.");
  return name;
}

export type TicketKeep = { numbers: Map<number, number>; errors: Map<number, "ticketTaken" | "ticketInvalid"> };

// Existing ticket numbers kept by an import (row.create `ticketNumber`,
// rows.import `keepTicketNumbers`): for the values at `indexes`, a number no
// record of the database has (nor an earlier value of the call) becomes the
// record's; a taken or unreadable one is an error of that record; an empty
// value gets the next number as usual. The prefix (PRJ in PRJ-17) is not
// compared – the number counts under the database's prefix. The counter
// moves past the highest kept number, so new records don't collide.
export async function keepTicketNumbers(pageId: string, values: readonly unknown[], indexes: readonly number[]): Promise<TicketKeep> {
  const used = new Set(
    (await all<{ number: number | null }>("SELECT number FROM rows WHERE page_id=? AND number IS NOT NULL", pageId)).map((r) => Number(r.number)),
  );
  const keep: TicketKeep = { numbers: new Map(), errors: new Map() };
  let highest = 0;
  for (const i of indexes) {
    const value = values[i];
    if (value === undefined || value === null || value === "") continue;
    const parsed = parseTicketNumber(value);
    if (!parsed) keep.errors.set(i, "ticketInvalid");
    else if (used.has(parsed.number)) keep.errors.set(i, "ticketTaken");
    else {
      used.add(parsed.number);
      keep.numbers.set(i, parsed.number);
      highest = Math.max(highest, parsed.number);
    }
  }
  if (highest) await raiseTicketCounter(pageId, Math.min(TICKET_MAX, highest));
  return keep;
}

// Notes nested in an import (#1285): at most NOTES_PER_RECORD per record
// and NOTES_PER_CALL in one call (rows.import, all records together).
export const NOTES_PER_RECORD = 500;
export const NOTES_PER_CALL = 10_000;
const note = z.object({
  // Markdown, converted to the format of comments (modules/document-model/comment-markdown.ts).
  text: z.string().max(5000).refine((text) => text.trim().length > 0),
  createdAt: z.string().max(40).nullable().optional(),
  authorName: z.string().max(200).nullable().optional(),
  // Only for the team (shown "Intern"); a system line ("Person A closed
  // this request"), shown muted like the record's activity.
  internal: z.boolean().optional(),
  system: z.boolean().optional(),
  // The note's id in the other tool: a re-run skips the notes the record
  // already has (comments.import_ref).
  externalId: z.union([z.string().trim().min(1).max(200), z.number().int().transform(String)]).nullable().optional(),
});
export type ImportNote = { body: string; content: string; at: number | null; author: string | null; internal: boolean; system: boolean; ref: string | null };
export const notesInput = z.array(note).max(NOTES_PER_RECORD);

// One record's notes, checked (times, names) and sorted by their time –
// notes without a time keep their place after those with one. API tokens
// with write access only.
export function parseNotes(user: Pick<Identity, "apiScope">, value: BodyValue): ImportNote[] {
  requireImportToken(user);
  const parsed = notesInput.parse(value);
  const notes = parsed.map((n, i) => {
    const { content, body } = markdownComment(n.text);
    return {
      i,
      body,
      content: JSON.stringify(content),
      at: n.createdAt === undefined || n.createdAt === null ? null : importedTime(n.createdAt),
      author: n.authorName === undefined || n.authorName === null ? null : importedAuthor(n.authorName),
      internal: n.internal === true,
      system: n.system === true,
      ref: n.externalId ?? null,
    };
  });
  return notes
    .sort((a, b) => (a.at === null ? (b.at === null ? a.i - b.i : 1) : b.at === null ? -1 : a.at - b.at || a.i - b.i))
    .map(({ body, content, at, author, internal, system, ref }) => ({ body, content, at, author, internal, system, ref }));
}

// Adds a record's notes as imported comments of `user` (the token's
// person): with their time, the original author's name, the flags and the
// external id. A note whose external id the record already has (or an
// earlier note of the same call) is skipped – it is not changed: a re-run
// of the same export adds only what is new. History: nobody is notified,
// no webhook, workflow or issue sync hears of it, nothing is mailed.
export async function importNotes(user: Identity, pageId: string, rowId: string, notes: readonly ImportNote[]) {
  let created = 0,
    skipped = 0;
  const seen = new Set<string>();
  const lock = await lockStampFor(pageId, rowId);
  for (const n of notes) {
    if (n.ref !== null) {
      if (seen.has(n.ref) || (await one("SELECT 1 FROM comments WHERE page_id=? AND row_id=? AND import_ref=?", pageId, rowId, n.ref))) {
        skipped++;
        continue;
      }
      seen.add(n.ref);
    }
    await run(
      `INSERT INTO comments(id,page_id,row_id,author_id,body,rich_body,locked_at,import_author,import_ref,internal,system${n.at !== null ? ",created_at" : ""}) VALUES(?,?,?,?,?,?,?,?,?,?,?${n.at !== null ? ",?" : ""})`,
      id(),
      pageId,
      rowId,
      user.id,
      n.body,
      n.content,
      lock,
      n.author,
      n.ref,
      n.internal ? 1 : null,
      n.system ? 1 : null,
      ...(n.at !== null ? [nowText(n.at)] : []),
    );
    created++;
  }
  if (created) await audit(user.id, "comment.import", pageId, `row=${rowId} notes=${created}`);
  return { created, skipped };
}
