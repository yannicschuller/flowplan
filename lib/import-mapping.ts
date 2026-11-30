// Which column of a CSV or Excel sheet goes into which property of the
// database it is imported into (#779): the mapping step of the import
// (components/import-mapping.tsx). Client-safe and pure; the server checks
// what it is sent again (rows.import, lib/api.ts).
//
// - A column goes into the property of its name – letter case and spaces
//   aside (foldName) –, else into a new property of the type its values
//   have (as "As database" types them: number, date, checkbox, URL, else
//   text; lib/table-database.ts detectColumnType), else nowhere ("skip").
//   New properties only for whoever may change the database's properties.
// - No column named like the title property: the first column without a
//   property of its name fills the title, so the records are not untitled.
// - Every column named like a property (a CSV exported from Flowplan): the
//   step is left out, the import goes ahead as before (mappingNeeded).
import { foldName } from "./page-properties";
import { detectColumnType, headerNames } from "./table-database";
import type { Field, FieldType } from "./types";

// What Flowplan fills in itself: never a column's target.
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time"]);
// The types a new property of an import may have (rows.import checks them).
export const NEW_FIELD_TYPES = ["text", "number", "date", "checkbox", "url"] as const satisfies readonly FieldType[];
export type NewFieldType = (typeof NEW_FIELD_TYPES)[number];

export type ColumnTarget = { kind: "field"; fieldId: string } | { kind: "new"; type: NewFieldType } | { kind: "skip" };
export type ColumnMapping = {
  column: string;
  // The type of the column's values, for a new property.
  detected: NewFieldType;
  // The first value of the column, shown beside it.
  sample: string;
  target: ColumnTarget;
};
export type ImportRows = { columns: string[]; rows: Record<string, string>[] };

// The properties a column can fill: not computed ones.
export const importTargets = (fields: readonly Field[]) => fields.filter((f) => !COMPUTED.has(f.type));

// The property named like the column (any property, computed ones too: a
// CSV export has their columns, which the import leaves out).
const named = (fields: readonly Field[], column: string) => {
  const key = foldName(column);
  return key ? fields.find((f) => foldName(f.name) === key) : undefined;
};

// Whether the mapping step is needed: some column has no property of its
// name. A file without columns needs none (it imports nothing).
export const mappingNeeded = (columns: readonly string[], fields: readonly Field[]) => columns.some((c) => !named(fields, c));

const detectType = (values: string[]): NewFieldType => detectColumnType(values.map((text) => ({ text }))) as NewFieldType;

export function proposeMapping(data: ImportRows, fields: readonly Field[], canCreate: boolean): ColumnMapping[] {
  const targets = importTargets(fields);
  const taken = new Set<string>();
  const mappings = data.columns.map((column): ColumnMapping => {
    const values = data.rows.map((row) => row[column] ?? "");
    const detected = detectType(values);
    const sample = values.find((v) => v.trim())?.trim().slice(0, 80) ?? "";
    const match = named(fields, column);
    let target: ColumnTarget;
    // A property of its name that can be filled, once.
    if (match && targets.includes(match) && !taken.has(match.id)) {
      taken.add(match.id);
      target = { kind: "field", fieldId: match.id };
    } else if (match) target = { kind: "skip" };
    else target = canCreate ? { kind: "new", type: detected } : { kind: "skip" };
    return { column, detected, sample, target };
  });
  // No column for the title: the first one without a property of its name.
  const title = fields[0];
  if (title && targets.includes(title) && !taken.has(title.id)) {
    const first = mappings.find((m) => !named(fields, m.column));
    if (first) first.target = { kind: "field", fieldId: title.id };
  }
  return mappings;
}

// A target chosen for one column; a property can only be filled by one
// column, so another column that had it is skipped.
export function chooseTarget(mappings: readonly ColumnMapping[], index: number, target: ColumnTarget): ColumnMapping[] {
  return mappings.map((m, i) => {
    if (i === index) return { ...m, target };
    if (target.kind === "field" && m.target.kind === "field" && m.target.fieldId === target.fieldId) return { ...m, target: { kind: "skip" } };
    return m;
  });
}

// The import as the database view sends it: the new properties (named
// after their column, a name a property has already counted on: "Name 2"),
// and the rows by property name with the property names as columns – the
// shape csvImporter (lib/database-csv.ts) reads.
export function applyMapping(
  mappings: readonly ColumnMapping[],
  data: ImportRows,
  fields: readonly Field[],
  newId: () => string = () => crypto.randomUUID(),
): ImportRows & { newFields: Field[] } {
  const news = mappings.filter((m) => m.target.kind === "new");
  // Unique names among the properties and each other.
  const names = headerNames(
    [...fields.map((f) => ({ text: f.name })), ...news.map((m) => ({ text: m.column }))],
    fields.length + news.length,
  ).slice(fields.length);
  const newFields: Field[] = news.map((m, i) => ({ id: newId(), name: names[i], type: (m.target as { type: NewFieldType }).type }));
  const byColumn = new Map<string, string>();
  mappings.forEach((m) => {
    if (m.target.kind === "field") {
      const id = m.target.fieldId;
      const field = fields.find((f) => f.id === id);
      if (field) byColumn.set(m.column, field.name);
    } else if (m.target.kind === "new") byColumn.set(m.column, newFields[news.indexOf(m)].name);
  });
  const columns = [...byColumn.values()];
  const rows = data.rows.map((row) => Object.fromEntries([...byColumn].map(([column, name]) => [name, row[column] ?? ""])));
  return { columns, rows, newFields };
}
