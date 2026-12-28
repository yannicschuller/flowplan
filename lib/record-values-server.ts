// The values of record properties shown in a text (#1885,
// lib/record-value-node.ts), worked out for one reader and with their
// rights: a batch for the views (POST /api/record-values) and the
// properties of one record with their values for the picker
// (GET /api/record-values), and the text exports, the AI and MCP put in
// place of the element.
//
// A value is given only when the reader may read the database (not in the
// trash, not behind a PIN or protection they have not opened, not
// end-to-end encrypted), the record and the property. In every other case –
// no access, a deleted record, a removed or hidden property, ids that never
// existed – the answer is the same `null`: nobody learns which it was.
//
// Rights, properties and related records are loaded once per database, not
// per element. Computed properties are worked out from the properties and
// records the reader sees, as in the database's own views. Dates, times and
// numbers also go out raw with their format: the browser writes them in the
// reader's language and time zone (components/record-value-store.ts).
import { z } from "zod";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { aiFilter } from "./ai/access";
import { cellLabel, rollupTarget, type CellLabelContext } from "./cell-label";
import { cellText } from "./cell-text";
import type { ClockHours } from "./clock-pref";
import { contentLocale, ct } from "./content-locale";
import { computedCells } from "./database";
import { databaseSettings } from "./database-settings";
import { validZone } from "./date-values";
import { isEncryptedPage } from "./e2ee-server";
import { stripCells, visibleFields } from "./field-access";
import { localeTag } from "./i18n";
import { journalLocked } from "./journal-extras";
import { hasOwnOptions, optionColor, type OptionColor } from "./option-colors";
import { isTagField } from "./page-properties";
import { contextTags } from "./page-properties-server";
import { pageRole } from "./permissions";
import { isRecordValueField, mapRecordValues, RECORD_VALUES_LIMIT, recordValueKey, recordValuesIn, type RecordValueRef } from "./record-value-node";
import { relatedData, relatedForRows, schemaReader } from "./related-data";
import { visibleRows } from "./row-access";
import type { Field, Identity, Page, Row } from "./types";

export type RecordValue = {
  // The property's name and type, and the record's title: the element's label.
  property: string;
  type: Field["type"];
  record: string;
  // One line; empty for an empty property.
  text: string;
  // Select and multi-select: one chip per option.
  chips?: { text: string; color?: OptionColor }[];
  // Dates, times and numbers: the stored value and how it is written.
  raw?: string | number;
  format?: Pick<Field, "type" | "format" | "timeFormat" | "decimals" | "unit">;
};
export type RecordProperty = RecordValue & { id: string };
export type RecordValueOptions = {
  zone?: string;
  hours?: ClockHours;
  // For a prompt: only what the AI may read, and – as in every text for
  // the AI – no property that shows other databases' data.
  forAi?: boolean;
};

const MAX_TEXT = 300;
// A line of file names says little in a sentence and names files the text
// does not carry along.
const UNSUITABLE = new Set<Field["type"]>(["files"]);
export const suitableProperty = (field: Pick<Field, "id" | "type">) => !UNSUITABLE.has(field.type) && isRecordValueField(field.id);
const ELSEWHERE = new Set<Field["type"]>(["relation", "rollup", "formula"]);
const PEOPLE = new Set<Field["type"]>(["person", "created_by", "updated_by"]);
const RAW_TEXT = new Set<Field["type"]>(["date", "last_contact", "next_step", "created_at", "updated_at"]);
const COMPUTED = new Set<Field["type"]>(["formula", "rollup", "progress"]);

