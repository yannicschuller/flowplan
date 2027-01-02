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
// - A column can go into the ticket number (#1087, "ticket"): the database's
//   ticket number property, else a new one named after the column. Its
//   values (17, 0042, PRJ-17) become the records' numbers (rows.import
//   `ticketFloor`); optionally a new text property "<Spalte> (alt)" keeps
//   them as written. Only for whoever may change the properties.
// - A contacts database (#1444): the columns of address books' CSV exports
//   ("Given Name", "E-mail Address", "Mobile Phone" …, lib/contact-csv.ts)
//   go into their contact properties, a notes column into the content; the
//   title then follows the names instead of taking the first column.
// - A column can go into the record's content (#1096, "content"), one
//   column at a time: its text becomes the document of each record (plain
//   text a paragraph per line, Markdown converted; rows.import `contents`,
//   lib/import-content.ts). A column named like the export's content
//   column ("Inhalt", "Content" …, lib/row-window.ts) goes there unless a
//   property has its name. Empty values make no content.
import { foldName } from "./page-properties";
import { detectColumnType, headerNames, TABLE_DATABASE_LIMITS } from "./table-database";
import { parseTicketNumber, planTicketNumbers } from "./ticket-takeover";
import { contactColumnField, contactNoteColumn, hasContactFields } from "./contact-csv";
import { mapInSlices } from "./import-batches";
import { fingerprint } from "./unfinished-imports";
import type { Field, FieldType } from "./types";

// What Flowplan fills in itself: never a column's target.
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step", "button"]);
// The types a new property of an import may have (rows.import checks them).
export const NEW_FIELD_TYPES = ["text", "number", "date", "checkbox", "url"] as const satisfies readonly FieldType[];
export type NewFieldType = (typeof NEW_FIELD_TYPES)[number];

export type ColumnTarget = { kind: "field"; fieldId: string } | { kind: "new"; type: NewFieldType } | { kind: "ticket" } | { kind: "content" } | { kind: "skip" };
// The names of the content column of Flowplan's CSV export in its
// languages (lib/row-window.ts, ct("Inhalt", "Content")), folded.
const CONTENT_COLUMNS = new Set(["inhalt", "content", "contenu", "treść", "conteúdo", "содержимое", "内容", "內容", "콘텐츠", "내용"]);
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

// The key `taken` holds for the content column (no property id has spaces).
const CONTENT = " content";
export function proposeMapping(data: ImportRows, fields: readonly Field[], canCreate: boolean): ColumnMapping[] {
  const targets = importTargets(fields);
  const taken = new Set<string>();
  const ids = new Set(fields.map((f) => f.id));
  const contacts = hasContactFields(ids);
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
    // An address book's column in a contacts database, once.
    else if (contacts && contactColumnField(column, ids) && !taken.has(contactColumnField(column, ids)!)) {
      const fieldId = contactColumnField(column, ids)!;
      taken.add(fieldId);
      target = targets.some((f) => f.id === fieldId) ? { kind: "field", fieldId } : { kind: "skip" };
    } else if (contacts && contactNoteColumn(column) && !taken.has(CONTENT)) {
      taken.add(CONTENT);
      target = { kind: "content" };
    }
    // The content column of an export, once.
    else if (CONTENT_COLUMNS.has(foldName(column)) && !taken.has(CONTENT)) {
      taken.add(CONTENT);
      target = { kind: "content" };
    }
    else target = canCreate ? { kind: "new", type: detected } : { kind: "skip" };
    return { column, detected, sample, target };
  });
  // No column for the title: the first one without a property of its name
  // (not the content column).
  // In a contacts database the names make the title.
  const title = fields[0];
  const byNames = contacts && (taken.has("firstName") || taken.has("lastName"));
  if (title && targets.includes(title) && !taken.has(title.id) && !byNames) {
    const first = mappings.find((m) => !named(fields, m.column) && m.target.kind !== "content" && m.target.kind !== "field");
    if (first) first.target = { kind: "field", fieldId: title.id };
  }
  return mappings;
}

// A target chosen for one column; a property, the ticket number and the
// content can only be filled by one column, so another column that had it
// is skipped.
export function chooseTarget(mappings: readonly ColumnMapping[], index: number, target: ColumnTarget): ColumnMapping[] {
  return mappings.map((m, i) => {
    if (i === index) return { ...m, target };
    if (target.kind === "field" && m.target.kind === "field" && m.target.fieldId === target.fieldId) return { ...m, target: { kind: "skip" } };
    if (target.kind === "ticket" && m.target.kind === "ticket") return { ...m, target: { kind: "skip" } };
    if (target.kind === "content" && m.target.kind === "content") return { ...m, target: { kind: "skip" } };
    return m;
  });
}

// The ticket number property the import fills (the database's own).
export const ticketField = (fields: readonly Field[]) => fields.find((f) => f.type === "id");

// The values of the column that goes into the ticket number, in file order.
export function ticketColumnValues(mappings: readonly ColumnMapping[], data: ImportRows) {
  const column = mappings.find((m) => m.target.kind === "ticket")?.column;
  return column === undefined ? null : data.rows.map((row) => row[column] ?? "");
}

