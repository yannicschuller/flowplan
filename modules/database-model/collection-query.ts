// The search language of the search and of collections (issue #86), the
// part shared by the server and the browser: parsing a query into a tree,
// writing a tree back as text, the visual filter builder's view of it and
// the date ranges.
//
//   words              full text; every word must occur, in any order
//   "some words"       exactly these words next to each other
//   #tag  #"two words" pages and records with the tag (#70, #79)
//   Name:value         a page property (modules/document-model/page-properties.ts: contains,
//                      equals an option, >, <, >=, <=, a..b, *, -)
//   created_by:anna    who created it (a name, or `me`); also creator:
//   updated_by:me      who changed it last; also editor:
//   created:-7d        when it was created: -7d, -2w, -3m, -1y (the last
//   updated:this-week  N days/weeks/months/years including today), today,
//                      yesterday, this-week, last-week, this-month,
//                      last-month, this-year, last-year, 2026, 2026-03,
//                      2026-03-01, >2026-01-01, <=-30d, 2026-01-01..2026-02-01
//   type:document      document, database, whiteboard, record (also
//                      notebook, journal, dashboard); type:a|b for either
//   in:"Space name"    in that space
//   title:offer        the title contains it
//
// Operators, from the tightest: NOT (or - directly before a term or a
// group), AND (also implicit: terms next to each other), OR (or |).
// Parentheses group. `a b OR c` is `(a AND b) OR c`. Key names are English
// and ignore case; a property with the same name as a key is written with
// its name in quotes ("Type":Book). Everything that is not one of these
// stays a search word, as before (an unknown #tag or name:value too).
import { isOneOf } from "@/modules/shared/is-one-of";
import { relativeCellDay, relativeDateWindow } from "@/modules/database-model/relative-dates";
import {
  ITEM_TYPES,
  KEY,
  KEY_OF,
  isGroup,
  isReservedKey,
  itemTypeOf,
  parseQuery,
  queryLookup,
  simplify,
  type Cond,
  type CondType,
  type Group,
  type ItemType,
  type ParsedQuery,
  type QueryNode,
} from "@/modules/shared/collection-query-parse";
// The parser lives in modules/shared/collection-query-parse.ts; re-exported for the importers of this file.
export { ITEM_TYPES, isGroup, isReservedKey, itemTypeOf, parseQuery, type Cond, type CondType, type Group, type ItemType, type ParsedQuery, type QueryNode };

// ---- Writing back ----

