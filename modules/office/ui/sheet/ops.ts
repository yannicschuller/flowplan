// What people do to a spreadsheet, as small records everybody applies in the
// server's order (modules/office/office-live.ts), and how one of them moves when
// somebody else's inserted, deleted or renamed something first. No library
// here: pure functions (tests/office-sheet.test.ts).
//
// Sheets go by an id of their own (`s`), never by position. Rows and columns
// count from 1; an area is [first row, first column, last row, last column].
import type { BorderArea, CellStyle } from "@ironcalc/wasm";
import { shiftedChart, type ChartOp } from "./charts";
import { fitList, shiftedRule, type ListBody, type RuleBody } from "./own";

export type Area = [number, number, number, number];
export type ClipCell = { text: string; style: CellStyle; is_spill?: boolean };
// Rows and columns that came or went: what other changes have to give way to.
export type Shift = { k: "ir" | "ic" | "dr" | "dc"; s: string; at: number; n: number; name: string };
export type Rename = { k: "name"; s: string; from: string; to: string };
export type Op =
  // Typed as in the language `l` ("de", "en" …): 1,5 and =SUMME(A1;B1).
  | { k: "in"; s: string; r: number; c: number; t: string; l: string }
  | { k: "array"; s: string; a: Area; t: string; l: string }
  // Cells as they are to be: content (null: stays) and style (index, -1: stays).
  | { k: "cells"; s: string; r: number; c: number; t: (string | null)[][]; y: number[][]; styles: CellStyle[]; l: string }
  // Rows of an area in another order: which of them (from 0) comes first ….
  | { k: "sort"; s: string; a: Area; order: number[] }
  | { k: "clear"; s: string; a: Area; what: "contents" | "formatting" | "all" }
  | { k: "style"; s: string; a: Area; p: string; v: string }
  | { k: "border"; s: string; a: Area; b: BorderArea }
  | { k: "brush"; s: string; a: Area; m: CellStyle[][] }
  | { k: "paste"; s: string; a: Area; from: string; fa: Area; cells: [number, [number, ClipCell][]][]; cut: boolean; l: string }
  | { k: "fill"; s: string; a: Area; to: number; by: "rows" | "columns" }
  | { k: "width" | "height"; s: string; from: number; to: number; px: number }
  | { k: "hide"; s: string; by: "rows" | "columns"; from: number; to: number; on: boolean }
  | { k: "merge"; s: string; a: Area; how: "cells" | "center" | "across" | "down" }
  | { k: "unmerge"; s: string; a: Area }
  | { k: "freeze"; s: string; by: "rows" | "columns"; n: number }
  | { k: "grid"; s: string; on: boolean }
  | { k: "link"; s: string; r: number; c: number; link: unknown }
  | { k: "add"; s: string; name: string }
  | { k: "copy"; s: string; of: string }
  | { k: "drop"; s: string }
  | { k: "colour"; s: string; v: string }
  // A conditional format by its name (own.ts): made or changed, or gone.
  // `at`: its place among the sheet's; without it stays, or comes first.
  | { k: "rule"; s: string; id: string; rule: RuleBody | null; at?: number }
  // What cells are chosen from (own.ts); null: anything goes.
  | { k: "list"; s: string; a: Area; list: ListBody | null }
  // A chart by its name (charts.ts): made with its place and what it shows,
  // later only what changed of the two.
  | ChartOp
  | { k: "show"; s: string; on: boolean }
  | { k: "move"; s: string; to: number }
  | Rename
  | Shift;

export const LAST_ROW = 1048576;
export const LAST_COLUMN = 16384;
export const isShift = (op: Op): op is Shift => op.k === "ir" || op.k === "ic" || op.k === "dr" || op.k === "dc";
// What later changes made before it arrived have to be fitted to.
export type Structural = Shift | Rename;
export const structural = (op: Op): op is Structural => isShift(op) || op.k === "name";

// ---- Places ----

