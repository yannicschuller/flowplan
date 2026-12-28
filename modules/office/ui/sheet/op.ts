// What a workbook has besides the engine's cells – charts, conditional
// formats, dropdown lists – and the records that change it (ops.ts). Types only.
import type { Area, Rename, Shift } from "./refs";
import type { BorderArea, CellStyle, CfRuleInput, Link } from "@ironcalc/wasm";

// A corner: row, column (from 1) and how far into that cell, down and right,
// in the engine's pixels.
export type Corner = [number, number, number, number];
// Between two cells it grows with them, otherwise it keeps its size. `size`:
// how large it was made, for when all its cells go.
export type Place = { from: Corner; to?: Corner; size: [number, number]; fixed?: true };
export type Kind = "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
// What Flowplan does not draw: named, with its place kept.
export type Foreign = "3d" | "stock" | "radar" | "surface" | "bubble" | "combo" | "ofPie" | "log" | "newer" | "unknown";
// Cells (`f`, as in files: Sheet1!$A$1:$A$5), a text, or values a file has
// without cells of its own.
export type Source = { f?: string; text?: string; values?: (string | number | null)[]; format?: string };
export type Axis = {
  // {}: named without a text of its own.
  title?: Source;
  min?: number;
  max?: number;
  major?: number;
  // Without one: as the cells.
  format?: string;
  hidden?: true;
  // No labels, or all of them at the edge.
  labels?: "none" | "low" | "high";
  grid?: true;
  reverse?: true;
  // The other axis is at its end.
  end?: true;
  // Days, months or years apart.
  date?: "days" | "months" | "years";
};
export type Series = {
  name?: Source;
  cat?: Source;
  val: Source;
  // "#RRGGBB", with two more digits where it is see-through, or "none".
  color?: string;
  points?: Record<string, string>;
  // Of lines: only points, only the line, curved.
  line?: "none";
  marker?: true;
  smooth?: true;
  width?: number;
  labels?: Labels;
};
export type Labels = { value?: true; percent?: true; category?: true; series?: true };
export type Legend = "r" | "l" | "t" | "b" | "tr";
export type Spec = {
  kind: Kind | "other";
  what?: Foreign;
  group?: "stacked" | "percent";
  // {}: named after its only series.
  title?: Source;
  legend?: Legend;
  // Series without a line in the legend.
  unnamed?: number[];
  x?: Axis;
  y?: Axis;
  series: Series[];
  // Between the columns of two categories, in percent of one column.
  gap?: number;
  overlap?: number;
  hole?: number;
  angle?: number;
  // Every point in a color of its own.
  varied?: true;
  // The first and last point at the edges.
  edge?: true;
  blanks?: "zero" | "span";
  // Hidden rows are shown, too.
  hidden?: true;
  labels?: Labels;
  // The file's own; without one it is the sheet's paper.
  paper?: string;
  // In points.
  size?: number;
  titleSize?: number;
  // Of a pivot table: its cells are not chosen here.
  pivot?: true;
};
export type ChartBody = { at: Place; spec: Spec; src?: string };
export type Chart = ChartBody & { id: string };
export type ChartOp = { k: "chart"; s: string; id: string; at?: Place; spec?: Spec; src?: string; z?: number; gone?: true };

// `src`: the rule of the file it was read from, as long as nobody changed
// what it says; it is written back word for word (write.ts).
export type RuleBody = { areas: Area[]; rule: CfRuleInput; src?: number };
export type Rule = RuleBody & { id: string };
// What cells may be chosen from: "a,b" in quotes or cells (`A1:A5`, a name,
// INDIRECT …). `strict`: what happens to anything else that is typed; `more`:
// its other attributes in files. A cell is in one list at most.
export type ListBody = { formula: string; strict: "stop" | "warning" | "information" | "none"; more?: Record<string, string> };
export type List = ListBody & { areas: Area[] };
// `drawn`: the charts of the file are among its own, too (sessions from
// before that leave them in the file).
export type Own = { rules?: Record<string, Rule[]>; lists?: Record<string, List[]>; charts?: Record<string, Chart[]>; drawn?: true };

export type ClipCell = { text: string; style: CellStyle; is_spill?: boolean };
export type Op =
  // Typed as in the language `l` ("de", "en" …): 1,5 and =SUMME(A1;B1).
  | { k: "in"; s: string; r: number; c: number; t: string; l: string }
  | { k: "array"; s: string; a: Area; t: string; l: string }
  // Cells as they are to be: content (null: stays) and style (index, -1: stays).
  | { k: "cells"; s: string; r: number; c: number; t: (string | null)[][]; y: number[][]; styles: CellStyle[]; l: string }
  // Rows of an area in another order: which of them (from 0) comes first ….
  | { k: "sort"; s: string; a: Area; order: number[] }
  | { k: "clear"; s: string; a: Area; what: "contents" | "formatting" | "all" }
  | { k: "style"; s: string; a: Area; p: string; v: string }
  | { k: "border"; s: string; a: Area; b: BorderArea }
  | { k: "brush"; s: string; a: Area; m: CellStyle[][] }
  | { k: "paste"; s: string; a: Area; from: string; fa: Area; cells: [number, [number, ClipCell][]][]; cut: boolean; l: string }
  | { k: "fill"; s: string; a: Area; to: number; by: "rows" | "columns" }
  | { k: "width" | "height"; s: string; from: number; to: number; px: number }
  | { k: "hide"; s: string; by: "rows" | "columns"; from: number; to: number; on: boolean }
  | { k: "merge"; s: string; a: Area; how: "cells" | "center" | "across" | "down" }
  | { k: "unmerge"; s: string; a: Area }
  | { k: "freeze"; s: string; by: "rows" | "columns"; n: number }
  | { k: "grid"; s: string; on: boolean }
  | { k: "link"; s: string; r: number; c: number; link: Link | null }
  | { k: "add"; s: string; name: string }
  | { k: "copy"; s: string; of: string }
  | { k: "drop"; s: string }
  | { k: "colour"; s: string; v: string }
  // A conditional format by its name (own.ts): made or changed, or gone.
  // `at`: its place among the sheet's; without it stays, or comes first.
  | { k: "rule"; s: string; id: string; rule: RuleBody | null; at?: number }
  // What cells are chosen from (own.ts); null: anything goes.
  | { k: "list"; s: string; a: Area; list: ListBody | null }
  // A chart by its name (charts.ts): made with its place and what it shows,
  // later only what changed of the two.
  | ChartOp
  | { k: "show"; s: string; on: boolean }
  | { k: "move"; s: string; to: number }
  | Rename
  | Shift;
