// Spreadsheet cells as database records (#779): the rows of one sheet of an
// .xlsx or .numbers (or .csv) file as the spreadsheet preview reads them
// (lib/sheet-preview.ts, lib/sheet-xlsx.ts, lib/sheet-numbers.ts – at most
// 5,000 rows – 100,000 for the database import – and 200 columns, dates as ISO, formulas' cached values) in the
// shapes the two ways in take. Client-safe and pure.
//
// - sheetRecords: the database import ("Import CSV, Excel, Numbers or
//   Markdown", components/database-view.tsx) – rows by column name,
//   exactly what parseCsvFile (lib/database-csv.ts) gives, for the same
//   csvImporter and rows.import that a CSV goes through.
// - sheetDatabase: "As database" in the spreadsheet viewer
//   (lib/sheet-database.ts) – a new database with the properties typed by
//   their values, as "Convert to database" makes one from a document's
//   table (lib/table-database.ts).
//
// Either way the first row names the columns, rows without any text are
// left out, and an apostrophe the CSV export put before formula-like text
// comes off (csvImportText): what was text stays text, nothing is
// calculated.
import { csvImportText } from "./cell-text";
import { tableToDatabase, type TableCell, type TableDatabase } from "./table-database";

const cellOf = (value: string | undefined) => csvImportText(value ?? "");

// A sheet whose table does not start in its first row or column (a blank
// row or column above or left of it, a table placed at B3): the empty rows
// above and the empty columns left of it go, so its first row of text names
// the columns. Before, the empty first row was taken as the header – no
// column had a name and every record came in empty.
export function trimSheet(rows: readonly (readonly string[])[]): string[][] {
  const filled = (cell: string | undefined) => !!cell?.trim();
  const top = rows.findIndex((row) => row.some(filled));
  if (top < 0) return [];
  const body = rows.slice(top);
  const left = Math.min(...body.map((row) => (row.some(filled) ? row.findIndex(filled) : Infinity)));
  return body.map((row) => Array.from(row.slice(left), (cell) => cell ?? ""));
}

// Rows by column name. Column names are trimmed; a name used twice keeps
// its first column; a column without a name is left out (a CSV import
// matches properties by name).
export function sheetRecords(rows: readonly (readonly string[])[]) {
  const [head = [], ...body] = trimSheet(rows);
  const columns: { name: string; index: number }[] = [];
  const seen = new Set<string>();
  head.forEach((cell, index) => {
    const name = cellOf(cell).trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    columns.push({ name, index });
  });
  return {
    columns: columns.map((c) => c.name),
    rows: body
      .filter((row) => row.some((cell) => cell?.trim()))
      .map((row) => Object.fromEntries(columns.map((c) => [c.name, cellOf(row[c.index])]))),
  };
}

// A date with a time as the preview writes it ("2026-11-20 14:30", Excel's
// serial numbers) as a date value with a time ("2026-11-20T14:30"); the
// day alone stays as it is.
const TIMED = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2})?)$/;
export const sheetDateValue = (text: string) => {
  const m = TIMED.exec(text.trim());
  return m ? `${m[1]}T${m[2]}` : null;
};

// A new database from the rows: the first row names the properties (with
// `header` false every row is a record and the properties are numbered),
// the first column is the title, the others are typed by their values –
// number, date, checkbox, URL, else text. Dates keep their time.
export function sheetDatabase(rows: readonly (readonly string[])[], header = true, label?: (n: number) => string): TableDatabase {
  const table: TableCell[][] = trimSheet(rows).map((row) => Array.from(row, (cell) => ({ text: cellOf(cell) })));
  if (!header) table.unshift([]);
  const converted = tableToDatabase(table, label);
  const records = table.slice(1).filter((row) => row.some((c) => c?.text.trim()));
  converted.fields.forEach((field, i) => {
    if (field.type !== "date") return;
    records.forEach((row, r) => {
      const timed = sheetDateValue(row[i]?.text || "");
      if (timed) converted.rows[r][field.id] = timed;
    });
  });
  return converted;
}