const SPECIAL = /[():"|#]|^-|\s-|(^|\s)(OR|AND|NOT)(\s|$)/;
const clean = (value: string) => value.replace(/"/g, "").replace(/\s+/g, " ").trim();
function quoteIf(value: string, force = false) {
  const v = value.replace(/"/g, "");
  return force || v === "" || /[\s()"|]/.test(v) ? `"${v}"` : v;
}
function condText(c: Cond): string {
  const not = c.not ? "-" : "";
  switch (c.type) {
    case "text": {
      const v = clean(c.value);
      // A NOT before several words, or words that would read as
      // something else, take quotes.
      return not + (c.quoted || SPECIAL.test(v) || KEY.test(v) || (c.not && /\s/.test(v)) || /^\d/.test(v) && c.not ? `"${v}"` : v);
    }
    case "tag": {
      const v = clean(c.value);
      return `${not}#${/^[^\s"#()|]+$/.test(v) && !/[.,;:!?]$/.test(v) ? v : `"${v}"`}`;
    }
    case "prop": {
      const name = (c.name ?? "").replace(/"/g, "");
      const key = KEY.test(`${name}:`) && !isReservedKey(name) ? name : `"${name}"`;
      return `${not}${key}:${quoteIf(c.value, !!c.quoted)}`;
    }
    default:
      return `${not}${KEY_OF[c.type]}:${quoteIf(c.value.trim())}`;
  }
}
// The query as text, in its canonical form.
export function queryText(node: QueryNode | null, nested = false): string {
  if (!node) return "";
  if (!isGroup(node)) return condText(node);
  const parts = node.items.map((item) => queryText(item, true));
  let body = "";
  node.items.forEach((item, i) => {
    if (i === 0) body = parts[0];
    else if (node.type === "or") body += ` OR ${parts[i]}`;
    else {
      // Two words in a row would become one condition: AND keeps them apart.
      const prev = node.items[i - 1];
      const words = prev.type === "text" && !prev.not && item.type === "text" && !item.not;
      body += `${words ? " AND " : " "}${parts[i]}`;
    }
  });
  if (node.not) return `-(${body})`;
  return nested ? `(${body})` : body;
}
// Normalises a query text (what saving stores).
export const normalizeQuery = (input: string) => queryText(parseQuery(input).node);

// Whether a query needs only what the search understood before #86 (words,
// #tag, -#tag, Name:value, all of them required): then the search keeps
// its ranking and snippets.
export function isClassicQuery(node: QueryNode | null): boolean {
  if (!node) return true;
  const items = node.type === "and" && !node.not ? node.items : [node];
  for (const item of items) {
    if (isGroup(item)) return false;
    if (item.type === "text") {
      if (item.not) return false;
    } else if (item.type === "prop") {
      if (item.not) return false;
    } else if (item.type !== "tag") return false;
  }
  return true;
}
// Every condition of a tree.
export function conditions(node: QueryNode | null): Cond[] {
  if (!node) return [];
  return isGroup(node) ? node.items.flatMap(conditions) : [node];
}
// The item types a query can return at all: a type: condition that must
// hold (in the top AND, not negated) limits them.
export function possibleTypes(node: QueryNode | null): Set<ItemType> | null {
  if (!node) return null;
  const items = node.type === "and" && !node.not ? node.items : [node];
  let out: Set<ItemType> | null = null;
  const expand = (value: string): ItemType[] => {
    const t = itemTypeOf(value);
    return !t ? [] : t === "document" ? ["document", "notebook", "journal", "dashboard"] : [t];
  };
  for (const item of items) {
    let next: Set<ItemType> | null = null;
    if (item.type === "type" && !item.not) next = new Set(expand(item.value));
    else if (
      item.type === "or" && !item.not &&
      item.items.every((x): x is Cond & { type: "type"; not?: false } => x.type === "type" && !x.not)
    )
      next = new Set(item.items.flatMap((x) => expand(x.value)));
    if (!next) continue;
    if (!out) out = next;
    else for (const type of out) if (!next.has(type)) out.delete(type);
  }
  return out;
}

// ---- The visual builder ----
//
// The builder shows a group (ALL or ANY of its conditions and subgroups,
// each negatable) – the same tree, with a group always at the top.

export type BuilderGroup = Group;
export function toBuilder(node: QueryNode | null): BuilderGroup {
  if (!node) return { type: "and", items: [] };
  if (isGroup(node)) return node;
  return { type: "and", items: [node] };
}
// The tree of a builder state (empty conditions left out).
export function fromBuilder(group: BuilderGroup): QueryNode | null {
  const keep = (node: QueryNode): QueryNode | null => {
    if (!isGroup(node)) {
      if (node.type === "prop" ? !(node.name ?? "").trim() : !node.value.trim() && !node.quoted) return null;
      return node;
    }
    const items = node.items.map(keep).filter((n): n is QueryNode => !!n);
    if (!items.length) return null;
    return { ...node, items };
  };
  const kept = keep(group);
  return kept ? simplify(kept) : null;
}
// Whether the builder can show a query: one that parses cleanly and nests
// at most three groups deep. Otherwise the text stays the way to edit it.
export function builderCanShow(input: string): boolean {
  const parsed = parseQuery(input);
  if (parsed.errors.length) return false;
  const depth = (node: QueryNode | null): number => (!node || !isGroup(node) ? 0 : 1 + Math.max(0, ...node.items.map(depth)));
  return depth(parsed.node) <= 3;
}

// ---- Dates ----

const DAY = 86_400_000;
export type DayRange = { start: number; end: number };
export const DATE_PRESETS = ["today", "yesterday", "this-week", "last-week", "this-month", "last-month", "this-year", "last-year"] as const;
const PRESETS = new Set([...DATE_PRESETS, "tomorrow", "next-week", "next-month", "next-year"]);
const ordinalOf = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / DAY;

function periodOf(expr: string, now: Date, timeZone: string): DayRange | null {
  const v = expr.trim().toLowerCase().replace(/_/g, "-");
  if (PRESETS.has(v)) {
    const w = relativeDateWindow(v.replace(/-/g, "_"), timeZone, undefined, now);
    return w ? { start: w.start, end: w.end } : null;
  }
  const rel = /^([-+])(\d{1,5})([dwmy])$/.exec(v);
  if (rel) {
    const today = relativeDateWindow("today", timeZone, undefined, now)?.start;
    if (today === undefined) return null;
    const n = Number(rel[2]);
    let span: number;
    if (rel[3] === "d" || rel[3] === "w") span = n * (rel[3] === "w" ? 7 : 1);
    else {
      const date = new Date(today * DAY);
      if (rel[3] === "m") date.setUTCMonth(date.getUTCMonth() + (rel[1] === "-" ? -n : n));
      else date.setUTCFullYear(date.getUTCFullYear() + (rel[1] === "-" ? -n : n));
      span = Math.abs(date.getTime() / DAY - today);
    }
    // The last N (including today) or the next N (from today).
    return rel[1] === "-" ? { start: today - span + 1, end: today + 1 } : { start: today, end: today + span };
  }
  const abs = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(v);
  if (abs) {
    const y = Number(abs[1]);
    if (!abs[2]) return { start: ordinalOf(y, 1, 1), end: ordinalOf(y + 1, 1, 1) };
    const m = Number(abs[2]);
    if (m < 1 || m > 12) return null;
    if (!abs[3]) return { start: ordinalOf(y, m, 1), end: ordinalOf(y, m + 1, 1) };
    const d = Number(abs[3]);
    const start = ordinalOf(y, m, d);
    if (new Date(start * DAY).getUTCDate() !== d) return null;
    return { start, end: start + 1 };
  }
  return null;
}
// The days (ordinals: days since 1970-01-01, the end excluded) a date
// expression covers in a time zone at `now`; null when it is none.
export function dateRange(expr: string, now: Date, timeZone = "UTC"): DayRange | null {
  const v = expr.trim();
  const cmp = /^(>=|<=|>|<)(.+)$/.exec(v);
  if (cmp) {
    const r = periodOf(cmp[2], now, timeZone);
    if (!r) return null;
    if (cmp[1] === ">") return { start: r.end, end: Infinity };
    if (cmp[1] === ">=") return { start: r.start, end: Infinity };
    if (cmp[1] === "<") return { start: -Infinity, end: r.start };
    return { start: -Infinity, end: r.end };
  }
  const between = /^(.+?)\.\.(.+)$/.exec(v);
  if (between) {
    const a = periodOf(between[1], now, timeZone),
      b = periodOf(between[2], now, timeZone);
    return a && b ? { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) } : null;
  }
  return periodOf(v, now, timeZone);
}
// Whether a stored time ("2026-03-01 10:00:00" in UTC, or ISO) or a date
// falls into a range, as a day in the time zone.
export function inDateRange(value: string | null | undefined, range: DayRange, timeZone = "UTC"): boolean {
  if (!value) return false;
  const day = relativeCellDay(value, timeZone);
  return Number.isFinite(day) && day >= range.start && day < range.end;
}
// Whether a value uses the relative forms (for date properties, which
// keep their own comparison of written dates otherwise).
export const isRelativeDate = (value: string) => /[a-z]/i.test(value) || /(^|[<>=.]|\.\.)[-+]\d/.test(value);

// The builder's view of a date value.
export type DateParts =
  | { mode: "last"; n: number; unit: "d" | "w" | "m" | "y" }
  | { mode: "preset"; preset: (typeof DATE_PRESETS)[number] }
  | { mode: "on" | "before" | "after"; date: string }
  | { mode: "between"; from: string; to: string }
  | { mode: "custom"; value: string };
export function splitDate(value: string): DateParts {
  const v = value.trim();
  const last = /^-(\d{1,5})([dwmy])$/.exec(v);
  if (last && isOneOf(["d", "w", "m", "y"], last[2])) return { mode: "last", n: Number(last[1]), unit: last[2] };
  if (isOneOf(DATE_PRESETS, v)) return { mode: "preset", preset: v };
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (day.test(v)) return { mode: "on", date: v };
  if (v.startsWith("<") && day.test(v.slice(1))) return { mode: "before", date: v.slice(1) };
  if (v.startsWith(">") && day.test(v.slice(1))) return { mode: "after", date: v.slice(1) };
  const between = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(v);
  if (between) return { mode: "between", from: between[1], to: between[2] };
  return { mode: "custom", value: v };
}
export function joinDate(parts: DateParts): string {
  switch (parts.mode) {
    case "last":
      return `-${Math.max(1, Math.floor(parts.n) || 1)}${parts.unit}`;
    case "preset":
      return parts.preset;
    case "on":
      return parts.date;
    case "before":
      return parts.date ? `<${parts.date}` : "";
    case "after":
      return parts.date ? `>${parts.date}` : "";
    case "between":
      return parts.from && parts.to ? `${parts.from}..${parts.to}` : "";
    default:
      return parts.value;
  }
}

// The builder's view of a property value: an operator and an operand.
export type PropOp = "is" | "contains" | "gt" | "lt" | "gte" | "lte" | "between" | "set" | "empty";
type PropParts = { op: PropOp; value: string; to?: string };
const comparisons = { ">=": "gte", "<=": "lte", ">": "gt", "<": "lt" } satisfies Record<string, PropOp>;
export function splitPropValue(value: string, quoted = false): PropParts {
  if (!quoted && (value === "*" || value === "")) return { op: "set", value: "" };
  if ((!quoted && value === "-") || (quoted && value === "")) return { op: "empty", value: "" };
  const range = /^(.+?)\.\.(.+)$/.exec(value);
  if (range) return { op: "between", value: range[1], to: range[2] };
  const cmp = /^(>=|<=|>|<)(.+)$/.exec(value);
  if (cmp) {
    const op = queryLookup(comparisons, cmp[1]);
    if (op) return { op, value: cmp[2] };
  }
  return { op: "is", value };
}
export function joinPropValue(op: PropOp, value: string, to = ""): Pick<Cond, "value" | "quoted"> {
  switch (op) {
    case "set":
      return { value: "*" };
    case "empty":
      return { value: "-" };
    case "gt":
      return { value: `>${value}` };
    case "lt":
      return { value: `<${value}` };
    case "gte":
      return { value: `>=${value}` };
    case "lte":
      return { value: `<=${value}` };
    case "between":
      return { value: `${value}..${to}` };
    default:
      // A value that reads as an operator is meant literally.
      return value === "*" || value === "-" ? { value, quoted: true } : { value };
  }
}
