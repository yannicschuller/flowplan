// Conditional formats between the file's XML, the engine and Flowplan's own
// rules (own.ts). Rules the engine cannot show stay in the file as they are
// and are no rules here.
import type { CfRuleInput, Cfvo, Color, Dxf, Icon, IconThreshold, Model, PeriodType, ValueOperator } from "@ironcalc/wasm";
import { areaName, areaOf, cellName, type Area } from "./refs";
import { corner, some } from "./own";
import type { RuleBody } from "./op";
import { child, children, escape, type Tag } from "./package";
import { bare, colourOf } from "./xml-values";

export const areaList = (text: string): Area[] => some(text.trim().split(/\s+/).map(areaOf));
export const areaNames = (areas: Area[]) => areas.map(areaName).join(" ");

// ---- The engine ----

// Into a model that speaks English and has no rules on this sheet. The first
// one counts first; the engine puts the newest in front.
export function addRules(model: Model, i: number, rules: RuleBody[]) {
  for (const { areas, rule } of [...rules].reverse()) {
    try {
      model.addConditionalFormatting(i, areaNames(areas), rule);
    } catch (error) {
      // One that speaks of cells that are gone.
      if (error instanceof WebAssembly.RuntimeError) throw error;
    }
  }
}

// ---- Icons ----

const [GREEN, YELLOW, RED, GREY] = ["#8CB354", "#F8CD3D", "#EC5753", "#808080"];
const same = (icon: Icon, ...colours: string[]): [Icon, string][] => colours.map((colour) => [icon, colour]);
// From the lowest to the highest, by the name in files.
interface IconSets {
  [name: string]: [Icon, string][];
}
export const ICONS: IconSets = {
  "3Arrows": [["ArrowDown", RED], ["ArrowRight", YELLOW], ["ArrowUp", GREEN]],
  "3ArrowsGray": [["ArrowDown", GREY], ["ArrowRight", GREY], ["ArrowUp", GREY]],
  "3Flags": same("Flag", RED, YELLOW, GREEN),
  "3TrafficLights1": same("Circle", RED, YELLOW, GREEN),
  "3TrafficLights2": same("Circle", RED, YELLOW, GREEN),
  "3Signs": [["Rhombus", RED], ["TriangleUpFilled", YELLOW], ["Circle", GREEN]],
  "3Symbols": [["Cross", RED], ["Exclamation", YELLOW], ["Check", GREEN]],
  "3Symbols2": [["Cross", RED], ["Exclamation", YELLOW], ["Check", GREEN]],
  "4Arrows": [["ArrowDown", RED], ["ArrowAngleDown", YELLOW], ["ArrowAngleUp", YELLOW], ["ArrowUp", GREEN]],
  "4ArrowsGray": [["ArrowDown", GREY], ["ArrowAngleDown", GREY], ["ArrowAngleUp", GREY], ["ArrowUp", GREY]],
  "4RedToBlack": same("Circle", "#333333", GREY, "#F4A7A5", RED),
  "4TrafficLights": same("Circle", "#333333", RED, YELLOW, GREEN),
  "5Arrows": [["ArrowDown", RED], ["ArrowAngleDown", YELLOW], ["ArrowRight", YELLOW], ["ArrowAngleUp", YELLOW], ["ArrowUp", GREEN]],
  "5ArrowsGray": [["ArrowDown", GREY], ["ArrowAngleDown", GREY], ["ArrowRight", GREY], ["ArrowAngleUp", GREY], ["ArrowUp", GREY]],
};
export const iconSet = (name: string): IconThreshold[] => ICONS[name].map(([icon, color], n, all) => ({ icon, color, cfvo: { Percent: Math.round((n * 100) / all.length) }, is_strict: true }));
type IconSetName = { name: string; reversed: boolean };
export function iconSetName(thresholds: IconThreshold[]): IconSetName {
  const key = (list: { icon: Icon; color: Color }[]) => list.map((t) => `${t.icon}${String(t.color)}`).join();
  const [there, back] = [key(thresholds), key([...thresholds].reverse())];
  for (const [name, list] of Object.entries(ICONS)) {
    const own = key(list.map(([icon, color]) => ({ icon, color })));
    if (own === there || own === back) return { name, reversed: own !== there };
  }
  return { name: `${thresholds.length > 4 ? 5 : thresholds.length > 3 ? 4 : 3}Arrows`, reversed: false };
}

