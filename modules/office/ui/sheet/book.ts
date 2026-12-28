// A workbook in IronCalc's engine, changed only through the records of
// ops.ts: the same records in the same order give the same workbook for
// everybody. Also works out what undoes a record. No interface here.
import type { CellStyle, CfRule, CfRuleInput, Color, Dxf, Model } from "@ironcalc/wasm";
import { touched } from "./ops";
import type { Op, Own, Rule } from "./op";
import { edged, inBlock, isShift, LAST_COLUMN, LAST_ROW, moved, nowhere, relativeFormula, retargeted, shiftFormula, type Area, type Shift } from "./refs";
import { after, holds, restoring } from "./own";
import { withFormulas } from "./charts";
import { addRules, areaList } from "./rules";
import { alignName } from "./xml-values";

export type Engine = { fromBytes: (bytes: Uint8Array, language: string) => Model };
// What happened to rows, columns and names since the file was read: the parts
// of it the engine does not know (charts, rules …) follow when it is written.
export type Trace = Shift | { k: "name"; s: string; from: string; to: string } | { k: "copy"; s: string; of: string };
// Everything besides the engine's own bytes.
export type BookInfo = Own & { ids: string[]; dims: Record<string, [number, number]>; trace: Trace[] };
// The languages IronCalc knows its functions in.
export const LANGUAGES = ["en", "de", "fr", "es", "it"];
// More cells than this are changed without a way back.
const UNDO_CELLS = 400_000;

export class Broken extends Error {}
const crashed = (cause: unknown) => cause instanceof WebAssembly.RuntimeError || /recursive use of an object|null pointer/.test(String(cause));
type Looks = { getCellStyle: (i: number, r: number, c: number) => { style: CellStyle } };

export class Book {
  constructor(
    readonly engine: Engine,
    readonly model: Model,
    public info: BookInfo,
    readonly language: string,
  ) {}
  static open(engine: Engine, bytes: Uint8Array, info: BookInfo, language: string) {
    const model = engine.fromBytes(bytes, language);
    if (model.getLocale() !== language) model.setLocale(language);
    model.evaluate();
    model.flushSendQueue();
    const book = new Book(engine, model, structuredClone(info), language);
    book.info.rules ??= book.counted();
    return book;
  }
  clone() {
    return Book.open(this.engine, this.model.toBytes(), this.info, this.language);
  }
  // Conditional formats show in what the engine says of a cell's look. This
  // is the look without them, for looks that are kept or handed on. Only the
  // cells they are for need it: one or a few by way of the engine's
  // clipboard, many from a copy of the workbook without the rules.
  looks(s: string): Looks {
    const rules = this.info.rules?.[s] ?? [];
    if (!rules.length) return this.model;
    let few = 0;
    return {
      getCellStyle: (i, r, c) => {
        if (!rules.some((rule) => holds(rule.areas, r, c))) return this.model.getCellStyle(i, r, c);
        if (!this.bare && few++ < 4) {
          const style = this.copied(i, r, c);
          if (style) return { style };
        }
        return this.without().getCellStyle(i, r, c);
      },
    };
  }
  private without(): Model {
    if (!this.bare) {
      this.bare = this.engine.fromBytes(this.model.toBytes(), this.language);
      for (let i = 0; i < this.info.ids.length; i++) dropRules(this.bare, i);
      this.bare.flushSendQueue();
    }
    return this.bare;
  }
  private copied(i: number, r: number, c: number): CellStyle | null {
    const view = this.model.getSelectedView(),
      box = this.model.getMergedCells(i).find((m) => r >= m.row && r < m.row + m.height && c >= m.column && c < m.column + m.width);
    try {
      this.select(i, box ? [box.row, box.column, box.row + box.height - 1, box.column + box.width - 1] : [r, c, r, c]);
      const { data } = this.model.copyToClipboard();
      return data.get(r)?.get(c)?.style ?? null;
    } catch (error) {
      if (crashed(error)) throw new Broken(String(error));
      return null;
    } finally {
      this.look(view);
    }
  }
  private bare: Model | null = null;
  free() {
    this.bare?.free();
    this.bare = null;
    this.model.free();
  }
  index(s: string) {
    return this.info.ids.indexOf(s);
  }
  sheets() {
    return this.model.getWorksheetsProperties().map((sheet, i) => ({ ...sheet, id: this.info.ids[i], hidden: sheet.state !== "visible" }));
  }
  name = (s: string) => {
    const at = this.index(s);
    return at < 0 ? "" : this.model.getWorksheetsProperties()[at].name;
  };
  size(s: string): [number, number] {
    return this.info.dims[s] ?? [0, 0];
  }

