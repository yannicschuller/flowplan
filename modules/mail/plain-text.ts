// Plain text of record cells and of mail: shared by the compose window, the
// serial mails and the contacts of an invitation (server and browser).
import type { Row } from "@/modules/shared/types";

type Cell = Row["cells"][string];
export const isText = (value: Cell): value is string => typeof value === "string";
export const isNumber = (value: Cell): value is number => typeof value === "number";

// The text outside of tags, without any "<" or ">" (one pass).
export function withoutTags(value: string) {
  let out = "",
    inTag = false;
  for (const ch of value) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}
// A text property may hold formatted text as HTML.
export const cellText = (value: Cell) => withoutTags(isText(value) ? value : isNumber(value) ? String(value) : "").trim();

const HTML_ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES.get(c) ?? c);
