// Changing a text: paragraphs and runs by position, without a page.
import type { Level, Para, ParaStyle, Run, RunStyle } from "./model";
import { paraText } from "./model";

export type Pos = { p: number; o: number };
export type Span = { from: Pos; to: Pos };
// Changed paragraphs, and where the caret is then.
export type Edited = { paras: Para[]; at: Pos };
export const before = (a: Pos, b: Pos) => a.p < b.p || (a.p === b.p && a.o < b.o);
export const ordered = (a: Pos, b: Pos): Span => (before(b, a) ? { from: b, to: a } : { from: a, to: b });
export const whole = (paras: Para[]): Span => ({ from: { p: 0, o: 0 }, to: { p: paras.length - 1, o: paraText(paras[paras.length - 1] ?? { runs: [] }).length } });

const STYLE = ["f", "s", "b", "i", "u", "x", "c", "hl", "base", "cap", "sp"] as const;
const sameLook = (a: Run, b: Run) => a.raw === b.raw && a.fld === undefined && b.fld === undefined && a.href === b.href && STYLE.every((k) => a[k] === b[k]);
// Neighbours that look the same become one run; an empty run only stays when
// it is the paragraph's only one (it keeps the look for what is typed).
export function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const last = out.at(-1);
    if (!run.t && (out.length || runs.some((r) => r.t))) continue;
    if (last && sameLook(last, run)) out[out.length - 1] = { ...last, t: last.t + run.t };
    else out.push(run);
  }
  return out;
}
function cut(runs: Run[], o: number): [Run[], Run[]] {
  const left: Run[] = [],
    right: Run[] = [];
  let at = 0;
  for (const run of runs) {
    const end = at + run.t.length;
    if (end <= o) left.push(run);
    else if (at >= o) right.push(run);
    // A field (the slide's number) is one piece.
    else if (run.fld !== undefined) left.push(run);
    else {
      left.push({ ...run, t: run.t.slice(0, o - at) });
      right.push({ ...run, t: run.t.slice(o - at) });
    }
    at = end;
  }
  return [left, right];
}
// The look typed text takes at a place: that of the character before it.
export function runAt(paras: Para[], { p, o }: Pos): Run | undefined {
  const runs = paras[p]?.runs ?? [];
  let at = 0;
  for (const run of runs) {
    at += run.t.length;
    if (at >= o && (run.t || runs.length === 1)) return run;
  }
  return runs.at(-1);
}
const plain = (run: Run | undefined): Omit<Run, "t"> => {
  if (!run) return {};
  const { t: _t, fld: _fld, href: _href, lc: _lc, ...rest } = run;
  return rest;
};
export function remove(paras: Para[], { from, to }: Span): Edited {
  const first = paras[from.p],
    last = paras[to.p];
  if (!first || !last) return { paras, at: from };
  const [left] = cut(first.runs, from.o),
    [, right] = cut(last.runs, to.o);
  const runs = tidy([...left, ...right]);
  return { paras: [...paras.slice(0, from.p), { ...first, runs: runs.length ? runs : [{ ...plain(first.runs[0] ?? undefined), t: "" }] }, ...paras.slice(to.p + 1)], at: from };
}
export function insert(paras: Para[], at: Pos, text: string, look?: RunStyle): Edited {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const para = paras[at.p] ?? { runs: [] },
    [left, right] = cut(para.runs, at.o),
    style = { ...plain(runAt(paras, at)), ...look };
  const made = lines.map((t, i): Para => ({ ...para, runs: [...(i ? [] : left), { ...style, t }, ...(i === lines.length - 1 ? right : [])] })).map((p) => ({ ...p, runs: tidy(p.runs) }));
  return { paras: [...paras.slice(0, at.p), ...made, ...paras.slice(at.p + 1)], at: { p: at.p + lines.length - 1, o: (lines.length === 1 ? at.o : 0) + lines[lines.length - 1].length } };
}
// Enter. In an empty list item it ends the list (or goes a level up).
export function split(paras: Para[], at: Pos): Edited {
  const para = paras[at.p] ?? { runs: [] };
  if (!paraText(para) && para.lvl) return { paras: paras.map((p, i) => (i === at.p ? { ...p, lvl: p.lvl! - 1 || undefined } : p)), at };
  const [left, right] = cut(para.runs, at.o),
    look = plain(runAt(paras, at));
  const keep = (runs: Run[]) => (runs.some((r) => r.t) ? tidy(runs) : [{ ...look, t: "" }]);
  return { paras: [...paras.slice(0, at.p), { ...para, runs: keep(left) }, { ...para, runs: keep(right) }, ...paras.slice(at.p + 1)], at: { p: at.p + 1, o: 0 } };
}
export function styled(paras: Para[], { from, to }: Span, style: RunStyle): Para[] {
  const clean = (run: Run): Run => {
    const next: Run = { ...run, ...style };
    for (const key of STYLE) if (next[key] === undefined) delete next[key];
    return next;
  };
  return paras.map((para, i) => {
    if (i < from.p || i > to.p) return para;
    const a = i === from.p ? from.o : 0,
      b = i === to.p ? to.o : Infinity;
    if (!para.runs.length || !paraText(para)) return { ...para, runs: [clean(para.runs[0] ?? { t: "" })] };
    const [left, rest] = cut(para.runs, a),
      [middle, right] = cut(rest, b - a);
    return { ...para, runs: tidy([...left, ...middle.map(clean), ...right]) };
  });
}
export const setParas = (paras: Para[], { from, to }: Span, set: (p: Para) => Partial<Para>): Para[] =>
  paras.map((para, i) => {
    if (i < from.p || i > to.p) return para;
    const next: Para = { ...para, ...set(para) };
    for (const [key, value] of Object.entries(next)) if (value === undefined) Reflect.deleteProperty(next, key);
    return next;
  });
