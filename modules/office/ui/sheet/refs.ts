// Where cells are, and what a formula says of them: how a place and the
// references of a formula move when rows or columns come or go or a sheet
// gets another name. No library here: pure functions (tests/office-sheet.test.ts).
//
// Rows and columns count from 1; an area is
// [first row, first column, last row, last column].

import type { CellArrayStructure } from "@ironcalc/wasm";

export type Area = [number, number, number, number];
// A cell that belongs to a block one formula fills.
export const inBlock = (array: CellArrayStructure): array is Exclude<CellArrayStructure, "SingleCell"> => typeof array !== "string";
// Rows and columns that came or went: what other changes have to give way to.
export type Shift = { k: "ir" | "ic" | "dr" | "dc"; s: string; at: number; n: number; name: string };
export type Rename = { k: "name"; s: string; from: string; to: string };
export const LAST_ROW = 1048576;
export const LAST_COLUMN = 16384;
export const isShift = (op: { k: string }): op is Shift => op.k === "ir" || op.k === "ic" || op.k === "dr" || op.k === "dc";
// What later changes made before it arrived have to be fitted to.
export type Structural = Shift | Rename;
export const structural = (op: { k: string }): op is Structural => isShift(op) || op.k === "name";
export const rows = (k: Shift["k"]) => k === "ir" || k === "dr";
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
  /"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.$:\]\\!'])((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(?:(\$?[A-Z]{1,3})(\$?\d{1,7})(?::(\$?[A-Z]{1,3})(\$?\d{1,7}))?|(\$?[A-Z]{1,3}):(\$?[A-Z]{1,3})|(\$?\d{1,7}):(\$?\d{1,7}))(?![\p{L}\p{N}_.(![])|'(?:[^']|'')*'|\[[^\]]*\]/giu;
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
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const number = (part: string) => +part.replace("$", "");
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
const NOWHERE = new Map([
  ["de", "#BEZUG!"],
  ["es", "#¡REF!"],
  ["it", "#RIF!"],
]);
export const nowhere = (text: string, language: string) => (text.startsWith("=") && text.includes("#REF!") ? text.replace(/("(?:[^"]|"")*")|(?:(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?#REF!/gu, (_, string) => string ?? NOWHERE.get(language) ?? "#REF!") : text);
const beyond = (n: number, last: number) => n < 1 || n > last;
// The same formula some rows down and columns to the right: a shared one.
// `near`: only what it says of its own sheet moves.
export function relativeFormula(text: string, dr: number, dc: number, near = false): string {
  if (!dr && !dc) return text;
  const go = ([c, r]: [string, string]): [string, string] | null => {
    const nc = c === "" || c.startsWith("$") ? null : columnNumber(c) + dc,
      nr = r === "" || r.startsWith("$") ? null : +r + dr;
    if ((nc !== null && beyond(nc, LAST_COLUMN)) || (nr !== null && beyond(nr, LAST_ROW))) return null;
    return [nc === null ? c : columnName(nc), nr === null ? r : String(nr)];
  };
  return references(text, (f) => {
    if (near && f.sheet) return f;
    const from = go(f.from),
      to = f.to && go(f.to);
    return from && (to || !f.to) ? { ...f, from, to } : null;
  });
}
