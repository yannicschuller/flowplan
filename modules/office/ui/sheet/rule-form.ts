// A conditional format as its form shows it, and back.
import type { CfRuleInput, Cfvo, Color, ColorScaleThreshold, Dxf, PeriodType, TextOperator, ValueOperator } from "@ironcalc/wasm";
import { iconSet, iconSetName } from "./rules";

export const VALUES = new Map<Kind, ValueOperator>([["gt", "GreaterThan"], ["ge", "GreaterThanOrEqual"], ["lt", "LessThan"], ["le", "LessThanOrEqual"], ["eq", "Equal"], ["ne", "NotEqual"], ["between", "Between"], ["outside", "NotBetween"]]);
export const TEXTS = new Map<Kind, TextOperator>([["contains", "Contains"], ["lacks", "DoesNotContain"], ["begins", "BeginsWith"], ["ends", "EndsWith"]]);
type Plain = "DuplicateValues" | "UniqueValues" | "Blanks" | "NotBlanks" | "Errors" | "NoErrors" | "AboveAverage" | "BelowAverage";
const PLAIN = new Map<Kind, Plain>([["duplicates", "DuplicateValues"], ["unique", "UniqueValues"], ["blank", "Blanks"], ["filled", "NotBlanks"], ["errors", "Errors"], ["fine", "NoErrors"], ["above", "AboveAverage"], ["below", "BelowAverage"]]);
export type Kind = "duplicates" | "unique" | "blank" | "filled" | "errors" | "fine" | "above" | "below" | "gt" | "ge" | "lt" | "le" | "eq" | "ne" | "between" | "outside" | "contains" | "lacks" | "begins" | "ends" | "date" | "top" | "bottom" | "scale" | "bar" | "icons" | "formula";
export type Limit = { by: "edge" | "number" | "percent" | "percentile" | "formula"; value: string };
export type Draft = {
  kind: Kind;
  a: string;
  b: string;
  period: PeriodType;
  rank: string;
  percent: boolean;
  look: Dxf;
  stop: boolean;
  points: { limit: Limit; color: string }[];
  bar: string;
  icons: string;
  reversed: boolean;
  values: boolean;
  // What the form does not show stays.
  was?: CfRuleInput;
};
export const SCALES = [
  ["#F8696B", "#FFEB84", "#63BE7B"],
  ["#63BE7B", "#FFEB84", "#F8696B"],
  ["#F8696B", "#FFFFFF", "#5A8AC6"],
  ["#FFFFFF", "#63BE7B"],
  ["#FFFFFF", "#F8696B"],
  ["#FFEF9C", "#63BE7B"],
];
export const BARS = ["#638EC6", "#63C384", "#FF555A", "#FFB628", "#008AEF", "#D6007B"];
export const LOOKS: Dxf[] = [
  { font: { color: "#9C0006" }, fill: { color: "#FFC7CE" } },
  { font: { color: "#9C5700" }, fill: { color: "#FFEB9C" } },
  { font: { color: "#006100" }, fill: { color: "#C6EFCE" } },
  { font: { color: "#1F4E79" }, fill: { color: "#D0E3FA" } },
  { font: { color: "#9C0006" } },
  { font: { b: true } },
];
const edge: Limit = { by: "edge", value: "" };
const middle: Limit = { by: "percentile", value: "50" };
const points = (colors: string[]) => colors.map((color, n) => ({ limit: n && n < colors.length - 1 ? middle : edge, color }));
export const scaled = (colors: string[], old: Draft["points"]): Draft["points"] => (old.length === colors.length ? old.map((point, n) => ({ ...point, color: colors[n] })) : points(colors));
export const fresh = (): Draft => ({ kind: "gt", a: "", b: "", period: "Today", rank: "10", percent: false, look: LOOKS[0], stop: false, points: points(SCALES[0]), bar: BARS[0], icons: "3TrafficLights1", reversed: false, values: true });