export const levelOf = (levels: Level[] | undefined, para: Para | undefined): Level => levels?.[Math.min(para?.lvl ?? 0, levels.length - 1)] ?? {};
// Bullets or numbers on or off for the paragraphs of a selection. `step` is
// the room for the sign.
export function toggleList(paras: Para[], span: Span, kind: "char" | "num", levels: Level[] | undefined, step: number): Para[] {
  const now = paras.slice(span.from.p, span.to.p + 1).every((p) => (p.bu ?? levelOf(levels, p).bu) === kind);
  return setParas(paras, span, (p) => {
    const level = levelOf(levels, p);
    if (now) return level.bu && level.bu !== "none" ? { bu: "none", ml: 0, ind: 0, ch: undefined, nt: undefined } : { bu: undefined, ml: undefined, ind: undefined, ch: undefined, nt: undefined };
    // The layout's own list, or one like it.
    if (kind === "char" && level.bu === "char") return { bu: undefined, ml: undefined, ind: undefined, ch: undefined, nt: undefined };
    const list: ParaStyle = { bu: kind, ch: kind === "char" ? "•" : undefined, nt: kind === "num" ? "arabicPeriod" : undefined };
    if (!level.bu || level.bu === "none") {
      list.ml = step * ((p.lvl ?? 0) + 1);
      list.ind = -step;
    } else if (p.bu === "none") {
      list.ml = undefined;
      list.ind = undefined;
    }
    return list;
  });
}
export const indent = (paras: Para[], span: Span, by: 1 | -1, step: number): Para[] =>
  setParas(paras, span, (p) => {
    const lvl = Math.min(4, Math.max(0, (p.lvl ?? 0) + by)),
      to: Partial<Para> = { lvl: lvl || undefined };
    if (p.ml !== undefined && p.bu && p.bu !== "none") to.ml = step * (lvl + 1);
    return to;
  });

const ROMAN = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const;
function roman(n: number): string {
  let out = "";
  for (const [value, sign] of ROMAN)
    while (n >= value) {
      out += sign;
      n -= value;
    }
  return out;
}
export function numbering(type: string, n: number): string {
  const word = /^(alphaLc|alphaUc|romanLc|romanUc)/.exec(type)?.[1];
  const sign = word === "alphaLc" || word === "alphaUc" ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)) : word ? roman(n) : String(n);
  const text = word?.endsWith("Uc") ? sign.toUpperCase() : sign;
  return type.endsWith("ParenBoth") ? `(${text})` : type.endsWith("ParenR") ? `${text})` : type.endsWith("Plain") ? text : `${text}.`;
}
// The sign before each paragraph ("" for none), counted per level.
export function bullets(paras: Para[], levels: Level[] | undefined): string[] {
  const counts: number[] = [];
  return paras.map((para) => {
    const level = levelOf(levels, para),
      kind = para.bu ?? level.bu ?? "none",
      lvl = para.lvl ?? 0;
    counts.length = Math.min(counts.length, lvl + 1);
    if (kind !== "num") counts[lvl] = 0;
    // An empty item shows none.
    if (kind === "none" || !paraText(para)) return "";
    if (kind === "char") return para.ch ?? level.ch ?? "•";
    counts[lvl] = (counts[lvl] ?? 0) + 1;
    return numbering(para.nt ?? level.nt ?? "arabicPeriod", counts[lvl]);
  });
}
