// Tags and custom properties of pages (issue #70), the part shared by the
// server and the browser: the types, the colours, what a value of each type
// looks like, and the search tokens `#tag` and `name:value`.
//
// Tags and property definitions belong to the workspace (tables page_tags
// and page_property_defs); pages carry tags (page_tag_links) and values
// (page_property_values). lib/page-properties-server.ts has the storage and
// the commands. Pages of end-to-end encrypted spaces have neither: the
// server would read them.

import { readNumber } from "./table-database";
import { tagIdsWithinName } from "./tag-paths";
import type { RollupAggregate } from "./rollups";
import type { Field, Row } from "./types";
export const PAGE_TAG_COLORS = ["gray", "blue", "green", "red", "yellow", "orange", "purple", "pink", "teal"] as const;
export type PageTagColor = (typeof PAGE_TAG_COLORS)[number];

// Types reuse the database property types (lib/types.ts FieldType) and their
// editors (components/cell-input.tsx). The last four are read from the page.
export const PAGE_PROPERTY_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "person",
  "url",
  "email",
  "phone",
  // Records of a database, and what is worked out over them (#1972,
  // lib/page-property-links.ts).
  "relation",
  "rollup",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
] as const;
export type PagePropertyType = (typeof PAGE_PROPERTY_TYPES)[number];
export const COMPUTED_PAGE_PROPERTIES: readonly PagePropertyType[] = ["created_at", "updated_at", "created_by", "updated_by"];
// Read from the page itself (its PageInfo).
export const isInfoProperty = (type: string) => (COMPUTED_PAGE_PROPERTIES as readonly string[]).includes(type);
// Nobody sets it: page information, or a rollup over a relation.
export const isComputedProperty = (type: string) => type === "rollup" || isInfoProperty(type);
// What a relation or rollup carries besides its name (#1972), named as in a
// database's properties (lib/types.ts Field): `relationPage` is the database
// a relation points to; a rollup names the relation property of the same
// context, the property it reads there and the calculation. Stored as JSON in
// page_property_defs.config.
// `showWithSubPages` (#2013): a relation whose records also show below the
// page's sub-pages (lib/linked-sub-pages.ts).
export type LinkConfig = { relationPage?: string; showWithSubPages?: boolean; relationField?: string; rollupField?: string; aggregate?: RollupAggregate };
export const isLinkProperty = (type: string) => type === "relation" || type === "rollup";
export function linkConfig(source: LinkConfig & { type: string }): LinkConfig {
  if (source.type === "relation") return source.relationPage ? { relationPage: source.relationPage, ...(source.showWithSubPages ? { showWithSubPages: true } : {}) } : {};
  if (source.type !== "rollup") return {};
  return {
    ...(source.relationField ? { relationField: source.relationField } : {}),
    ...(source.rollupField ? { rollupField: source.rollupField } : {}),
    aggregate: source.aggregate || "count",
  };
}

export const MAX_TAG_NAME = 60,
  MAX_PROPERTY_NAME = 80,
  MAX_TAGS_PER_PAGE = 50,
  MAX_TAGS = 1000,
  MAX_PROPERTIES = 100,
  MAX_OPTIONS = 100,
  MAX_OPTION_LENGTH = 100,
  MAX_TEXT_VALUE = 2000;

