import { isCellText } from "./empty-value";
import type { Row } from "@/modules/shared/types";

// Link-like database properties (url, email, phone) shown as links that open
// (issue #67). Only http(s), mailto and tel are followed; anything else –
// javascript:, data:, relative paths, half-typed addresses – stays plain text.

export type LinkFieldType = "url" | "email" | "phone";
export const LINK_FIELD_TYPES: readonly string[] = ["url", "email", "phone"];
export const isLinkField = (type: string): type is LinkFieldType => LINK_FIELD_TYPES.includes(type);

const EMAIL = /^[^@\s/?#<>"'`\\:]+@[^@\s/?#<>"'`\\:]+\.[^@\s/?#<>"'`\\:.]+$/;

// An http(s) address with a host and without credentials, normalized; or null.
export function webHref(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2000 || /[\s<>"'`\\]/.test(value)) return null;
  if (/^mailto:/i.test(value)) return mailHref(value.slice(7));
  if (!/^https?:\/\//i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password)
    return null;
  return url.href;
}
// mailto: for one plain address (no headers, no second recipient).
export function mailHref(raw: string): string | null {
  const value = raw.trim();
  return value.length <= 320 && EMAIL.test(value) ? `mailto:${value}` : null;
}
// tel: for a number with at least three digits; only digits and a leading +.
export function telHref(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 64 || !/^\+?[\d\s()./-]+$/.test(value)) return null;
  const digits = value.replace(/[^\d]/g, "");
  if (digits.length < 3) return null;
  return `tel:${value.startsWith("+") ? "+" : ""}${digits}`;
}
// Where a cell of this type links to, or null to show it as plain text.
export function cellHref(type: string, value: Row["cells"][string]): string | null {
  if (!isCellText(value) || !value.trim()) return null;
  if (type === "url") return webHref(value);
  if (type === "email") return mailHref(value.replace(/^mailto:/i, ""));
  if (type === "phone") return telHref(value);
  return null;
}
// The "Link" format of formula properties (#1047): a text result that is an
// http(s) address shows as a link, like a URL property. Only http(s) – no
// mailto:, no relative paths; anything else stays plain text.
export const LINK_FORMAT = "link";
// The "Datum" format of formula properties (#1385, modules/database-model/field-format.ts): a
// date or timestamp result shows like a date property, and a calendar view
// can place its records by it (modules/database-model/database-timeline.ts scheduleFields).
export const FORMULA_DATE_FORMAT = "date";
export const isFormulaDate = (field?: { type: string; format?: string }) =>
  field?.type === "formula" && field.format === FORMULA_DATE_FORMAT;
export function formulaLinkHref(value: Row["cells"][string]): string | null {
  if (!isCellText(value) || !/^\s*https?:\/\//i.test(value)) return null;
  return webHref(value);
}
// Where a formula cell links to: only with the format "Link", else null.
export function formulaHref(field: { type: string; format?: string }, value: Row["cells"][string]): string | null {
  return field.type === "formula" && field.format === LINK_FORMAT ? formulaLinkHref(value) : null;
}
// The shortened text of a link: host (without "www.") and path, without a
// trailing slash, cut with "…" after `max` characters; addresses and numbers
// as they are.
export function linkLabel(href: string, max = 40): string {
  let label = href;
  if (/^mailto:/i.test(href)) label = href.slice(7);
  else if (/^tel:/i.test(href)) label = href.slice(4);
  else {
    try {
      const url = new URL(href);
      const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
      label = url.hostname.replace(/^www\./i, "") + (url.port ? `:${url.port}` : "") + safeDecode(path) + (url.search || url.hash ? "…" : "");
    } catch {}
  }
  return label.length > max ? `${label.slice(0, Math.max(1, max - 1))}…` : label;
}
function safeDecode(path: string) {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

// "Als Symbol" (#1079): URL properties and formulas with the format "Link"
// can show a small icon instead of the address – chosen from the file type
// in the address, clickable, the full address as tooltip and label. Stored
// on the property as `linkDisplay: "icon"`; values, exports and the API
// keep the address. Nothing is fetched: the type comes from the address
// alone (no request to foreign servers – privacy, SSRF, load).
export { LINK_DISPLAYS, type LinkDisplay } from "@/modules/shared/record-types";
type LinkDisplayField = { type: string; format?: string; linkDisplay?: string };
// Properties that offer the option: URL properties, formulas with "Link".
export const linkIconOffered = (field: { type: string; format?: string }) =>
  field.type === "url" || (field.type === "formula" && field.format === LINK_FORMAT);
// The property shows its addresses as icons.
export const showsLinkIcon = (field: LinkDisplayField) => field.linkDisplay === "icon" && linkIconOffered(field);
// Where an icon of this property links to: an http(s) address only (a
// mailto: of a URL property stays a link as today); else null.
export function linkIconHref(field: LinkDisplayField, value: Row["cells"][string]): string | null {
  if (!showsLinkIcon(field)) return null;
  const href = field.type === "url" ? cellHref("url", value) : formulaLinkHref(value);
  return href && /^https?:/i.test(href) ? href : null;
}

export type LinkIconKind =
  | "pdf"
  | "image"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "archive"
  | "audio"
  | "video"
  | "link";
const EXTENSIONS = {
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "jfif", "gif", "webp", "avif", "svg", "bmp", "tif", "tiff", "heic", "heif", "ico"],
  document: ["doc", "docx", "docm", "dot", "dotx", "odt", "ott", "rtf", "txt", "md", "pages"],
  spreadsheet: ["xls", "xlsx", "xlsm", "xlsb", "xlt", "xltx", "ods", "ots", "csv", "tsv", "numbers"],
  presentation: ["ppt", "pptx", "pptm", "pps", "ppsx", "pot", "potx", "odp", "otp", "key"],
  archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "tbz2", "xz", "txz", "zst"],
  audio: ["mp3", "wav", "ogg", "oga", "opus", "m4a", "aac", "flac", "wma", "aif", "aiff"],
  video: ["mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv", "ogv", "mpg", "mpeg", "3gp"],
} satisfies Record<Exclude<LinkIconKind, "link">, string[]>;
function isExtensionKind(kind: string): kind is keyof typeof EXTENSIONS {
  return Object.hasOwn(EXTENSIONS, kind);
}
const KIND_OF = new Map<string, LinkIconKind>();
for (const kind of Object.keys(EXTENSIONS))
  if (isExtensionKind(kind))
    for (const ext of EXTENSIONS[kind]) KIND_OF.set(ext, kind);
// The file extension of an address's last path segment, in lower case –
// without query string and fragment; "" when it has none.
export function linkExtension(href: string): string {
  let path: string;
  try {
    path = new URL(href).pathname;
  } catch {
    return "";
  }
  const name = safeDecode(path.slice(path.lastIndexOf("/") + 1));
  const match = /\.([a-z0-9]{1,8})$/i.exec(name);
  return match && match.index > 0 ? match[1].toLowerCase() : "";
}
// Which icon an address gets: by its file extension, else a plain link.
export function linkIconKind(href: string): LinkIconKind {
  return KIND_OF.get(linkExtension(href)) ?? "link";
}
