// A property of a record in the text (#1885): one inline atom that shows the
// property's current value to whoever reads the text, with their own rights
// (lib/record-values-server.ts, components/record-value-view.ts).
//
// Stored as
//   <span data-record-value="/#page=<database>&amp;row=<record>"
//         data-record-field="<property id>">…</span>
// – the reference only. One stored text serves every reader, so neither the
// value nor the record's title or the property's name ever stands in the
// HTML, the Yjs state, the search index, versions or notifications: the text
// is always "…". The reference is written like a link to the record, so
// "Linked from" finds it (lib/text-links.ts).
//
// Two more forms of the reference:
//   ""                        a value that is not shown here (a published copy, a
//                             read-only share link): "Not available"
//   /share/<token>/hidden/<…> an editing guest's placeholder, which saving
//                             maps back (lib/shared-content.ts)
//
// Client-safe and free of the DOM apart from the parse rule.
import { Node } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Field } from "./types";

export const RECORD_VALUE = "recordValue";
export const RECORD_VALUE_TEXT = "…";
export const RECORD_VALUES_LIMIT = 100;

export type RecordValueRef = { pageId: string; rowId: string; fieldId: string };

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REF = new RegExp(`^/?#page=(${UUID})&row=(${UUID})$`, "i");
const FIELD = /^[\w-]{1,64}$/;
const HIDDEN = /^\/share\/[\w-]+\/hidden\/[0-9a-f]{24}$/;

// A line of file names says little in a sentence and names files the text
// does not carry along.
// A button has nothing to say at all (#2087).
const UNSUITABLE = new Set<Field["type"]>(["files", "button"]);
export const suitableProperty = (field: Pick<Field, "id" | "type">) => !UNSUITABLE.has(field.type) && isRecordValueField(field.id);

export const isRecordValueField = (value: unknown): value is string => typeof value === "string" && FIELD.test(value);
export const recordValueHref = (ref: Pick<RecordValueRef, "pageId" | "rowId">) => `/#page=${encodeURIComponent(ref.pageId)}&row=${encodeURIComponent(ref.rowId)}`;
export const recordValueKey = (ref: RecordValueRef) => `${ref.pageId}:${ref.rowId}:${ref.fieldId}`;

// The two attributes as they are stored, or null for anything else.
export function cleanRecordValue(href: string | null | undefined, field: string | null | undefined): { href: string; field: string } | null {
  if (href === "") return { href: "", field: "" };
  if (!href || !field) return null;
  if (HIDDEN.test(href)) return HIDDEN.test(field) ? { href, field } : null;
  const match = REF.exec(href);
  if (!match || !FIELD.test(field)) return null;
  return { href: recordValueHref({ pageId: match[1].toLowerCase(), rowId: match[2].toLowerCase() }), field };
}
// The property the attributes name; null for the forms without one.
export function recordValueRef(href: unknown, field: unknown): RecordValueRef | null {
  const match = typeof href === "string" ? REF.exec(href) : null;
  if (!match || !isRecordValueField(field)) return null;
  return { pageId: match[1].toLowerCase(), rowId: match[2].toLowerCase(), fieldId: field };
}
export const recordValueOfNode = (node: PMNode) => recordValueRef(node.attrs.href, node.attrs.field);

// A copy's reference: the page and record it names there (both or neither
// are changed: a copied database has records of its own).
export function remapRecordValue(attrs: Record<string, string>, pages: ReadonlyMap<string, string>, rows: ReadonlyMap<string, string>) {
  const ref = "data-record-value" in attrs ? recordValueRef(attrs["data-record-value"], attrs["data-record-field"]) : null;
  const page = ref && pages.get(ref.pageId),
    row = ref && rows.get(ref.rowId);
  if (page && row) attrs["data-record-value"] = recordValueHref({ pageId: page, rowId: row });
  return attrs;
}

// The elements in stored HTML (as cleanHtml writes them), with what stands
// in for each. `replace` returns HTML, or null to leave the element.
// (The cleaning writes an empty attribute without its "=\"\"".)
const ELEMENT = /<span\b[^>]*\sdata-record-value(?=[\s=>])[^>]*>[^<]*<\/span>/g;
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1].replaceAll("&amp;", "&") ?? "";
export function mapRecordValues(html: string, replace: (ref: RecordValueRef | null, element: string) => string | null): string {
  if (!html.includes("data-record-value")) return html;
  return html.replace(ELEMENT, (element) => {
    const tag = element.slice(0, element.indexOf(">") + 1);
    return replace(recordValueRef(attribute(tag, "data-record-value"), attribute(tag, "data-record-field")), element) ?? element;
  });
}
// The element as it is stored; null for one that names no record.
export const recordValueHtml = (ref: RecordValueRef | null) =>
  `<span class="live-value" data-record-value="${ref ? recordValueHref(ref).replaceAll("&", "&amp;") : ""}"${ref ? ` data-record-field="${ref.fieldId}"` : ""}>${RECORD_VALUE_TEXT}</span>`;