// `spaceId` is the scope (#136): null for the whole workspace, else the
// space ("Bereich") the tag or definition belongs to – only pages of that
// space use it. Optional for values built in the browser.
// `icon` (#948, lib/tag-look.ts): an emoji or "icon:<Name>" shown in the
// chip in the tag's colour; missing without one.
export type PageTag = { id: string; name: string; color: PageTagColor; position: number; spaceId?: string | null; icon?: string };
export type PagePropertyDef = { id: string; name: string; type: PagePropertyType; options: string[]; position: number; spaceId?: string | null } & LinkConfig;
// Who made the page and who changed it last (the read-only types).
export type PageInfo = { createdAt: string | null; createdBy: string | null; updatedAt: string | null; updatedBy: string | null };
// What a page carries (in pageData as `properties`).
// `related`/`relatedSchemas` (#1972): the linked records the reader may read
// (id, icon and title) and the properties their names and rollups are written
// with; `values` then holds the rollups' results as well.
export type PageMeta = { tags: string[]; values: Record<string, unknown>; info: PageInfo; related?: Record<string, Row[]>; relatedSchemas?: Record<string, Field[]> };
// One property a saved template brings, as the "New page" dialog offers it
// (#653, "template.properties"): `key` is what page.create's `properties`
// takes – the property's id where the space has it, else the name of the
// copy the template creates there – and `value` the template's.
export type TemplatePropertyField = {
  key: string;
  id: string | null;
  name: string;
  type: PagePropertyType;
  options: string[];
  value: unknown;
  // "relation": the database, and the names of the template's records.
  relationPage?: string;
  related?: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
};
// Definitions and the tags of the pages one sees (in the bootstrap).
export type WorkspaceTaxonomy = {
  tags: PageTag[];
  properties: PagePropertyDef[];
  // Page → its tag ids, for the visible pages.
  links: Record<string, string[]>;
  // May rename, recolour, merge and delete tags and edit definitions.
  manage: boolean;
  // May create new tags while tagging a page.
  createTags: boolean;
  // Spaces whose own tags and definitions this person manages (space
  // managers, #136); workspace owners (`manage`) manage every scope.
  manageSpaces?: string[];
};

// Tags and properties by name, as templates, copies between workspaces,
// archives and imports carry them (the ids differ between workspaces).
// `space: true` marks what belonged to a space (#136): where it is put on a
// page, a missing one is created for that page's space, never for the whole
// workspace.
export type PortableMeta = {
  tags?: { name: string; color?: string; icon?: string; space?: boolean }[];
  properties?: PortableProperty[];
};
// A relation names its database by id and carries the ids of the records;
// a rollup names its relation by name and has no value (#1972).
export type PortableProperty = {
  name: string;
  type: PagePropertyType;
  options?: string[];
  value?: unknown;
  space?: boolean;
} & Pick<LinkConfig, "relationPage" | "showWithSubPages" | "rollupField" | "aggregate"> & { relation?: string };

// ---- Scopes (#136) ----
//
// A tag or property definition belongs to the whole workspace (spaceId
// null) or to one space. A page uses those of the workspace and of its own
// space – its "context". Within one context names are unique (case and
// surrounding space ignored): two spaces may each have a tag "Urgent", but a
// space tag cannot be named like a workspace tag. (Tag-backed database
// properties and the search name tags, so one name means one tag wherever
// a page is.)
export const inScope = (item: { spaceId?: string | null }, spaceId: string | null | undefined) => !item.spaceId || item.spaceId === spaceId;
export const contextOf = <T extends { spaceId?: string | null }>(items: readonly T[], spaceId: string | null | undefined): T[] => items.filter((item) => inScope(item, spaceId));

// A multi-select property of a database whose options are the workspace's
// tags (issue #79, lib/tag-fields.ts).
export const isTagField = (field: { type: string; tagOptions?: boolean }) => field.type === "multiselect" && !!field.tagOptions;