const rows = (k: Shift["k"]) => k === "ir" || k === "dr";
// Where a row or column is afterwards; null: it went.
export function moved(at: number, by: Shift): number | null {
  if (at < by.at) return at;
  if (by.k === "ir" || by.k === "ic") return at + by.n;
  return at < by.at + by.n ? null : at - by.n;
}
// A stretch of them: grows and shrinks with what happens inside it.
export function movedSpan(from: number, to: number, by: Shift): [number, number] | null {
  const last = rows(by.k) ? LAST_ROW : LAST_COLUMN;
  if (from === 1 && to === last) return [from, to];
  if (by.k === "ir" || by.k === "ic") {
    const [a, b] = [from >= by.at ? from + by.n : from, to >= by.at ? to + by.n : to];
    return a > last ? null : [a, Math.min(b, last)];
  }
  const end = by.at + by.n;
  const a = from < by.at ? from : from < end ? by.at : from - by.n;
  const b = to < by.at ? to : to < end ? by.at - 1 : to - by.n;
  return b < a ? null : [a, b];
}
export function movedArea(a: Area, by: Shift): Area | null {
  const span = rows(by.k) ? movedSpan(a[0], a[2], by) : movedSpan(a[1], a[3], by);
  if (!span) return null;
  return rows(by.k) ? [span[0], a[1], span[1], a[3]] : [a[0], span[0], a[2], span[1]];
}

// ---- Formulas ----

export const columnName = (n: number): string => (n > 26 ? columnName(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));
export const columnNumber = (name: string) => [...name.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const cellName = (r: number, c: number) => columnName(c) + r;
export const areaName = ([a, b, c, d]: Area) => (a === c && b === d ? cellName(a, b) : `${cellName(a, b)}:${cellName(c, d)}`);
export function areaOf(name: string): Area | null {
  const cell = "\\$?([A-Za-z]{1,3})\\$?(\\d{1,7})";
  const m = new RegExp(`^${cell}(?::${cell})?$`).exec(name.trim());
  if (!m) {
    const c = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})$/.exec(name.trim()),
      r = /^\$?(\d{1,7}):\$?(\d{1,7})$/.exec(name.trim());
    if (c) return bounded([1, columnNumber(c[1]), LAST_ROW, columnNumber(c[2])]);
    return r ? bounded([+r[1], 1, +r[2], LAST_COLUMN]) : null;
  }
  return bounded([+m[2], columnNumber(m[1]), +(m[4] ?? m[2]), columnNumber(m[3] ?? m[1])]);
}
const bounded = ([a, b, c, d]: Area): Area | null => {
  const area: Area = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return area[0] >= 1 && area[1] >= 1 && area[2] <= LAST_ROW && area[3] <= LAST_COLUMN ? area : null;
};

// Strings and quoted names are stepped over; a reference may name its sheet.
const REFERENCE =
  /"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.$:\]\\!'])((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(?:(\$?[A-Z]{1,3})(\$?\d{1,7})(?::(\$?[A-Z]{1,3})(\$?\d{1,7}))?|(\$?[A-Z]{1,3}):(\$?[A-Z]{1,3})|(\$?\d{1,7}):(\$?\d{1,7}))(?![\p{L}\p{N}_.(!\[])|'(?:[^']|'')*'|\[[^\]]*\]/giu;
type Found = { sheet: string | null; from: [string, string]; to: [string, string] | null };
// Hands every reference to `change`: [column, row] with their $ signs, "" for
// a whole column's rows or a whole row's columns. null: it points nowhere now.
function references(text: string, change: (found: Found) => Found | null): string {
  return text.replace(REFERENCE, (all, sheet?: string, c1?: string, r1?: string, c2?: string, r2?: string, cc1?: string, cc2?: string, rr1?: string, rr2?: string) => {
    if (!c1 && !cc1 && !rr1) return all;
    const found: Found = {
      sheet: sheet ?? null,
      from: c1 ? [c1, r1!] : cc1 ? [cc1, ""] : ["", rr1!],
      to: c1 ? (c2 ? [c2, r2!] : null) : cc1 ? [cc2!, ""] : ["", rr2!],
    };
    const next = change(found);
    if (!next) return "#REF!";
    return `${next.sheet ?? ""}${next.from.join("")}${next.to ? `:${next.to.join("")}` : ""}`;
  });
}
const plain = (sheet: string) => {
  const name = sheet.slice(0, -1);
  return name.startsWith("'") ? name.slice(1, -1).replace(/''/g, "'") : name;
};
export const quoted = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^([A-Z]{1,3}\d+|R\d*C?\d*|C\d*)$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const number = (part: string) => +part.replace("$", "");
const dollar = (part: string) => (part.startsWith("$") ? "$" : "");

