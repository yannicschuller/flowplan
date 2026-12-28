// What people type in a form for a value or a formula, and how rules and
// lists keep it: in English, without "=" (own.ts). The engine translates,
// in a copy of the workbook that knows its sheets and names.
import type { Model } from "@ironcalc/wasm";
import { LAST_COLUMN, LAST_ROW } from "./refs";
import { unmarked, type SheetView } from "./view";

type Read = { content: string; type: number; shown: string };
export class Terms {
  private model: Model | null = null;
  private of = "";
  constructor(private view: SheetView) {}
  // A copy that is not anybody's, for a moment. Outside its last cell nothing
  // may stay changed in it.
  scratch(): Model {
    const names = JSON.stringify([this.view.book.sheets().map((sheet) => sheet.name), this.view.live.getDefinedNameList()]);
    if (this.model && this.of === names) return this.model;
    this.free();
    this.of = names;
    return (this.model = this.view.book.engine.fromBytes(this.view.live.toBytes(), "en"));
  }
  private speak(language: string) {
    this.model!.setLanguage(language);
    this.model!.setLocale(language);
  }
  private input(text: string, from: string, to: string): Read {
    const m = this.scratch(),
      i = this.view.index,
      cell = { sheet: i, row: LAST_ROW, column: LAST_COLUMN, width: 1, height: 1 };
    m.updateRangeStyle(cell, "num_fmt", "general");
    this.speak(from);
    m.setUserInput(i, LAST_ROW, LAST_COLUMN, text);
    const type = m.getCellType(i, LAST_ROW, LAST_COLUMN),
      shown = m.getFormattedCellValue(i, LAST_ROW, LAST_COLUMN);
    // Dates are written as the numbers they are.
    m.updateRangeStyle(cell, "num_fmt", "general");
    this.speak(to);
    const content = m.getCellContent(i, LAST_ROW, LAST_COLUMN);
    m.rangeClearContents(i, LAST_ROW, LAST_COLUMN, LAST_ROW, LAST_COLUMN);
    return { content, type, shown };
  }
  // "5,5", "14.3.2027", "Hallo", "=A1": as a formula; null: not a formula.
  english(typed: string): string | null {
    const text = typed.trim();
    if (!text || text === "=") return null;
    const { language } = this.view,
      { content, type, shown } = this.input(text, language, "en");
    if (text.startsWith("=")) return type === 16 && shown === "#ERROR!" ? null : unmarked(content).slice(1);
    return type === 1 ? content : `"${text.replace(/"/g, '""')}"`;
  }
  // As a person would type it.
  typed(formula: string): string {
    if (/^-?\d+(\.\d+)?$/.test(formula)) return this.view.number(Number(formula));
    const text = /^"((?:[^"]|"")*)"$/.exec(formula);
    if (text) return text[1].replace(/""/g, '"');
    return this.view.language === "en" ? `=${formula}` : unmarked(this.input(`=${formula}`, "en", this.view.language).content);
  }
  // For somebody who works with it: what gives its copy back.
  lend(): () => void {
    return () => this.free();
  }
  private free() {
    this.model?.free();
    this.model = null;
  }
}
