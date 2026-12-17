// Importing tickets from other tools through the API (#1263): what an
// importer may bring along that the app itself never sets – a record's
// original creation time, its existing ticket number (PRJ-17 → 17) and
// comments with their original time and author's name. Only API tokens with
// write access (Authorization: Bearer fp_…) may set them; the app's own
// requests and read tokens are refused. Used by row.create, rows.import and
// comment.create (lib/api.ts).
import { HttpError } from "./auth";
import { all } from "./db";
import { raiseTicketCounter } from "./ticket-numbers";
import { parseTicketNumber, TICKET_MAX } from "./ticket-takeover";
import type { Identity } from "./types";

// A minute of clock skew between the importer and the server.
const SKEW_MS = 60_000;
// ISO 8601: a day, or a day with a time (and optionally seconds, fractions
// and a zone; without a zone the time counts as UTC).
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export function requireImportToken(user: Pick<Identity, "apiScope">) {
  if (user.apiScope !== "write") throw new HttpError(403, "Ursprüngliche Zeitpunkte und Autoren setzen nur API-Tokens mit Schreibrecht.");
}

// An imported point in time as milliseconds: not in the future, not before
// 1970.
export function importedTime(value: unknown, now = Date.now()): number {
  const m = typeof value === "string" ? ISO.exec(value.trim()) : null;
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
export function importedAuthor(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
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
