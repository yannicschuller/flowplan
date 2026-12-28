// A presentation as the editor holds it, and the changes to it. Everybody
// applies the same changes in the server's order (lib/office-live.ts), so
// everybody ends with the same deck: a change names fields of one element or
// slide, and the last one to write a field wins.

import type { Transition } from "./transition";

// ---- What a deck is made of ----

// Sizes and places are in pixels of a slide drawn 1920 wide (or 1080 high);
// font sizes in points.
export type RunStyle = { f?: string; s?: number; b?: boolean; i?: boolean; u?: boolean; x?: boolean; c?: string; hl?: string; base?: number; cap?: "all" | "small"; sp?: number };
// What is not set comes from the paragraph's level. `raw` is the run's own
// a:rPr: what the editor does not know (language, links, effects) stays. `lc`
// is the colour a link has when none is set.
export type Run = RunStyle & { t: string; raw?: string; fld?: string; href?: string; lc?: string };
export type Align = "l" | "ctr" | "r" | "just";
export type ParaStyle = { al?: Align; bu?: "none" | "char" | "num"; ch?: string; nt?: string; ml?: number; ind?: number; sb?: number; sa?: number; lh?: number };
export type Para = ParaStyle & { runs: Run[]; lvl?: number; raw?: string; end?: string };
export type Level = RunStyle & ParaStyle;
export type Line = { c: string; w: number; d?: string } | null;
export type Path = { d: string; w: number; h: number; rule?: "evenodd"; stroke?: string };
type Common = {
  id: string;
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  fh?: boolean;
  fv?: boolean;
  name?: string;
  // Where its XML is in the file that was opened: "<slide part>#<index>".
  src?: string;
};
export type TextProps = { paras?: Para[]; levels?: Level[]; anchor?: "t" | "ctr" | "b"; ins?: [number, number, number, number]; nowrap?: boolean; scale?: number; lnred?: number; vert?: string };
export type ShapeEl = Common &
  TextProps & { kind: "shape"; prst: string; adj?: Record<string, number>; path?: Path; fill: string; line: Line; shadow?: string; box?: boolean; ph?: { type: string; idx?: string } };
export type ImageEl = Common & { kind: "image"; src2: string; crop?: { l: number; r: number; t: number; b: number }; radius?: number; alt?: string; line?: Line; video?: boolean };
export type LineEl = Common & { kind: "line"; prst: string; line: Line; head?: string; tail?: string };
export type Cell = { paras: Para[]; fill?: string; c?: string; bd?: (Line | undefined)[]; an?: "t" | "ctr" | "b"; cs?: number; rs?: number; cov?: boolean; src?: string };
export type TableLook = { head: { fill: string; c: string }; fill: string; alt: string; c: string; grid: string; b?: boolean };
export type TableEl = Common & { kind: "table"; cols: number[]; rows: { h: number; cells: Cell[] }[]; hdr?: boolean; band?: boolean; look: TableLook; level: Level };
export type GroupEl = Common & { kind: "group"; kids: El[]; gx: number; gy: number; gw: number; gh: number; fixed?: boolean };
// Drawn by the library from its own description (charts).
export type NativeEl = Common & { kind: "native"; native: unknown };
// Kept in the file, not drawn; `what` names it for the placeholder.
export type OtherEl = Common & { kind: "other"; what: "smartart" | "chart" | "object" | "hidden" };
export type El = ShapeEl | ImageEl | LineEl | TableEl | GroupEl | NativeEl | OtherEl;

export type Slide = { id: string; src?: string; from?: string; layout: string; bg?: string; plain?: boolean; hidden?: boolean; tr?: Transition; notes: string; els: El[] };
// `colours`: background, text, second background, second text, six accents.
export type DeckTheme = { colours: string[]; font: string; heading: string; table: TableLook };
export type Layout = { theme: DeckTheme; id: string; name: string; type: string; bg: string; back: El[]; places: ShapeEl[] };
export type Deck = { w: number; h: number; title: string; slides: Slide[]; layouts: Layout[] };

// ---- Changes ----

export type Fields = Record<string, unknown>;
export type Op =
  | { o: "slide+"; slide: Slide; after: string | null }
  | { o: "slide-"; id: string }
  | { o: "slide>"; id: string; after: string | null }
  | { o: "slide="; id: string; set: Fields }
  | { o: "el+"; on: string; el: El }
  | { o: "el-"; on: string; id: string }
  // `b`: the last update its author had when they began it. `w`: a text was
  // written, "" for the element's own, "row,column" for a table's cell.
  | { o: "el="; on: string; id: string; set: Fields; b?: number; w?: string };

