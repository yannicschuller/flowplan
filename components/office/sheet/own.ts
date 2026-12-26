// What a workbook has besides the engine's cells, kept in its info
// (book.ts): conditional formats, as whole rules with a name of their own
// (the engine only counts them, and takes them apart where they are pasted).
// The same records do the same to it for everybody. Pure functions, no
// engine here.
//
// Formulas are kept as in files: in English, without "=", relative to the
// first row and column of the areas.
import type { CfRuleInput, Cfvo } from "@ironcalc/wasm";
import { isShift, LAST_COLUMN, LAST_ROW, movedArea, relativeFormula, shiftFormula, type Area, type Op, type Structural } from "./ops";

// `src`: the rule of the file it was read from, as long as nobody changed
// what it says; it is written back word for word (write.ts).
export type RuleBody = { areas: Area[]; rule: CfRuleInput; src?: number };
export type Rule = RuleBody & { id: string };
export type Own = { rules?: Record<string, Rule[]> };

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");

// ---- Areas ----

export const some = (areas: (Area | null)[]) => areas.filter((a) => a !== null);

export const cross = (a: Area, b: Area): Area | null => {
  const c: Area = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return c[0] <= c[2] && c[1] <= c[3] ? c : null;
};
export const holds = (areas: Area[], r: number, c: number) => areas.some((a) => r >= a[0] && r <= a[2] && c >= a[1] && c <= a[3]);
const within = (a: Area, b: Area) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
// `a` without `hole`: up to four pieces.
export function without(a: Area, hole: Area): Area[] {
  const c = cross(a, hole);
  if (!c) return [a];
  const out: Area[] = [];
  if (a[0] < c[0]) out.push([a[0], a[1], c[0] - 1, a[3]]);
  if (a[1] < c[1]) out.push([c[0], a[1], c[2], c[1] - 1]);
  if (a[3] > c[3]) out.push([c[0], c[3] + 1, c[2], a[3]]);
  if (a[2] > c[2]) out.push([c[2] + 1, a[1], a[2], a[3]]);
  return out;
}
// One more, without what is covered already; neighbors become one.
export function joined(areas: Area[], more: Area): Area[] {
  if (areas.some((a) => within(more, a))) return areas;
  const rest = areas.filter((a) => !within(a, more));
  const at = rest.findIndex((a) => (a[1] === more[1] && a[3] === more[3] && a[0] <= more[2] + 1 && more[0] <= a[2] + 1) || (a[0] === more[0] && a[2] === more[2] && a[1] <= more[3] + 1 && more[1] <= a[3] + 1));
  if (at < 0) return [...rest, more];
  const [a] = rest.splice(at, 1);
  return joined(rest, [Math.min(a[0], more[0]), Math.min(a[1], more[1]), Math.max(a[2], more[2]), Math.max(a[3], more[3])]);
}
export const corner = (areas: Area[]): [number, number] => [Math.min(...areas.map((a) => a[0])), Math.min(...areas.map((a) => a[1]))];

// ---- Rules ----

export function ruleFormulas(rule: CfRuleInput, change: (formula: string) => string): CfRuleInput {
  const limit = <T extends Cfvo | null>(v: T): T => (v && typeof v === "object" && "Formula" in v ? ({ Formula: change(v.Formula) } as T) : v);
  switch (rule.type) {
    case "CellIs":
      return { ...rule, formula: change(rule.formula), formula2: rule.formula2 === null ? null : change(rule.formula2) };
    case "Formula":
      return { ...rule, formula: change(rule.formula) };
    case "ColorScale":
      return { ...rule, thresholds: rule.thresholds.map((t) => ({ ...t, cfvo: limit(t.cfvo) })) };
    case "IconSet":
      return { ...rule, thresholds: rule.thresholds.map((t) => ({ ...t, cfvo: limit(t.cfvo) })) };
    case "DataBar":
      return { ...rule, min: limit(rule.min), max: limit(rule.max) };
    default:
      return rule;
  }
}
type Bound = { areas: Area[] };
type Change<T> = (one: T, change: (formula: string) => string) => T;
const changeRule = <T extends RuleBody>(one: T, change: (formula: string) => string): T => ({ ...one, rule: ruleFormulas(one.rule, change) });

// On other areas; its formulas mean the same for the cells that stay.
function placed<T extends Bound>(one: T, areas: Area[], formulas: Change<T>): T {
  const [r, c] = corner(one.areas),
    [r2, c2] = corner(areas);
  const next = { ...one, areas };
  return r === r2 && c === c2 ? next : formulas(next, (f) => relativeFormula(f, r2 - r, c2 - c));
}
// After rows or columns came or went, or a sheet has another name. `own`:
// the sheet it is on; `mine`: whether that is the one it happened to.
// null: nothing of it is left.
function shifted<T extends Bound>(one: T, own: string, by: Structural, mine: boolean, formulas: Change<T>): T | null {
  if (isShift(by as Op) && mine && by.k !== "name") {
    if (by.k === "dr" || by.k === "dc") {
      const gone: Area = by.k === "dr" ? [by.at, 1, by.at + by.n - 1, LAST_COLUMN] : [1, by.at, LAST_ROW, by.at + by.n - 1];
      const rest = one.areas.flatMap((a) => without(a, gone));
      if (!rest.length) return null;
      // The formulas speak of the first cell: of the first one that stays.
      const [r, c] = corner(one.areas),
        [r2, c2] = corner(rest);
      if (r !== r2 || c !== c2) one = formulas(one, (f) => relativeFormula(f, r2 - r, c2 - c));
    }
    const areas = some(one.areas.map((a) => movedArea(a, by)));
    if (!areas.length) return null;
    one = { ...one, areas };
  }
  return formulas(one, (f) => shiftFormula(f, own, by));
}
export const shiftedRule = <T extends RuleBody>(rule: T, own: string, by: Structural, mine: boolean) => shifted(rule, own, by, mine, changeRule);
export const placedRule = <T extends RuleBody>(rule: T, areas: Area[]) => placed(rule, areas, changeRule);

