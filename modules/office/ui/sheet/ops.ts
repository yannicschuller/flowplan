// What people do to a spreadsheet, as small records everybody applies in the
// server's order (modules/office/office-live.ts), and how one of them moves when
// somebody else's inserted, deleted or renamed something first. No library
// here: pure functions (tests/office-sheet.test.ts).
//
// Sheets go by an id of their own (`s`), never by position. Rows and columns
// count from 1; an area is [first row, first column, last row, last column].
import { shiftedChart } from "./charts";
import type { Op } from "./op";
import { fitList, shiftedRule } from "./own";
import { moved, movedArea, movedSpan, rows, shiftFormula, structural, type Area, type Shift, type Structural } from "./refs";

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
