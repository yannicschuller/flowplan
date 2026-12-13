// Ticket numbers set by people (#1087), on the server: the counter
// ("Nächste Nummer"), the preview and the takeover of existing running
// numbers when a text or number property becomes the ticket number, and
// the numbers a CSV import brings along. The plan itself is pure
// (modules/database-model/ticket-takeover.ts). The insert trigger uses
// row_counters (modules/platform/db.ts). Numbers stay unique per database as far as this code sets
// them; references in text (WEB-123) follow the number, so a changed number
// points its references at whichever record has it now.
import { isCellNumber } from "./empty-value";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { and, eq, isNotNull, max } from "drizzle-orm";
import { run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { rowCountersTable } from "@/modules/platform/db-schema/row-counters";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { escapeInline, isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { assignTicketNumbers, planTicketNumbers, TICKET_MAX, type TicketPlan } from "./ticket-takeover";
import { prefixes } from "./ticket-refs";
import type { Field, Row } from "@/modules/shared/types";

// The types whose values can become ticket numbers.
export const TAKEOVER_TYPES: readonly string[] = ["text", "number"];

// The highest number of the database's records and the next one a new
// record gets (the counter never goes back on its own: numbers of deleted
// records are not given again).
export async function ticketCounter(pageId: string) {
  const [row] = await orm.select({ highest: max(rowsTable.number) }).from(rowsTable).where(eq(rowsTable.page_id, pageId));
  const [counter] = await orm.select({ last: rowCountersTable.last }).from(rowCountersTable).where(eq(rowCountersTable.page_id, pageId)).limit(1);
  const highest = Number(row?.highest) || 0;
  return { highest, next: Math.max(Number(counter?.last ?? 0) || 0, highest) + 1 };
}
async function setCounter(pageId: string, last: number) {
  await orm.insert(rowCountersTable).values({ page_id: pageId, last })
    .onConflictDoUpdate({ target: rowCountersTable.page_id, set: { last } });
}
// New records continue after `atLeast` (never lower than now).
export async function raiseTicketCounter(pageId: string, atLeast: number) {
  const { next } = await ticketCounter(pageId);
  if (atLeast >= next) await setCounter(pageId, atLeast);
}

// "Nächste Nummer": at least the highest number + 1.
export async function setNextTicketNumber(pageId: string, next: Parameters<CommandRunner>[1]["next"]) {
  if (!isCellNumber(next) || !Number.isInteger(next) || next < 1 || next > TICKET_MAX)
    throw new HttpError(400, "Die nächste Nummer muss eine ganze Zahl von 1 bis 9999999 sein.");
  const { highest } = await ticketCounter(pageId);
  if (next <= highest) throw new HttpError(400, `Die nächste Nummer muss größer als ${highest} sein.`);
  await setCounter(pageId, next - 1);
  return { next, highest };
}

// What a value of `field` reads as for the takeover: formatted text as the
// text people see, numbers as they are.
const valueOf = (field: Field, fields: Field[]) => (value: Row["cells"][string]) =>
  isCellNumber(value) ? value : isFormattedText(field, fields) ? toPlain(cellText(value)) : cellText(value);

// The database's records in the order of their numbers (the first of a
// repeated number keeps it).
const numbered = (pageId: string) =>
  orm.select({ id: rowsTable.id, number: rowsTable.number, cells: rowsTable.cells })
    .from(rowsTable)
    .where(eq(rowsTable.page_id, pageId))
    .orderBy(rowsTable.number, rowsTable.position);

function ticketCells(row: Pick<typeof rowsTable.$inferSelect, "cells">): Row["cells"] {
  return JSON.parse(row.cells || "{}");
}

// The preview of converting `field` (still text or number) to the ticket
// number.
export async function conversionPreview(pageId: string, field: Field, fields: Field[]) {
  const read = valueOf(field, fields);
  const rows = await numbered(pageId);
  return planTicketNumbers(rows.map((r) => read(ticketCells(r)[field.id])));
}
// The preview of imported numbers: against the numbers the records have.
export async function importPreview(pageId: string, numbers: unknown[]) {
  const used = await usedNumbers(pageId);
  return planTicketNumbers(numbers, (n) => used.has(n));
}
async function usedNumbers(pageId: string) {
  const used = await orm.select({ number: rowsTable.number }).from(rowsTable)
    .where(and(eq(rowsTable.page_id, pageId), isNotNull(rowsTable.number)));
  return new Set(used.map((r) => Number(r.number)));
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
  const cellsOf = rows.map(ticketCells);
  const plan = planTicketNumbers(cellsOf.map((cells) => read(cells[field.id])));
  const numbers = assignTicketNumbers(plan);
  let highest = 0;
  for (const [i, row] of rows.entries()) {
    const number = numbers[i];
    highest = Math.max(highest, number);
    const cells = cellsOf[i];
    const old = cells[field.id];
    const keep = copy && old !== undefined && old !== null && old !== "";
    if (keep) cells[copy.id] = isCellNumber(old) ? String(old) : isFormattedText(field, fields) ? old : escapeInline(cellText(old));
    if (keep || number !== row.number)
      await orm.update(rowsTable).set(keep ? { number, cells: JSON.stringify(cells) } : { number }).where(eq(rowsTable.id, row.id));
  }
  await setCounter(pageId, highest);
  // The search finds records by their ticket number (modules/search/search-index.ts).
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
