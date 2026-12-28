// One person's workbook among others who change it, too. The server orders
// all changes (lib/office-live.ts); each says what its author knew (`b`, the
// last one they had) and is fitted to those that came first – by everybody
// in the same way, so all end with the same workbook. What a person did
// themselves shows at once: it is taken back and put on top again when
// somebody else's change arrives before their own has its place.
import { Book, Broken, type BookInfo, type Engine, type Undo } from "./book";
import type { ChartOp } from "./charts";
import { spareList } from "./own";
import { cross, isShift, movedArea, movedSpan, spare, structural, touched, type Area, type Op, type Structural } from "./ops";

// `e`: what the author knew when they began to type it, if that was less.
type Message = { v: 1; w: string; b: number; e?: number; o: Op[] };
type Past = { q: number; w: string; ops: Structural[] };
// What a joining person needs besides the workbook itself: rows and columns
// that moved lately, and for everybody writing what they do not know yet.
export type Order = { past: Past[]; behind: Record<string, Past[]> };
export type SessionInfo = BookInfo & { order: Order };
// Further back than this nobody's change is fitted any more.
const PAST = 300;

type Pending = { o: Op[] };
type Step = Undo & { after: ({ ops: Structural[] } | { area: { s: string; a: Area; sorted?: boolean } } | { rule: { s: string; id: string } } | { list: { s: string; a: Area } } | { chart: { s: string; id: string; at: boolean; spec: boolean } })[]; shape: Structural[]; at: { s: string; a: Area } | null };
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
export const decodeMessage = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data)) as Message;

export class Session {
  live: Book;
  private base: { bytes: Uint8Array; info: BookInfo; since: { ops: Op[]; bad?: boolean }[] };
  // Without the own changes on their way; made when it is needed.
  private sure: Book | null = null;
  private pending: Pending[] = [];
  private order: Order;
  private undos: Step[] = [];
  private redos: Step[] = [];
  private steps = 0;
  // What this person typed into cells, where it is now, and its place in the
  // order: to notice when somebody who had not seen it wrote over it.
  private typed: { q: number; s: string; r: number; c: number; t: string }[] = [];

  constructor(
    private engine: Engine,
    bytes: Uint8Array,
    info: SessionInfo,
    private language: string,
    // Up to where the workbook is.
    public seq: number,
    readonly me: string,
    private send: (data: Uint8Array) => void,
  ) {
    const { order, ...book } = info;
    this.order = structuredClone(order);
    this.live = Book.open(engine, bytes, book, language);
    this.base = { bytes: bytes.slice(), info: structuredClone(book), since: [] };
  }

  // ---- Own changes ----

