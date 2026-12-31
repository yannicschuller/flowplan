// "Pflichtfeld" / "Required" per database property (#443): a switch in a
// property's settings, next to its default value (lib/field-defaults.ts).
//
// Which properties can be required: those a person fills in and for which
// "empty" means something – text, number, date, select (status properties
// are selects), multi-select, url, e-mail, phone, person, relation and
// files. Not: checkbox (unchecked is a value), computed ones (formula,
// rollup, created/edited time and by, ID, progress, time tracking), AI
// properties (the AI fills them), sprints (empty is the backlog),
// checklists, aliases and the parent relation of subtasks (top-level
// records have none).
//
// The rules, the same on the server and in the browser:
// - A new record (every path that gives defaults, lib/field-defaults.ts
//   withDefaults: views, API, SDKs, MCP, forms, record templates,
//   automations and workflows, quick capture, e-mail inboxes, share links,
//   the database's own imports, the offline queue) gets, for each required
//   property without a value of its own: its default value; without one, a
//   select its first option. Other required properties without a default
//   stay empty – the record is created and the property shows as missing.
//   Unlike plain defaults, an empty column of an import counts as no value
//   for a required property.
// - Clearing a required property's value is refused (400) – by hand, by
//   the API, by moving a card to the board's empty column, by bulk
//   changes, share links and automations. A value that was already empty
//   may stay empty (old records are never changed by the switch).
// - Forms ask a required property as a required question.
// - Grouped by a required property, the empty group ("Ohne Gruppe") is left
//   out while no record is empty; otherwise it is shown as "Wert fehlt".
//
// "Nur wenn …" (#1953, `requiredWhen`): a filter group as views have it
// (lib/database-filters.ts), over the record's other properties. The
// property is required in the records that match it, optional in all others;
// without conditions it is required everywhere.
// - Judged on the record's values after the change. A change that makes an
//   empty property required is not refused – it shows as missing –; one that
//   clears the value is, unless it makes the conditions false as well.
// - New records: every property first gets its plain default; then, in the
//   schema's order and until nothing more is added, each property that is
//   empty and required by the values so far gets its default or first
//   option. A value once given is never taken back, so properties that
//   require each other cannot go round in circles.
// - Forms ask the property as required while the answers so far match
//   (lib/form-settings.ts withRequiredProperties); a condition on a
//   property the form does not ask counts with the value the record will get.
// - Conditions can name every property whose value is stored in the record,
//   not the computed ones: those need other databases and the clock, and the
//   rule has to give the same answer offline, in a form and on the server.
//   Nor the property itself, nor "Ich" (required depending on the viewer).
// - Someone who may not read one of the properties a rule names is not held
//   to it and does not see it (withoutHiddenRules, lib/field-access.ts
//   ruledFields): a refusal would tell the hidden value.
// - Grouped by such a property, the empty group is the ordinary one.
//
// Client-safe: no database access here.
import { isEmptyValue } from "./empty-value";
import { conditionReady, filterCount, matchesFilterGroup, operatorsFor, transformFilterGroup, valuelessOperators } from "./database-filters";
import { usesMe } from "./me-filter";
import { usesToken } from "./this-record";
import type { Field, Filter, FilterGroup, FilterNode } from "./types";

export const REQUIRABLE_TYPES: ReadonlySet<Field["type"]> = new Set([
  "text",
  "number",
  "date",
  "select",
  "multiselect",
  "url",
  "email",
  "phone",
  "person",
  "relation",
  "files",
]);

