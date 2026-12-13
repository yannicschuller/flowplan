// Keeping existing running numbers as ticket numbers (#1087): a text or
// number property converted to the ticket number, or a CSV column imported
// into it. Values like 17, "0042" or "PRJ-17" become the record's number;
// empty and unreadable values and the second (and later) of each number get
// new numbers after the highest. Client-safe and pure: the dialogs show the
// preview, the server (modules/database-model/ticket-numbers.ts) applies the same plan.

import { isCellNumber, isCellText } from "./empty-value";
import type { Row } from "@/modules/shared/types";

// The largest ticket number: seven digits, as references read them
// (TICKET_REF, modules/database-model/ticket-ids.ts).
export const TICKET_MAX = 9_999_999;
const PREFIX = /^[A-Z][A-Z0-9]{0,9}$/;
// An optional prefix of letters (and digits after the first letter), a dash,
// then the number with or without leading zeros.
const VALUE = /^(?:([A-Za-z][A-Za-z0-9]{0,9})\s*-\s*)?(\d{1,12})$/;

export type ParsedTicket = { number: number; prefix: string };

// A value as a ticket number, or null when it holds none.
export function parseTicketNumber(value: Row["cells"][string]): ParsedTicket | null {
  if (isCellNumber(value)) return Number.isInteger(value) && value >= 1 && value <= TICKET_MAX ? { number: value, prefix: "" } : null;
  if (!isCellText(value)) return null;
  const m = VALUE.exec(value.trim());
  if (!m) return null;
  const number = Number(m[2]);
  if (!Number.isSafeInteger(number) || number < 1 || number > TICKET_MAX) return null;
  return { number, prefix: (m[1] || "").toUpperCase() };
}

export type TicketPlan = {
  // Per value: the number it keeps, or null (a new one after the highest).
  numbers: (number | null)[];
  // Numbers taken over, values without a valid number, repeated numbers.
  taken: number;
  invalid: number;
  duplicates: number;
  // The highest number taken over (0 when none).
  highest: number;
  // The prefix every value with a number shares (PRJ for PRJ-17, PRJ-18),
  // when there is one: offered as the property's prefix.
  prefix: string | null;
};

// The plan for `values` in their order (the first of a repeated number keeps
// it); `used` says which numbers other records already have.
export function planTicketNumbers(values: readonly unknown[], used: (n: number) => boolean = () => false): TicketPlan {
  const seen = new Set<number>();
  const prefixes = new Set<string>();
  const plan: TicketPlan = { numbers: [], taken: 0, invalid: 0, duplicates: 0, highest: 0, prefix: null };
  for (const value of values) {
    const parsed = parseTicketNumber(value);
    if (!parsed) {
      plan.invalid++;
      plan.numbers.push(null);
      continue;
    }
    prefixes.add(parsed.prefix);
    if (seen.has(parsed.number) || used(parsed.number)) {
      plan.duplicates++;
      plan.numbers.push(null);
      continue;
    }
    seen.add(parsed.number);
    plan.taken++;
    plan.highest = Math.max(plan.highest, parsed.number);
    plan.numbers.push(parsed.number);
  }
  const [only] = prefixes;
  if (prefixes.size === 1 && only && PREFIX.test(only)) plan.prefix = only;
  return plan;
}

// Every record's number: the ones kept, and after `from` (at least the
// highest kept one) the new ones in order.
export function assignTicketNumbers(plan: Pick<TicketPlan, "numbers" | "highest">, from = 0) {
  let next = Math.max(plan.highest, from);
  return plan.numbers.map((n) => n ?? ++next);
}