const kindIn = <T extends string>(list: Map<Kind, T>, value: T) => [...list].find(([, own]) => own === value)?.[0];
type Say = (formula: string) => string;
const limitOf = (v: Cfvo, say: Say): Limit => (v === "Min" || v === "Max" ? edge : "Number" in v ? { by: "number", value: say(String(v.Number)) } : "Percent" in v ? { by: "percent", value: say(String(v.Percent)) } : "Percentile" in v ? { by: "percentile", value: say(String(v.Percentile)) } : { by: "formula", value: say(v.Formula) });
// `typed`: a formula as a person types it (terms.ts).
export function draftOf(rule: CfRuleInput, typed: Say, hex: (color: Color) => string): Draft {
  const draft = fresh();
  draft.was = rule;
  if ("format" in rule) Object.assign(draft, { look: rule.format, stop: rule.stop_if_true });
  switch (rule.type) {
    case "CellIs":
      return { ...draft, kind: kindIn(VALUES, rule.operator) ?? draft.kind, a: typed(rule.formula), b: rule.formula2 === null ? "" : typed(rule.formula2) };
    case "Text":
      return rule.operator in { Contains: 1, DoesNotContain: 1, BeginsWith: 1, EndsWith: 1 } ? { ...draft, kind: kindIn(TEXTS, rule.operator) ?? draft.kind, a: rule.value } : { ...draft, kind: "eq", a: rule.value };
    case "TimePeriod":
      return { ...draft, kind: "date", period: rule.time_period };
    case "Formula":
      // A formula is one also where it says a number.
      return { ...draft, kind: "formula", a: typed(rule.formula).replace(/^(?!=)/, "=") };
    case "Top10":
    case "Bottom10":
      return { ...draft, kind: rule.type === "Top10" ? "top" : "bottom", rank: String(rule.rank), percent: rule.percent };
    case "ColorScale":
      return { ...draft, kind: "scale", points: rule.thresholds.map((t) => ({ limit: limitOf(t.cfvo, typed), color: hex(t.color) })) };
    case "DataBar":
      return { ...draft, kind: "bar", bar: hex(rule.positive_color), values: rule.show_value };
    case "IconSet": {
      const { name, reversed } = iconSetName(rule.thresholds);
      return { ...draft, kind: "icons", icons: name, reversed, values: rule.show_value };
    }
    case "IconRating":
      return { ...draft, kind: "icons" };
    default:
      return { ...draft, kind: kindIn(PLAIN, rule.type) ?? draft.kind };
  }
}
// null: something is missing or is no formula. `english`: what somebody
// typed, as a formula (terms.ts).
export function ruleOfDraft(draft: Draft, english: (typed: string) => string | null): CfRuleInput | null {
  const { kind, was } = draft,
    common = { format: draft.look, stop_if_true: draft.stop };
  const operator = VALUES.get(kind),
    said = TEXTS.get(kind),
    plain = PLAIN.get(kind);
  if (operator) {
    const formula = english(draft.a),
      two = kind === "between" || kind === "outside",
      formula2 = two ? english(draft.b) : null;
    return formula === null || (two && formula2 === null) ? null : { type: "CellIs", operator, formula, formula2, ...common };
  }
  if (said) return draft.a ? { type: "Text", operator: said, value: draft.a, ...common } : null;
  if (plain) return { type: plain, ...common };
  switch (kind) {
    case "date":
      return { type: "TimePeriod", time_period: draft.period, date1: null, date2: null, ...common };
    case "top":
    case "bottom": {
      const rank = Number(draft.rank);
      return Number.isInteger(rank) && rank > 0 && rank <= (draft.percent ? 100 : 1000) ? { type: kind === "top" ? "Top10" : "Bottom10", rank, percent: draft.percent, ...common } : null;
    }
    case "formula": {
      const formula = english(draft.a.trim().replace(/^(?!=)/, "="));
      return formula === null ? null : { type: "Formula", formula, ...common };
    }
    case "scale": {
      const thresholds: ColorScaleThreshold[] = [];
      for (const [n, { limit, color }] of draft.points.entries()) {
        const cfvo = limit.by === "edge" ? (n ? "Max" : "Min") : limitFor(limit, english);
        if (!cfvo) return null;
        thresholds.push({ cfvo, color });
      }
      return { type: "ColorScale", thresholds };
    }
    case "bar": {
      const bar = { type: "DataBar", min: "Min", max: "Max", negative_color: "#FF0000", is_gradient: true } as const;
      return { ...bar, ...(was?.type === "DataBar" ? was : bar), positive_color: draft.bar, show_value: draft.values };
    }
    case "icons": {
      const before = was?.type === "IconSet" ? iconSetName(was.thresholds) : null;
      if (was?.type === "IconSet" && before!.name === draft.icons && before!.reversed === draft.reversed) return { ...was, show_value: draft.values };
      const thresholds = iconSet(draft.icons),
        order = draft.reversed ? [...thresholds].reverse() : thresholds;
      return { type: "IconSet", thresholds: thresholds.map((t, n) => ({ ...t, icon: order[n].icon, color: order[n].color })), show_value: draft.values };
    }
    default:
      return null;
  }
}
function limitFor({ by, value }: Limit, english: (typed: string) => string | null): Cfvo | null {
  const formula = english(value);
  if (formula === null) return null;
  if (by === "formula") return { Formula: formula };
  const n = Number(formula);
  if (!Number.isFinite(n) || (by !== "number" && (n < 0 || n > 100))) return null;
  return by === "number" ? { Number: n } : by === "percent" ? { Percent: n } : { Percentile: n };
}
