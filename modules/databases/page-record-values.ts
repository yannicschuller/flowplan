// Moving a page into a database keeps its property values (#1098): the
// part without storage. A page brings values from two places:
//
// - its own page properties (modules/shared/page-properties.ts), typed values of the
//   page property types;
// - the list "Name: value" at the top of its text that "In Seite umwandeln"
//   (modules/databases/record-to-page.ts) wrote from the record's properties. Such a page
//   remembers per listed property the database, the property id and type,
//   the text and the value (page_record_origins): an item that still shows
//   that text brings that exact value, an edited one its text.
//
// Each value goes into the database property of the same name (case and
// surrounding space ignored) – or, for a page from a record of this same
// database, into the property it came from – and is converted where the
// types fit. Only properties the person may change are filled; the title,
// computed properties and the others keep their template or default
// values. What does not fit is "unmatched": modules/databases/page-to-record-values.ts
// keeps it as a short list at the top of the record's text.
import type { Field, Row } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";
import { foldName } from "@/modules/shared/fold-name";
import { escapeInline, isFormattedText } from "@/modules/shared/inline-markdown";
import { validDateValue } from "@/modules/shared/date-values";
import { csvListValues } from "@/modules/shared/cell-text";
import { fileIdOf } from "@/modules/shared/file-cells";
import { z } from "zod";

// One value a page brings.
export type PageValue = {
  name: string;
  // As shown (people by name, checkboxes as yes or no).
  text: string;
  // "property": a page property; "list": an item of the carried list.
  from: "property" | "list";
  // The type of `value`: a page property type or, from a record, the
  // record property's type.
  type?: string;
  value?: unknown;
  // From a record of `database`: its property id there.
  fieldId?: string;
  database?: string;
  // A relation's database (from a record).
  relationPage?: string;
  // Link targets in a list item (records and files).
  links?: string[];
  // The item's place in the carried list.
  item?: number;
};
// What a value of the origin stores (page_record_origins.fields).
export type OriginField = { id: string; name: string; type: string; text: string; value: unknown; relationPage?: string };

export type ValueContext = {
  // Members of the workspace (people by id and by name).
  members: { id: string; name: string }[];
  // May add options to select properties (edits the database's schema).
  canAddOptions: boolean;
  // The ids among `ids` of existing records of `database` the person reads.
  rows: (database: string, ids: string[]) => Promise<Set<string>> | Set<string>;
  // File ids of the page: they go into the database with it.
  files: ReadonlySet<string>;
};
export type Converted = { value: unknown; options?: string[] };

// Database properties that take no value from a page.
const SKIP = new Set<string>(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sprint", "sla", "last_contact", "next_step"]);
export const takesPageValue = (field: Field, fields: Field[]) => field.id !== fields[0]?.id && !SKIP.has(field.type);

const YES = new Set(["ja", "yes", "oui", "tak", "sim", "да", "是", "true", "wahr", "x", "✓", "✔", "1", "on"]);
const NO = new Set(["nein", "no", "non", "nie", "não", "nao", "нет", "否", "false", "falsch", "0", "off"]);
const RECORD_LINK = /#page=([0-9a-f-]{36})&row=([0-9a-f-]{36})/i;
const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;
const URL_TEXT = /^(?:https?:\/\/|mailto:)\S+$|^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[/?#]\S*)?$/iu;

const list = (value: PageValue["value"]): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value]);
const strings = (value: PageValue["value"]) => list(value).filter((v): v is string => typeof v === "string" && !!v.trim());
// The typed value when it is of this type (a page property of that type,
// or the record property it came from).
const typed = (source: PageValue, ...types: string[]) => source.value !== undefined && source.value !== null && !!source.type && types.includes(source.type);

