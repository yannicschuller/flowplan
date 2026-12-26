// Dates and property types of CSV columns and the titles of ZIP entries
// (Markdown/Notion ZIP import, modules/import-export/zip-import.ts;
// modules/import-export/importers/notion-props.ts;
// modules/import-export/markdown-records.ts).
import { ct } from "@/modules/platform/content-locale";
import type { Field } from "@/modules/shared/types";

export const needsApostrophe = (value: string) => {
  if (/^[\t\r\n]/.test(value)) return true;
  let start = 0;
  while (value.charCodeAt(start) <= 32) start++;
  return /[=+\-@]/.test(value.charAt(start));
};

export const NOTION_ID = /\s+([0-9a-f]{32})$/i;
// The title in an entry's name; empty where the name holds none (Notion
// leaves out what a file name cannot hold: "|||" becomes " <id>.md").
export function exportName(name: string) {
  return name
    .replace(/\.(md|html?|csv|excalidraw|drawio)$/i, "")
    .replace(/_all$/i, "")
    .replace(NOTION_ID, "")
    .trim();
}
// …and the title a page of it gets: without one the reader's "Untitled",
// as a page made in the app.
export function exportTitle(name: string) {
  return exportName(name) || ct("Ohne Titel", "Untitled");
}

const monthNames = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
// Month names in the other languages Notion exports in, full and short,
// without accents and points: "fevrier" → 2.
const LOCALES = ["fr", "de", "es", "pt", "it", "nl", "da", "nb", "sv", "fi", "en"];
const plainName = (name: string) => name.normalize("NFD").replace(/[^\p{L}]/gu, "").toLowerCase();
let months: Map<string, number> | null = null;
function monthOf(name: string) {
  if (!months) {
    months = new Map();
    for (const locale of LOCALES)
      for (const month of ["long", "short"] as const) {
        const format = new Intl.DateTimeFormat(locale, { month, day: "numeric", year: "numeric", timeZone: "UTC" });
        for (let m = 0; m < 12; m++) {
          const part = format.formatToParts(new Date(Date.UTC(2026, m, 1))).find((p) => p.type === "month")?.value || "";
          if (plainName(part) && !months.has(plainName(part))) months.set(plainName(part), m + 1);
        }
      }
  }
  return months.get(plainName(name));
}
// Notion writes "September 24, 2026" (optionally with a time) or ISO dates;
// in other languages "24 septembre 2026", "24. September 2026", "24 de
// septiembre de 2026" (#1719).
export function importDate(value: string): string | null {
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(value);
  if (iso) return iso[1];
  const long = /^([A-Za-z]+) (\d{1,2}), (\d{4})/.exec(value);
  if (long) {
    const month = monthNames.indexOf(long[1].toLowerCase());
    if (month >= 0)
      return `${long[3]}-${String(month + 1).padStart(2, "0")}-${long[2].padStart(2, "0")}`;
  }
  const day = /^(\d{1,2})(?:er|\.|º)? (?:de )?([\p{L}.]{3,20}) (?:de )?(\d{4})(?!\d)/u.exec(value);
  const month = day && Number(day[1]) >= 1 && Number(day[1]) <= 31 ? monthOf(day[2]) : undefined;
  if (day && month) return `${day[3]}-${String(month).padStart(2, "0")}-${day[1].padStart(2, "0")}`;
  return null;
}
export function inferField(
  name: string,
  values: string[],
  index: number,
): Field {
  const fid = index === 0 ? "title" : `f${index}`;
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (index === 0 || !filled.length) return { id: fid, name, type: "text" };
  if (filled.every((v) => /^-?\d+(?:[.,]\d+)?$/.test(v)))
    return { id: fid, name, type: "number" };
  if (filled.every((v) => /^(yes|no|ja|nein|true|false)$/i.test(v)))
    return { id: fid, name, type: "checkbox" };
  if (filled.every((v) => importDate(v)))
    return { id: fid, name, type: "date" };
  const distinct = [...new Set(filled)];
  if (distinct.length <= 12 && filled.length >= distinct.length * 2)
    return { id: fid, name, type: "select", options: distinct.slice(0, 100) };
  return { id: fid, name, type: "text" };
}