  // Together one step to undo. `began`: up to where the workbook was when
  // the person began to type it.
  change(ops: Op[], began?: number) {
    const undo = this.make(ops, began);
    if (undo) this.undos.push(undo);
    if (this.undos.length > 100) this.undos.shift();
    this.redos = [];
  }
  private make(ops: Op[], began = this.seq): Step | null {
    if (!ops.length) return null;
    let undo: Undo | null;
    try {
      undo = this.live.perform(ops);
    } catch (error) {
      // Not sent, so nobody else runs into it.
      if (error instanceof Broken) this.rebuild();
      throw error;
    }
    this.steps++;
    this.pending.push({ o: ops });
    this.send(encode({ v: 1, w: this.me, b: this.seq, ...(began < this.seq ? { e: began } : {}), o: ops } satisfies Message));
    return undo && { ...undo, after: [], shape: undo.parts.flatMap((part) => (typeof part === "function" ? [] : part.filter(structural))), at: ops.map(touched).find(Boolean) ?? null };
  }
  get canUndo() {
    return this.undos.length > 0;
  }
  get canRedo() {
    return this.redos.length > 0;
  }
  // Where it happened, to show it.
  undo() {
    return this.back(this.undos, this.redos);
  }
  redo() {
    return this.back(this.redos, this.undos);
  }
  private back(from: Step[], to: Step[]) {
    for (let step; (step = from.pop()); ) {
      // Rows somebody else has filled by now stay.
      const ops = this.resolve(step).filter((op) => !((op.k === "dr" || op.k === "dc") && !this.live.blank(op)));
      if (!ops.length) continue;
      const other = this.make(ops);
      if (other) to.push(other);
      const chart = ops.find((op) => op.k === "chart");
      return ops.map(touched).find(Boolean) ?? step.at ?? (chart ? { s: chart.s, a: null } : null);
    }
    return null;
  }
  private resolve(step: Step): Op[] {
    let ops = step.parts.flatMap((part) => (typeof part === "function" ? part() : part));
    for (const later of step.after) {
      if ("ops" in later) ops = cross(ops, later.ops, this.live.name).ops;
      else if ("rule" in later) ops = ops.filter((op) => op.k !== "rule" || op.s !== later.rule.s || op.id !== later.rule.id);
      else if ("list" in later) ops = ops.flatMap((op) => (op.k === "list" && op.s === later.list.s ? spareList(op, later.list.a) : op));
      else if ("chart" in later) ops = ops.flatMap((op) => (op.k === "chart" && op.s === later.chart.s && op.id === later.chart.id ? spareChart(op, later.chart) : op));
      else ops = ops.flatMap((op) => spare(op, later.area) ?? []);
    }
    return ops;
  }
  // Somebody else's change under the own steps: they give way.
  private yield(ops: Op[], steps: Step[]) {
    let moves = ops.filter(structural);
    const areas = ops.flatMap((op) => {
      const at = touched(op);
      return at ? [{ ...at, sorted: op.k === "sort" }] : [];
    });
    // A rule, a list or a chart somebody else has changed since stays as they made it.
    for (const op of ops) {
      const later = op.k === "rule" ? { rule: { s: op.s, id: op.id } } : op.k === "list" ? { list: { s: op.s, a: op.a } } : op.k === "chart" ? { chart: { s: op.s, id: op.id, at: !!(op.at || op.gone), spec: !!(op.spec || op.gone) } } : null;
      if (later) for (const step of steps) step.after.push(later);
    }
    for (let i = steps.length - 1; i >= 0 && (moves.length || areas.length); i--) {
      const step = steps[i];
      if (moves.length) {
        step.after.push({ ops: moves });
        moves = cross(step.shape, moves, this.live.name).theirs;
      }
      for (const area of areas) step.after.push({ area: { ...area } });
      for (const by of step.shape)
        if (by.k !== "name")
          for (const area of areas) {
            const a = area.s === by.s ? movedArea(area.a, by) : area.a;
            if (a) area.a = a;
          }
    }
  }

  // ---- Everybody's, in the server's order ----

