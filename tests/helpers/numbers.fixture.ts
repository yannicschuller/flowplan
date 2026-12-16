// Apple Numbers files (.numbers, #790) for the tests, written at test time
// by SheetJS itself (XLSX.write with bookType "numbers" and its template,
// xlsx/dist/xlsx.zahl) – no fixture file in the repository.
//
// NUMBERS_BOOK: "Budget" – a header row, text, numbers, a formula's value,
// dates with and without a time, booleans, empty cells and an empty row;
// "Kunden" – a table that starts at C3. (No negative numbers: SheetJS
// 0.20.3 writes them to Numbers as 0; its reader takes them as they are.)
import * as XLSX from "xlsx";
import ZAHL from "xlsx/dist/xlsx.zahl";
import { z } from "zod";

function numbersTemplate(value: string | { default: string }) {
  const text = z.string().safeParse(value);
  return text.success ? text.data : z.object({ default: z.string() }).parse(value).default;
}

export function numbersFile(sheets: { name: string; rows: unknown[][]; origin?: string }[]) {
  const book = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([], { cellDates: true });
    // The fixture uses Date.UTC. Otherwise SheetJS writes the host's local clock time.
    XLSX.utils.sheet_add_aoa(ws, sheet.rows, { origin: sheet.origin ?? "A1", cellDates: true, UTC: true });
    XLSX.utils.book_append_sheet(book, ws, sheet.name);
  }
  // The template as an ES module (node, tsx) or through CommonJS interop
  // (Playwright's loader).
  const template = numbersTemplate(ZAHL);
  return z.instanceof(Buffer).parse(XLSX.write(book, { type: "buffer", bookType: "numbers", numbers: template }));
}

export const NUMBERS_SHEETS = [
  {
    name: "Budget",
    rows: [
      ["Posten", "Betrag", "Datum", "Termin", "Bezahlt", "Notiz"],
      ["Miete", 1200.5, new Date(Date.UTC(2026, 0, 15)), new Date(Date.UTC(2026, 0, 15, 9, 30)), true, "monatlich"],
      ["Strom", 3.25, new Date(Date.UTC(2026, 1, 1)), null, false, null],
      [],
      ["Summe", { t: "n", v: 1203.75, f: "SUM(B2:B3)" }, null, null, null, "=kein Formel"],
    ],
  },
  { name: "Kunden", origin: "C3", rows: [["Name", "Seit"], ["Acme", new Date(Date.UTC(2023, 2, 15))]] },
];
export const NUMBERS_BOOK = numbersFile(NUMBERS_SHEETS);
