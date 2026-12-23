// The knowledge-base blocks (#807) in exports that cannot show their lists
// (Word, PDF, Jira … without the person's lists, modules/document-model/page-blocks-server.ts):
// a note with the block's name. Server only.
import { ct } from "@/modules/platform/content-locale";

export const blockOnly = (name: string) =>
  name === "tocBlock"
    ? ct("Inhaltsverzeichnis (nur in K-Note)", "Table of contents (only in K-Note)")
    : name === "subPages"
      ? ct("Unterseiten (nur in K-Note)", "Sub-pages (only in K-Note)")
      : ct("Zuletzt geändert (nur in K-Note)", "Recently updated (only in K-Note)");

// The text colour of a status badge in Word, PDF and Jira exports (the
// chips' text colours, modules/ui/ui/option-colors.css).
export const STATUS_HEX = {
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