// Names are compared without case and surrounding space.
export const foldName = (name: string) => name.replace(/\s+/g, " ").trim().toLocaleLowerCase();
export const cleanName = (name: string, max: number) => name.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
// ---- Types only databases have (#853) ----
// A page's "+ Eigenschaft" offers the page property types above; formulas
// belong to databases. The type search shows a hint for them instead of an
// empty list. The words in the languages of the
// interface (folded: lower case, without accents, Hangul in its letters).
export const DATABASE_ONLY_TYPE_WORDS = [
  "formula", "formulas", "formel", "formeln", "formule", "formules", "formuła", "formuły", "формула", "формулы", "公式", "수식".normalize("NFKD"),
] as const;
export const foldTypeQuery = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
// Whether a search of the type list looks for one of these: a word that
// starts with the query (from three letters, one CJK character) or the
// query containing one ("formula field").
export function isDatabaseOnlyTypeQuery(query: string) {
  const q = foldTypeQuery(query);
  if (!q) return false;
  const long = q.length >= 3 || /\p{Script=Han}/u.test(q);
  return DATABASE_ONLY_TYPE_WORDS.some((word) => (long && word.startsWith(q)) || q.includes(word));
}
// Whether a type's label (and other names of it) match the type search.
export const matchesTypeQuery = (query: string, names: string) => {
  const q = foldTypeQuery(query);
  return !q || foldTypeQuery(names).includes(q);
};
// "#Projekt" and "Projekt" name the same tag.
export const cleanTagName = (name: string) => cleanName(name.replace(/^#+/, ""), MAX_TAG_NAME);

// A colour another tool named (AFFiNE "var(--affine-tag-red)", "#e5484d"
// or "red") as the nearest of ours; unknown ones become gray.
export function tagColorFrom(raw: unknown): PageTagColor {
  if (typeof raw !== "string") return "gray";
  const text = raw.toLowerCase();
  for (const color of PAGE_TAG_COLORS) if (text.includes(color)) return color;
  if (text.includes("violet") || text.includes("magenta")) return "purple";
  if (text.includes("cyan") || text.includes("turquoise")) return "teal";
  if (text.includes("rose")) return "pink";
  if (text.includes("grey")) return "gray";
  const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/.exec(text)?.[1];
  if (!hex) return "gray";
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  if (max - min < 0.12) return "gray";
  let hue = 0;
  if (max === r) hue = ((g - b) / (max - min)) % 6;
  else if (max === g) hue = (b - r) / (max - min) + 2;
  else hue = (r - g) / (max - min) + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return "red";
  if (hue < 40) return "orange";
  if (hue < 70) return "yellow";
  if (hue < 160) return "green";
  if (hue < 200) return "teal";
  if (hue < 250) return "blue";
  if (hue < 290) return "purple";
  return "pink";
}

// The text of a value for search, frontmatter and lists; people by name.
// The records of a relation are named by the same `people` (an id nobody
// names is left out, never written as an id).
export function propertyText(def: Pick<PagePropertyDef, "type">, value: unknown, people?: (id: string) => string | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (def.type === "checkbox") return value ? "true" : "false";
  if (def.type === "relation") return (Array.isArray(value) ? value : [value]).map((v) => people?.(String(v)) ?? "").filter(Boolean).join(", ");
  if (Array.isArray(value)) return value.map((v) => propertyText({ type: "text" }, v)).filter(Boolean).join(", ");
  if ((def.type === "person" || def.type === "created_by" || def.type === "updated_by") && people) return people(String(value)) ?? "";
  return String(value);
}
export const isEmptyValue = (value: unknown) =>
  value === null || value === undefined || value === "" || value === false || (Array.isArray(value) && !value.length);

// ---- Search tokens ----
//
// `#tag` and `#"tag with spaces"` keep pages with that tag, `-#tag` leaves
// them out. `name:value` (or `"long name":"some value"`) compares a
// property: text contains, select and multi-select equal an option, numbers
// and dates also with >, <, >=, <= and a..b, checkboxes with yes/no, people
// by name or "me". `name:*` means set, `name:-` empty. Tokens that name no
// tag or property stay search words.

// `tagIds`: every tag of that name the search knows (one per space, #136)
// and those below it (#1045): a #name token is a name and finds them all;
// `tagId` is the first.
export type TagFilter = { tagId: string; tagIds?: string[]; exclude: boolean };
export const tagFilterIds = (f: TagFilter) => (f.tagIds?.length ? f.tagIds : [f.tagId]);
// `also`: the same token for properties of that name in other spaces (#136).
export type PropertyFilter = { propertyId: string; op: "has" | "empty" | "eq" | "contains" | "gt" | "lt" | "gte" | "lte" | "between"; value: string; to?: string; also?: PropertyFilter[] };
export type ParsedQuery = { text: string; tags: TagFilter[]; properties: PropertyFilter[]; tokens: string[] };

const TOKEN = /(^|\s)(-?)#(?:"([^"]{1,200})"|([^\s"#][^\s#]*))|(^|\s)(?:"([^"]{1,200})"|([\p{L}\p{N}_][\p{L}\p{N}_.-]*)):(?:"([^"]*)"|(\S*))/gu;

export function parseSearchTokens(
  query: string,
  taxonomy: { tags: Pick<PageTag, "id" | "name">[]; properties: Pick<PagePropertyDef, "id" | "name" | "type">[] },
): ParsedQuery {
  const tags: TagFilter[] = [],
    properties: PropertyFilter[] = [],
    tokens: string[] = [];
  const tagByName = new Map<string, string[]>();
  for (const t of taxonomy.tags) tagByName.set(foldName(t.name), [...(tagByName.get(foldName(t.name)) ?? []), t.id]);
  const propByName = new Map<string, Pick<PagePropertyDef, "id" | "name" | "type">[]>();
  for (const p of taxonomy.properties) propByName.set(foldName(p.name), [...(propByName.get(foldName(p.name)) ?? []), p]);
  const text = query.replace(TOKEN, (match, lead1: string | undefined, minus, quotedTag, plainTag, lead2: string | undefined, quotedName, plainName, quotedValue, plainValue) => {
    if (quotedTag !== undefined || plainTag !== undefined) {
      // A trailing comma or full stop belongs to the sentence, not the tag.
      const name = quotedTag ?? String(plainTag).replace(/[.,;:!?)]+$/, "");
      // A tag counts as each of its ancestors (#1045): #Health also finds
      // "Health/Skin/Eczema", even without a tag "Health" itself.
      const tagIds = [...new Set([...(tagByName.get(foldName(name)) ?? []), ...tagIdsWithinName(taxonomy.tags, foldName(name))])];
      if (!tagIds.length) return match;
      tags.push({ tagId: tagIds[0], ...(tagIds.length > 1 ? { tagIds } : {}), exclude: minus === "-" });
      tokens.push(match.trim());
      return lead1 || " ";
    }
    const defs = propByName.get(foldName(quotedName ?? plainName ?? ""));
    if (!defs) return match;
    const raw = String(quotedValue ?? plainValue ?? "").trim();
    const [filter, ...also] = defs.flatMap((def) => propertyFilter(def.id, def.type, raw, quotedValue !== undefined) ?? []);
    if (!filter) return match;
    properties.push(also.length ? { ...filter, also } : filter);
    tokens.push(match.trim());
    return lead2 || " ";
  });
  return { text: text.replace(/\s+/g, " ").trim(), tags, properties, tokens };
}

export function propertyFilter(propertyId: string, type: PagePropertyType, raw: string, quoted: boolean): PropertyFilter | null {
  // name:* and a bare name: → set; name:- and name:"" → empty.
  if (!quoted && (raw === "*" || raw === "")) return { propertyId, op: "has", value: "" };
  if ((!quoted && raw === "-") || (quoted && raw === "")) return { propertyId, op: "empty", value: "" };
  if (type === "number" || type === "date" || type === "created_at" || type === "updated_at" || type === "rollup") {
    const range = /^(.+?)\.\.(.+)$/.exec(raw);
    if (range) return { propertyId, op: "between", value: range[1], to: range[2] };
    const cmp = /^(>=|<=|>|<|=)(.+)$/.exec(raw);
    if (cmp) return { propertyId, op: ({ ">=": "gte", "<=": "lte", ">": "gt", "<": "lt", "=": "eq" } as const)[cmp[1] as ">="], value: cmp[2] };
    return { propertyId, op: "eq", value: raw };
  }
  if (type === "checkbox") return { propertyId, op: "eq", value: /^(yes|ja|oui|true|1|x|on|wahr)$/i.test(raw) ? "true" : "false" };
  if (type === "select" || type === "multiselect") return { propertyId, op: "eq", value: raw };
  return { propertyId, op: "contains", value: raw };
}

// Whether a page's value passes a filter. `people` names a person id;
// `me` is the searching person (for person:me). A relation's records are
// named by `people` as well; a rollup's value is its result as the reader
// sees it (lib/page-property-links.ts filterValue).
export function matchesPropertyFilter(
  def: Pick<PagePropertyDef, "type">,
  value: unknown,
  filter: PropertyFilter,
  people: (id: string) => string | undefined = () => undefined,
  me?: string,
): boolean {
  if (filter.op === "has") return !isEmptyValue(value);
  if (filter.op === "empty") return isEmptyValue(value);
  if (isEmptyValue(value) && def.type !== "checkbox") return false;
  const fold = (s: string) => s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  switch (def.type) {
    case "checkbox":
      return !!value === (filter.value === "true");
    case "number": {
      const n = Number(value),
        a = readNumber(filter.value) ?? Number.NaN;
      if (!Number.isFinite(n) || !Number.isFinite(a)) return false;
      if (filter.op === "between") {
        const b = readNumber(String(filter.to)) ?? Number.NaN;
        return Number.isFinite(b) && n >= Math.min(a, b) && n <= Math.max(a, b);
      }
      return compare(n - a, filter.op);
    }
    case "date":
    case "created_at":
    case "updated_at": {
      // ISO texts compare as text; "2026-03" matches every day of March.
      const day = String(value).replace(" ", "T").slice(0, 10);
      const at = (bound: string) => bound.trim().slice(0, 10);
      if (filter.op === "between") return day >= at(filter.value) && day <= at(String(filter.to)).padEnd(10, "~");
      if (filter.op === "eq") return day.startsWith(at(filter.value));
      const bound = at(filter.value);
      return compare(day < bound ? -1 : day.startsWith(bound) ? 0 : 1, filter.op);
    }
    case "select":
      return fold(String(value)) === fold(filter.value);
    case "multiselect":
      return Array.isArray(value) && value.some((v) => fold(String(v)) === fold(filter.value));
    case "rollup": {
      const as = typeof value === "number" ? "number" : /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? "date" : null;
      if (as && matchesPropertyFilter({ type: as }, value, filter)) return true;
      return as === null && filter.op === "eq" && fold(String(value)).includes(fold(filter.value));
    }
    case "relation":
      return (Array.isArray(value) ? value : [value]).some((record) => fold(people(String(record)) ?? "").includes(fold(filter.value)));
    case "person":
    case "created_by":
    case "updated_by": {
      const ids = Array.isArray(value) ? value.map(String) : [String(value)];
      if (me && /^(me|ich|moi)$/i.test(filter.value)) return ids.includes(me);
      return ids.some((uid) => fold(people(uid) ?? "").includes(fold(filter.value)));
    }
    default:
      return fold(propertyText(def, value)).includes(fold(filter.value));
  }
}
function compare(diff: number, op: PropertyFilter["op"]) {
  if (op === "gt") return diff > 0;
  if (op === "lt") return diff < 0;
  if (op === "gte") return diff >= 0;
  if (op === "lte") return diff <= 0;
  return diff === 0;
}

// The token that finds a tag or a property value in the search.
export function tagToken(name: string) {
  return /^[^\s"#]+$/.test(name) && !/[.,;:!?)]$/.test(name) ? `#${name}` : `#"${name.replace(/"/g, "")}"`;
}

// ---- Collapsing the bar (#83) ----
//
// The bar under the title can be collapsed into one line: a few tags as
// small chips ("+3" for the rest) and "N Eigenschaften". Whether it is, is
// the person's own choice per page, stored in their account
// (lib/page-view-prefs.ts). Until they choose, it is open while small and
// collapsed when the page shows more than COLLAPSE_AFTER properties
// (filled ones and the automatic ones – what the bar would list).
export const COLLAPSE_AFTER = 4;
// Tags shown in the collapsed line (fewer on phones).
export const SUMMARY_TAGS = 3,
  SUMMARY_TAGS_NARROW = 2;

// The properties the bar lists: automatic ones and those with a value, or in
// `added` (chosen a moment ago). A rollup shows with its relation (#1972).
export function visibleProperties(defs: PagePropertyDef[], values: Record<string, unknown>, added: readonly string[] = []) {
  const shown = (def: PagePropertyDef | undefined): boolean =>
    !!def && (def.type === "rollup" ? shown(defs.find((d) => d.id === def.relationField && d.type === "relation")) : isInfoProperty(def.type) || !isEmptyValue(values[def.id]) || added.includes(def.id));
  return defs.filter(shown);
}

// Whether the bar is collapsed: the person's choice (true/false) wins,
// otherwise (null) collapsed when more than COLLAPSE_AFTER properties show.
export function isBarCollapsed(choice: boolean | null | undefined, visibleCount: number): boolean {
  return typeof choice === "boolean" ? choice : visibleCount > COLLAPSE_AFTER;
}

// The tags of the collapsed line: the first `max`, and how many more.
export function summaryTags<T>(tags: readonly T[], max = SUMMARY_TAGS): { shown: T[]; more: number } {
  const n = Math.max(0, Math.floor(max));
  return { shown: tags.slice(0, n), more: Math.max(0, tags.length - n) };
}

// "1 Eigenschaft" / "5 Eigenschaften" ("" for none).
export function propertyCountLabel(count: number, t: (de: string, en: string) => string): string {
  if (count <= 0) return "";
  return count === 1 ? t("1 Eigenschaft", "1 property") : t(`${count} Eigenschaften`, `${count} properties`);
}