// ---- Reading ----

const OPERATORS = new Map<string, ValueOperator>([["equal", "Equal"], ["notEqual", "NotEqual"], ["greaterThan", "GreaterThan"], ["greaterThanOrEqual", "GreaterThanOrEqual"], ["lessThan", "LessThan"], ["lessThanOrEqual", "LessThanOrEqual"], ["between", "Between"], ["notBetween", "NotBetween"]]);
const PERIODS = new Map<string, PeriodType>([["yesterday", "Yesterday"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["last7Days", "Last7Days"], ["lastWeek", "LastWeek"], ["thisWeek", "ThisWeek"], ["nextWeek", "NextWeek"], ["lastMonth", "LastMonth"], ["thisMonth", "ThisMonth"], ["nextMonth", "NextMonth"]]);
// null: shown without this rule; the file keeps it.
export function ruleOf(tag: Tag, dxfs: Dxf[]): CfRuleInput | null {
  const { type, operator, text, rank, percent, bottom, aboveAverage, timePeriod } = tag.at;
  const formulas = children(tag, "formula").map((f) => bare(f.text));
  const yes = (value: string | undefined) => value === "1" || value === "true";
  const common = { format: dxfs[+(tag.at.dxfId ?? -1)] ?? {}, stop_if_true: yes(tag.at.stopIfTrue) };
  const cfvo = (t: Tag): Cfvo => {
    const n = Number(t.at.val);
    if (t.at.type === "min") return "Min";
    if (t.at.type === "max") return "Max";
    if (t.at.type === "percent") return { Percent: n || 0 };
    if (t.at.type === "percentile") return { Percentile: n || 0 };
    return t.at.type === "num" && Number.isFinite(n) ? { Number: n } : { Formula: String(t.at.val) };
  };
  switch (type) {
    case "cellIs": {
      const compared = OPERATORS.get(operator);
      return compared && formulas[0] ? { type: "CellIs", operator: compared, formula: formulas[0], formula2: formulas[1] ?? null, ...common } : null;
    }
    case "expression":
      return formulas[0] ? { type: "Formula", formula: formulas[0], ...common } : null;
    case "containsText":
    case "notContainsText":
    case "beginsWith":
    case "endsWith":
      return text ? { type: "Text", operator: ({ containsText: "Contains", notContainsText: "DoesNotContain", beginsWith: "BeginsWith", endsWith: "EndsWith" } as const)[type], value: text, ...common } : null;
    case "duplicateValues":
      return { type: "DuplicateValues", ...common };
    case "uniqueValues":
      return { type: "UniqueValues", ...common };
    case "containsBlanks":
      return { type: "Blanks", ...common };
    case "notContainsBlanks":
      return { type: "NotBlanks", ...common };
    case "containsErrors":
      return { type: "Errors", ...common };
    case "notContainsErrors":
      return { type: "NoErrors", ...common };
    case "top10":
      return { type: yes(bottom) ? "Bottom10" : "Top10", rank: +(rank ?? 10), percent: yes(percent), ...common };
    case "aboveAverage":
      return { type: aboveAverage === "0" ? "BelowAverage" : "AboveAverage", ...common };
    case "timePeriod": {
      const period = PERIODS.get(timePeriod);
      return period ? { type: "TimePeriod", time_period: period, date1: null, date2: null, ...common } : null;
    }
    case "colorScale": {
      const scale = child(tag, "colorScale"),
        colours = children(scale, "color");
      return { type: "ColorScale", thresholds: children(scale, "cfvo").map((t, i) => ({ cfvo: cfvo(t), color: colourOf(colours[i]) })) };
    }
    case "dataBar": {
      const bar = child(tag, "dataBar"),
        [min, max] = children(bar, "cfvo");
      const colour = colourOf(child(bar, "color"));
      return min && max ? { type: "DataBar", min: cfvo(min), max: cfvo(max), positive_color: colour, negative_color: "#FF0000", is_gradient: true, show_value: bar!.at.showValue !== "0" } : null;
    }
    case "iconSet": {
      const set = child(tag, "iconSet"),
        icons = ICONS[set?.at.iconSet ?? "3TrafficLights1"],
        limits = children(set, "cfvo");
      if (!icons || icons.length !== limits.length) return null;
      const order = yes(set!.at.reverse) ? [...icons].reverse() : icons;
      return { type: "IconSet", thresholds: limits.map((t, n) => ({ icon: order[n][0], color: order[n][1], cfvo: cfvo(t), is_strict: t.at.gte !== "0" })), show_value: set!.at.showValue !== "0" };
    }
    default:
      return null;
  }
}

// ---- Writing ----

const colour = (tag: string, value: Color) => (Array.isArray(value) ? `<${tag} theme="${value[0]}"${value[1] ? ` tint="${value[1]}"` : ""}/>` : value ? `<${tag} rgb="FF${value.replace("#", "").toUpperCase()}"/>` : "");
// The look of the cells a rule is about, for the file's list of them.
export function dxfXml({ font, fill, border, num_fmt }: Dxf): string {
  const flag = (name: string, on: boolean | undefined) => (on === undefined ? "" : on ? `<${name}/>` : `<${name}${name === "u" ? ' val="none"' : ' val="0"'}/>`);
  const letters = font ? flag("b", font.b) + flag("i", font.i) + flag("strike", font.strike) + flag("u", font.u) + colour("color", font.color) : "";
  const side = (name: "left" | "right" | "top" | "bottom") => (border?.[name] ? `<${name} style="${escape(border[name]!.style)}">${colour("color", border[name]!.color)}</${name}>` : "");
  const lines = side("left") + side("right") + side("top") + side("bottom");
  return `<dxf>${letters ? `<font>${letters}</font>` : ""}${num_fmt ? `<numFmt numFmtId="${num_fmt.num_fmt_id}" formatCode="${escape(num_fmt.format_code)}"/>` : ""}${fill?.color ? `<fill><patternFill patternType="solid">${colour("fgColor", fill.color)}${colour("bgColor", fill.color)}</patternFill></fill>` : ""}${lines ? `<border>${lines}</border>` : ""}</dxf>`;
}
const nameIn = <T>(list: Map<string, T>, value: T) => [...list].find(([, own]) => own === value)?.[0];
const limitXml = (v: Cfvo | null, otherwise: "min" | "max", formula: (text: string) => string, more = ""): string => {
  const [type, value] = !v || v === "Min" || v === "Max" ? [v ? v.toLowerCase() : otherwise, ""] : "Number" in v ? ["num", v.Number] : "Percent" in v ? ["percent", v.Percent] : "Percentile" in v ? ["percentile", v.Percentile] : ["formula", formula(v.Formula)];
  return `<cfvo type="${type}"${value === "" ? "" : ` val="${escape(String(value))}"`}${more}/>`;
};
// `formula`: as files spell the names of functions. `look`: the number of a
// look among the file's.
export function ruleXml({ areas, rule }: RuleBody, priority: number, formula: (text: string) => string, look: (dxf: Dxf) => number): string {
  const cell = cellName(...corner(areas));
  const text = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const write = (at: string, formulas: string[] = [], inner = "") => {
    const common = "format" in rule ? ` dxfId="${look(rule.format)}"${rule.stop_if_true ? ' stopIfTrue="1"' : ""}` : "";
    const body = formulas.map((f) => `<formula>${escape(f)}</formula>`).join("") + inner;
    return `<cfRule ${at}${common} priority="${priority}"${body ? `>${body}</cfRule>` : "/>"}`;
  };
  switch (rule.type) {
    case "CellIs":
      return write(`type="cellIs" operator="${nameIn(OPERATORS, rule.operator)}"`, [rule.formula, ...(rule.formula2 === null ? [] : [rule.formula2])].map(formula));
    case "Formula":
      return write('type="expression"', [formula(rule.formula)]);
    case "Text": {
      const v = text(rule.value),
        at = ` text="${escape(rule.value)}"`;
      if (rule.operator === "Contains") return write(`type="containsText" operator="containsText"${at}`, [`NOT(ISERROR(SEARCH(${v},${cell})))`]);
      if (rule.operator === "DoesNotContain") return write(`type="notContainsText" operator="notContains"${at}`, [`ISERROR(SEARCH(${v},${cell}))`]);
      if (rule.operator === "BeginsWith") return write(`type="beginsWith" operator="beginsWith"${at}`, [`LEFT(${cell},LEN(${v}))=${v}`]);
      if (rule.operator === "EndsWith") return write(`type="endsWith" operator="endsWith"${at}`, [`RIGHT(${cell},LEN(${v}))=${v}`]);
      return write('type="cellIs" operator="equal"', [v]);
    }
    case "TimePeriod":
      return write(`type="timePeriod" timePeriod="${nameIn(PERIODS, rule.time_period) ?? "today"}"`, [periodFormula(rule.time_period, cell)]);
    case "DuplicateValues":
      return write('type="duplicateValues"');
    case "UniqueValues":
      return write('type="uniqueValues"');
    case "Blanks":
      return write('type="containsBlanks"', [`LEN(TRIM(${cell}))=0`]);
    case "NotBlanks":
      return write('type="notContainsBlanks"', [`LEN(TRIM(${cell}))>0`]);
    case "Errors":
      return write('type="containsErrors"', [`ISERROR(${cell})`]);
    case "NoErrors":
      return write('type="notContainsErrors"', [`NOT(ISERROR(${cell}))`]);
    case "AboveAverage":
      return write('type="aboveAverage"');
    case "BelowAverage":
      return write('type="aboveAverage" aboveAverage="0"');
    case "Top10":
    case "Bottom10":
      return write(`type="top10"${rule.percent ? ' percent="1"' : ""}${rule.type === "Bottom10" ? ' bottom="1"' : ""} rank="${rule.rank}"`);
    case "ColorScale":
      return write('type="colorScale"', [], `<colorScale>${rule.thresholds.map((t, n) => limitXml(t.cfvo, n ? "max" : "min", formula)).join("")}${rule.thresholds.map((t) => colour("color", t.color)).join("")}</colorScale>`);
    case "DataBar":
      return write('type="dataBar"', [], `<dataBar${rule.show_value ? "" : ' showValue="0"'}>${limitXml(rule.min, "min", formula)}${limitXml(rule.max, "max", formula)}${colour("color", rule.positive_color)}</dataBar>`);
    case "IconSet": {
      const { name, reversed } = iconSetName(rule.thresholds);
      return write('type="iconSet"', [], `<iconSet iconSet="${name}"${reversed ? ' reverse="1"' : ""}${rule.show_value ? "" : ' showValue="0"'}>${rule.thresholds.map((t) => limitXml(t.cfvo === "Min" ? { Percent: 0 } : t.cfvo, "min", formula, t.is_strict ? "" : ' gte="0"')).join("")}</iconSet>`);
    }
    default:
      return "";
  }
}
function periodFormula(period: string, cell: string): string {
  const day = `ROUNDDOWN(${cell},0)`,
    month = (step: string) => `AND(MONTH(${cell})=MONTH(EDATE(TODAY(),${step})),YEAR(${cell})=YEAR(EDATE(TODAY(),${step})))`;
  switch (period) {
    case "Yesterday":
      return `FLOOR(${cell},1)=TODAY()-1`;
    case "Tomorrow":
      return `FLOOR(${cell},1)=TODAY()+1`;
    case "Last7Days":
      return `AND(TODAY()-FLOOR(${cell},1)<=6,FLOOR(${cell},1)<=TODAY())`;
    case "LastWeek":
      return `AND(TODAY()-${day}>=(WEEKDAY(TODAY())),TODAY()-${day}<(WEEKDAY(TODAY())+7))`;
    case "ThisWeek":
      return `AND(TODAY()-${day}<=WEEKDAY(TODAY())-1,${day}-TODAY()<=7-WEEKDAY(TODAY()))`;
    case "NextWeek":
      return `AND(${day}-TODAY()>(7-WEEKDAY(TODAY())),${day}-TODAY()<(15-WEEKDAY(TODAY())))`;
    case "LastMonth":
      return month("0-1");
    case "ThisMonth":
      return month("0");
    case "NextMonth":
      return month("0+1");
    default:
      return `FLOOR(${cell},1)=TODAY()`;
  }
}
