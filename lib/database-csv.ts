// The CSV of a database view ("Export → CSV (current view)") and the CSV
// import of a database (components/database-view.tsx). The export writes
// what the view shows: its visible properties in view order, and where a
// cell holds ids, the names people read in the table – people by name,
// related records by title, uploaded files by name, sprints by name. Other
// values stay as stored (numbers, ISO dates, true/false), so the import gives
// them back unchanged; it looks the names up again. Client-safe and pure.
import { personCell } from "./person-values";
import Papa from "papaparse";
import { CSV_FORMULA, cellText, csvImportText, csvListSplitter } from "./cell-text";
import { namedTitle, rollupNames } from "./cell-label";
import { validDateValue } from "./date-values";
import { sqlTimestampToIso } from "./date-values";
import { isTimestampType, stripUnit } from "./field-format";
import { fileIdOf, fileUrls } from "./file-cells";
import { escapeInline, isFormattedText, toPlain } from "./inline-markdown";
import { foldName } from "./page-properties";
import { columnReading, parseCheckbox, readColumnDate, readColumnNumber, type ColumnReading } from "./table-database";
import type { Field, Row, View } from "./types";

export type CsvContext = {
  members?: readonly { id: string; name: string; email: string }[];
  // Records of linked databases by database id (relations), and their
  // properties (the first one is the title).
  related?: Record<string, readonly Pick<Row, "id" | "cells">[]>;
  relatedSchemas?: Record<string, readonly (Pick<Field, "id"> & Partial<Field>)[]>;
  files?: readonly { url: string; name: string }[];
  sprints?: readonly { id: string; name: string }[];
  untitled: string;
  unavailable: string;
};

const list = (value: unknown) => (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]);

// The columns of the view: the visible properties in view order. Boards,
// lists, calendars and the other card views always show the title, so it
// stays in their CSV even when it is hidden among the card properties.
export function viewCsvFields(view: Pick<View, "type">, fields: Field[], visibleFields: Field[]) {
  const title = fields[0];
  // A button has no value (#2087).
  const columns = visibleFields.filter((f) => f.type !== "button");
  return view.type === "table" || !title || columns.includes(title) ? columns : [title, ...columns];
}

const recordTitle = (ctx: CsvContext, database: string, row: Pick<Row, "cells">) =>
  namedTitle(row.cells, ctx.relatedSchemas?.[database] as Field[] | undefined, { members: ctx.members, related: ctx.related, schemas: ctx.relatedSchemas as Record<string, Field[]> | undefined }).trim();

// What the names in one column stand for, shared by the export and the import:
// a name stands for exactly one id; a name used twice stands for none, so an
// import never links the wrong person, record or file. The placeholders
// stand for nobody: "Not available" never, "Untitled" not while an untitled
// record could be meant. The ids themselves (older exports) still match.
type Lookup = { split: (text: string) => string[]; ids: Map<string, string | null>; known: Set<string> };
function lookup(entries: [string, string][], placeholders: string[]): Lookup {
  const ids = new Map<string, string | null>();
  for (const [name, id] of entries) {
    const key = foldName(name);
    if (key) ids.set(key, ids.has(key) && ids.get(key) !== id ? null : id);
  }
  for (const p of placeholders) ids.set(foldName(p), null);
  return { split: csvListSplitter(entries.map(([name]) => name)), ids, known: new Set(entries.map(([, id]) => id)) };
}
const found = (l: Lookup, name: string) => (l.known.has(name) ? name : l.ids.get(foldName(name)) || undefined);
// The first label that the import reads back as `id`: people by name, else
// by e-mail; records, files and sprints by name. A name that is not unique
// (two records "Meeting", an untitled record) is still written as the table
// shows it, never as an id (#174): the import then links nothing for it.
const label = (l: Lookup, names: string[], fallback: string) => {
  const shown = names.map((n) => n.trim()).filter(Boolean);
  return (id: string) => shown.find((n) => found(l, n) === id) ?? shown[0] ?? fallback;
};

const peopleLookup = (ctx: CsvContext) =>
  lookup((ctx.members || []).flatMap((m): [string, string][] => [[m.name, m.id], [m.email, m.id]]), [ctx.unavailable]);
function recordsLookup(ctx: CsvContext, database: string) {
  const records = ctx.related?.[database] || [];
  const entries = records.map((r): [string, string] => [recordTitle(ctx, database, r), r.id]);
  return lookup(entries, entries.some(([title]) => !title) ? [ctx.unavailable, ctx.untitled] : [ctx.unavailable]);
}
const filesLookup = (ctx: CsvContext) => lookup((ctx.files || []).map((f) => [f.name, f.url]), [ctx.unavailable]);
const sprintsLookup = (ctx: CsvContext) => lookup((ctx.sprints || []).map((s) => [s.name, s.id]), [ctx.unavailable]);

