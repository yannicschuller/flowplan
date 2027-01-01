// "12 MB", "1.5 GB": a size for people, in the page's language (uploads,
// #561, #569); a no-break space keeps number and unit on one line. On the
// server LOCALE_TAG is always the default language: a page rendered there
// passes the visitor's.
import { LOCALE_TAG } from "./locale-tag";

export function sizeText(bytes: number, locale: string = LOCALE_TAG) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes,
    unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: unit && value < 10 ? 1 : 0 }).format(value)}\u00a0${units[unit]}`;
}