// "This record" (#2006): the values a record's own text shows of itself. A
// record template keeps them under this id, which no record has
// (saveRowTemplate), and every record made from it gets its own
// (lib/record-template-apply.ts); a copied record's text shows the copy's.
// `field` renames the property (another database); null leaves the element.
export const TEMPLATE_RECORD = "00000000-0000-0000-0000-000000000000";
export function moveRecordValues(html: string, from: string, to: { pageId: string; rowId: string }, field: (id: string) => string | null = (id) => id): string {
  return mapRecordValues(html, (ref) => {
    const fieldId = ref?.rowId === from.toLowerCase() ? field(ref.fieldId) : null;
    return fieldId === null ? null : recordValueHtml({ ...to, fieldId });
  });
}
// The text without the values of its own record: those are no links.
export const withoutOwnRecordValues = (html: string, rowId: string) => mapRecordValues(html, (ref) => (ref?.rowId === rowId.toLowerCase() ? "" : null));
// For readers who are told nothing of a record: no reference at all.
export const withoutRecordValueRefs = (html: string) => mapRecordValues(html, () => recordValueHtml(null));
// The properties an HTML text shows, each once.
export function recordValuesIn(html: string): RecordValueRef[] {
  const found = new Map<string, RecordValueRef>();
  mapRecordValues(html, (ref) => {
    if (ref) found.set(recordValueKey(ref), ref);
    return null;
  });
  return [...found.values()];
}
// Whatever stands inside the elements goes, also other elements: their
// text is always "…".
export function neutralRecordValues(html: string): string {
  if (!html.includes("data-record-value")) return html;
  const open = /<span\b[^>]*\sdata-record-value(?=[\s=>])[^>]*>/g,
    tag = /<(\/?)span\b[^>]*>/g;
  let out = "",
    at = 0;
  for (let found = open.exec(html); found; found = open.exec(html)) {
    tag.lastIndex = open.lastIndex;
    let depth = 1,
      end = html.length;
    for (let next = tag.exec(html); next; next = tag.exec(html)) {
      depth += next[1] ? -1 : 1;
      if (depth) continue;
      end = tag.lastIndex;
      break;
    }
    out += `${html.slice(at, open.lastIndex)}${RECORD_VALUE_TEXT}</span>`;
    at = open.lastIndex = end;
  }
  return out + html.slice(at);
}

// The value as this tab shows it (components/record-value-store.ts), for
// text a person takes out of the document on their own: copied as plain
// text, a table turned into a database. On the server there is none.
let shown: (ref: RecordValueRef | null) => string | null = () => null;
export function setShownRecordValue(read: typeof shown) {
  shown = read;
}
export function shownRecordValue(node: PMNode): string {
  return shown(recordValueOfNode(node)) ?? RECORD_VALUE_TEXT;
}

// The same for stored HTML a person takes out as a file or copy of their own
// (the HTML export): the value as text, no reference left.
export function withShownRecordValues(html: string): string {
  return mapRecordValues(html, (ref) => (shown(ref) ?? RECORD_VALUE_TEXT).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!));
}

export const RecordValue = Node.create({
  name: RECORD_VALUE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      href: { default: "", rendered: false },
      field: { default: "", rendered: false },
    };
  },
  parseHTML: () => [
    {
      tag: "span[data-record-value]",
      getAttrs: (element) => cleanRecordValue((element as HTMLElement).getAttribute("data-record-value"), (element as HTMLElement).getAttribute("data-record-field")) ?? false,
    },
  ],
  renderHTML: ({ node }) => {
    const value = cleanRecordValue(String(node.attrs.href ?? ""), String(node.attrs.field ?? "")) ?? { href: "", field: "" };
    return ["span", { class: "live-value", "data-record-value": value.href, ...(value.field ? { "data-record-field": value.field } : {}) }, RECORD_VALUE_TEXT];
  },
  renderText: ({ node }) => shownRecordValue(node),
  extendNodeSchema: (extension) => (extension.name === RECORD_VALUE ? { leafText: () => RECORD_VALUE_TEXT } : {}),
});