// A files cell: links first, which end at a space, so a comma inside a link
// stays in it; the text between them is file names.
function filesSplitter(split: (text: string) => string[]) {
  return (text: string) => {
    const values: string[] = [];
    let last = 0;
    for (const m of text.matchAll(/(?:^|,)\s*(https?:\/\/\S+?)(?=,?(?:\s|$))/gi)) {
      values.push(...split(text.slice(last, m.index)), m[1]);
      last = m.index + m[0].length;
    }
    return [...values, ...split(text.slice(last))];
  };
}

// The CSV text of `rows` with the columns `fields` (from viewCsvFields).
// Text a spreadsheet would run as a formula gets an apostrophe (CSV_FORMULA).
// The import (parseCsvFile) guesses the delimiter, so text with one of the
// others it tries (tab, "|", ";", the record and unit separators) is quoted:
// unquoted, a one-column CSV of "Name;Type" came back as two columns.
const OTHER_DELIMITERS = /[\t|;\u001e\u001f]/;
// `content` (#1096): a last column with each record's content as Markdown,
// by the index of the record (lib/row-window.ts reads it).
export function databaseCsv(fields: Field[], allFields: Field[], rows: Pick<Row, "cells">[], ctx: CsvContext, content?: { name: string; values: readonly string[] }) {
  const people = peopleLookup(ctx),
    files = filesLookup(ctx),
    sprints = sprintsLookup(ctx);
  // Labels by id, worked out once per column.
  const labels = (l: Lookup, items: [string, string[]][], fallback = ctx.unavailable) =>
    new Map(items.map(([id, names]) => [id, label(l, names, fallback)(id)]));
  const personLabels = labels(people, (ctx.members || []).map((m) => [m.id, [m.name, m.email]]));
  const fileLabels = labels(files, (ctx.files || []).map((f) => [f.url, [f.name]]));
  const sprintLabels = labels(sprints, (ctx.sprints || []).map((s) => [s.id, [s.name]]));
  const titles = new Map(
    fields
      .filter((f) => f.type === "relation")
      .map((f) => {
        const target = f.relationPage || "";
        const records = recordsLookup(ctx, target);
        return [f.id, labels(records, (ctx.related?.[target] || []).map((r) => [r.id, [recordTitle(ctx, target, r)]]), ctx.untitled)];
      }),
  );
  const ids = (value: unknown, names: ReadonlyMap<string, string> | undefined) =>
    list(value)
      .map((id) => names?.get(String(id)) || ctx.unavailable)
      .join(", ");
  const cell = (field: Field, value: unknown): string => {
    // Formatted text (#126) as plain text.
    if (isFormattedText(field, allFields)) return toPlain(cellText(value));
    switch (field.type) {
      case "person":
      case "created_by":
      case "updated_by":
        return ids(value, personLabels);
      case "relation":
        return ids(value, titles.get(field.id));
      // Uploaded files by name, links as they are.
      case "files":
        return fileUrls(value)
          .map((url) => (fileIdOf(url) ? fileLabels.get(url) || ctx.unavailable : url))
          .join(", ");
      case "sprint":
        return ids(value, sprintLabels);
      // People, records and files a rollup lists by name, not by id.
      case "rollup":
        return rollupNames(field, value, { fields: allFields, members: ctx.members, related: ctx.related, schemas: ctx.relatedSchemas as Record<string, readonly Field[]> | undefined, files: ctx.files }) ?? cellText(value);
    }
    // Created and edited time as ISO 8601 instants, like dates with time.
    if (isTimestampType(field.type)) return cellText(sqlTimestampToIso(value));
    return cellText(value);
  };
  return Papa.unparse(
    {
      fields: [...fields.map((f) => f.name), ...(content ? [content.name] : [])],
      data: rows.map((r, i) => [...fields.map((f) => cell(f, r.cells[f.id])), ...(content ? [content.values[i] ?? ""] : [])]),
    },
    {
      escapeFormulae: CSV_FORMULA,
      quotes: (value: unknown) => typeof value === "string" && OTHER_DELIMITERS.test(value),
    },
  );
}