  // ---- Applying ----

  // What cannot be done (a sheet that is gone, two texts in one merged cell)
  // is left out, for everybody alike.
  apply(ops: Op[]) {
    if (!ops.length) return;
    this.model.pauseEvaluation();
    try {
      for (const op of ops) this.one(op);
    } finally {
      this.settle();
    }
  }
  // Counts what may have changed anything in it.
  changes = 0;
  private settle() {
    this.changes++;
    try {
      this.model.resumeEvaluation();
      this.model.evaluate();
      this.model.flushSendQueue();
    } catch (error) {
      throw crashed(error) ? new Broken(String(error)) : error;
    }
  }
  private one(op: Op): boolean {
    this.bare?.free();
    this.bare = null;
    const view = this.model.getSelectedView();
    try {
      if (this.index(op.s) < 0 && op.k !== "add" && op.k !== "copy") return false;
      // The engine stumbles over references to nowhere outside of English.
      const language = op.k === "dr" || op.k === "dc" || op.k === "sort" ? "en" : "l" in op && LANGUAGES.includes(op.l) ? op.l : this.language,
        foreign = language !== this.language;
      if (foreign) this.speak(language);
      const { rules } = this.info,
        next = after(this.info, op, this.name);
      try {
        this.run(op);
      } finally {
        if (foreign) this.speak(this.language);
      }
      if (next !== this.info) {
        this.info.rules = next.rules;
        this.info.lists = next.lists;
        this.info.charts = next.charts;
        if (this.info.rules !== rules) this.ruled(op, rules);
      }
      if (op.k === "copy" && this.info.charts?.[op.s]) {
        // The charts of a copied sheet show the copy's cells.
        const [from, to] = [this.name(op.of), this.name(op.s)];
        this.info.charts = { ...this.info.charts, [op.s]: this.info.charts[op.s].map((chart) => ({ ...chart, spec: withFormulas(chart.spec, (f) => retargeted(f, from, () => ({ name: to, dr: 0, dc: 0 }))) })) };
      }
      this.grow(op);
      return true;
    } catch (error) {
      if (crashed(error)) throw new Broken(String(error));
      return false;
    } finally {
      this.restore(view, op);
    }
  }
  // The engine's rules are made anew from the own ones: it counts them, and
  // loses or doubles some when rows go and cells are pasted.
  private ruled(op: Op, before: Own["rules"]) {
    this.info.ids.forEach((s, i) => {
      const [old, now] = [before?.[s], this.info.rules?.[s]];
      if (!old && !now) return;
      if (op.k === "rule" && (op.s !== s || old === now)) return;
      dropRules(this.model, i);
      if (!now?.length) return;
      if (this.language !== "en") this.speak("en");
      try {
        addRules(this.model, i, now);
      } finally {
        if (this.language !== "en") this.speak(this.language);
      }
    });
  }
  // The rules of a session begun before they had names.
  private counted(): NonNullable<Own["rules"]> {
    const out: NonNullable<Own["rules"]> = {},
      m = this.model;
    if (!this.info.ids.some((_, i) => m.getConditionalFormattingList(i).length)) return out;
    if (this.language !== "en") this.speak("en");
    this.info.ids.forEach((s, i) => {
      const list = m.getConditionalFormattingList(i).map(({ index, range, cf_rule }): Rule => {
        const format = m.getDxfForConditionalFormatting(i, index);
        return { id: `r${index}`, areas: areaList(range), rule: withLook(cf_rule, format ?? {}) };
      });
      if (list.length) out[s] = list;
    });
    if (this.language !== "en") this.speak(this.language);
    return out;
  }
  private speak(language: string) {
    this.model.setLanguage(language);
    this.model.setLocale(language);
  }
  // Some records work on the selection; the person's own stays.
  private restore(view: ReturnType<Model["getSelectedView"]>, op: Op) {
    if (op.k !== "cells" && op.k !== "brush" && op.k !== "paste" && op.k !== "fill" && op.k !== "sort") return;
    this.look(view);
  }
  private look(view: ReturnType<Model["getSelectedView"]>) {
    try {
      const [r1, c1, r2, c2] = view.range;
      if (this.model.getSelectedSheet() !== view.sheet) this.model.setSelectedSheet(view.sheet);
      this.model.setSelectedCell(view.row, view.column);
      this.model.setSelectedRange(r1, c1, r2, c2);
      this.model.setTopLeftVisibleCell(view.top_row, view.left_column);
    } catch {}
  }
  private select(sheet: number, [r1, c1, r2, c2]: Area) {
    if (this.model.getSelectedSheet() !== sheet) this.model.setSelectedSheet(sheet);
    this.model.setSelectedCell(r1, c1);
    this.model.setSelectedRange(r1, c1, r2, c2);
  }
  private run(op: Op) {
    const m = this.model,
      i = this.index(op.s);
    const box = ([r1, c1, r2, c2]: Area) => ({ sheet: i, row: r1, column: c1, width: c2 - c1 + 1, height: r2 - r1 + 1 });
    switch (op.k) {
      case "in":
        return m.setUserInput(i, op.r, op.c, nowhere(op.t, op.l));
      case "array":
        return m.setUserArrayFormula(i, op.a[0], op.a[1], op.a[3] - op.a[1] + 1, op.a[2] - op.a[0] + 1, nowhere(op.t, op.l));
      case "cells": {
        op.t.forEach((line, y) =>
          line.forEach((t, x) => {
            if (t === null) return;
            try {
              if (t) m.setUserInput(i, op.r + y, op.c + x, nowhere(t, op.l));
              else if (m.getCellContent(i, op.r + y, op.c + x)) m.rangeClearContents(i, op.r + y, op.c + x, op.r + y, op.c + x);
            } catch (error) {
              if (crashed(error)) throw error;
            }
          }),
        );
        op.y.forEach((line, y) => {
          for (let x = 0; x < line.length; x++) {
            const from = x;
            while (x + 1 < line.length && line[x + 1] === line[from]) x++;
            const style = op.styles[line[from]];
            if (!style) continue;
            this.select(i, [op.r + y, op.c + from, op.r + y, op.c + x]);
            m.onPasteStyles([[style]]);
          }
        });
        return;
      }
      case "sort":
        return this.sort(i, op);
      case "clear": {
        const go = op.what === "contents" ? m.rangeClearContents : op.what === "formatting" ? m.rangeClearFormatting : m.rangeClearAll;
        return go.call(m, i, ...op.a);
      }
      case "style":
        return m.updateRangeStyle(box(op.a), op.p, op.v);
      case "border":
        return m.setAreaWithBorder(box(op.a), op.b);
      case "brush":
        this.select(i, op.a);
        return m.onPasteStyles(op.m);
      case "paste": {
        this.select(i, op.a);
        const data = new Map(op.cells.map(([r, line]) => [r, new Map(line)]));
        return m.pasteFromClipboard(Math.max(0, this.index(op.from)), op.fa, data, op.cut && this.index(op.from) >= 0);
      }
      case "fill":
        return op.by === "rows" ? m.autoFillRows(box(op.a), op.to) : m.autoFillColumns(box(op.a), op.to);
      case "width":
        return m.setColumnsWidth(i, op.from, op.to, op.px);
      case "height":
        return m.setRowsHeight(i, op.from, op.to, op.px);
      case "hide":
        return op.by === "rows" ? m.setRowsHidden(i, op.from, op.to, op.on) : m.setColumnsHidden(i, op.from, op.to, op.on);
      case "merge":
        return op.how === "center" ? m.mergeCellsCenter(box(op.a)) : op.how === "across" ? m.mergeCellsAcross(box(op.a)) : op.how === "down" ? m.mergeCellsDown(box(op.a)) : m.mergeCells(box(op.a));
      case "unmerge":
        return m.unmergeCells(box(op.a));
      case "freeze":
        return op.by === "rows" ? m.setFrozenRowsCount(i, op.n) : m.setFrozenColumnsCount(i, op.n);
      case "grid":
        return m.setShowGridLines(i, op.on);
      case "link":
        return op.link ? m.setCellLink(i, op.r, op.c, op.link) : m.deleteCellLink(i, op.r, op.c);
      case "ir":
        m.insertRows(i, op.at, op.n);
        this.names(op);
        this.info.trace.push(op);
        return;
      case "ic":
        m.insertColumns(i, op.at, op.n);
        this.names(op);
        this.info.trace.push(op);
        return;
      case "dr":
        this.cutting(op, () => m.deleteRows(i, op.at, op.n));
        this.names(op);
        this.info.trace.push(op);
        return;
      case "dc":
        this.cutting(op, () => m.deleteColumns(i, op.at, op.n));
        this.names(op);
        this.info.trace.push(op);
        return;
      case "add": {
        if (i >= 0) return;
        const at = m.getSelectedSheet();
        m.newSheet();
        this.info.ids.push(op.s);
        this.rename(this.info.ids.length - 1, op.name);
        m.setSelectedSheet(at);
        return;
      }
      case "copy": {
        const of = this.index(op.of);
        if (i >= 0 || of < 0) return;
        m.duplicateSheet(of);
        this.info.ids.splice(of + 1, 0, op.s);
        this.info.dims[op.s] = [...this.size(op.of)];
        this.info.trace.push({ k: "copy", s: op.s, of: op.of });
        return;
      }
      case "drop": {
        if (this.sheets().filter((sheet) => !sheet.hidden && sheet.id !== op.s).length < 1) return;
        const at = this.info.ids[m.getSelectedSheet()];
        m.deleteSheet(i);
        this.info.ids.splice(i, 1);
        delete this.info.dims[op.s];
        this.open(at === op.s ? this.info.ids[Math.min(i, this.info.ids.length - 1)] : at);
        return;
      }
      case "name": {
        const from = m.getWorksheetsProperties()[i].name;
        this.rename(i, op.to);
        this.info.trace.push({ ...op, from, to: m.getWorksheetsProperties()[i].name });
        return;
      }
      case "colour":
        return m.setSheetColor(i, op.v || undefined);
      case "show": {
        if (op.on) return m.unhideSheet(i);
        if (this.sheets().filter((sheet) => !sheet.hidden && sheet.id !== op.s).length < 1) return;
        const at = this.info.ids[m.getSelectedSheet()];
        m.hideSheet(i);
        return this.open(at);
      }
      case "move": {
        const at = this.info.ids[m.getSelectedSheet()],
          to = Math.max(0, Math.min(this.info.ids.length - 1, op.to));
        m.moveSheet(i, to);
        this.info.ids.splice(to, 0, ...this.info.ids.splice(i, 1));
        return this.open(at);
      }
    }
  }
  // Whole rows of an area in another order: contents, looks and links.
  // What a formula says of its own sheet moves along as in a copy.
  private sort(i: number, { s, a, order }: Extract<Op, { k: "sort" }>) {
    const m = this.model,
      [r1, c1, r2, c2] = a;
    if (movable(m, i, a) !== true || order.length !== r2 - r1 + 1 || new Set(order).size !== order.length || order.some((n) => !Number.isInteger(n) || n < 0 || n >= order.length)) throw new Error("cannot be sorted");
    const looks = this.looks(s),
      styles = new Map<string, CellStyle>();
    const look = Array.from({ length: c2 - c1 + 1 }, (_, x) =>
      order.map((_, y) => {
        const { style } = looks.getCellStyle(i, r1 + y, c1 + x),
          key = JSON.stringify(style);
        if (!styles.has(key)) styles.set(key, style);
        return key;
      }),
    );
    // Dates are read whole as plain numbers only.
    m.updateRangeStyle({ sheet: i, row: r1, column: c1, width: c2 - c1 + 1, height: r2 - r1 + 1 }, "num_fmt", "general");
    const texts = order.map((_, y) => look.map((_, x) => m.getCellContent(i, r1 + y, c1 + x)));
    const heights = order.map((_, y) => m.getRowHeight(i, r1 + y));
    const links = m.getLinks(i).filter((one) => !one.dynamic && one.row >= r1 && one.row <= r2 && one.column >= c1 && one.column <= c2);
    for (const { row, column } of links) m.deleteCellLink(i, row, column);
    order.forEach((from, y) => {
      if (from === y) return;
      texts[from].forEach((text, x) => {
        const [r, c] = [r1 + y, c1 + x];
        if (text) m.setUserInput(i, r, c, text.startsWith("=") ? nowhere(relativeFormula(text, y - from, 0, true), "en") : text);
        else if (texts[y][x]) m.rangeClearContents(i, r, c, r, c);
      });
    });
    const to = new Map(order.map((from, y) => [from, y]));
    for (const { row, column, dynamic, ...link } of links) if (!dynamic) m.setCellLink(i, r1 + to.get(row - r1)!, column, link);
    look.forEach((keys, x) => {
      for (let y = 0; y < order.length; y++) {
        const from = y,
          key = keys[order[y]];
        while (y + 1 < order.length && keys[order[y + 1]] === key) y++;
        this.select(i, [r1 + from, c1 + x, r1 + y, c1 + x]);
        m.onPasteStyles([[styles.get(key)!]]);
      }
    });
    heights.forEach((px, y) => px && m.getRowHeight(i, r1 + y) !== px && m.setRowsHeight(i, r1 + y, r1 + y, px));
  }
  // What a cell holds; dates and times as the whole number they are, which
  // the engine shortens to what is shown.
  exact(i: number, r: number, c: number): string {
    const m = this.model,
      text = m.getCellContent(i, r, c);
    if (!text || text.startsWith("=") || m.getCellType(i, r, c) !== 1 || /^\d+$/.test(text)) return text;
    const format = m.getCellStyle(i, r, c).style.num_fmt;
    if (!/[dmyhs]/i.test(format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""))) return text;
    const cell = { sheet: i, row: r, column: c, width: 1, height: 1 };
    m.updateRangeStyle(cell, "num_fmt", "general");
    const whole = m.getCellContent(i, r, c);
    m.updateRangeStyle(cell, "num_fmt", format);
    return whole;
  }
  // Names of cells stay where they were in the engine; here they go along.
  private names(op: Shift) {
    for (const { name, scope, formula } of this.model.getDefinedNameList()) {
      const next = shiftFormula(formula, "", op);
      if (next !== formula) this.model.updateDefinedName(name, scope, name, scope, next);
    }
  }
  // Without its first or last row a range is shorter; the engine would lose
  // it: =SUM(A1:#REF!).
  private cutting(op: Shift, go: () => void) {
    const m = this.model,
      mended: { i: number; r: number; c: number; t: string; array: [number, number] | null }[] = [];
    this.sheets().forEach((sheet, i) => {
      for (let r = 1; r <= this.size(sheet.id)[0]; r++)
        for (const c of m.getColumnsWithData(i, r)) {
          const text = m.getCellContent(i, r, c);
          if (!text.startsWith("=") || !text.includes(":") || !edged(text, sheet.name, op)) continue;
          const at = sheet.id !== op.s ? [r, c] : op.k === "dr" ? [moved(r, op), c] : [r, moved(c, op)];
          if (at[0] === null || at[1] === null) continue;
          const array = m.getCellArrayStructure(i, r, c);
          if (inBlock(array) && ("DynamicChild" in array || "ArrayChild" in array)) continue;
          mended.push({ i, r: at[0], c: at[1], t: shiftFormula(text, sheet.name, op), array: inBlock(array) && "ArrayAnchor" in array ? array.ArrayAnchor : null });
        }
    });
    go();
    for (const { i, r, c, t, array } of mended) {
      if (array) m.setUserArrayFormula(i, r, c, array[0], array[1], t);
      else m.setUserInput(i, r, c, t);
    }
  }
  // Shows the sheet, or the next one that is not hidden.
  open(s: string) {
    const sheets = this.sheets(),
      at = Math.max(0, this.index(s));
    const next = [...sheets.keys()].sort((a, b) => Math.abs(a - at) - Math.abs(b - at)).find((n) => !sheets[n].hidden) ?? 0;
    this.model.setSelectedSheet(next);
  }
  private rename(i: number, name: string) {
    for (let n = 1; n < 100; n++) {
      try {
        return this.model.renameSheet(i, n === 1 ? name : `${name.slice(0, 26)} (${n})`);
      } catch (error) {
        if (crashed(error)) throw error;
      }
    }
  }
  // How far the cells of a sheet reach: never too little, maybe too much.
  private grow(op: Op) {
    const size = (this.info.dims[op.s] ??= [0, 0]);
    if (isShift(op)) {
      const i = op.k === "ir" || op.k === "dr" ? 0 : 1;
      if (size[i] >= op.at) size[i] = Math.min(i ? LAST_COLUMN : LAST_ROW, op.k === "ir" || op.k === "ic" ? size[i] + op.n : Math.max(op.at - 1, size[i] - op.n));
      return;
    }
    if (op.k === "width" || (op.k === "hide" && op.by === "columns")) size[1] = Math.max(size[1], op.to < LAST_COLUMN ? op.to : 0);
    if (op.k === "height" || (op.k === "hide" && op.by === "rows")) size[0] = Math.max(size[0], op.to < LAST_ROW ? op.to : 0);
    const at = touched(op);
    if (!at) return;
    if (at.a[2] < LAST_ROW) size[0] = Math.max(size[0], at.a[2]);
    if (at.a[3] < LAST_COLUMN) size[1] = Math.max(size[1], at.a[3]);
  }

  // ---- Undoing ----

  // Applies and says what takes it back; null: nothing can.
  perform(ops: Op[]): Undo | null {
    const back: Undo["parts"] = [];
    let possible = true;
    this.model.pauseEvaluation();
    try {
      for (const op of ops) {
        const before = this.before(op);
        if (before === null) possible = false;
        if (this.one(op) && before) back.unshift(...before.filter((part) => isLate(part) || part.length));
      }
    } finally {
      this.settle();
    }
    return possible && back.length ? { parts: back } : null;
  }
  private before(op: Op): Undo["parts"] | null {
    const cells = this.cellsBefore(op);
    if (!cells || (op.k !== "rule" && op.k !== "list" && op.k !== "chart" && op.k !== "paste" && op.k !== "fill")) return cells;
    const own = restoring(op.s, this.info, after(this.info, op, this.name));
    return own.length ? [...cells, own] : cells;
  }
  private cellsBefore(op: Op): Undo["parts"] | null {
    const i = this.index(op.s),
      m = this.model;
    const s = op.s;
    if (i < 0) return op.k === "add" || op.k === "copy" ? [[{ k: "drop", s }]] : [];
    switch (op.k) {
      case "in":
        return [[...this.cells(s, [op.r, op.c, op.r, op.c])!, { k: "height", s, from: op.r, to: op.r, px: m.getRowHeight(i, op.r) || 25 }]];
      case "link":
        return [[{ ...op, link: m.getCellLink(i, op.r, op.c) ?? null }, ...this.cells(s, [op.r, op.c, op.r, op.c])!]];
      case "style": {
        const wide = op.a[2] === LAST_ROW,
          high = op.a[3] === LAST_COLUMN;
        const inside = this.cells(s, this.within(s, op.a), true);
        if (!inside) return null;
        if (!wide && !high) return [inside];
        // Whole columns or rows keep a look of their own.
        const bare = this.looks(s);
        const lines: Op[] = [];
        const from = wide ? op.a[1] : op.a[0],
          to = wide ? op.a[3] : op.a[2];
        let start = from,
          last: string | null = null;
        for (let n = from; n <= to + 1; n++) {
          const now = n > to ? null : styleValue((wide ? bare.getCellStyle(i, LAST_ROW, n) : bare.getCellStyle(i, n, LAST_COLUMN)).style, op.p);
          if (n > from && now !== last) {
            lines.push({ k: "style", s, a: wide ? [1, start, LAST_ROW, n - 1] : [start, 1, n - 1, LAST_COLUMN], p: op.p.replace("size_delta", "size"), v: last! });
            start = n;
          }
          last = now;
        }
        return [[...lines, ...inside]];
      }
      case "merge":
      case "unmerge": {
        const old = m.getMergedCells(i).filter((c) => c.row <= op.a[2] && c.row + c.height > op.a[0] && c.column <= op.a[3] && c.column + c.width > op.a[1]);
        const cells = this.cells(s, this.within(s, op.a));
        return cells && [[{ k: "unmerge", s, a: op.a }, ...cells, ...old.map((c): Op => ({ k: "merge", s, a: [c.row, c.column, c.row + c.height - 1, c.column + c.width - 1], how: "cells" }))]];
      }
      case "border": {
        const [a, b, c, d] = op.a;
        const cells = this.cells(s, [Math.max(1, a - 1), Math.max(1, b - 1), Math.min(LAST_ROW, c + 1), Math.min(LAST_COLUMN, d + 1)], true);
        return cells && [cells];
      }
      case "paste": {
        if (op.cut) return this.wholly(op, []);
        const cells = this.cells(s, touched(op)!.a);
        return cells && [cells];
      }
      case "sort": {
        // The same way back, unless a formula lost what it spoke of.
        const back: number[] = [];
        op.order.forEach((from, y) => (back[from] = y));
        if (op.order.every((from, y) => from === y || m.getColumnsWithData(i, op.a[0] + from).every((c) => c < op.a[1] || c > op.a[3] || lasting(m.getCellContent(i, op.a[0] + from, c), y - from)))) return [[{ ...op, order: back }]];
        const cells = this.cells(s, op.a);
        return cells && [[...cells, ...m.getLinks(i).flatMap(({ row, column, dynamic, ...link }): Op[] => (!dynamic && row >= op.a[0] && row <= op.a[2] && column >= op.a[1] && column <= op.a[3] ? [{ k: "link", s, r: row, c: column, link }] : []))]];
      }
      case "array":
      case "fill":
      case "brush":
      case "cells":
      case "clear": {
        const cells = this.cells(s, this.within(s, touched(op)?.a ?? [1, 1, 1, 1]), op.k === "brush" || (op.k === "clear" && op.what === "formatting"));
        return cells && [cells];
      }
      case "width":
      case "height":
      case "hide": {
        const across = op.k === "width" || (op.k === "hide" && op.by === "columns");
        const size = (n: number) => (across ? m.getColumnWidth(i, n) : m.getRowHeight(i, n));
        const to = Math.min(op.to, across ? LAST_COLUMN : Math.max(op.from, this.size(s)[0]) + 1);
        const parts: Op[] = [];
        for (let n = op.from; n <= to; n++) {
          const px = size(n),
            from = n;
          while (n < to && size(n + 1) === px) n++;
          if (px) {
            parts.push({ k: "hide", s, by: across ? "columns" : "rows", from, to: n, on: false });
            if (op.k !== "hide") parts.push({ k: across ? "width" : "height", s, from, to: n, px });
          } else parts.push({ k: "hide", s, by: across ? "columns" : "rows", from, to: n, on: true });
        }
        return [parts];
      }
      case "freeze":
        return [[{ ...op, n: op.by === "rows" ? m.getFrozenRowsCount(i) : m.getFrozenColumnsCount(i) }]];
      case "grid":
        return [[{ ...op, on: m.getShowGridLines(i) }]];
      case "colour": {
        const old = m.getWorksheetsProperties()[i].color;
        return [[{ ...op, v: old ? m.resolveColor(old) : "" }]];
      }
      case "rule":
      case "list":
      case "chart":
        return [];
      case "show":
        return [[{ ...op, on: !op.on }]];
      case "move":
        return [[{ ...op, to: i }]];
      case "name":
        return [[{ ...op, from: op.to, to: m.getWorksheetsProperties()[i].name }]];
      case "ir":
        return [[{ ...op, k: "dr" }]];
      case "ic":
        return [[{ ...op, k: "dc" }]];
      case "dr":
        return this.wholly(op, [{ ...op, k: "ir" }]);
      case "dc":
        return this.wholly(op, [{ ...op, k: "ic" }]);
      default:
        return null;
    }
  }
  private within(s: string, [r1, c1, r2, c2]: Area): Area {
    const [rows, columns] = this.size(s);
    return [r1, c1, r2 === LAST_ROW ? Math.max(r1, rows) : r2, c2 === LAST_COLUMN ? Math.max(c1, columns) : c2];
  }
  // The cells as they are, as the record that makes them so again.
  cells(s: string, [r1, c1, r2, c2]: Area, looksOnly = false): Op[] | null {
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > UNDO_CELLS) return null;
    const i = this.index(s),
      bare = this.looks(s);
    const styles: CellStyle[] = [],
      known = new Map<string, number>(),
      arrays: Op[] = [];
    const t: (string | null)[][] = [],
      y: number[][] = [];
    for (let r = r1; r <= r2; r++) {
      const texts: (string | null)[] = [],
        looks: number[] = [];
      for (let c = c1; c <= c2; c++) {
        const { style } = bare.getCellStyle(i, r, c),
          key = JSON.stringify(style);
        let at = known.get(key);
        if (at === undefined) known.set(key, (at = styles.push(style) - 1));
        looks.push(at);
        texts.push(looksOnly ? null : this.content(i, r, c, s, arrays));
      }
      t.push(texts);
      y.push(looks);
    }
    return [{ k: "cells", s, r: r1, c: c1, t, y, styles, l: this.language }, ...arrays];
  }
  private content(i: number, r: number, c: number, s: string, arrays: Op[]): string | null {
    const text = this.exact(i, r, c);
    if (!text) return "";
    const array = this.model.getCellArrayStructure(i, r, c);
    if (!inBlock(array) || "DynamicAnchor" in array) return text;
    // Filled by a formula elsewhere.
    if ("DynamicChild" in array) return "";
    if ("ArrayAnchor" in array) arrays.push({ k: "array", s, a: [r, c, r + array.ArrayAnchor[1] - 1, c + array.ArrayAnchor[0] - 1], t: text, l: this.language });
    return "ArrayAnchor" in array ? "" : null;
  }
  // Deleted rows and moved cells change formulas anywhere: what they were is
  // worked out when it is asked for, from the workbook of before.
  private wholly(op: Op, first: Op[]): Undo["parts"] {
    const bytes = this.model.toBytes(),
      info = structuredClone(this.info);
    const work = (): Op[] => {
      const before = Book.open(this.engine, bytes, info, this.language),
        after = before.clone();
      try {
        after.apply([op, ...first]);
        const out: Op[] = [];
        for (const { id } of before.sheets()) out.push(...before.differences(after, id));
        return out;
      } finally {
        before.free();
        after.free();
      }
    };
    return first.length ? [first, work] : [work];
  }
  private differences(other: Book, s: string): Op[] {
    const i = this.index(s),
      j = other.index(s),
      [rows] = [Math.max(this.size(s)[0], other.size(s)[0])],
      out: Op[] = [];
    if (j < 0) return out;
    out.push(...restoring(s, this.info, other.info));
    const mine = this.looks(s),
      theirs = other.looks(s);
    for (let r = 1; r <= rows; r++) {
      const px = this.model.getRowHeight(i, r);
      if (px !== other.model.getRowHeight(j, r)) out.push(px ? { k: "height", s, from: r, to: r, px } : { k: "hide", s, by: "rows", from: r, to: r, on: true });
      const columns = new Set([...this.model.getColumnsWithData(i, r), ...other.model.getColumnsWithData(j, r)]);
      const wrong = [...columns].filter((c) => this.model.getCellContent(i, r, c) !== other.model.getCellContent(j, r, c) || JSON.stringify(mine.getCellStyle(i, r, c).style) !== JSON.stringify(theirs.getCellStyle(j, r, c).style)).sort((a, b) => a - b);
      for (let x = 0; x < wrong.length; x++) {
        const from = x;
        while (wrong[x + 1] === wrong[x] + 1) x++;
        out.push(...this.cells(s, [r, wrong[from], r, wrong[x]])!);
      }
    }
    for (let c = 1; c <= Math.max(this.size(s)[1], other.size(s)[1]); c++) {
      const px = this.model.getColumnWidth(i, c);
      if (px !== other.model.getColumnWidth(j, c)) out.push(px ? { k: "width", s, from: c, to: c, px } : { k: "hide", s, by: "columns", from: c, to: c, on: true });
    }
    const merged = JSON.stringify(other.model.getMergedCells(j));
    for (const c of this.model.getMergedCells(i))
      if (!merged.includes(JSON.stringify(c))) {
        const a: Area = [c.row, c.column, c.row + c.height - 1, c.column + c.width - 1];
        out.push({ k: "unmerge", s, a }, { k: "merge", s, a, how: "cells" });
      }
    return out;
  }
  // Whether nobody has put anything there.
  blank(op: Shift) {
    const i = this.index(op.s);
    if (i < 0) return true;
    const [rows, columns] = this.size(op.s);
    for (let n = op.at; n < op.at + op.n; n++) {
      const cells = op.k === "dr" ? [...this.model.getColumnsWithData(i, n)].map((c) => [n, c]) : [...this.model.getRowsWithData(i, n)].map((r) => [r, n]);
      if (n <= (op.k === "dr" ? rows : columns) && cells.some(([r, c]) => this.model.getCellContent(i, r, c) !== "")) return false;
    }
    return true;
  }
}