export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const patched = <T extends object>(thing: T, set: Fields): T => {
  const next = { ...thing, ...set } as Record<string, unknown>;
  // null takes a field away (JSON has no undefined).
  for (const key of Object.keys(set)) if (set[key] === null && !KEEPS_NULL.has(key)) delete next[key];
  return next as T;
};
const KEEPS_NULL = new Set(["line"]);
const inserted = (slides: Slide[], slide: Slide, after: string | null) => {
  const i = after === null ? 0 : slides.findIndex((s) => s.id === after) + 1 || slides.length;
  return [...slides.slice(0, i), slide, ...slides.slice(i)];
};
// The deck after a change; the same object where nothing changed. A change
// to something that is gone does nothing, and the last slide stays.
export function apply(deck: Deck, op: Op): Deck {
  const slides = deck.slides;
  if (op.o === "slide+") return slides.some((s) => s.id === op.slide.id) ? deck : { ...deck, slides: inserted(slides, op.slide, op.after) };
  const id = "on" in op ? op.on : op.id;
  const slide = slides.find((s) => s.id === id);
  if (!slide) return deck;
  if (op.o === "slide-") return slides.length < 2 ? deck : { ...deck, slides: slides.filter((s) => s !== slide) };
  if (op.o === "slide>") return op.after === op.id ? deck : { ...deck, slides: inserted(slides.filter((s) => s !== slide), slide, op.after) };
  let next: Slide;
  if (op.o === "slide=") next = patched(slide, op.set);
  else if (op.o === "el+") {
    if (slide.els.some((e) => e.id === op.el.id)) return deck;
    next = { ...slide, els: [...slide.els, op.el] };
  } else {
    if (!slide.els.some((e) => e.id === op.id)) return deck;
    next = { ...slide, els: op.o === "el-" ? slide.els.filter((e) => e.id !== op.id) : slide.els.map((e) => (e.id === op.id ? patched(e, op.set) : e)) };
  }
  return { ...deck, slides: slides.map((s) => (s === slide ? next : s)) };
}
export const applyAll = (deck: Deck, ops: Op[]) => ops.reduce(apply, deck);
// From the back to the front; the same for everybody when two are level.
export const stacked = (els: El[]) => [...els].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));

// ---- Undo: only the own changes ----

// How a change is taken back, seen from the deck it was made on.
type Step = { op: Op; before: Fields | null; back: Op | null };
function step(deck: Deck, op: Op): Step {
  const find = (id: string) => deck.slides.find((s) => s.id === id);
  const old = (thing: object | undefined, set: Fields): Fields | null => thing ? Object.fromEntries(Object.keys(set).map((k) => [k, (thing as Fields)[k] ?? null])) : null;
  if (op.o === "slide+") return { op, before: null, back: { o: "slide-", id: op.slide.id } };
  if (op.o === "el+") return { op, before: null, back: { o: "el-", on: op.on, id: op.el.id } };
  if (op.o === "el-") {
    const el = find(op.on)?.els.find((e) => e.id === op.id);
    return { op, before: null, back: el ? { o: "el+", on: op.on, el } : null };
  }
  if (op.o === "slide-" || op.o === "slide>") {
    const i = deck.slides.findIndex((s) => s.id === op.id),
      after = i > 0 ? deck.slides[i - 1].id : null;
    if (i < 0) return { op, before: null, back: null };
    return { op, before: null, back: op.o === "slide-" ? { o: "slide+", slide: deck.slides[i], after } : { o: "slide>", id: op.id, after } };
  }
  const target = op.o === "slide=" ? find(op.id) : find(op.on)?.els.find((e) => e.id === op.id);
  const before = old(target, op.set);
  const back: Op = op.o === "slide=" ? { o: "slide=", id: op.id, set: before! } : { o: "el=", on: op.on, id: op.id, set: before! };
  return { op, before, back: before && back };
}
// The fields that still have the value the change gave them: what somebody
// else has written since stays.
function stillMine(deck: Deck, op: Op, wrote: Op): Op | null {
  if ((op.o !== "el=" && op.o !== "slide=") || (wrote.o !== "el=" && wrote.o !== "slide=")) return op;
  const target = op.o === "slide=" ? deck.slides.find((s) => s.id === op.id) : deck.slides.find((s) => s.id === op.on)?.els.find((e) => e.id === op.id);
  if (!target) return null;
  const set = Object.fromEntries(Object.entries(op.set).filter(([k]) => same((target as Fields)[k] ?? null, wrote.set[k] ?? null)));
  return Object.keys(set).length ? { ...op, set } : null;
}

// ---- One person's view of the deck ----