// ---- Records ----

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// Everything of the sheets after a record; the same object where nothing
// changed. `name`: how a sheet is called (before the record).
export function after(own: Own, op: Op, name: (s: string) => string): Own {
  const rules = { ...own.rules };
  switch (op.k) {
    case "ir":
    case "ic":
    case "dr":
    case "dc":
    case "name": {
      const by: Structural = op.k === "name" ? { ...op, from: name(op.s) } : { ...op, name: name(op.s) };
      for (const [s, list] of Object.entries(rules)) rules[s] = list.flatMap((rule) => shiftedRule(rule, name(s), by, s === op.s) ?? []);
      break;
    }
    case "copy":
      if (rules[op.of]) rules[op.s] = structuredClone(rules[op.of]);
      break;
    case "drop":
      delete rules[op.s];
      break;
    case "rule": {
      const list = [...(rules[op.s] ?? [])],
        at = list.findIndex((rule) => rule.id === op.id);
      if (at >= 0) list.splice(at, 1);
      if (op.rule) list.splice(Math.max(0, Math.min(list.length, op.at ?? (at < 0 ? 0 : at))), 0, { ...op.rule, id: op.id });
      rules[op.s] = list;
      break;
    }
    case "paste": {
      if (op.from && rules[op.from]) pasteRules(rules, op.from, op.fa, op.s, op.a, op.cut);
      break;
    }
    case "fill": {
      const more = filled(op);
      if (more && rules[op.s])
        rules[op.s] = rules[op.s].map((rule) => {
          const areas = rule.areas.reduce((list, a) => (more.along(a) ? joined(list, more.along(a)!) : list), rule.areas);
          return areas === rule.areas ? rule : placedRule(rule, areas);
        });
      break;
    }
    default:
      return own;
  }
  const next = Object.fromEntries(Object.entries(rules).filter(([, list]) => list.length));
  return { ...own, rules: next };
}
// What a filled area takes along: what holds in the whole width of its source.
function filled(op: Extract<Op, { k: "fill" }>) {
  const rows = op.by === "rows",
    [r1, c1, r2, c2] = op.a;
  const [from, to] = rows ? (op.to > r2 ? [r2 + 1, op.to] : [op.to, r1 - 1]) : op.to > c2 ? [c2 + 1, op.to] : [op.to, c1 - 1];
  if (from > to) return null;
  return {
    along(a: Area): Area | null {
      const c = cross(a, op.a);
      if (!c || (rows ? c[0] !== r1 || c[2] !== r2 : c[1] !== c1 || c[3] !== c2)) return null;
      return rows ? [from, c[1], to, c[3]] : [c[0], from, c[2], to];
    },
  };
}
// Copied cells bring their rules along.
function pasteRules(rules: Record<string, Rule[]>, from: string, fa: Area, s: string, a: Area, cut: boolean) {
  const [dr, dc] = [a[0] - fa[0], a[1] - fa[1]];
  const came = rules[from].flatMap((rule) => {
    const areas = some(rule.areas.map((one) => cross(one, fa)));
    return areas.length ? [{ rule, areas }] : [];
  });
  if (!came.length) return;
  if (cut)
    rules[from] = rules[from].flatMap((rule) => {
      const areas = rule.areas.flatMap((one) => without(one, fa));
      return areas.length ? [areas.length === rule.areas.length && same(areas, rule.areas) ? rule : placedRule(rule, areas)] : [];
    });
  const list = [...(rules[s] ?? [])];
  for (const { rule, areas } of came) {
    const there = areas.map(([a, b, c, d]): Area => [a + dr, b + dc, c + dr, d + dc]);
    // As it would be, had it been made there.
    const { src, ...made } = placedRule(placedRule(rule, areas), there);
    void src;
    const at = list.findIndex((one) => one.id === rule.id || same(placedRule(one, there).rule, made.rule));
    if (at >= 0 && same(placedRule(list[at], there).rule, made.rule)) {
      const wider = there.reduce(joined, list[at].areas);
      if (!same(wider, list[at].areas)) list[at] = placedRule(list[at], wider);
      continue;
    }
    let id = rule.id;
    while (list.some((one) => one.id === id)) id += "+";
    list.push({ ...made, id });
  }
  rules[s] = list;
}

// ---- Back again ----

// The records that make a sheet's own things `old` again where they are `now`.
export function restoring(s: string, old: Own, now: Own): Op[] {
  const [mine, theirs] = [old.rules?.[s] ?? [], now.rules?.[s] ?? []];
  if (mine === theirs || same(mine, theirs)) return [];
  const out: Op[] = theirs.filter((rule) => !mine.some((one) => one.id === rule.id)).map((rule) => ({ k: "rule", s, id: rule.id, rule: null }));
  const order = theirs.filter((rule) => mine.some((one) => one.id === rule.id)).map((rule) => rule.id);
  mine.forEach((rule, at) => {
    const there = theirs.find((one) => one.id === rule.id);
    if (there && order[at] === rule.id && same(there, rule)) return;
    const { id, ...body } = rule,
      was = order.indexOf(id);
    if (was >= 0) order.splice(was, 1);
    order.splice(at, 0, id);
    out.push({ k: "rule", s, id, rule: body, at });
  });
  return out;
}