// A formula (or a chart's, a rule's reference) on the sheet `own` after
// somebody inserted or deleted there or elsewhere.
export function shiftFormula(text: string, own: string, by: Structural): string {
  if (by.k === "name") {
    return references(text, (f) => (f.sheet && same(plain(f.sheet), by.from) ? { ...f, sheet: `${quoted(by.to)}!` } : f));
  }
  const row = rows(by.k);
  return references(text, (f) => {
    if (!same(f.sheet ? plain(f.sheet) : own, by.name)) return f;
    const i = row ? 1 : 0;
    if (f.from[i] === "") return f;
    const read = (part: string) => (row ? number(part) : columnNumber(part.replace("$", "")));
    const write = (part: string, n: number) => dollar(part) + (row ? n : columnName(n));
    const a = read(f.from[i]),
      b = f.to ? read(f.to[i]) : a;
    const span = movedSpan(Math.min(a, b), Math.max(a, b), by);
    if (!span) return null;
    const [from, to] = a <= b ? span : [span[1], span[0]];
    const put = (cell: [string, string], n: number): [string, string] => (row ? [cell[0], write(cell[1], n)] : [write(cell[0], n), cell[1]]);
    return { ...f, from: put(f.from, from), to: f.to && put(f.to, to) };
  });
}
// What a formula says of the sheet `from` said of other cells instead: `go`
// gives how far and which sheet, null: nowhere, undefined: it stays.
export function retargeted(text: string, from: string, go: (a: Area) => { name: string; dr: number; dc: number } | null | undefined): string {
  return references(text, (f) => {
    if (!f.sheet || !same(plain(f.sheet), from)) return f;
    const a = areaOf(`${f.from.join("")}${f.to ? `:${f.to.join("")}` : ""}`),
      to = a ? go(a) : undefined;
    if (to === undefined) return f;
    if (!to) return null;
    const put = ([c, r]: [string, string]): [string, string] => [c && dollar(c) + columnName(columnNumber(c.replace("$", "")) + to.dc), r && dollar(r) + (number(r) + to.dr)];
    return { sheet: `${quoted(to.name)}!`, from: put(f.from), to: f.to && put(f.to) };
  });
}
// Whether a range in it loses its first or last row or column, but not all.
export function edged(text: string, own: string, by: Shift): boolean {
  const i = rows(by.k) ? 1 : 0,
    gone = (part: string) => part !== "" && ((n) => n >= by.at && n < by.at + by.n)(i ? number(part) : columnNumber(part.replace("$", "")));
  let found = false;
  references(text, (f) => {
    if (f.to && same(f.sheet ? plain(f.sheet) : own, by.name) && gone(f.from[i]) !== gone(f.to[i])) found = true;
    return f;
  });
  return found;
}
// "=SUM(Team!#REF!)" as the engine takes it in a language.
const NOWHERE: Record<string, string> = { de: "#BEZUG!", es: "#¡REF!", it: "#RIF!" };
export const nowhere = (text: string, language: string) => (text.startsWith("=") && text.includes("#REF!") ? text.replace(/("(?:[^"]|"")*")|(?:(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?#REF!/gu, (_, string) => string ?? NOWHERE[language] ?? "#REF!") : text);
// The same formula some rows down and columns to the right: a shared one.
// `near`: only what it says of its own sheet moves.
export function relativeFormula(text: string, dr: number, dc: number, near = false): string {
  if (!dr && !dc) return text;
  const go = ([c, r]: [string, string]): [string, string] | null => {
    const nc = c === "" || c.startsWith("$") ? c : columnNumber(c) + dc,
      nr = r === "" || r.startsWith("$") ? r : +r + dr;
    if ((typeof nc === "number" && (nc < 1 || nc > LAST_COLUMN)) || (typeof nr === "number" && (nr < 1 || nr > LAST_ROW))) return null;
    return [typeof nc === "number" ? columnName(nc) : nc, String(nr)];
  };
  return references(text, (f) => {
    if (near && f.sheet) return f;
    const from = go(f.from),
      to = f.to && go(f.to);
    return from && (to || !f.to) ? { ...f, from, to } : null;
  });
}

// ---- Fitting one change to another ----

const fitText = (t: string, own: string, by: Structural) => (t.startsWith("=") ? shiftFormula(t, own, by) : t);
// `op` was made without knowing `by`, which counts first: what it has to be
// now. null: what it was about is gone. `names`: how a sheet is called.
export function fit(op: Op, by: Structural, names: (s: string) => string): Op | null {
  const own = names(op.s);
  if (op.k === "rule") {
    const rule = op.rule && shiftedRule(op.rule, own, by, op.s === by.s);
    return op.rule && !rule ? null : { ...op, rule };
  }
  if (op.k === "list") return fitList(op, own, by);
  if (op.k === "chart") return shiftedChart(op, own, by, op.s === by.s);
  if (by.k === "name") {
    if (op.k === "in" || op.k === "array") return { ...op, t: fitText(op.t, own, by) };
    if (op.k === "cells") return { ...op, t: op.t.map((line) => line.map((t) => t && fitText(t, own, by))) };
    return op;
  }
  if (op.k === "in" || op.k === "array" || op.k === "cells" || op.k === "paste") op = fitTexts(op, own, by);
  if (op.k === "paste" && op.from === by.s && op.cut) {
    const fa = movedArea(op.fa, by);
    if (!fa || fa[2] - fa[0] !== op.fa[2] - op.fa[0] || fa[3] - fa[1] !== op.fa[3] - op.fa[1]) op = { ...op, cut: false };
    else {
      const [dr, dc] = [fa[0] - op.fa[0], fa[1] - op.fa[1]];
      op = { ...op, fa, cells: op.cells.map(([r, line]) => [r + dr, line.map(([c, cell]) => [c + dc, cell])]) };
    }
  }
  if (op.s !== by.s) return op;
  const row = rows(by.k);
  switch (op.k) {
    case "in":
    case "link": {
      const at = moved(row ? op.r : op.c, by);
      return at === null ? null : row ? { ...op, r: at } : { ...op, c: at };
    }
    case "cells":
      return fitCells(op, by);
    case "clear":
    case "style":
    case "border":
    case "merge":
    case "unmerge":
    case "array":
    case "paste": {
      const a = movedArea(op.a, by);
      return a && { ...op, a };
    }
    case "sort": {
      const a = movedArea(op.a, by);
      return a && { ...op, a, order: row ? fitOrder(op, by) : op.order };
    }
    case "brush": {
      const a = movedArea(op.a, by);
      return a && a[2] - a[0] === op.a[2] - op.a[0] && a[3] - a[1] === op.a[3] - op.a[1] ? { ...op, a } : null;
    }
    case "fill": {
      const a = movedArea(op.a, by),
        to = row === (op.by === "rows") ? moved(op.to, by) : op.to;
      return a && to !== null && a[2] - a[0] === op.a[2] - op.a[0] && a[3] - a[1] === op.a[3] - op.a[1] ? { ...op, a, to } : null;
    }
    case "width":
    case "height":
    case "hide": {
      if (row !== (op.k === "height" || (op.k === "hide" && op.by === "rows"))) return op;
      const span = movedSpan(op.from, op.to, by);
      return span && { ...op, from: span[0], to: span[1] };
    }
    case "freeze": {
      if (row !== (op.by === "rows") || !op.n) return op;
      const span = movedSpan(1, op.n, by);
      return { ...op, n: span ? span[1] : 0 };
    }
    case "ir":
    case "ic":
      if (rows(op.k) !== row) return op;
      if (by.k === "ir" || by.k === "ic") return op.at >= by.at ? { ...op, at: op.at + by.n } : op;
      return op.at <= by.at ? op : { ...op, at: Math.max(by.at, op.at - by.n) };
    case "dr":
    case "dc": {
      if (rows(op.k) !== row) return op;
      const span = movedSpan(op.at, op.at + op.n - 1, by);
      return span && { ...op, at: span[0], n: span[1] - span[0] + 1 };
    }
    default:
      return op;
  }
}
// Rows that came in between stay where they are, deleted ones are left out.
function fitOrder({ a, order }: Extract<Op, { k: "sort" }>, by: Shift): number[] {
  const at = by.at - a[0];
  if (by.k === "ir") {
    if (at <= 0 || at >= order.length) return order;
    const moved = order.map((n) => (n >= at ? n + by.n : n));
    return [...moved.slice(0, at), ...Array.from({ length: by.n }, (_, n) => at + n), ...moved.slice(at)];
  }
  return order.flatMap((n) => (n < at ? n : n < at + by.n ? [] : n - by.n)).map((n) => (at < 0 ? n - at : n));
}
type Texts = Extract<Op, { k: "in" | "array" | "cells" | "paste" }>;
function fitTexts(op: Texts, own: string, by: Structural): Texts {
  if (op.k === "cells") return { ...op, t: op.t.map((line) => line.map((t) => t && fitText(t, own, by))) };
  if (op.k === "paste") return op;
  return { ...op, t: fitText(op.t, own, by) };
}
// A block of cells: a row inserted inside it leaves a gap, a deleted one goes.
function fitCells(op: Extract<Op, { k: "cells" }>, by: Shift): Op | null {
  const row = rows(by.k),
    first = row ? op.r : op.c,
    size = row ? op.t.length : (op.t[0]?.length ?? 0);
  const line = <T>(m: T[][], gap: T): T[][] => {
    const cut = (list: T[], empty: () => T) => {
      const at = Math.max(0, by.at - first);
      if (by.k === "ir" || by.k === "ic") return by.at <= first ? list : [...list.slice(0, at), ...Array.from({ length: at < size ? by.n : 0 }, empty), ...list.slice(at)];
      return list.filter((_, i) => first + i < by.at || first + i >= by.at + by.n);
    };
    return row ? (cut(m as unknown as T[], () => (m[0] ?? []).map(() => gap) as unknown as T) as unknown as T[][]) : m.map((list) => cut(list, () => gap));
  };
  const t = line(op.t, null as string | null),
    y = line(op.y, -1);
  if (!t.length || !t[0].length) return null;
  const ahead = by.k === "ir" || by.k === "ic" ? (by.at <= first ? by.n : 0) : -Math.max(0, Math.min(first, by.at + by.n) - by.at);
  return row ? { ...op, r: op.r + ahead, t, y } : { ...op, c: op.c + ahead, t, y };
}
// The other way round: what `by` is for changes made after `op`. An insert
// into the middle of what goes splits it.
export function refit(by: Structural, op: Op, names: (s: string) => string): Structural[] {
  if (!structural(op)) return [by];
  if (by.k === "name") return [by];
  if (op.k === "name") return op.s === by.s ? [{ ...by, name: op.to }] : [by];
  if (op.s !== by.s || rows(op.k) !== rows(by.k)) return [by];
  const insert = op.k === "ir" || op.k === "ic";
  if (by.k === "ir" || by.k === "ic") {
    // Both at the same place: the one that counts first stays in front.
    if (insert) return [by.at > op.at ? { ...by, at: by.at + op.n } : by];
    return [by.at <= op.at ? by : { ...by, at: Math.max(op.at, by.at - op.n) }];
  }
  if (insert) {
    if (op.at <= by.at) return [{ ...by, at: by.at + op.n }];
    if (op.at >= by.at + by.n) return [by];
    const before = op.at - by.at;
    return [
      { ...by, at: op.at + op.n, n: by.n - before },
      { ...by, n: before },
    ];
  }
  const rest = fit(by, op, names);
  return rest ? [rest as Shift] : [];
}
// Changes of one's own past those of somebody else they did not know, each
// what it has to be after the other.
export function cross(ops: Op[], theirs: Structural[], names: (s: string) => string): { ops: Op[]; theirs: Structural[] } {
  const out: Op[] = [];
  let left = theirs;
  for (const op of ops) {
    let now = [op];
    const next: Structural[] = [];
    for (const by of left) {
      if (now.length === 1) {
        next.push(...refit(by, now[0], names));
        now = fitted(now[0], by, names);
      } else {
        const both = cross(now, [by], names);
        now = both.ops;
        next.push(...both.theirs);
      }
    }
    out.push(...now);
    left = next;
  }
  return { ops: out, theirs: left };
}
// Rows somebody inserted into those that go stay: the deletion splits.
function fitted(op: Op, by: Structural, names: (s: string) => string): Op[] {
  if ((op.k === "dr" || op.k === "dc") && by.k === (op.k === "dr" ? "ir" : "ic") && op.s === by.s && by.at > op.at && by.at < op.at + op.n) {
    const before = by.at - op.at;
    return [
      { ...op, at: by.at + by.n, n: op.n - before },
      { ...op, n: before },
    ];
  }
  const now = fit(op, by, names);
  return now ? [now] : [];
}

// ---- What a change touches ----

// The cells whose content or look it sets, to keep undoing off what others
// did meanwhile. null: no cells.
export function touched(op: Op): { s: string; a: Area } | null {
  switch (op.k) {
    case "in":
    case "link":
      return { s: op.s, a: [op.r, op.c, op.r, op.c] };
    case "cells":
      return op.t.length ? { s: op.s, a: [op.r, op.c, op.r + op.t.length - 1, op.c + op.t[0].length - 1] } : null;
    case "paste": {
      const [h, w] = [op.fa[2] - op.fa[0], op.fa[3] - op.fa[1]];
      return { s: op.s, a: [op.a[0], op.a[1], Math.max(op.a[2], op.a[0] + h), Math.max(op.a[3], op.a[1] + w)] };
    }
    case "fill":
      return { s: op.s, a: op.by === "rows" ? [Math.min(op.a[0], op.to), op.a[1], Math.max(op.a[2], op.to), op.a[3]] : [op.a[0], Math.min(op.a[1], op.to), op.a[2], Math.max(op.a[3], op.to)] };
    case "clear":
    case "style":
    case "border":
    case "brush":
    case "merge":
    case "unmerge":
    case "array":
    case "sort":
      return { s: op.s, a: op.a };
    default:
      return null;
  }
}
// Without the cells somebody else has changed since. Rows they put in another
// order cannot be put back.
export function spare(op: Op, other: { s: string; a: Area; sorted?: boolean }): Op | null {
  if (op.k === "sort" && other.sorted && op.s === other.s && op.a[0] <= other.a[2] && op.a[2] >= other.a[0] && op.a[1] <= other.a[3] && op.a[3] >= other.a[1]) return null;
  if (op.k !== "cells" || op.s !== other.s) return op;
  const [r1, c1, r2, c2] = other.a;
  const last = [op.r + op.t.length - 1, op.c + (op.t[0]?.length ?? 0) - 1];
  if (r1 > last[0] || r2 < op.r || c1 > last[1] || c2 < op.c) return op;
  const hit = (i: number, j: number) => op.r + i >= r1 && op.r + i <= r2 && op.c + j >= c1 && op.c + j <= c2;
  const t = op.t.map((line, i) => line.map((v, j) => (hit(i, j) ? null : v))),
    y = op.y.map((line, i) => line.map((v, j) => (hit(i, j) ? -1 : v)));
  return t.some((line) => line.some((v) => v !== null)) || y.some((line) => line.some((v) => v >= 0)) ? { ...op, t, y } : null;
}
