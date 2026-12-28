// One person's workbook among others who change it, too. The server orders
// all changes (modules/office/office-live.ts); each says what its author knew (`b`, the
// last one they had) and is fitted to those that came first – by everybody
// in the same way, so all end with the same workbook. What a person did
// themselves shows at once: it is taken back and put on top again when
// somebody else's change arrives before their own has its place.
import { z } from "zod";
import { Book, Broken, isLate, type BookInfo, type Engine, type Undo } from "./book";
import type { ChartOp, Op } from "./op";
import { spareList } from "./own";
import { cross, spare, touched } from "./ops";
import { movedArea, movedSpan, structural, type Area, type Structural } from "./refs";

type Message = { v: 1; w: string; b: number; o: Op[] };
type Past = { q: number; w: string; ops: Structural[] };
// What a joining person needs besides the workbook itself: rows and columns
// that moved lately, and for everybody writing what they do not know yet.
export type Order = { past: Past[]; behind: Record<string, Past[]> };
export type SessionInfo = BookInfo & { order: Order };
type Captured = { bytes: Uint8Array; info: SessionInfo };
// Further back than this nobody's change is fitted any more.
const PAST = 300;

type Pending = { o: Op[] };
type Step = Undo & { after: ({ ops: Structural[] } | { area: { s: string; a: Area; sorted?: boolean } } | { rule: { s: string; id: string } } | { list: { s: string; a: Area } } | { chart: { s: string; id: string; at: boolean; spec: boolean } })[]; moves: Structural[]; at: { s: string; a: Area } | null };
const envelope = z.object({ v: z.literal(1), w: z.string(), b: z.number(), o: z.array(z.object({ k: z.string(), s: z.string() })) });
const sent = z.custom<Message>((value) => envelope.safeParse(value).success);
const encode = (value: Message) => new TextEncoder().encode(JSON.stringify(value));
export const decodeMessage = (data: Uint8Array) => sent.parse(JSON.parse(new TextDecoder().decode(data)));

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

  // Together one step to undo.
  change(ops: Op[]) {
    const undo = this.make(ops);
    if (undo) this.undos.push(undo);
    if (this.undos.length > 100) this.undos.shift();
    this.redos = [];
  }
  private make(ops: Op[]): Step | null {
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
    this.send(encode({ v: 1, w: this.me, b: this.seq, o: ops }));
    return undo && { ...undo, after: [], moves: undo.parts.flatMap((part) => (isLate(part) ? [] : part.filter(structural))), at: ops.map(touched).find(Boolean) ?? null };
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
    let ops = step.parts.flatMap((part) => (isLate(part) ? part() : part));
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
        moves = cross(step.moves, moves, this.live.name).theirs;
      }
      for (const area of areas) step.after.push({ area: { ...area } });
      for (const by of step.moves)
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
    return { ops, author: message.w };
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
  capture(): Captured {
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
  now(): Captured {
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

// Of a chart only what nobody else has changed since goes back.
function spareChart(op: ChartOp, later: { at: boolean; spec: boolean }): ChartOp[] {
  const { at, spec, ...rest } = op,
    left: Pick<ChartOp, "at" | "spec"> = {};
  if (at && !later.at) left.at = at;
  if (spec && !later.spec) left.spec = spec;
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
    const range: Area = movedArea(normal, op) ?? (row ? [op.at, normal[1], op.at, normal[3]] : [normal[0], op.at, normal[2], op.at]);
    const cell: [number, number] = row ? [one(view.row), view.column] : [view.row, one(view.column)];
    show(book, op.s, cell, range, row ? [view.top_row > 1 ? one(view.top_row) : 1, view.left_column] : [view.top_row, view.left_column > 1 ? one(view.left_column) : 1]);
  }
}
