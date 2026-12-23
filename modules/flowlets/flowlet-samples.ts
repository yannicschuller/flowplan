// Sample records for the preview of a Flowlet in the editor (#1318,
// modules/flowlets/ui/flowlet-preview.ts): made from the manifest's data sources
// alone, kept in the browser, never anything real. They answer the queries
// a Flowlet may send (modules/shared/flowlet-manifest.ts recordQuerySchema) well enough
// to try it out; the server stays the reference. No server imports.
import { z } from "zod";
import { DEFAULT_PAGE_ROWS, type DataSource, type PropertyType, type RecordQuery, type recordValuesSchema } from "@/modules/shared/flowlet-manifest";
import { anyNumber } from "@/modules/shared/stored-object";

type Person = { id: string; name: string };
type SampleValue = z.infer<typeof recordValuesSchema>[string] | Person[];
type SampleValues = { [property: string]: SampleValue };
export type SampleRecord = { id: string; values: SampleValues };
const COUNT = 8;
const uuidOf = (source: number, n: number) => `00000000-0000-4000-8000-${String(source).padStart(4, "0")}${String(n).padStart(8, "0")}`;

function sampleValue(type: PropertyType, name: string, n: number, word: string): SampleValue {
  const day = new Date(Date.UTC(2026, 0, 5 + n * 3)).toISOString().slice(0, 10);
  switch (type) {
    case "text":
      return `${name} ${n + 1}`;
    case "number":
      return ((n * 7) % 10) * 5 + 5;
    case "checkbox":
      return n % 3 === 0;
    case "select":
      return `${word} ${"ABC"[n % 3]}`;
    case "multiSelect":
      return n % 2 ? [`${word} A`, `${word} B`] : [`${word} C`];
    case "date":
      return day;
    case "url":
      return `https://example.org/${n + 1}`;
    case "person":
      return [{ id: uuidOf(9, n % 3), name: ["Ada", "Ben", "Chris"][n % 3] }];
  }
}
const isPerson = (value: string | Person): value is Person => z.util.isObject(value);
const textOf = (value: SampleValue | undefined): string =>
  value === null || value === undefined ? "" : Array.isArray(value) ? value.map((v) => (isPerson(v) ? v.name : v)).join(", ") : String(value);
const isNumber = (value: SampleValue | undefined): value is number => anyNumber.safeParse(value).success;
function compare(a: SampleValue | undefined, b: SampleValue | undefined) {
  if (isNumber(a) && isNumber(b)) return a - b;
  return textOf(a).localeCompare(textOf(b), undefined, { numeric: true, sensitivity: "base" });
}
type Rule = NonNullable<RecordQuery["filter"]>["rules"][number];
function matches(value: SampleValue | undefined, rule: Rule): boolean {
  const text = textOf(value).toLowerCase(),
    wanted = textOf(rule.value).toLowerCase();
  const parts = Array.isArray(value) ? value.map((v) => (isPerson(v) ? v.name : v).toLowerCase()) : [text];
  const order = () => compare(value, isNumber(value) ? Number(rule.value) : rule.value);
  switch (rule.op) {
    case "eq":
      return text === wanted;
    case "neq":
      return text !== wanted;
    case "contains":
      return text.includes(wanted);
    case "not_contains":
      return !text.includes(wanted);
    case "gt":
    case "after":
      return !!text && order() > 0;
    case "gte":
      return !!text && order() >= 0;
    case "lt":
    case "before":
      return !!text && order() < 0;
    case "lte":
      return !!text && order() <= 0;
    case "empty":
      return !text;
    case "notempty":
      return !!text;
    case "checked":
      return value === true;
    case "unchecked":
      return value !== true;
    case "any_of":
      return (rule.values ?? []).some((v) => parts.includes(v.toLowerCase()));
    case "none_of":
      return !(rule.values ?? []).some((v) => parts.includes(v.toLowerCase()));
  }
}

// `word`: "Beispiel"/"Example", for the options of a selection.
export function sampleRecords(sources: Record<string, DataSource>, word: string) {
  const tables = new Map<string, SampleRecord[]>(
    Object.entries(sources).map(([key, source], s) => [
      key,
      Array.from({ length: COUNT }, (_, n) => ({ id: uuidOf(s + 1, n), values: Object.fromEntries(Object.entries(source.properties).map(([p, spec]) => [p, sampleValue(spec.type, spec.name, n, word)])) })),
    ]),
  );
  let serial = 1000;
  const tableOf = (source: string) => {
    const table = tables.get(source);
    if (!table) throw new Error("not-bound");
    return table;
  };
  const known = (source: string, properties: string[]) => {
    for (const p of properties) if (!Object.hasOwn(sources[source].properties, p)) throw new Error(`unknown-property:${p}`);
  };
  return {
    query(source: string, query: RecordQuery) {
      let rows = [...tableOf(source)];
      const rules = query.filter?.rules ?? [];
      known(source, [...rules.map((r) => r.property), ...(query.sort ?? []).map((s) => s.property)]);
      if (rules.length) rows = rows.filter((row) => (query.filter!.join === "or" ? rules.some((r) => matches(row.values[r.property], r)) : rules.every((r) => matches(row.values[r.property], r))));
      for (const sort of [...(query.sort ?? [])].reverse()) rows.sort((a, b) => (sort.direction === "desc" ? -1 : 1) * compare(a.values[sort.property], b.values[sort.property]));
      const offset = Number(query.cursor || 0),
        next = offset + (query.limit ?? DEFAULT_PAGE_ROWS);
      return { records: structuredClone(rows.slice(offset, next)), total: rows.length, cursor: next < rows.length ? String(next) : null };
    },
    create(source: string, values: SampleValues) {
      const table = tableOf(source);
      known(source, Object.keys(values));
      const empty = Object.fromEntries(Object.entries(sources[source].properties).map(([p, spec]) => [p, spec.type === "checkbox" ? false : spec.type === "multiSelect" || spec.type === "person" ? [] : null]));
      const record = { id: uuidOf(0, serial++), values: { ...empty, ...values } };
      table.push(record);
      return structuredClone(record);
    },
    update(source: string, recordId: string, values: SampleValues) {
      const record = tableOf(source).find((r) => r.id === recordId);
      if (!record) throw new Error("not-found");
      known(source, Object.keys(values));
      Object.assign(record.values, values);
      return structuredClone(record);
    },
  };
}