export function canBeRequired(field: Pick<Field, "type" | "ai" | "parent">) {
  return REQUIRABLE_TYPES.has(field.type) && !field.ai && !field.parent;
}
type RuleField = Pick<Field, "type" | "ai" | "parent"> & Partial<Pick<Field, "required" | "requiredWhen">>;
// Only a switch that fits the property counts (a stored flag of a property
// that became a formula, say, is dropped when the schema is saved).
export const isRequired = (field: RuleField | undefined | null) => !!field?.required && canBeRequired(field);
// Required in some records only.
export const isConditional = (field: RuleField | undefined | null) => isRequired(field) && !!field!.requiredWhen && filterCount(field!.requiredWhen) > 0;
// Required in every record.
export const alwaysRequired = (field: RuleField | undefined | null) => isRequired(field) && !isConditional(field);
// Required in the record with these cells; `fields`: the database's.
export const requiredIn = (field: Field, cells: Record<string, unknown>, fields: Field[], now?: Date) =>
  isRequired(field) && (!isConditional(field) || matchesFilterGroup(cells, field.requiredWhen!, fields, now));

// A required property without a value in these cells.
export const isMissing = (field: Field, cells: Record<string, unknown>, fields: Field[]) => isEmptyValue(cells[field.id], field.type) && requiredIn(field, cells, fields);
export const missingRequired = (fields: Field[], cells: Record<string, unknown>) => fields.filter((f) => isMissing(f, cells, fields));
// How many of these records miss a value for the property (switched on).
export const missingCount = (field: Field, rows: { cells: Record<string, unknown> }[], fields: Field[]) =>
  rows.filter((r) => isMissing({ ...field, required: true }, r.cells, fields)).length;

// What a new record gets for a required property without a value of its
// own and without a default: a select's first option, nothing otherwise.
export function requiredFallback(field: Field): unknown {
  if (!isRequired(field)) return undefined;
  if (field.type === "select") return (field.options || []).find((o) => o.trim()) ?? undefined;
  return undefined;
}

// The first required property this change would clear (`before`: the
// record's stored cells); undefined when the change keeps them all.
export function clearedRequired(fields: Field[], patch: Record<string, unknown>, before: Record<string, unknown>) {
  let after: Record<string, unknown> | undefined;
  return fields.find(
    (f) =>
      isRequired(f) &&
      f.id in patch &&
      isEmptyValue(patch[f.id], f.type) &&
      !isEmptyValue(before[f.id], f.type) &&
      requiredIn(f, (after ??= { ...before, ...patch }), fields),
  );
}
// The server's message (German; lib/i18n-errors.ts has the English). It
// names the property only, never what its conditions look at.
export const requiredMessage = (field: Pick<Field, "name">) => `„${field.name}“ ist ein Pflichtfeld und kann nicht leer sein.`;

/* ---------- The conditions of a rule ---------- */

// Stored in the record: what a person or the AI fills in.
const CONDITION_TYPES: ReadonlySet<Field["type"]> = new Set([...REQUIRABLE_TYPES, "checkbox", "checklist", "aliases", "sprint"]);
// The properties the conditions of `field` can name.
export const conditionFields = (field: Pick<Field, "id">, fields: Field[]) => fields.filter((f) => f.id !== field.id && CONDITION_TYPES.has(f.type));

const conditions = (node: FilterNode): Filter[] => (node.kind === "condition" ? [node] : node.rules.flatMap(conditions));
export const ruleFieldIds = (field: Pick<Field, "requiredWhen">) => new Set(field.requiredWhen ? conditions(field.requiredWhen).map((c) => c.field) : []);

function withRule<F extends Field>(field: F, rule: FilterGroup | null): F {
  const { requiredWhen: _when, required: _required, ...rest } = field;
  return (rule ? { ...rest, required: true, requiredWhen: rule } : rest) as F;
}
// For someone who does not see `hidden`: without the rules that name one of
// those properties, as if they were not there.
export function withoutHiddenRules(fields: Field[], hidden: ReadonlySet<string>): Field[] {
  if (!hidden.size || !fields.some((f) => f.requiredWhen)) return fields;
  return fields.map((f) => (f.requiredWhen && [...ruleFieldIds(f)].some((id) => hidden.has(id)) ? withRule(f, null) : f));
}
// For readers who only see a record or a form's questions: no conditions.
export const withoutConditionalRules = (fields: Field[]) => fields.map((f) => (f.requiredWhen ? withRule(f, null) : f));