  receive(seq: number, mine: boolean, data: Uint8Array) {
    const message = decodeMessage(data);
    const ops = this.place(seq, message);
    this.seq = seq;
    const lost = this.overwritten(ops, mine ? seq : null, message.e ?? message.b);
    this.base.since.push({ ops });
    const own = mine ? this.pending.shift() : undefined;
    let again = false;
    if (this.sure) again = !this.into(this.sure, ops);
    if (own) {
      if (JSON.stringify(own.o) !== JSON.stringify(ops)) again = true;
    } else {
      const moves = ops.filter(structural);
      if (this.pending.length) {
        again = true;
        let left = moves;
        for (const p of this.pending) {
          const both = cross(p.o, left, this.name);
          p.o = both.ops;
          left = both.theirs;
        }
        this.yield([...ops.filter((op) => !structural(op)), ...left], this.undos);
        this.yield([...ops.filter((op) => !structural(op)), ...left], this.redos);
      } else {
        this.yield(ops, this.undos);
        this.yield(ops, this.redos);
        if (!this.into(this.live, ops)) again = true;
        else follow(this.live, ops);
      }
    }
    if (again) this.rebuild(own ? [] : ops);
    else if (!this.pending.length && this.base.since.length > PAST) this.settle();
    return { ops, author: message.w, lost };
  }
  // The typed texts these changes took the place of, by somebody who did not
  // have them (they knew the order up to `known`). `own`: this person's.
  private overwritten(ops: Op[], own: number | null, known: number): string[] {
    const lost: string[] = [];
    for (const op of ops) {
      if (isShift(op)) {
        this.typed = this.typed.flatMap((cell) => {
          const at = cell.s === op.s ? movedArea([cell.r, cell.c, cell.r, cell.c], op) : [cell.r, cell.c];
          return at ? [{ ...cell, r: at[0], c: at[1] }] : [];
        });
        continue;
      }
      if (!writes(op)) continue;
      const { s, a } = touched(op)!;
      this.typed = this.typed.filter((cell) => {
        if (cell.s !== s || cell.r < a[0] || cell.c < a[1] || cell.r > a[2] || cell.c > a[3]) return true;
        if (op.k === "cells" && op.t[cell.r - a[0]][cell.c - a[1]] === null) return true;
        if (own === null && known < cell.q && !(op.k === "in" && op.t === cell.t)) lost.push(cell.t);
        return false;
      });
      if (own !== null && op.k === "in" && op.t) this.typed = [...this.typed.slice(-199), { q: own, s, r: op.r, c: op.c, t: op.t }];
    }
    return lost;
  }
  private name = (s: string) => (this.sure ?? this.live).name(s);
  private into(book: Book, ops: Op[]): boolean {
    try {
      book.apply(ops);
      return true;
    } catch (error) {
      if (!(error instanceof Broken)) throw error;
      if (book === this.sure) this.sure = null;
      return false;
    }
  }
  // What a change is where it stands in the order.
  private place(seq: number, { w, b, o }: Message): Op[] {
    const { past, behind } = this.order;
    const list = (behind[w] ?? past.filter((p) => p.w !== w).map((p) => ({ ...p }))).filter((p) => p.q > b);
    let ops = o;
    for (const p of list) {
      const both = cross(ops, p.ops, this.name);
      ops = both.ops;
      p.ops = both.theirs;
    }
    behind[w] = list;
    const moves = ops.filter(structural);
    if (moves.length) {
      const entry = { q: seq, w, ops: moves };
      past.push(entry);
      if (past.length > PAST) past.shift();
      for (const other of Object.keys(behind)) {
        if (other === w) continue;
        behind[other].push({ ...entry });
        if (behind[other].length > PAST) delete behind[other];
      }
    }
    return ops;
  }
  // The confirmed workbook, and the own changes on top of it.
  private rebuild(theirs: Op[] = []): void {
    this.sure ??= this.replay();
    const old = this.live,
      sheet = old.info.ids[safely(() => old.model.getSelectedSheet(), 0)],
      view = safely(() => old.model.getSelectedView(), null);
    this.live = this.sure.clone();
    for (const p of this.pending) {
      try {
        this.live.apply(p.o);
      } catch (error) {
        if (!(error instanceof Broken)) throw error;
        // It breaks for everybody and is left out by everybody.
        p.o = [];
        return this.rebuild();
      }
    }
    if (view) show(this.live, sheet, [view.row, view.column], view.range, [view.top_row, view.left_column]);
    follow(this.live, theirs);
    if (old !== this.live) safely(() => old.free(), undefined);
  }
  private replay(): Book {
    for (;;) {
      const book = Book.open(this.engine, this.base.bytes, this.base.info, this.language);
      const bad = this.base.since.find((step) => {
        if (step.bad) return false;
        try {
          book.apply(step.ops);
          return false;
        } catch (error) {
          if (!(error instanceof Broken)) throw error;
          return true;
        }
      });
      if (!bad) return book;
      bad.bad = true;
    }
  }
  // Everything has its place: from here on, without the way there.
  private settle(): Uint8Array {
    const bytes = this.live.model.toBytes();
    this.base = { bytes, info: structuredClone(this.live.info), since: [] };
    if (this.sure) safely(() => this.sure!.free(), undefined);
    this.sure = null;
    return bytes;
  }
  // The workbook up to `seq`; what is still on its way is not in it.
  capture(): { bytes: Uint8Array; info: SessionInfo } {
    if (this.pending.length) {
      const sure = (this.sure ??= this.replay());
      return { bytes: sure.model.toBytes(), info: structuredClone({ ...sure.info, order: this.order }) };
    }
    const bytes = this.settle();
    // The engine keeps a history of its own nobody uses.
    if (this.steps > 200) {
      this.steps = 0;
      this.rebuildFrom(bytes);
    }
    return { bytes, info: structuredClone({ ...this.live.info, order: this.order }) };
  }
  private rebuildFrom(bytes: Uint8Array) {
    const old = this.live,
      view = old.model.getSelectedView();
    this.live = Book.open(this.engine, bytes, old.info, this.language);
    show(this.live, old.info.ids[view.sheet], [view.row, view.column], view.range, [view.top_row, view.left_column]);
    old.free();
  }
  // The workbook as this person sees it, for a file of their own: with what
  // is still on its way. Never the room's state.
  now(): { bytes: Uint8Array; info: SessionInfo } {
    return { bytes: this.live.model.toBytes(), info: structuredClone({ ...this.live.info, order: this.order }) };
  }
  // As it looks now, the own changes on their way included.
  copy() {
    return this.live.clone();
  }
  free() {
    safely(() => this.live.free(), undefined);
    if (this.sure) safely(() => this.sure!.free(), undefined);
  }
}