// A CSV file for the import: rows by column name. Only a broken quote makes
// it unreadable – a single column has no delimiter to detect (the comma is
// taken), and short or long rows keep the cells they have.
export function parseCsvFile(text: string) {
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: true,
    // The apostrophes the CSV export puts before formula-like text (in
    // names and values) come off again.
    transformHeader: csvImportText,
    transform: csvImportText,
  });
  return {
    rows: result.data,
    columns: result.meta.fields || [],
    unreadable: result.errors.some((e) => e.type === "Quotes"),
  };
}
const numberValue = (raw: string, field: Field, reading: ColumnReading): number | string | null => {
  if (!raw.trim()) return null;
  return readColumnNumber(stripUnit(raw, field), reading) ?? raw;
};

// The CSV import: a function from one CSV row (parsed with csvImportText) to
// the cells of `fields`, the writable properties that have a column in the
// file; properties without a column (hidden in the exported view) are left
// out. Names are looked up once per file. `rows`: the whole file, whose
// columns say how their numbers and dates are written (columnReading).
export function csvImporter(fields: Field[], allFields: Field[], ctx: CsvContext, rows: readonly Record<string, string>[] = []) {
  const readings = new Map(
    fields.filter((f) => f.type === "number" || f.type === "date").map((f) => [f.id, columnReading(rows.map((row) => (f.type === "number" ? stripUnit(row[f.name] || "", f) : row[f.name] || "")))]),
  );
  const people = peopleLookup(ctx),
    sprints = sprintsLookup(ctx);
  // Per property: the names (csvListSplitter keeps a name with a comma whole)
  // and what each stands for.
  const lookups = new Map(
    fields
      .filter((f) => ["person", "relation", "files", "sprint"].includes(f.type))
      .map((f) => {
        if (f.type !== "files")
          return [f.id, f.type === "person" ? people : f.type === "sprint" ? sprints : recordsLookup(ctx, f.relationPage || "")] as const;
        const files = filesLookup(ctx);
        return [f.id, { ...files, split: filesSplitter(files.split) }] as const;
      }),
  );
  const lists = new Map(
    fields
      .filter((f) => f.type === "multiselect" || f.type === "aliases")
      .map((f) => [f.id, csvListSplitter(f.type === "multiselect" ? f.options : [])]),
  );
  const resolve = (f: Field, text: string) => {
    const l = lookups.get(f.id)!;
    const values = f.type === "sprint" ? [text.trim()] : l.split(text);
    return [
      ...new Set(
        values
          .map((v) => (f.type === "files" && /^https?:\/\/\S+$/i.test(v) ? v : found(l, v)))
          .filter((v): v is string => !!v),
      ),
    ];
  };
  return (row: Record<string, string>) =>
    Object.fromEntries(
      fields.map((f) => {
        const text = row[f.name] || "";
        switch (f.type) {
          // Numbers, checkboxes, dates and options also as people write
          // them ("1,5", "Yes", "05.11.2026", "offen"); an empty number
          // stays empty. What cannot be read stays as written: the server
          // refuses it with the property's name (rows.import).
          case "number":
            // "12 kg" in a property with the unit kg (#522) reads as 12.
            return [f.id, numberValue(text, f, readings.get(f.id)!)];
          case "checkbox":
            return [f.id, text.trim() ? (parseCheckbox(text) ?? { "1": true, "0": false }[text.trim()] ?? text) : false];
          case "date": {
            // "2026-11-20 14:30" (a spreadsheet's date with a time, #779)
            // keeps its time.
            const value = text.trim().replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)$/, "$1T$2");
            return [f.id, !value ? "" : validDateValue(value) ? value : readColumnDate(text, readings.get(f.id)) || text];
          }
          case "select":
            return [
              f.id,
              f.options?.includes(text) ? text : (f.options || []).find((o) => foldName(o) === foldName(text)) ?? text,
            ];
          case "multiselect":
          case "aliases":
            return [f.id, lists.get(f.id)!(text)];
          // People by name or e-mail, records by title, files by name (or as
          // links), sprints by name; ids from older exports still match.
          // Several people (#535): every name of the cell.
          case "person":
            return [f.id, personCell(f, resolve(f, text))];
          case "sprint":
            return [f.id, resolve(f, text)[0] || ""];
          case "relation":
            return [f.id, f.parent ? resolve(f, text).slice(0, 1) : resolve(f, text)];
          case "files":
            return [f.id, resolve(f, text)];
        }
        // A CSV is plain text: formatted text (#126) keeps "*" and "_" as written.
        return [f.id, isFormattedText(f, allFields) ? escapeInline(text) : text];
      }),
    );
}