// "1.234,5", "1,234.5", "12,5", "-3" → a number.
export function numberFrom(text: string): number | null {
  let t = text.trim().replace(/[\s ']/g, "");
  if (!/^[-+]?[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const dot = t.lastIndexOf("."),
    comma = t.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) t = dot > comma ? t.replace(/,/g, "") : t.replace(/\./g, "").replace(",", ".");
  else if (comma >= 0) t = /^[-+]?\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  else if (/^[-+]?\d{1,3}(\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
// "2026-03-01", "2026-03-01 14:30", "01.03.2026" → a date value.
export function dateFrom(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?))?$/.exec(t);
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?$/.exec(t);
  const value = iso
    ? `${iso[1]}${iso[2] ? `T${iso[2]}` : ""}`
    : german
      ? `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}${german[4] ? `T${german[4].padStart(2, "0")}:${german[5]}` : ""}`
      : "";
  return validDateValue(value) ? value : null;
}
export function booleanFrom(text: string): boolean | null {
  const t = text.trim().toLocaleLowerCase();
  return YES.has(t) ? true : NO.has(t) ? false : null;
}

// Option names for `wanted`: the existing spelling, or new ones where the
// person may add them; null when one cannot be set.
function optionsFor(field: Field, wanted: string[], ctx: ValueContext): { values: string[]; added: string[] } | null {
  const values: string[] = [],
    added: string[] = [];
  const known = field.options || [];
  for (const raw of wanted) {
    const name = raw.trim().slice(0, 100);
    if (!name) continue;
    const existing = known.find((o) => foldName(o) === foldName(name)) ?? added.find((o) => foldName(o) === foldName(name));
    if (existing) {
      if (!values.includes(existing)) values.push(existing);
      continue;
    }
    // Tag-backed properties take the workspace's tags only (#79).
    if (field.tagOptions || !ctx.canAddOptions || known.length + added.length >= 100) return null;
    added.push(name);
    values.push(name);
  }
  return values.length ? { values, added } : null;
}

// The value for `field` from what a page brings, or null when it does not fit.
export async function convertPageValue(field: Field, fields: Field[], source: PageValue, ctx: ValueContext): Promise<Converted | null> {
  const text = source.text.trim();
  const same = source.type === field.type && source.value !== undefined && source.value !== null;
  const storedText = z.string().safeParse(source.value).data;
  switch (field.type) {
    case "text": {
      // A record's value as it was; a page property's plain text escaped.
      if (same && source.from === "list" && storedText !== undefined) return { value: storedText };
      if (!text) return null;
      // The list shows a record's text as stored.
      return { value: source.from === "property" && isFormattedText(field, fields) ? escapeInline(text) : text };
    }
    case "phone":
      return text ? { value: storedText !== undefined && typed(source, "phone", "text") ? storedText : text } : null;
    case "number": {
      const stored = z.number().safeParse(source.value);
      if (stored.success) return { value: stored.data };
      const n = numberFrom(text);
      return n === null ? null : { value: n };
    }
    case "date": {
      const value = typed(source, "date") && validDateValue(source.value) ? (source.value) : dateFrom(text);
      if (!value) return null;
      return { value: field.noTime ? value.slice(0, 10) : value };
    }
    case "checkbox": {
      const stored = z.boolean().safeParse(source.value);
      if (stored.success) return { value: stored.data };
      const b = booleanFrom(text);
      return b === null ? null : { value: b };
    }
    case "select": {
      const wanted = typed(source, "select", "multiselect") ? strings(source.value) : [text];
      if (wanted.length !== 1) return null;
      const chosen = optionsFor(field, wanted, ctx);
      return chosen && { value: chosen.values[0], ...(chosen.added.length > 0 && { options: chosen.added }) };
    }
    case "multiselect": {
      const wanted = typed(source, "select", "multiselect") ? strings(source.value) : csvListValues(text, field.options || []);
      const chosen = optionsFor(field, wanted, ctx);
      return chosen && { value: chosen.values, ...(chosen.added.length > 0 && { options: chosen.added }) };
    }
    case "person": {
      const byId = new Map(ctx.members.map((m) => [m.id, m]));
      let ids: string[];
      if (typed(source, "person")) {
        ids = strings(source.value);
        if (!ids.every((uid) => byId.has(uid))) return null;
      } else {
        // By name: each must name exactly one member.
        ids = [];
        for (const name of text.split(/\s*,\s*/).filter(Boolean)) {
          const found = ctx.members.filter((m) => foldName(m.name) === foldName(name));
          if (found.length !== 1) return null;
          ids.push(found[0].id);
        }
      }
      if (!ids.length) return null;
      const unique = [...new Set(ids)];
      if (!field.multiPerson && unique.length > 1) return null;
      return { value: field.multiPerson ? unique : unique[0] };
    }
    case "url": {
      const value = typed(source, "url", "text") && storedText !== undefined ? storedText.trim() : text;
      return value && URL_TEXT.test(value) ? { value } : null;
    }
    case "email": {
      const value = typed(source, "email", "text") && storedText !== undefined ? storedText.trim() : text;
      return EMAIL.test(value) ? { value } : null;
    }
    case "relation": {
      // Records of the database this property points to, by id.
      const target = field.relationPage;
      if (!target) return null;
      let ids: string[] = [];
      if (same && source.relationPage === target) ids = strings(source.value);
      else
        for (const href of source.links || []) {
          const match = RECORD_LINK.exec(href);
          if (match && match[1] === target) ids.push(match[2]);
        }
      ids = [...new Set(ids)];
      if (!ids.length) return null;
      const found = await ctx.rows(target, ids);
      return ids.every((rid) => found.has(rid)) ? { value: ids } : null;
    }
    case "files": {
      // The page's own files (they go into the database with it) and links.
      const urls = same ? strings(source.value) : (source.links || []).filter((href) => !!fileIdOf(href) || /^https?:\/\//i.test(href));
      if (!urls.length) return null;
      return urls.every((url) => (fileIdOf(url) ? ctx.files.has(fileIdOf(url)!.toLowerCase()) : /^https?:\/\/\S+$/i.test(url))) ? { value: urls } : null;
    }
    case "checklist":
      // Only as it was: the items with their state.
      return same && Array.isArray(source.value) ? { value: source.value } : null;
    case "aliases": {
      const names = typed(source, "aliases") ? strings(source.value) : text.split(/\s*,\s*/).filter(Boolean);
      return names.length ? { value: names } : null;
    }
    default:
      return null;
  }
}

export type MatchResult = {
  cells: Row["cells"];
  // New options per select property.
  options: Record<string, string[]>;
  matched: { name: string; field: string; source: PageValue }[];
  unmatched: PageValue[];
};
// Matches what a page brings to the properties of a database the person
// may change (`writable`, by id) and converts the values.
export async function matchPageValues(databaseId: string, fields: Field[], writable: ReadonlySet<string>, sources: PageValue[], ctx: ValueContext): Promise<MatchResult> {
  const targets = fields.filter((f) => takesPageValue(f, fields) && writable.has(f.id));
  const result: MatchResult = { cells: {}, options: {}, matched: [], unmatched: [] };
  const used = new Set<string>();
  const pick = new Map<PageValue, Field>();
  // From a record of this database: the property it came from first.
  for (const source of sources) {
    if (source.database !== databaseId || !source.fieldId) continue;
    const field = targets.find((f) => f.id === source.fieldId);
    if (field && !used.has(field.id)) {
      pick.set(source, field);
      used.add(field.id);
    }
  }
  for (const source of sources) {
    if (pick.has(source)) continue;
    const field = targets.find((f) => !used.has(f.id) && foldName(f.name) === foldName(source.name));
    if (field) {
      pick.set(source, field);
      used.add(field.id);
    }
  }
  for (const source of sources) {
    const field = pick.get(source);
    const converted = field ? await convertPageValue(field, fields, source, ctx) : null;
    if (!field || !converted) {
      result.unmatched.push(source);
      continue;
    }
    // New options of one property add up (two values of the same new name once).
    if (converted.options) {
      const known = result.options[field.id] ?? [];
      result.options[field.id] = [...known, ...converted.options.filter((o) => !known.some((k) => foldName(k) === foldName(o)))];
    }
    result.cells[field.id] = converted.value;
    result.matched.push({ name: source.name, field: field.name, source });
  }
  return result;
}

// ---- The carried list ----

type Json = { type?: string; text?: string; attrs?: { [key: string]: JsonValue | undefined }; content?: Json[]; marks?: Json[] };
export type ListItem = { name: string; text: string; links: string[] };
// The list "Name: value" at the very top of a document (as ProseMirror
// JSON), as "In Seite umwandeln" writes it: a bullet list whose every item
// is one paragraph starting with a bold "Name:". null when the text does
// not start with such a list.
export function carriedList(doc: Json): ListItem[] | null {
  const first = doc.content?.[0];
  if (first?.type !== "bulletList" || !first.content?.length) return null;
  const items: ListItem[] = [];
  for (const item of first.content) {
    const paragraph = item.content?.length === 1 ? item.content[0] : null;
    const parts = paragraph?.type === "paragraph" ? (paragraph.content ?? []) : null;
    const label = parts?.[0];
    if (!parts || label?.type !== "text" || !label.marks?.some((m) => m.type === "bold") || !/:\s*$/.test(label.text || "")) return null;
    const name = (label.text || "").replace(/:\s*$/, "").trim();
    if (!name) return null;
    const rest = parts.slice(1);
    items.push({
      name,
      // Links to records are chips (pageLink, #466) with their title.
      text: rest
        .map((p) => (p.type === "text" ? p.text || "" : p.type === "pageLink" ? String(p.attrs?.title ?? "") : p.type === "hardBreak" ? "\n" : ""))
        .join("")
        .trim(),
      links: rest.flatMap((p) => {
        const href = z.string().safeParse(p.attrs?.href);
        if (p.type === "pageLink" && href.success) return [href.data];
        return (p.marks || []).flatMap((m) => {
          const link = z.string().safeParse(m.attrs?.href);
          return m.type === "link" && link.success ? [link.data] : [];
        });
      }),
    });
  }
  return items;
}
// The items as values: with the remembered value where the item still
// shows the remembered text.
export function listValues(items: ListItem[], origin: { database: string; fields: OriginField[] } | null): PageValue[] {
  const unused = [...(origin?.fields ?? [])];
  return items.map((item, index) => {
    const base: PageValue = { name: item.name, text: item.text, from: "list", links: item.links, item: index };
    // The property it came from: by its name in the list (the same text
    // first). An edited item keeps the property, but brings its text.
    let at = unused.findIndex((f) => f.name === item.name && f.text.trim() === item.text);
    const same = at >= 0;
    if (!same) at = unused.findIndex((f) => f.name === item.name);
    if (at < 0) return base;
    const known = unused.splice(at, 1)[0];
    const from = { ...base, fieldId: known.id, database: origin!.database, relationPage: known.relationPage };
    return same ? { ...from, type: known.type, value: known.value } : from;
  });
}