type Entry = { steps: Step[]; key?: string; at: number; slide?: string };
// `shared` is what everybody has; the own changes that are still on their
// way are applied on top, again after every change of somebody else.
export class DeckStore {
  shared: Deck;
  view: Deck;
  private waiting: Op[][] = [];
  private undone: Entry[] = [];
  private done: Entry[] = [];
  private listeners = new Set<() => void>();
  constructor(deck: Deck, private send: (ops: Op[]) => void) {
    this.shared = this.view = deck;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.view;
  private show(view: Deck) {
    if (view === this.view) return;
    this.view = view;
    for (const listener of this.listeners) listener();
  }
  // An own change. Changes with the same `key` shortly after one another
  // (typing, nudging with the arrow keys) are taken back together.
  commit(ops: Op[], key?: string, slide?: string) {
    const steps: Step[] = [];
    let view = this.view;
    const real = ops.filter((op) => {
      const next = apply(view, op);
      if (next === view) return false;
      steps.push(step(view, op));
      view = next;
      return true;
    });
    if (!real.length) return;
    const last = this.done.at(-1);
    if (key && last?.key === key && Date.now() - last.at < 1500 && !this.undone.length) {
      last.steps.push(...steps);
      last.at = Date.now();
    } else this.done = [...this.done.slice(-199), { steps, key, at: Date.now(), slide }];
    this.undone = [];
    this.out(real, view);
  }
  private out(ops: Op[], view: Deck) {
    this.waiting.push(ops);
    this.send(ops);
    this.show(view);
  }
  // The next update in the server's order; the own ones come back too.
  receive(ops: Op[], mine: boolean) {
    if (mine) this.waiting.shift();
    this.shared = applyAll(this.shared, ops);
    this.show(mine && !this.waiting.length ? this.shared : this.waiting.reduce(applyAll, this.shared));
  }
  get canUndo() {
    return this.done.length > 0;
  }
  get canRedo() {
    return this.undone.length > 0;
  }
  // Returns the slide it happened on.
  undo() {
    return this.turn(this.done, this.undone);
  }
  redo() {
    return this.turn(this.undone, this.done);
  }
  private turn(from: Entry[], to: Entry[]): string | undefined {
    for (let entry; (entry = from.pop()); ) {
      const steps: Step[] = [],
        ops: Op[] = [];
      let view = this.view;
      for (const { op, back } of [...entry.steps].reverse()) {
        const mine = back && stillMine(view, back, op);
        if (!mine) continue;
        const next = apply(view, mine);
        if (next === view) continue;
        steps.push(step(view, mine));
        ops.push(mine);
        view = next;
      }
      // Nothing of it is left: the change before it.
      if (!ops.length) continue;
      to.push({ steps, at: 0, slide: entry.slide });
      this.out(ops, view);
      return entry.slide;
    }
    return undefined;
  }
}

// This person's texts as everybody has them, to notice when somebody who had
// not seen one wrote over it: the last one to write a text wins.
export class OwnTexts {
  private own = new Map<string, { q: number; on: string; id: string; cell: string; text: string }>();
  // An update in the server's order; returns the own texts that went.
  receive(ops: Op[], mine: boolean, seq: number): string[] {
    const lost: string[] = [];
    for (const op of ops) {
      if (op.o !== "el=") continue;
      for (const [key, was] of this.own) {
        const now = was.on === op.on && was.id === op.id ? textAt(op.set, was.cell) : undefined;
        if (now === undefined || now === was.text) continue;
        this.own.delete(key);
        if (!mine && op.b !== undefined && op.b < was.q) lost.push(was.text);
      }
      const text = mine && op.w !== undefined && textAt(op.set, op.w);
      if (text) this.own.set(`${op.on}:${op.id}:${op.w}`, { q: seq, on: op.on, id: op.id, cell: op.w!, text });
    }
    return lost;
  }
}
function textAt(set: Fields, cell: string): string | undefined {
  if (!cell) return "paras" in set ? textIn((set.paras as Para[] | null) ?? undefined) : undefined;
  const [r, c] = cell.split(",").map(Number);
  return "rows" in set ? textIn((set.rows as TableEl["rows"])[r]?.cells[c]?.paras) : undefined;
}

export const newId = () => crypto.randomUUID?.().slice(0, 13) ?? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
// Copies with ids of their own; the place in the opened file stays known.
export const copyEl = (el: El): El => ({ ...el, id: newId(), ...(el.kind === "group" ? { kids: el.kids.map(copyEl) } : {}) }) as El;
export const copySlide = (slide: Slide): Slide => ({ ...slide, id: newId(), src: undefined, from: slide.src ?? slide.from, els: slide.els.map(copyEl) });

export const paraText = (p: Para) => p.runs.map((r) => r.t).join("");
export const textIn = (paras: Para[] | undefined) => (paras ?? []).map(paraText).join("\n").replace(/\v/g, "\n");
export const isEmptyText = (paras: Para[] | undefined) => !paras?.some((p) => p.runs.some((r) => r.t));
export function slideText(slide: Slide): string {
  const of = (el: El): string => (el.kind === "shape" ? textIn(el.paras) : el.kind === "table" ? el.rows.map((r) => r.cells.map((c) => textIn(c.paras)).join(" ")).join("\n") : el.kind === "group" ? el.kids.map(of).join("\n") : "");
  return stacked(slide.els).map(of).filter((t) => t.trim()).join("\n");
}