// What takes a change back, in this order. A part may be worked out late.
type Part = Op[] | (() => Op[]);
export type Undo = { parts: Part[] };
export const isLate = (part: Part): part is () => Op[] => typeof part === "function";

// The engine's rule as it takes one: those that color cells have a look.
const withLook = (rule: CfRule, format: Dxf): CfRuleInput => {
  switch (rule.type) {
    case "ColorScale":
    case "DataBar":
    case "IconSet":
    case "IconRating":
      return rule;
    default:
      return { ...rule, format };
  }
};
const dropRules = (model: Model, i: number) => {
  for (let n = model.getConditionalFormattingList(i).length; n > 0; n--) model.deleteConditionalFormatting(i, 0);
};

const lasting = (text: string, by: number) => !text.startsWith("=") || relativeFormula(relativeFormula(text, by, 0, true), -by, 0, true) === text;
// Whether rows can change places: no merged cells, nothing one formula fills.
export function movable(m: Model, i: number, a: Area): "merged" | "filled" | true {
  if (m.getMergedCells(i).some((b) => b.row <= a[2] && b.row + b.height > a[0] && b.column <= a[3] && b.column + b.width > a[1])) return "merged";
  for (let r = a[0]; r <= a[2]; r++)
    for (const c of m.getColumnsWithData(i, r)) {
      if (c < a[1] || c > a[3]) continue;
      const array = m.getCellArrayStructure(i, r, c);
      if (inBlock(array) && !("DynamicAnchor" in array && array.DynamicAnchor.every((n) => n === 1))) return "filled";
    }
  return true;
}

function styleValue(style: CellStyle, path: string): string {
  const [group, key] = path.split(".");
  if (group === "num_fmt") return style.num_fmt;
  const parts = new Map<string, Partial<CellStyle["font"] | CellStyle["border"] | CellStyle["alignment"]>>([
    ["font", style.font],
    ["fill", style.fill],
    ["border", style.border],
    ["alignment", style.alignment],
  ]);
  const from = new Map<string, Color | boolean | number | CellStyle["border"]["left"]>(Object.entries(parts.get(group) ?? {}));
  const value = from.get(key === "size" || key === "size_delta" ? "sz" : key);
  if (value === undefined || value === null) return group === "alignment" ? (key === "horizontal" ? "general" : key === "vertical" ? "bottom" : "false") : key === "color" ? "" : "false";
  if (key === "horizontal" && style.alignment) return alignName(style.alignment.horizontal);
  return Array.isArray(value) ? JSON.stringify(value) : String(value);
}