// The numbers of the column as rows.import takes them: per record the
// number or null, and the highest number of the file (`ticketFloor`).
export function importTicketNumbers(values: readonly string[]) {
  const numbers = values.map((v) => parseTicketNumber(v)?.number ?? null);
  return { numbers, floor: planTicketNumbers(values).highest };
}

export type TicketImportChoice = {
  // A new text property with the values as written: its name.
  copyName?: string;
  // The prefix of a new ticket number property.
  prefix?: string;
};

// The values of the content column per record in file order, null where
// empty (no content); undefined without a content column.
export function contentValues(mappings: readonly ColumnMapping[], data: ImportRows): (string | null)[] | undefined {
  const column = mappings.find((m) => m.target.kind === "content")?.column;
  if (column === undefined) return undefined;
  return data.rows.map((row) => {
    const value = (row[column] ?? "").replace(/\r\n?/g, "\n");
    return value.trim() ? value : null;
  });
}

// The import as the database view sends it: the new properties (named
// after their column, a name a property has already counted on: "Name 2"),
// and the rows by property name with the property names as columns – the
// shape csvImporter (lib/database-csv.ts) reads – and the records' content.
export function applyMapping(
  mappings: readonly ColumnMapping[],
  data: ImportRows,
  fields: readonly Field[],
  newId: () => string = () => crypto.randomUUID(),
  ticket: TicketImportChoice = {},
): ImportRows & { newFields: Field[]; ticket?: { fieldId: string; values: string[] }; contents?: (string | null)[] } {
  const news = mappings.filter((m) => m.target.kind === "new");
  const ticketMapping = mappings.find((m) => m.target.kind === "ticket");
  const ownTicket = ticketField(fields);
  // A new ticket number property and the copy of the values, after the
  // other new ones.
  const extra = ticketMapping ? [...(ownTicket ? [] : [ticketMapping.column]), ...(ticket.copyName ? [ticket.copyName] : [])] : [];
  // Unique names among the properties and each other.
  const names = headerNames(
    [...fields.map((f) => ({ text: f.name })), ...news.map((m) => ({ text: m.column })), ...extra.map((text) => ({ text }))],
    fields.length + news.length + extra.length,
  ).slice(fields.length);
  const newFields: Field[] = news.map((m, i) => ({ id: newId(), name: names[i], type: (m.target as { type: NewFieldType }).type }));
  let ticketTarget: Field | undefined = ownTicket;
  let copy: Field | undefined;
  if (ticketMapping) {
    let at = news.length;
    if (!ownTicket) {
      ticketTarget = { id: newId(), name: names[at++], type: "id", ...(ticket.prefix ? { prefix: ticket.prefix } : {}) };
      newFields.push(ticketTarget);
    }
    if (ticket.copyName) {
      copy = { id: newId(), name: names[at], type: "text" };
      newFields.push(copy);
    }
  }
  const byColumn = new Map<string, string>();
  mappings.forEach((m) => {
    if (m.target.kind === "field") {
      const id = m.target.fieldId;
      const field = fields.find((f) => f.id === id);
      if (field) byColumn.set(m.column, field.name);
    } else if (m.target.kind === "new") byColumn.set(m.column, newFields[news.indexOf(m)].name);
  });
  const columns = [...byColumn.values(), ...(copy ? [copy.name] : [])];
  const rows = data.rows.map((row) => {
    const out = Object.fromEntries([...byColumn].map(([column, name]) => [name, row[column] ?? ""]));
    if (copy && ticketMapping) out[copy.name] = row[ticketMapping.column] ?? "";
    return out;
  });
  const contents = contentValues(mappings, data);
  return {
    columns,
    rows,
    newFields,
    ...(contents ? { contents } : {}),
    ...(ticketMapping && ticketTarget ? { ticket: { fieldId: ticketTarget.id, values: data.rows.map((row) => row[ticketMapping.column] ?? "") } } : {}),
  };
}

// Tells one import from another (lib/unfinished-imports.ts): the file, where
// its columns go and as what, and what else was chosen. By names and types,
// not ids: a property the first, broken try made stands for its column by
// now, and so does a ticket number with the prefix chosen for it.
const plainName = (name: string) => foldName(name.replace(/\s+/g, " ").trim().slice(0, TABLE_DATABASE_LIMITS.name));
export async function importIdentity(mappings: readonly ColumnMapping[], data: ImportRows, fields: readonly Field[], choice: unknown, ticket: TicketImportChoice = {}): Promise<string> {
  const places = mappings.map(({ column, target }) => {
    if (target.kind === "new") return [plainName(column), target.type];
    const field = target.kind === "field" ? fields.find((f) => f.id === target.fieldId) : undefined;
    return field ? [plainName(field.name), field.type] : `:${target.kind}`;
  });
  const ownTicket = ticketField(fields);
  const numbers = mappings.some((m) => m.target.kind === "ticket") ? [ticket.copyName, (ownTicket ?? ticket).prefix || ""] : null;
  const rows = await mapInSlices(data.rows, (row) => fingerprint(JSON.stringify(mappings.map((m) => row[m.column] ?? ""))));
  return fingerprint(JSON.stringify([mappings.map((m) => m.column), places, numbers, choice, rows]));
}