// The conditions of all rules, changed as the filters of the views are
// (renamed options and tags, copied records); null removes one. A rule whose
// last condition goes is switched off: it was meant for some records only,
// and "required everywhere" is not what is left of it. Returns the same
// list when nothing changed.
export function changeRequiredRules(fields: Field[], change: (condition: Filter, field: Field) => Filter | null): Field[] {
  let changed = false;
  const next = fields.map((f) => {
    if (!f.requiredWhen) return f;
    const rule = transformFilterGroup(f.requiredWhen, (c) => change(c, f));
    if (JSON.stringify(rule) === JSON.stringify(f.requiredWhen)) return f;
    changed = true;
    return withRule(f, filterCount(rule) ? rule : null);
  });
  return changed ? next : fields;
}

// A copy of the database (duplicates, templates, archives): property ids
// stay the same, linked records get new ones (`rows`). A condition on a
// relation that lost its database goes.
export function copiedRequiredRules(fields: Field[], rows: ReadonlyMap<string, string>): Field[] {
  const relations = new Map(fields.filter((f) => f.type === "relation").map((f) => [f.id, f]));
  const record = (value: string) => rows.get(value) ?? value;
  return changeRequiredRules(fields, (c) => {
    const relation = relations.get(c.field);
    if (!relation) return c;
    if (!relation.relationPage) return null;
    return { ...c, value: record(c.value), ...(c.values ? { values: c.values.map(record) } : {}) };
  });
}

// Values that mean the same after a change of type.
const TEXTUAL = new Set<Field["type"]>(["text", "select", "multiselect", "url", "email", "phone"]);
// Stored properties: the switch only where it fits, and only `true`; its
// conditions only where they can be judged (see above). `before`: the
// schema until now, for conditions on a property whose type changes.
export function cleanRequired<T extends Field & { required?: unknown }>(fields: T[], before: Field[] = []): T[] {
  const types = new Map(before.map((f) => [f.id, f.type]));
  for (const [index, f] of fields.entries()) {
    if (f.required !== undefined && !(f.required === true && canBeRequired(f))) delete f.required;
    if (f.requiredWhen === undefined) continue;
    if (!f.required || !filterCount(f.requiredWhen)) {
      delete f.requiredWhen;
      continue;
    }
    const usable = new Map(conditionFields(f, fields).map((x) => [x.id, x]));
    fields[index] = changeRequiredRules([f], (c) => {
      const target = usable.get(c.field);
      if (!target || !conditionReady(c) || usesMe(c) || usesToken(c) || !operatorsFor(target).includes(c.op)) return null;
      const was = types.get(c.field);
      const kept = !was || was === target.type || valuelessOperators.has(c.op) || (TEXTUAL.has(was) && TEXTUAL.has(target.type));
      return kept ? c : null;
    })[0] as T;
  }
  return fields;
}

// The rules of a form's questions: a condition on a property that is not
// asked has the answer its value in the new record gives (`cells`: the
// defaults), so the person answering never gets such a condition to see.
export function settledRules(fields: Field[], asked: ReadonlySet<string>, cells: Record<string, unknown>): Field[] {
  const settle = (group: FilterGroup): FilterGroup | boolean => {
    const rules: FilterNode[] = [];
    let fixed = false;
    for (const rule of group.rules) {
      if (!filterCount(rule)) continue;
      const result =
        rule.kind === "group" ? settle(rule) : asked.has(rule.field) ? rule : matchesFilterGroup(cells, { kind: "group", join: "and", rules: [rule] }, fields);
      if (typeof result !== "boolean") rules.push(result);
      else if (result === (group.join === "or")) return result;
      else fixed = true;
    }
    return rules.length || !fixed ? { ...group, rules } : group.join === "and";
  };
  return fields.map((f) => {
    if (!isConditional(f)) return f;
    const rule = settle(f.requiredWhen!);
    if (rule === false) return withRule(f, null);
    return rule === true ? { ...withRule(f, null), required: true } : withRule(f, rule);
  });
}
