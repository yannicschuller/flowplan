// Dropdown lists between files, what people see and what they type.
import type { Model } from "@ironcalc/wasm";
import { areaOf, inBlock, relativeFormula, type Area } from "./refs";
import { corner, listAt } from "./own";
import type { List } from "./op";
import { child, escape, type Attributes, type Tag } from "./package";
import { bare } from "./xml-values";
import { areaList, areaNames } from "./rules";
import type { Book } from "./book";

// ---- Files ----

const OWN = new Set(["type", "sqref", "errorStyle", "showErrorMessage", "uid"]);
const STYLES: List["strict"][] = ["stop", "warning", "information"];
// null: another kind of validation, or cells nobody can read: it only stays.
export function listOf(tag: Tag): List | null {
  if (tag.at.type !== "list") return null;
  const first = child(tag, "formula1"),
    formula = (child(first, "f") ?? first)?.text.trim(),
    areas = areaList(tag.at.sqref ?? child(tag, "sqref")?.text ?? "");
  if (!formula || !areas.length) return null;
  const more = Object.fromEntries(Object.entries(tag.at).filter(([name]) => !OWN.has(name) && !name.includes(":")));
  const stops = tag.at.showErrorMessage === "1" || tag.at.showErrorMessage === "true";
  const list: List = { areas, formula: bare(formula), strict: stops ? (STYLES.find((style) => style === tag.at.errorStyle) ?? "stop") : "none" };
  if (Object.keys(more).length) list.more = more;
  return list;
}
export function listXml({ areas, formula, strict, more = {} }: List, spelled: (formula: string) => string): string {
  const at: Attributes = {};
  if (strict === "warning" || strict === "information") at.errorStyle = strict;
  Object.assign(at, more);
  if (strict !== "none") at.showErrorMessage = "1";
  at.sqref = areaNames(areas);
  return `<dataValidation type="list"${Object.entries(at)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join("")}><formula1>${escape(spelled(formula))}</formula1></dataValidation>`;
}

// ---- Values ----

// Typed ones are written in one text, which files keep this short.
export const LONGEST = 255;
export const typedValues = (formula: string): string[] | null => {
  const text = /^"((?:[^"]|"")*)"$/.exec(formula);
  return text && text[1].replace(/""/g, '"').split(",").map((one) => one.trim()).filter(Boolean);
};
export const typedList = (values: string[]) => `"${values.join(",").replace(/"/g, '""')}"`;
// As shown, and as it is typed into the cell.
export type Choice = { shown: string; typed: string };
const MOST = 5000;

// What of the sheet on the screen (view.ts) is asked here.
type ListView = { book: Book; live: Model; language: string; sheet: string; index: number; within: (a: Area, s?: string) => Area; selection: () => { s: string; r: number; c: number } };
export function choices(view: ListView, list: List, r: number, c: number): Choice[] {
  const typed = typedValues(list.formula);
  if (typed) return typed.map((shown) => ({ shown, typed: shown }));
  const [r0, c0] = corner(list.areas),
    formula = relativeFormula(list.formula, r - r0, c - c0);
  const place = placeOf(view, formula);
  if (place) return read(view, view.live, view.book.index(place.s), view.within(place.a, place.s));
  // Anything else is calculated, in a copy of the workbook.
  const m = view.book.engine.fromBytes(view.live.toBytes(), "en"),
    i = view.index,
    [rows, columns] = view.book.size(view.sheet),
    [y, x] = [rows + 10, columns + 5];
  try {
    m.setLocale("en");
    m.setUserInput(i, y, x, `=${formula}`);
    m.evaluate();
    const array = m.getCellArrayStructure(i, y, x),
      [w, h] = inBlock(array) && "DynamicAnchor" in array ? array.DynamicAnchor : [1, 1];
    m.setLanguage(view.language);
    m.setLocale(view.language);
    if (m.getCellType(i, y, x) === 16) return [];
    return read(view, m, i, [y, x, y + h - 1, x + w - 1], true);
  } catch {
    return [];
  } finally {
    m.free();
  }
}
// "Listen!$A$1:$A$9", or a name that stands for such cells.
function placeOf(view: ListView, formula: string): { s: string; a: Area } | null {
  const m = /^(?:(?:'((?:[^']|'')+)'|([^'!():,"]+))!)?(\$?[A-Z]{1,3}\$?\d*(?::\$?[A-Z]{1,3}\$?\d*)?|\$?\d+:\$?\d+)$/i.exec(formula),
    a = m && areaOf(m[3]);
  if (!a) {
    const name = view.live.getDefinedNameList().find((one) => one.name.toLowerCase() === formula.toLowerCase());
    return name && !new RegExp(`^=?${formula}$`, "i").test(name.formula) ? placeOf(view, name.formula.replace(/^=/, "")) : null;
  }
  const called = (m[1]?.replace(/''/g, "'") ?? m[2])?.toLowerCase(),
    s = called ? view.book.sheets().find((sheet) => sheet.name.toLowerCase() === called)?.id : view.sheet;
  return s ? { s, a } : null;
}
function read(view: ListView, m: Model, i: number, [r1, c1, r2, c2]: Area, results = false): Choice[] {
  const out = new Map<string, Choice>();
  for (let r = r1; r <= r2; r++)
    for (let c = c1; c <= c2 && out.size < MOST; c++) {
      const shown = m.getFormattedCellValue(i, r, c);
      if (!shown.trim() || out.has(shown)) continue;
      const content = m.getCellContent(i, r, c);
      out.set(shown, { shown, typed: results || content.startsWith("=") ? shown : content });
    }
  return [...out.values()];
}

// ---- What is typed ----

const fold = (text: string) => text.trim().replace(/^'/, "").toLocaleLowerCase();
// Among the choices, as it is written there; null: it is none of them.
export function matching(view: ListView, from: Choice[], text: string): string | null {
  const wanted = fold(text);
  const found = from.find((one) => fold(one.shown) === wanted || fold(one.typed) === wanted);
  if (found) return found.typed;
  const number = (value: string) => (/^-?[\d.,]+$/.test(value.trim()) ? Number(view.language === "en" ? value.replace(/,/g, "") : value.replace(/\./g, "").replace(",", ".")) : NaN);
  const n = number(text);
  return Number.isNaN(n) ? null : (from.find((one) => number(one.typed) === n)?.typed ?? null);
}
export const listHere = (view: ListView) => {
  const { s, r, c } = view.selection();
  return listAt(view.book.info, s, r, c);
};
