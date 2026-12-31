// The knowledge-base blocks (#807) in exports that cannot show their lists
// (Word, PDF, Jira … without the person's lists, lib/page-blocks-server.ts):
// a note with the block's name. Server only.
import { ct } from "./content-locale";

export const blockOnly = (name: string) =>
  name === "tocBlock"
    ? ct("Inhaltsverzeichnis (nur in Flowplan)", "Table of contents (only in Flowplan)")
    : name === "subPages"
      ? ct("Unterseiten (nur in Flowplan)", "Sub-pages (only in Flowplan)")
      : name === "libraryNav"
        ? ct("Buch oder Regal (nur in Flowplan)", "Book or shelf (only in Flowplan)")
        : ct("Zuletzt geändert (nur in Flowplan)", "Recently updated (only in Flowplan)");

// The text colour of a status badge in Word, PDF and Jira exports (the
// chips' text colours, app/option-colors.css).
export const STATUS_HEX: Record<string, string> = {
  gray: "474c57",
  blue: "24508f",
  green: "235a39",
  red: "8c3035",
  yellow: "5c4a10",
  orange: "7a3d12",
  purple: "553690",
  pink: "842c5c",
  teal: "1e5a54",
};