// `title`: the database's first property, when this person sees it.
type Database = { page: Page; fields: Field[]; title?: Field };
async function readableDatabase(user: Identity, pageId: string): Promise<Database | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND kind='database' AND deleted_at IS NULL", pageId);
  if (!page || !(await pageRole(user, page)) || (await isEncryptedPage(page)) || (await journalLocked(user, page))) return null;
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id);
  if (!stored) return null;
  const every = JSON.parse(stored.fields) as Field[];
  const fields = await visibleFields(user, page, every);
  return { page, fields, title: fields.find((f) => f.id === every[0]?.id) };
}
// The records among `ids` this person may read, without the cells of
// properties they do not see.
async function readableRows(user: Identity, { page, fields }: Database, ids: readonly string[]): Promise<Row[]> {
  const unique = [...new Set(ids)];
  const rows: (Row & { cells: string })[] = [];
  for (let i = 0; i < unique.length; i += 500) {
    const part = unique.slice(i, i + 500);
    rows.push(...(await all<Row & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN (${part.map(() => "?").join(",")})`, page.id, ...part)));
  }
  const seen = await visibleRows(user, page, rows.map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] })));
  return seen.map((r) => ({ ...r, cells: stripCells(r.cells, new Set(), fields) })) as Row[];
}

const idList = (value: unknown) => (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && !!v);
// Whether a rollup lists related records in the end (through further rollups).
function listsRecords(field: Field, ctx: CellLabelContext): boolean {
  let at: Field | undefined = field,
    fields = ctx.fields;
  for (let depth = 0; at?.type === "rollup" && depth < 6; depth++) {
    const relation: string = fields?.find((f) => f.id === at!.relationField)?.relationPage || "";
    at = rollupTarget(at, { ...ctx, fields });
    fields = ctx.schemas?.[relation];
  }
  return at?.type === "relation";
}

// The values of `wanted` for some records of one database.
async function valuesOf(user: Identity, database: Database, rows: Row[], wanted: readonly Field[], options: RecordValueOptions) {
  const { page, fields, title } = database;
  const ctx: CellLabelContext = { fields, zone: options.zone, hours: options.hours, tag: localeTag(contentLocale()), t: ct };
  const names: Record<string, { id: string; cells: Record<string, unknown> }[]> = {};
  const shown = [...new Set([...(title ? [title] : []), ...wanted])];
  let cells = new Map(rows.map((r) => [r.id, r.cells]));
  if (shown.some((f) => f.type !== "text")) {
    const computes = shown.some((f) => COMPUTED.has(f.type));
    let { related, relatedSchemas } = computes ? await relatedForRows(user, page, fields, rows) : { related: {} as Record<string, Row[]>, relatedSchemas: {} as Record<string, Field[]> };
    ctx.schemas = relatedSchemas;
    const lists = shown.some((f) => f.type === "rollup" && listsRecords(f, ctx));
    // Titles of records two databases away: the whole readable graph.
    if (lists) ({ related, relatedSchemas } = await relatedData(user, page));
    ctx.schemas = relatedSchemas;
    cells = new Map(rows.map((r) => [r.id, computedCells(r, fields, related, relatedSchemas)]));
    const titled = (pageId: string, own: Field[], records: readonly Row[]) => {
      const known = (names[pageId] ??= []);
      for (const r of records) known.push({ id: r.id, cells: { title: cellText(r.cells[own[0]?.id || "title"]) } });
    };
    if (lists) for (const [pageId, records] of Object.entries(related)) titled(pageId, relatedSchemas[pageId] || [], records);
    // Related records by title, as far as this person may read them.
    const schemaOf = schemaReader(user, page);
    const linked = new Map<string, Set<string>>();
    for (const f of shown)
      if (f.type === "relation" && f.relationPage) {
        const ids = linked.get(f.relationPage) ?? new Set();
        for (const r of rows) for (const id of idList(r.cells[f.id])) ids.add(id);
        linked.set(f.relationPage, ids);
      }
    for (const [pageId, ids] of linked) {
      const there = ids.size ? await schemaOf(pageId) : null;
      if (there) titled(pageId, there.fields, await readableRows(user, there, [...ids]));
    }
    ctx.related = names;
    // A rollup may list people and sprints of the linked database.
    if (computes || shown.some((f) => PEOPLE.has(f.type)))
      ctx.members = await all<{ id: string; name: string }>("SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?", page.workspace_id);
    if (shown.some((f) => f.type === "sprint")) ctx.sprints = (await databaseSettings(page.id)).sprints || [];
  }
  const tagColors = shown.some(isTagField) ? new Map((await contextTags(page.workspace_id, page.space_id)).map((tag) => [tag.name, tag.color as OptionColor])) : null;
  const text = (field: Field, value: unknown) => {
    // In a sentence an unticked box says "No", not nothing.
    const line = field.type === "checkbox" ? (value === true ? ct("Ja", "Yes") : ct("Nein", "No")) : cellLabel(field, value, ctx);
    const letters = [...line];
    return letters.length > MAX_TEXT ? `${letters.slice(0, MAX_TEXT - 1).join("")}…` : line;
  };
  return (rowId: string, field: Field): RecordValue | null => {
    const own = cells.get(rowId);
    if (!own) return null;
    const value = own[field.id];
    const answer: RecordValue = { property: field.name, type: field.type, record: title ? text(title, own[title.id]) : "", text: text(field, value) };
    if (!answer.text) return answer;
    if (field.type === "select" || field.type === "multiselect") {
      const color = (option: string) => (hasOwnOptions(field) ? optionColor(field, option) : tagColors?.get(option));
      answer.chips = idList(value).slice(0, 20).map((option) => ({ text: option.slice(0, MAX_TEXT), ...(color(option) ? { color: color(option) } : {}) }));
    }
    if ((RAW_TEXT.has(field.type) && typeof value === "string") || (field.type === "number" && typeof value === "number")) {
      const { type, format, timeFormat, decimals, unit } = field;
      answer.raw = value;
      answer.format = { type, ...(format ? { format } : {}), ...(timeFormat ? { timeFormat } : {}), ...(decimals === undefined ? {} : { decimals }), ...(unit ? { unit } : {}) };
    }
    return answer;
  };
}

// The values of up to RECORD_VALUES_LIMIT references, by recordValueKey():
// null for everything this person is not shown.
export async function recordValues(user: Identity, refs: readonly RecordValueRef[], options: RecordValueOptions = {}): Promise<Map<string, RecordValue | null>> {
  const out = new Map<string, RecordValue | null>();
  const byPage = new Map<string, RecordValueRef[]>();
  for (const ref of refs) {
    const key = recordValueKey(ref);
    if (out.has(key) || out.size >= RECORD_VALUES_LIMIT) continue;
    out.set(key, null);
    byPage.set(ref.pageId, [...(byPage.get(ref.pageId) ?? []), ref]);
  }
  for (const [pageId, asked] of byPage) {
    const open = options.forAi ? await aiFilter(user, asked) : asked;
    const database = open.length ? await readableDatabase(user, pageId) : null;
    if (!database) continue;
    const field = (id: string) => database.fields.find((f) => f.id === id && suitableProperty(f) && !(options.forAi && ELSEWHERE.has(f.type)));
    const known = open.flatMap((ref) => {
      const f = field(ref.fieldId);
      return f ? [{ ref, field: f }] : [];
    });
    if (!known.length) continue;
    const rows = await readableRows(user, database, known.map((k) => k.ref.rowId));
    if (!rows.length) continue;
    const value = await valuesOf(user, database, rows, [...new Set(known.map((k) => k.field))], options);
    for (const k of known) out.set(recordValueKey(k.ref), value(k.ref.rowId, k.field));
  }
  return out;
}

// The properties of one record this person may read, with their values.
export async function recordProperties(user: Identity, pageId: string, rowId: string, options: RecordValueOptions = {}): Promise<{ record: string; properties: RecordProperty[] }> {
  const database = await readableDatabase(user, pageId);
  const rows = database ? await readableRows(user, database, [rowId]) : [];
  if (!database || !rows.length) throw new HttpError(404, "Datensatz nicht gefunden.");
  const fields = database.fields.filter(suitableProperty);
  const value = await valuesOf(user, database, rows, fields, options);
  const properties = fields.flatMap((field) => {
    const answer = value(rowId, field);
    return answer ? [{ id: field.id, ...answer }] : [];
  });
  return { record: properties[0]?.record ?? "", properties };
}

// ---- The routes ----

const zone = z.string().max(100).refine(validZone).optional().catch(undefined);
const hours = z.coerce.number().pipe(z.union([z.literal(12), z.literal(24)])).optional().catch(undefined);
const batch = z.object({
  values: z.array(z.object({ page: z.uuid(), row: z.uuid(), field: z.string().min(1).max(500) })).max(RECORD_VALUES_LIMIT),
  zone,
  hours,
});
// POST /api/record-values: one answer per reference asked for, in its place.
export async function answerRecordValues(user: Identity, raw: unknown) {
  const body = batch.parse(raw);
  const refs = body.values.map((v) => ({ pageId: v.page.toLowerCase(), rowId: v.row.toLowerCase(), fieldId: v.field }));
  const found = await recordValues(user, refs, body);
  return { values: refs.map((ref) => found.get(recordValueKey(ref)) ?? null) };
}
// GET /api/record-values?page=&row=
export async function answerRecordProperties(user: Identity, query: URLSearchParams) {
  const input = z.object({ page: z.uuid(), row: z.uuid(), zone, hours }).parse({
    page: query.get("page"),
    row: query.get("row"),
    zone: query.get("zone") ?? undefined,
    hours: query.get("hours") ?? undefined,
  });
  return await recordProperties(user, input.page.toLowerCase(), input.row.toLowerCase(), input);
}

// ---- In texts ----

export const recordValueLine = (value: RecordValue | null | undefined) => (value ? value.text || ct("Leer", "Empty") : ct("Nicht verfügbar", "Not available"));
// What stands for each property of a record in an HTML text this person
// takes along (exports, prompts, MCP), by its reference.
export async function recordValueTexts(user: Identity, html: string, options: RecordValueOptions = {}): Promise<(ref: RecordValueRef | null) => string> {
  const refs = recordValuesIn(html);
  const found = new Map<string, RecordValue | null>();
  for (let i = 0; i < refs.length; i += RECORD_VALUES_LIMIT)
    for (const [key, value] of await recordValues(user, refs.slice(i, i + RECORD_VALUES_LIMIT), options)) found.set(key, value);
  return (ref) => recordValueLine(ref && found.get(recordValueKey(ref)));
}
const escaped = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// The HTML with each element replaced by the value as plain text.
export async function withRecordValues(user: Identity, html: string, options: RecordValueOptions = {}): Promise<string> {
  if (!html.includes("data-record-value")) return html;
  const text = await recordValueTexts(user, html, options);
  return mapRecordValues(html, (ref) => escaped(text(ref)));
}