// Changes of what is in the cells, not of how they look.
const writes = (op: Op) => ["in", "array", "cells", "paste", "fill"].includes(op.k) || (op.k === "clear" && op.what !== "formatting");

// Of a chart only what nobody else has changed since goes back.
function spareChart(op: ChartOp, later: { at: boolean; spec: boolean }): ChartOp[] {
  const { at, spec, ...rest } = op,
    left = { ...(at && !later.at ? { at } : {}), ...(spec && !later.spec ? { spec } : {}) };
  return op.gone || !Object.keys(left).length ? [] : [{ ...rest, ...left }];
}

const safely = <T>(what: () => T, otherwise: T): T => {
  try {
    return what();
  } catch {
    return otherwise;
  }
};
export function show(book: Book, s: string, cell: [number, number], range: Area, top?: [number, number]) {
  safely(() => {
    if (book.index(s) >= 0) book.open(s);
    book.model.setSelectedCell(...cell);
    book.model.setSelectedRange(...range);
    if (top) book.model.setTopLeftVisibleCell(...top);
  }, undefined);
}
// The selection stays with its cells when others insert or delete rows.
function follow(book: Book, ops: Op[]) {
  for (const op of ops) {
    if (op.k !== "ir" && op.k !== "ic" && op.k !== "dr" && op.k !== "dc") continue;
    const view = book.model.getSelectedView();
    if (book.info.ids[view.sheet] !== op.s) continue;
    const row = op.k === "ir" || op.k === "dr";
    const one = (n: number, by = op) => movedSpan(n, n, by)?.[0] ?? by.at;
    const [r1, c1, r2, c2] = view.range;
    const normal: Area = [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)];
    const range = movedArea(normal, op) ?? (row ? [op.at, normal[1], op.at, normal[3]] : [normal[0], op.at, normal[2], op.at]);
    const cell: [number, number] = row ? [one(view.row), view.column] : [view.row, one(view.column)];
    show(book, op.s, cell, range as Area, row ? [view.top_row > 1 ? one(view.top_row) : 1, view.left_column] : [view.top_row, view.left_column > 1 ? one(view.left_column) : 1]);
  }
}
