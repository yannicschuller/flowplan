// What the grid (IronCalc's component) and Flowplan's tools around it look
// at and change. The grid only ever talks to `model`: it reads the workbook
// of this moment through it – another one takes its place whenever changes
// are put in another order (session.ts) – and what it wants to change
// becomes a record for everybody.
import type { BorderArea, CellStyle, Color, Model } from "@ironcalc/wasm";
import type { Book } from "./book";
import { Session } from "./session";
import type { List, Op } from "./op";
import { areaOf, isShift, LAST_COLUMN, LAST_ROW, moved, nowhere, shiftFormula, structural, type Area, type Structural } from "./refs";
import { choices, matching } from "./lists";
import { listAt } from "./own";
import { contrast } from "@/modules/appearance/workspace-theme";

export type Selection = { s: string; r: number; c: number; a: Area };
export type Spot = { r: number; c: number };
export type Box = { left: number; top: number; width: number; height: number };
// The grid's own measures.
export const HEAD_X = 30,
  HEAD_Y = 28,
  FROZEN = 3;
// How much larger the grid writes a point.
export const POINT = 1.2;
// What the grid asks for each cell, row and column, and how many answers are kept.
type Asked = "getCellArrayStructure" | "getCellStyle" | "getCellType" | "getColumnWidth" | "getRowHeight" | "getFormattedCellValue" | "getFrozenColumnsCount" | "getFrozenRowsCount" | "getMergedCells";
type Reader<K extends Asked> = (m: Model, sheet: number, row: number, column: number) => ReturnType<Model[K]>;
type Readers = { [K in Asked]: Reader<K> };
const READERS: Readers = {
  getCellArrayStructure: (m, sheet, row, column) => m.getCellArrayStructure(sheet, row, column),
  getCellStyle: (m, sheet, row, column) => m.getCellStyle(sheet, row, column),
  getCellType: (m, sheet, row, column) => m.getCellType(sheet, row, column),
  // For these two `row` is the column or the row that is meant.
  getColumnWidth: (m, sheet, row) => m.getColumnWidth(sheet, row),
  getRowHeight: (m, sheet, row) => m.getRowHeight(sheet, row),
  getFormattedCellValue: (m, sheet, row, column) => m.getFormattedCellValue(sheet, row, column),
  getFrozenColumnsCount: (m, sheet) => m.getFrozenColumnsCount(sheet),
  getFrozenRowsCount: (m, sheet) => m.getFrozenRowsCount(sheet),
  getMergedCells: (m, sheet) => m.getMergedCells(sheet),
};
type Said = { [K in Asked]: Map<number, ReturnType<Model[K]>> };
const SAID = 20_000;
const DARK_PAPER = "#16171c";
type Box4 = { sheet: number; row: number; column: number; width: number; height: number };
const areaOfBox = (b: Box4): Area => [b.row, b.column, b.row + b.height - 1, b.column + b.width - 1];
export const count = ([a, b, c, d]: Area) => (c - a + 1) * (d - b + 1);
export const columnsOnly = (a: Area) => a[0] === 1 && a[2] === LAST_ROW;
export const rowsOnly = (a: Area) => a[1] === 1 && a[3] === LAST_COLUMN;

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
// The engine marks functions that could fill several cells: =@INDEX(…).
export const unmarked = (formula: string) => (formula.startsWith("=") && formula.includes("@") ? formula.replace(/("(?:[^"]|"")*")|@(?=[\p{L}_][\p{L}\p{N}_.]*\()/gu, (_, text) => text ?? "") : formula);

export class SheetView {
  readonly model: Model;
  dark = false;
  readOnly = false;
  // Draws the grid again without touching what somebody is typing.
  redraw: () => void = () => {};
  // Only drawing: the key that asks for it goes nowhere.
  still = false;
  size = { width: 0, height: 0 };
  // What was cut, until it is pasted or its place has moved.
  cut: { id: string; s: string; a: Area } | null = null;
  // The chart that is chosen instead of cells (charts.ts), by its name.
  chart: string | null = null;
  pick = (id: string | null) => {
    if (this.chart === id) return;
    this.chart = id;
    this.tell();
  };
  private version = 0;
  private listeners = new Set<() => void>();
  private places = new Set<() => void>();
  private told = false;
  // Rows and columns others inserted or deleted while a cell is written in.
  private since: { ids: string[]; ops: Structural[] } | null = null;
  get shifted() {
    return !!this.since?.ops.some((op) => isShift(op) && op.s === this.sheet);
  }
  private crossing = "";

  constructor(
    readonly session: Session,
    readonly language: string,
    private failed: (cause: unknown) => void,
  ) {
    this.model = this.grid();
  }

  // ---- For React ----

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  // Everything placed over the grid follows it.
  follow(listener: () => void) {
    this.places.add(listener);
    return () => {
      this.places.delete(listener);
    };
  }
  tell = () => {
    if (this.told) return;
    this.told = true;
    queueMicrotask(() => {
      this.told = false;
      this.version++;
      for (const listener of Array.from(this.listeners)) listener();
      this.place();
    });
  };
  place = () => {
    for (const listener of Array.from(this.places)) listener();
  };

  // ---- Reading ----

  get book() {
    return this.session.live;
  }
  get live() {
    return this.session.live.model;
  }
  get sheet() {
    return this.book.info.ids[this.live.getSelectedSheet()];
  }
  get index() {
    return this.live.getSelectedSheet();
  }
  selection(): Selection {
    const view = this.live.getSelectedView(),
      [r1, c1, r2, c2] = view.range;
    return { s: this.book.info.ids[view.sheet], r: view.row, c: view.column, a: [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)] };
  }
  // Only as far as there is anything.
  within([r1, c1, r2, c2]: Area, s = this.sheet): Area {
    const [rows, columns] = this.book.size(s);
    return [r1, c1, r2 === LAST_ROW ? Math.max(r1, rows) : r2, c2 === LAST_COLUMN ? Math.max(c1, columns) : c2];
  }
  look(r: number, c: number, s = this.sheet): CellStyle {
    return this.book.looks(s).getCellStyle(this.book.index(s), r, c).style;
  }
  content(r: number, c: number, s = this.sheet): string {
    return this.live.getCellContent(this.book.index(s), r, c);
  }
  // As it is typed: times as times.
  typed(r: number, c: number): string {
    const i = this.index,
      text = this.live.getCellContent(i, r, c);
    if (text && !text.startsWith("=") && this.live.getCellType(i, r, c) === 1 && /h:mm/i.test(this.live.getCellStyle(i, r, c).style.num_fmt) && !/[dy]/i.test(this.live.getCellStyle(i, r, c).style.num_fmt)) return this.live.getFormattedCellValue(i, r, c);
    return unmarked(nowhere(text, this.language));
  }

  // ---- Changing ----

  // One step to undo, for everybody.
  run(ops: Op[]) {
    if (this.readOnly || !ops.length) return;
    try {
      this.session.change(ops);
    } catch (error) {
      this.failed(error);
    }
    this.redraw();
    this.tell();
  }
  undo = () => this.back("undo");
  redo = () => this.back("redo");
  private back(way: "undo" | "redo") {
    if (this.readOnly) return;
    try {
      const at = this.session[way]();
      if (at && this.book.index(at.s) >= 0) {
        const a = at.a;
        this.go(at.s, !a || a[2] === LAST_ROW || a[3] === LAST_COLUMN || count(a) > 5000 ? null : a);
      }
    } catch (error) {
      this.failed(error);
    }
    this.redraw();
    this.tell();
  }
  receive(seq: number, mine: boolean, data: Uint8Array) {
    const ids = this.book.info.ids.slice();
    const { ops, author } = this.session.receive(seq, mine, data);
    const moves = ops.filter(structural);
    if (moves.some((op) => isShift(op) && op.s === this.cut?.s)) this.cut = null;
    if (!mine) {
      if (this.writing()) (this.since ??= { ids, ops: [] }).ops.push(...moves);
      else this.since = null;
    }
    this.redraw();
    this.tell();
    return author;
  }
  // Set by the component: something was typed that is not in the cell's list,
  // and what opens that list.
  offered: (list: List) => void = () => {};
  openList: () => boolean = () => false;
  // The arrow beside a cell with a list, as long as it is there.
  opensList(open: () => void): () => void {
    this.openList = () => {
      open();
      return true;
    };
    return () => {
      this.openList = () => false;
    };
  }
  // What the component says at each of its renderings.
  adopt({ readOnly, offered }: Pick<SheetView, "readOnly" | "offered">) {
    this.readOnly = readOnly;
    this.offered = offered;
  }
  // Set by the component: whether somebody writes in a cell just now.
  writing: () => boolean = () => false;
  // Set by the component: takes over what is being written in a cell, now.
  settle: () => void = () => {};
  writes(writing: () => boolean, settle: () => void): () => void {
    this.writing = writing;
    this.settle = settle;
    return () => {
      this.writing = () => false;
      this.settle = () => {};
    };
  }
  // The component's way to draw the grid again, on a light or a dark page,
  // until it goes.
  draws(dark: boolean, redraw: () => void): () => void {
    this.dark = dark;
    this.redraw = redraw;
    return () => {
      this.redraw = () => {};
    };
  }
  // What the grid does in it is only drawing.
  quietly(act: () => void) {
    this.still = true;
    act();
    this.still = false;
  }
  // What the grid writes in.
  writtenIn(font: string) {
    this.font = font;
  }
  measured(width: number, height: number) {
    this.size = { width, height };
  }
  uncut() {
    this.cut = null;
  }

  // ---- Going somewhere ----

  go(s: string, a: Area | null) {
    if (this.book.index(s) < 0) return;
    if (this.sheet !== s) {
      this.live.setSelectedSheet(this.book.index(s));
      this.chart = null;
    }
    if (a) {
      this.chart = null;
      this.live.setSelectedCell(a[0], a[1]);
      this.live.setSelectedRange(...a);
      this.reveal(a[0], a[1]);
    }
    this.redraw();
    this.tell();
  }
  // "B12", "Team!A1:C3", a name; false: there is no such place.
  goTo(text: string): boolean {
    const parts = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?(.*)$/.exec(text.trim()),
      sheet = parts?.[1] ?? parts?.[2],
      cell = parts?.[3];
    const of = (name: string | undefined) => (name ? this.book.sheets().find((one) => one.name.toLowerCase() === name.replace(/''/g, "'").toLowerCase())?.id : this.sheet);
    let s = of(sheet),
      a = cell ? areaOf(cell) : null;
    if (!a) {
      const name = this.live.getDefinedNameList().find((n) => n.name.toLowerCase() === text.trim().toLowerCase());
      const m = name && /^=?(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(name.formula);
      if (!m) return false;
      s = of(m[1] ?? m[2]);
      a = areaOf(m[3]);
    }
    if (!s || !a) return false;
    this.go(s, a);
    return true;
  }
  reveal(r: number, c: number) {
    const i = this.index,
      view = this.live.getSelectedView(),
      [fr, fc] = [this.live.getFrozenRowsCount(i), this.live.getFrozenColumnsCount(i)];
    let [top, left] = [Math.max(view.top_row, fr + 1), Math.max(view.left_column, fc + 1)];
    const box = this.box([r, c, r, c]);
    const right = box ? box.left + Math.min(box.width, 120) : 0,
      bottom = box ? box.top + box.height : 0;
    if (r > fr && (r < top || !box || bottom > this.size.height)) top = Math.max(fr + 1, r - 5);
    if (c > fc && (c < left || !box || right > this.size.width)) left = Math.max(fc + 1, c - 2);
    this.live.setTopLeftVisibleCell(top, left);
  }

  // ---- Where cells are on the screen ----

  private offsets(rows: boolean) {
    const m = this.live,
      i = this.index,
      view = m.getSelectedView();
    const frozen = rows ? m.getFrozenRowsCount(i) : m.getFrozenColumnsCount(i),
      first = Math.max(frozen + 1, rows ? view.top_row : view.left_column),
      room = rows ? this.size.height : this.size.width;
    const size = (n: number) => (rows ? m.getRowHeight(i, n) : m.getColumnWidth(i, n));
    return { frozen, first, room, size, head: rows ? HEAD_Y : HEAD_X, last: rows ? LAST_ROW : LAST_COLUMN };
  }
  // From where to where a stretch of rows or columns shows; null: not at all.
  private stretch(rows: boolean, from: number, to: number): [number, number] | null {
    const { frozen, first, room, size, head, last } = this.offsets(rows);
    let at = head,
      start: number | null = null,
      end = 0;
    const step = (n: number) => {
      const px = size(n);
      if (n >= from && n <= to) {
        start ??= at;
        end = at + px;
      }
      at += px;
    };
    for (let n = 1; n <= frozen; n++) step(n);
    if (frozen) at += FROZEN;
    for (let n = first; n <= last && at < room && n <= to; n++) step(n);
    return start === null ? null : [start, Math.min(end, room + 4)];
  }
  box(a: Area): Box | null {
    const x = this.stretch(false, a[1], a[3]),
      y = x && this.stretch(true, a[0], a[2]);
    return x && y && { left: x[0], top: y[0], width: x[1] - x[0], height: y[1] - y[0] };
  }
  // 0: on the headers.
  cellAt(x: number, y: number): Spot {
    const find = (rows: boolean, px: number) => {
      const { frozen, first, size, head, last } = this.offsets(rows);
      if (px < head) return 0;
      let at = head;
      for (let n = 1; n <= frozen; n++) if (px < (at += size(n))) return n;
      if (frozen) at += FROZEN;
      for (let n = first; n < last; n++) if (px < (at += size(n))) return n;
      return last;
    };
    return { r: find(true, y), c: find(false, x) };
  }
  // The line of a cell, with room for its text.
  heightFor(r: number, change?: { sz?: number; wrap?: boolean; a: Area }): number {
    const i = this.index,
      m = this.live,
      bare = this.book.looks(this.sheet);
    let px = 25;
    for (const c of m.getColumnsWithData(i, r)) {
      const style = bare.getCellStyle(i, r, c).style,
        inside = change && c >= change.a[1] && c <= change.a[3] && r >= change.a[0] && r <= change.a[2];
      const sz = (inside ? change.sz : undefined) ?? style.font.sz,
        wrap = (inside ? change.wrap : undefined) ?? style.alignment?.wrap_text ?? false;
      const text = m.getFormattedCellValue(i, r, c);
      if (!text && !inside) continue;
      const lines = wrap && m.getCellType(i, r, c) === 2 ? wrapped(text, m.getColumnWidth(i, c) - 8, `${style.font.b ? "bold " : ""}${sz * POINT}px ${this.font}`) : 1;
      px = Math.max(px, Math.ceil(lines * sz * POINT * 1.5 + 4));
    }
    return px;
  }
  font = "sans-serif";
  // As wide as the longest text of a column.
  widthFor(c: number): number {
    const i = this.index,
      m = this.live,
      bare = this.book.looks(this.sheet);
    let px = 0;
    const rows = m.getRowsWithData(i, c);
    const merged = m.getMergedCells(i);
    for (const r of rows.length > 5000 ? rows.slice(0, 5000) : rows) {
      const text = m.getFormattedCellValue(i, r, c);
      if (!text || merged.some((a) => a.row === r && a.column === c && a.width > 1)) continue;
      const { font } = bare.getCellStyle(i, r, c).style;
      for (const line of text.split("\n")) px = Math.max(px, measure(line, `${font.b ? "bold " : ""}${font.sz * POINT}px ${this.font}`));
    }
    return px ? Math.min(600, Math.max(30, Math.ceil(px + 14))) : 90;
  }

  // ---- What the grid gets ----

  // The grid asks for every cell it shows at each of its drawings, although
  // mostly only the selection has moved: what the engine said holds until
  // something changes.
  private said: Said = {
    getCellArrayStructure: new Map(),
    getCellStyle: new Map(),
    getCellType: new Map(),
    getColumnWidth: new Map(),
    getRowHeight: new Map(),
    getFormattedCellValue: new Map(),
    getFrozenColumnsCount: new Map(),
    getFrozenRowsCount: new Map(),
    getMergedCells: new Map(),
  };
  private saidOf: { book: Book; changes: number; dark: boolean } | null = null;
  private ask<K extends Asked>(name: K, sheet = 0, row = 0, column = 0, find: Reader<K> = READERS[name]): ReturnType<Model[K]> {
    const { book } = this;
    if (this.saidOf?.book !== book || this.saidOf.changes !== book.changes || this.saidOf.dark !== this.dark) {
      for (const answers of Object.values(this.said)) answers.clear();
      this.saidOf = { book, changes: book.changes, dark: this.dark };
    }
    const answers = this.said[name];
    if (answers.size > SAID) answers.clear();
    // Rows and columns: 2^20 and 2^14.
    const key = (sheet * 2 ** 21 + row) * 2 ** 15 + column;
    let answer = answers.get(key);
    if (answer === undefined) answers.set(key, (answer = find(this.live, sheet, row, column)));
    return answer;
  }

  private grid(): Model {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const view = this;
    const id = (sheet: number) => view.book.info.ids[sheet] ?? "";
    const chosen = (choose: () => void) => {
      if (view.still) return;
      view.chart = null;
      choose();
      view.tell();
    };
    const own = {
      // ---- Reading ----
      getCellStyle(sheet: number, row: number, column: number) {
        return view.ask("getCellStyle", sheet, row, column, (m) => {
          const got = m.getCellStyle(sheet, row, column),
            { font, fill } = got.style;
          font.sz = Math.round(font.sz * POINT * 100) / 100;
          if (view.dark && !fill.color && font.color) font.color = readable(font.color, view.live);
          // Bars behind light text: dark ones.
          if (view.dark && !fill.color && got.data_bar) got.data_bar = { ...got.data_bar, is_gradient: false, positive_color: dimmed(got.data_bar.positive_color, view.live), negative_color: dimmed(got.data_bar.negative_color, view.live) };
          return got;
        });
      },
      getCellContent: (sheet: number, row: number, column: number) => (sheet === view.index ? view.typed(row, column) : unmarked(view.live.getCellContent(sheet, row, column))),
      // A merged title that begins in a frozen column and ends behind it is
      // left out by the grid, unless nothing is frozen for its text.
      getCellType(sheet: number, row: number, column: number) {
        const frozen = view.ask("getFrozenColumnsCount", sheet);
        view.crossing = frozen && column <= frozen && view.ask("getMergedCells", sheet).some((m) => m.row === row && m.column === column && m.column + m.width - 1 > frozen) ? `${row}:${column}` : "";
        return view.ask("getCellType", sheet, row, column);
      },
      getFormattedCellValue(sheet: number, row: number, column: number) {
        view.crossing = view.crossing === `${row}:${column}` ? "now" : "";
        return view.ask("getFormattedCellValue", sheet, row, column);
      },
      getFrozenColumnsCount(sheet: number) {
        const now = view.crossing === "now";
        view.crossing = "";
        return now ? 0 : view.ask("getFrozenColumnsCount", sheet);
      },
      getCellArrayStructure: (sheet: number, row: number, column: number) => view.ask("getCellArrayStructure", sheet, row, column),
      getColumnWidth: (sheet: number, column: number) => view.ask("getColumnWidth", sheet, column),
      getRowHeight: (sheet: number, row: number) => view.ask("getRowHeight", sheet, row),
      getFrozenRowsCount: (sheet: number) => view.ask("getFrozenRowsCount", sheet),
      getMergedCells: (sheet: number) => view.ask("getMergedCells", sheet),
      getLanguage: () => view.language,
      getLocale: () => view.language,
      canUndo: () => view.session.canUndo,
      canRedo: () => view.session.canRedo,
      // ---- Selecting and scrolling ----
      setSelectedCell: (row: number, column: number) => chosen(() => view.live.setSelectedCell(row, column)),
      setSelectedRange: (...a: Area) => chosen(() => view.live.setSelectedRange(...a)),
      setSelectedSheet: (sheet: number) => chosen(() => view.live.setSelectedSheet(sheet)),
      onAreaSelecting: (row: number, column: number) => chosen(() => view.live.onAreaSelecting(row, column)),
      onArrowDown: () => chosen(() => view.live.onArrowDown()),
      onArrowUp: () => chosen(() => view.live.onArrowUp()),
      onArrowLeft: () => chosen(() => view.live.onArrowLeft()),
      onArrowRight: () => chosen(() => view.live.onArrowRight()),
      onExpandSelectedRange: (key: string) => chosen(() => view.live.onExpandSelectedRange(key)),
      onNavigateToEdgeInDirection: (direction: string) => chosen(() => view.live.onNavigateToEdgeInDirection(direction)),
      onPageDown: () => chosen(() => view.live.onPageDown()),
      onPageUp: () => chosen(() => view.live.onPageUp()),
      setTopLeftVisibleCell(row: number, column: number) {
        view.live.setTopLeftVisibleCell(row, column);
        view.place();
      },
      // The grid measures the window; its room is what counts.
      setWindowWidth: () => view.live.setWindowWidth(Math.max(120, view.size.width - HEAD_X)),
      setWindowHeight: () => view.live.setWindowHeight(Math.max(80, view.size.height - HEAD_Y)),
      // ---- Changing ----
      setUserInput: (sheet: number, row: number, column: number, text: string) => view.write(id(sheet), row, column, text),
      setUserArrayFormula: (sheet: number, row: number, column: number, width: number, height: number, text: string) => view.run([{ k: "array", s: id(sheet), a: [row, column, row + height - 1, column + width - 1], t: text, l: view.language }]),
      rangeClearContents: (sheet: number, ...a: Area) => view.run([{ k: "clear", s: id(sheet), a, what: "contents" }]),
      updateRangeStyle: (area: Box4, p: string, v: string) => view.run([{ k: "style", s: id(area.sheet), a: areaOfBox(area), p, v }]),
      setColumnsWidth: (sheet: number, from: number, to: number, px: number) => view.run([{ k: "width", s: id(sheet), from, to, px: Math.max(5, Math.round(px)) }]),
      setRowsHeight: (sheet: number, from: number, to: number, px: number) => view.run([{ k: "height", s: id(sheet), from, to, px: Math.max(5, Math.round(px)) }]),
      autoFillRows: (area: Box4, to: number) => view.run([{ k: "fill", s: id(area.sheet), a: areaOfBox(area), to, by: "rows" }]),
      autoFillColumns: (area: Box4, to: number) => view.run([{ k: "fill", s: id(area.sheet), a: areaOfBox(area), to, by: "columns" }]),
      deleteCellLink: (sheet: number, r: number, c: number) => view.run([{ k: "link", s: id(sheet), r, c, link: null }]),
      undo: () => view.undo(),
      redo: () => view.redo(),
      setLanguage() {},
      setLocale() {},
      flushSendQueue: () => new Uint8Array(),
    } satisfies Partial<Model>;
    const reading = /^(get|can|copy|resolve|cycle|is)/;
    const made = new Map<string, unknown>(Object.entries(own));
    // Nothing is ever read from the workbook it stands before.
    return new Proxy(view.live, {
      get(_, name: string) {
        let method = made.get(name);
        if (!method) {
          method = (...args: unknown[]) => {
            // Whatever else the grid's own tools could change: not past the
            // records everybody gets.
            if (reading.test(name)) return Object.getOwnPropertyDescriptor(Object.getPrototypeOf(view.live), name)!.value.apply(view.live, args);
          };
          made.set(name, method);
        }
        return method;
      },
    });
  }

  // What was typed into a cell, which others may have moved since.
  private write(s: string, r: number, c: number, text: string) {
    const since = this.since;
    this.since = null;
    if (since) {
      for (const by of since.ops) {
        text = text.startsWith("=") ? shiftFormula(text, this.book.name(s), by) : text;
        if (!isShift(by) || by.s !== s) continue;
        const next = by.k === "ir" || by.k === "dr" ? moved(r, by) : moved(c, by);
        if (next === null) return;
        if (by.k === "ir" || by.k === "dr") r = next;
        else c = next;
      }
    }
    if (this.book.index(s) < 0) return;
    if (text === this.typed(r, c) && s === this.sheet) return this.tell();
    const list = text && !text.startsWith("=") ? listAt(this.book.info, s, r, c) : null;
    if (list && list.strict !== "none" && s === this.sheet) {
      const from = choices(this, list, r, c),
        right = from.length ? matching(this, from, text) : text;
      if (right === null) {
        this.offered(list);
        if (list.strict === "stop") return this.tell();
      } else text = right;
    }
    const ops: Op[] = [];
    const time = TIME.exec(text.trim());
    if (time) {
      const share = (+time[1] * 3600 + +time[2] * 60 + +(time[3] ?? 0)) / 86400;
      ops.push({ k: "in", s, r, c, t: this.number(share), l: this.language });
      if (!/h:mm/i.test(this.look(r, c, s).num_fmt)) ops.push({ k: "style", s, a: [r, c, r, c], p: "num_fmt", v: time[3] ? "hh:mm:ss" : "hh:mm" });
    } else ops.push({ k: "in", s, r, c, t: text, l: this.language });
    this.run(ops);
  }
  // As the person's language writes it.
  number = (value: number) => {
    const text = String(value);
    return this.language === "en" ? text : text.replace(".", ",");
  };

  // ---- Raw numbers ----

  // The values of formulas, exact, wherever they are asked for.
  numbers(a: Area): (r: number, c: number) => number | null {
    const i = this.index,
      m = this.live;
    let raw: Model | null = null;
    const exact = () => {
      raw = this.book.engine.fromBytes(m.toBytes(), "en");
      raw.setLocale("en");
      for (let n = raw.getConditionalFormattingList(i).length; n > 0; n--) raw.deleteConditionalFormatting(i, 0);
      raw.updateRangeStyle({ sheet: i, row: a[0], column: a[1], width: a[3] - a[1] + 1, height: a[2] - a[0] + 1 }, "num_fmt", "0.00000000000000E+00");
      setTimeout(() => raw?.free());
      return raw;
    };
    return (r, c) => {
      if (m.getCellType(i, r, c) !== 1) return null;
      const n = Number((raw ?? exact()).getFormattedCellValue(i, r, c));
      return Number.isFinite(n) ? n : null;
    };
  }
  style(p: string, v: string, a = this.selection().a) {
    this.run([{ k: "style", s: this.sheet, a, p, v }]);
  }
  border(b: BorderArea) {
    // Whole columns and rows as far as they are used.
    const { a, s } = this.selection(),
      [rows, columns] = this.book.size(s);
    this.run([{ k: "border", s, a: [a[0], a[1], a[2] === LAST_ROW ? Math.max(a[0], rows, 100) : a[2], a[3] === LAST_COLUMN ? Math.max(a[1], columns, 26) : a[3]], b }]);
  }
}

let pencil: CanvasRenderingContext2D | null = null;
export function measure(text: string, font: string): number {
  pencil ??= document.createElement("canvas").getContext("2d");
  if (!pencil) return text.length * 8;
  pencil.font = font;
  return pencil.measureText(text).width;
}
function wrapped(text: string, room: number, font: string): number {
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    let line = "";
    lines++;
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, font) >= room) {
        lines++;
        line = word;
      } else line = next;
    }
  }
  return lines;
}

