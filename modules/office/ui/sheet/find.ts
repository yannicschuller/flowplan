// Search and replace over the cells of a sheet or of all of them.
import type { Op } from "./op";
import { inBlock } from "./refs";
import { unmarked, type SheetView } from "./view";

export type Search = { query: string; exact: boolean; whole: boolean; formulas: boolean; everywhere: boolean };
export type Hit = { s: string; r: number; c: number };
export const MOST = 100_000;

const matcher = ({ query, exact, whole }: Search) => {
  const fold = (text: string) => (exact ? text : text.toLocaleLowerCase()),
    wanted = fold(query);
  return (text: string) => (whole ? fold(text) === wanted : fold(text).includes(wanted));
};
// What is written in a cell without the sign that makes it a text.
const plain = (text: string) => (text.startsWith("'") ? text.slice(1) : text);

// Row by row, sheet by sheet. A cell has it in what it shows or in what was
// typed; formulas only when they are asked for.
export function search(view: SheetView, what: Search): Hit[] {
  if (!what.query) return [];
  const fits = matcher(what),
    m = view.live,
    hits: Hit[] = [];
  view.book.sheets().forEach((sheet, i) => {
    if (sheet.hidden || (sheet.id !== view.sheet && !what.everywhere)) return;
    for (let r = 1; r <= view.book.size(sheet.id)[0]; r++)
      for (const c of [...m.getColumnsWithData(i, r)].sort((a, b) => a - b)) {
        const typed = m.getCellContent(i, r, c);
        if (!typed) continue;
        if ((typed.startsWith("=") ? what.formulas && fits(unmarked(typed)) : fits(plain(typed))) || fits(m.getFormattedCellValue(i, r, c))) hits.push({ s: sheet.id, r, c });
        if (hits.length >= MOST) return;
      }
  });
  return hits;
}
// Which one comes after the chosen cell, or before it.
export function nextHit(view: SheetView, hits: Hit[], back: boolean): number {
  const { s, r, c } = view.selection(),
    ids = view.book.info.ids,
    at = ids.indexOf(s);
  const order = (hit: Hit) => (ids.indexOf(hit.s) - at) * 1e12 + (hit.r - r) * 1e5 + (hit.c - c);
  if (!back) {
    const next = hits.findIndex((hit) => order(hit) > 0);
    return next < 0 ? 0 : next;
  }
  const before = hits.findLastIndex((hit) => order(hit) < 0);
  return before < 0 ? hits.length - 1 : before;
}
// What the cell has to say then; null: it cannot be replaced there (the
// result of a formula, a sign that comes from the number format).
export function replaced(view: SheetView, { s, r, c }: Hit, what: Search, by: string): string | null {
  const i = view.book.index(s),
    m = view.live,
    typed = m.getCellContent(i, r, c),
    formula = typed.startsWith("=");
  if (formula && !what.formulas) return null;
  const quote = typed.startsWith("'") ? "'" : "",
    text = formula ? unmarked(typed) : plain(typed);
  if (!matcher(what)(text)) return null;
  // A part of a filled range has no content of its own.
  const array = m.getCellArrayStructure(i, r, c);
  if (inBlock(array) && !("DynamicAnchor" in array)) return null;
  // A time that is not shown would be lost.
  if (!formula && m.getCellType(i, r, c) === 1 && !text.includes(":") && !/^-?[\d.,\s]+$/.test(text) && !Number.isInteger(Number(view.book.exact(i, r, c).replace(",", ".")))) return null;
  if (what.whole) return quote + by;
  const wanted = what.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return quote + text.replace(new RegExp(wanted, what.exact ? "gu" : "giu"), () => by);
}
type Replaced = { done: number; kept: number };
// All of them as one step; how many, and how many had to stay.
export function replaceAll(view: SheetView, hits: Hit[], what: Search, by: string): Replaced {
  const lines = new Map<string, { s: string; c: number; cells: [number, string][] }>();
  let done = 0;
  for (const hit of hits) {
    const text = replaced(view, hit, what, by);
    if (text === null) continue;
    done++;
    const key = `${hit.s}:${hit.c}`;
    if (!lines.has(key)) lines.set(key, { s: hit.s, c: hit.c, cells: [] });
    lines.get(key)!.cells.push([hit.r, text]);
  }
  const ops: Op[] = [];
  const few = done <= 100;
  for (const { s, c, cells } of lines.values()) {
    // Neighbors together; very many: a whole stretch of the column.
    let run: [number, string][] = [];
    const put = () => {
      if (!run.length) return;
      const from = run[0][0],
        t: (string | null)[][] = Array.from({ length: run[run.length - 1][0] - from + 1 }, () => [null]);
      for (const [r, text] of run) t[r - from][0] = text;
      ops.push({ k: "cells", s, r: from, c, t, y: t.map(() => [-1]), styles: [], l: view.language });
      run = [];
    };
    for (const cell of cells) {
      if (few && run.length && cell[0] !== run[run.length - 1][0] + 1) put();
      run.push(cell);
    }
    put();
  }
  view.run(ops);
  return { done, kept: hits.length - done };
}
