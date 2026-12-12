// Ticket numbers set by people (#1087), on the server: the counter
// ("Nächste Nummer"), the preview and the takeover of existing running
// numbers when a text or number property becomes the ticket number, and
// the numbers a CSV import brings along. The plan itself is pure
// (lib/ticket-takeover.ts). Plain SQL that SQLite and PostgreSQL both run;
// the counter is the row of row_counters that the insert trigger counts on
// (lib/db.ts). Numbers stay unique per database as far as this code sets
// them; references in text (WEB-123) follow the number, so a changed number
// points its references at whichever record has it now.
import { all, one, run } from "./db";
import { HttpError } from "./auth";
import { cellText } from "./cell-text";
import { escapeInline, isFormattedText, toPlain } from "./inline-markdown";
import { assignTicketNumbers, planTicketNumbers, TICKET_MAX, type TicketPlan } from "./ticket-takeover";
import { prefixes } from "./ticket-refs";
import type { Field } from "./types";

// The types whose values can become ticket numbers.
export const TAKEOVER_TYPES: readonly string[] = ["text", "number"];

// The highest number of the database's records and the next one a new
// record gets (the counter never goes back on its own: numbers of deleted
// records are not given again).
export async function ticketCounter(pageId: string) {
  const highest = Number((await one<{ n: number | null }>("SELECT MAX(number) AS n FROM rows WHERE page_id=?", pageId))?.n) || 0;
  const last = (await one<{ last: number }>("SELECT last FROM row_counters WHERE page_id=?", pageId))?.last;
  return { highest, next: Math.max(Number(last ?? 0) || 0, highest) + 1 };
}
async function setCounter(pageId: string, last: number) {
  await run(
    "INSERT INTO row_counters(page_id,last) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET last=excluded.last",
    pageId,
    last,
  );
}
// New records continue after `atLeast` (never lower than now).
export async function raiseTicketCounter(pageId: string, atLeast: number) {
  const { next } = await ticketCounter(pageId);
  if (atLeast >= next) await setCounter(pageId, atLeast);
}

// "Nächste Nummer": at least the highest number + 1.
export async function setNextTicketNumber(pageId: string, next: unknown) {
  if (typeof next !== "number" || !Number.isInteger(next) || next < 1 || next > TICKET_MAX)
    throw new HttpError(400, "Die nächste Nummer muss eine ganze Zahl von 1 bis 9999999 sein.");
  const { highest } = await ticketCounter(pageId);
  if (next <= highest) throw new HttpError(400, `Die nächste Nummer muss größer als ${highest} sein.`);
  await setCounter(pageId, next - 1);
  return { next, highest };
}

// What a value of `field` reads as for the takeover: formatted text as the
// text people see, numbers as they are.
const valueOf = (field: Field, fields: Field[]) => (value: unknown) =>
  typeof value === "number" ? value : isFormattedText(field, fields) ? toPlain(cellText(value)) : cellText(value);

// The database's records in the order of their numbers (the first of a
// repeated number keeps it).
const numbered = (pageId: string) =>
  all<{ id: string; number: number | null; cells: string }>("SELECT id,number,cells FROM rows WHERE page_id=? ORDER BY number,position", pageId);

// The preview of converting `field` (still text or number) to the ticket
// number.
export async function conversionPreview(pageId: string, field: Field, fields: Field[]) {
  const read = valueOf(field, fields);
  const rows = await numbered(pageId);
  return planTicketNumbers(rows.map((r) => read((JSON.parse(r.cells || "{}") as Record<string, unknown>)[field.id])));
}
// The preview of imported numbers: against the numbers the records have.
export async function importPreview(pageId: string, numbers: unknown[]) {
  const used = await usedNumbers(pageId);
  return planTicketNumbers(numbers, (n) => used.has(n));
}
async function usedNumbers(pageId: string) {
  return new Set(
    (await all<{ number: number | null }>("SELECT number FROM rows WHERE page_id=? AND number IS NOT NULL", pageId)).map((r) => Number(r.number)),
  );
}
// A prefix offered from the values, unless another database uses it.
export async function freePrefix(workspaceId: string, pageId: string, plan: TicketPlan) {
  if (!plan.prefix) return null;
  return (await prefixes(workspaceId)).some((p) => p.prefix === plan.prefix && p.pageId !== pageId) ? null : plan.prefix;
}

// The conversion (database.update with `ticketTakeover`): every record gets
// the number of its value or a new one after the highest; `copy` (a new text
// property) keeps the old values. The counter goes to the highest number.
export async function takeOverTicketNumbers(pageId: string, field: Field, fields: Field[], copy?: Field) {
  const read = valueOf(field, fields);
  const rows = await numbered(pageId);
  const cellsOf = rows.map((r) => JSON.parse(r.cells || "{}") as Record<string, unknown>);
  const plan = planTicketNumbers(cellsOf.map((cells) => read(cells[field.id])));
  const numbers = assignTicketNumbers(plan);
  let highest = 0;
  for (const [i, row] of rows.entries()) {
    const number = numbers[i];
    highest = Math.max(highest, number);
    const cells = cellsOf[i];
    const old = cells[field.id];
    const keep = copy && old !== undefined && old !== null && old !== "";
    if (keep) cells[copy.id] = typeof old === "number" ? String(old) : isFormattedText(field, fields) ? old : escapeInline(cellText(old));
    if (keep) await run("UPDATE rows SET number=?,cells=? WHERE id=?", number, JSON.stringify(cells), row.id);
    else if (number !== row.number) await run("UPDATE rows SET number=? WHERE id=?", number, row.id);
  }
  await setCounter(pageId, highest);
  // The search finds records by their ticket number (lib/search-index.ts).
  await run("INSERT INTO search_dirty(page_id,row_id) SELECT page_id,id FROM rows WHERE page_id=? ON CONFLICT DO NOTHING", pageId);
  return { taken: plan.taken, invalid: plan.invalid, duplicates: plan.duplicates, highest };
}

// Imported records with numbers (rows.import): a number no record of the
// database has (nor one before it in the call) is kept, the others get new
// ones. `floor` is the highest number of the whole file (it may come in
// several calls), so new numbers come after it. Answers the number per
// record, null for a new one (the insert trigger counts it).
export async function importTicketNumbers(pageId: string, values: unknown[], floor: number) {
  const used = await usedNumbers(pageId);
  const plan = planTicketNumbers(values, (n) => used.has(n));
  await raiseTicketCounter(pageId, Math.min(TICKET_MAX, Math.max(plan.highest, floor)));
  return plan.numbers;
}