// Dark text for white paper is lightened on dark paper – only on the screen.
const lightened = new Map<string, Color>();
const isHex = (color: Color): color is string => typeof color === "string";
function readable(color: Color, model: Model): Color {
  const hex = isHex(color) ? color : model.resolveColor(color);
  if (lightened.has(hex)) return lightened.get(hex);
  let out: Color = color;
  if (/^#[\da-f]{6}$/i.test(hex)) {
    const parts = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    const grey = Math.max(...parts) - Math.min(...parts) < 24;
    if (contrast(hex, DARK_PAPER) < 4.5) {
      if (grey) out = undefined;
      else
        for (let share = 0.1; share < 1; share += 0.05) {
          const next = `#${parts.map((v) => Math.round(v + (255 - v) * share).toString(16).padStart(2, "0")).join("")}`;
          out = next;
          if (contrast(next, DARK_PAPER) >= 4.5) break;
        }
    }
  }
  lightened.set(hex, out);
  return out;
}
function dimmed(color: Color, model: Model): Color {
  const hex = isHex(color) ? color : color && model.resolveColor(color);
  if (!hex || !/^#[\da-f]{6}$/i.test(hex)) return color;
  return `#${[1, 3, 5].map((at) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.45 + parseInt(DARK_PAPER.slice(at, at + 2), 16) * 0.55).toString(16).padStart(2, "0")).join("")}`;
}
