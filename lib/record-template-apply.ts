import { withLookups, type Awaitable } from "./resolve-ahead";
// Applying a record template with its placeholders (lib/record-placeholders.ts):
// to a new record (row.create, capture, scheduled rules), to an existing one
// by hand (row.template.apply) or by an automation ("apply template").
// An existing record's text is never overwritten: the template fills an
// empty document or is appended below it, and fills only empty properties.
import { escapeInline, isFormattedText, toPlain } from "./inline-markdown";
import { z } from "zod";
import { all, audit, id, one, run } from "./db";
import { HttpError } from "./auth";
import { pageRole } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { computedCells } from "./database";
import { contentLocale } from "./content-locale";
import { localeTag } from "./i18n";
import { browserZone, Temporal, validZone } from "./date-values";
import { mapAsync } from "./each-async";
import { recordTitle } from "./record-title";
import { databaseSettings } from "./database-settings";
import { isEmptyValue } from "./empty-value";
import { publicHiddenFieldIds } from "./field-access";
import { moveRecordValues, TEMPLATE_RECORD } from "./record-value-node";
import { ensureRowDocument, replaceRowDocument, requireRow, type RowTemplate } from "./row-documents";
import {
  mapHtmlPlaceholders,
  mapPlaceholders,
  mapTextCells,
  placeholderDate,
  placeholderTarget,
  placeholderValue,
  showKey,
  storeKey,
  type Builtin,
  type PlaceholderFormat,
} from "./record-placeholders";
import type { Field, Identity, Page, Row } from "./types";

type Cells = Record<string, unknown>;
export type ApplyMode = "empty" | "append";
export const applyModeSchema = z.enum(["empty", "append"]).default("empty");

const fieldsOf = async (pageId: string) =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];

// Properties a template cannot carry: computed or kept by the system.
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step", "button"]);

/* ---------- Storing and editing templates ---------- */

// Editing: the stored ids as the current names again.
export function showTemplatePlaceholders(html: string, cells: Cells, fields: Field[]) {
  return {
    html: mapHtmlPlaceholders(html, (key) => showKey(key, fields)),
    cells: mapTextCells(cells, fields, (text) => mapPlaceholders(text, (key) => showKey(key, fields))),
  };
}

// The template's text for one record: its values of "this record" (#2006)
// are that record's.
const templateHtml = (template: RowTemplate, pageId: string, rowId: string) => moveRecordValues(template.html, TEMPLATE_RECORD, { pageId, rowId });

// A template as a draft record to edit (row.create with rawTemplate).
export function rawTemplate(template: RowTemplate, fields: Field[], rowId: string) {
  const shown = showTemplatePlaceholders(templateHtml(template, template.page_id, rowId), JSON.parse(template.cells) as Cells, fields);
  return { html: shown.html, cells: JSON.stringify(shown.cells) };
}

// Names in the stored templates of a database as ids (before a rename,
// with the properties as they were).
export async function storeTemplateNames(pageId: string, fields: Field[]) {
  const store = (key: string) => storeKey(key, fields);
  for (const t of await all<{ id: string; cells: string; html: string }>("SELECT id,cells,html FROM row_templates WHERE page_id=?", pageId)) {
    if (!t.html.includes("{{") && !t.cells.includes("{{")) continue;
    const html = mapHtmlPlaceholders(t.html, store);
    const cells = JSON.stringify(mapTextCells(JSON.parse(t.cells) as Cells, fields, (text) => mapPlaceholders(text, store)));
    if (html !== t.html || cells !== t.cells) await run("UPDATE row_templates SET html=?,cells=? WHERE id=?", html, cells, t.id);
  }
}

/* ---------- Values of a record ---------- */

const names = async (ids: string[]) =>
  ids.length
    ? new Map(
        (await all<{ id: string; name: string }>(
          `SELECT id,name FROM users WHERE id IN (${ids.map(() => "?").join(",")})`,
          ...ids,
        )).map((u) => [u.id, u.name]),
      )
    : new Map<string, string>();

// How values become text for `actor` (lib/resolve-ahead.ts lookups).
// `databaseId`: whose sprints a sprint property names.
export function formatFor(actor: Identity | null, zone: string, databaseId?: string): Awaitable<PlaceholderFormat> {
  const people = new Map<string, string>();
  return {
    tag: localeTag(contentLocale()),
    zone,
    person: async (uid) => {
      if (!people.has(uid)) people.set(uid, (await names([uid])).get(uid) || "");
      return people.get(uid)!;
    },
    // Titles of the related records the person may see.
    relation: async (field, ids) => {
      if (!field.relationPage || !ids.length) return [];
      const target = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", field.relationPage);
      if (!target || (actor && !(await pageRole(actor, target)))) return [];
      const hidden = actor ? (await hiddenRowIds(actor, target)) : new Set<string>();
      const fields = await fieldsOf(target.id);
      const rows = new Map(
        (await all<{ id: string; cells: string }>(
          `SELECT id,cells FROM rows WHERE page_id=? AND id IN (${ids.map(() => "?").join(",")})`,
          target.id,
          ...ids,
        )).map((r) => [r.id, JSON.parse(r.cells) as Record<string, unknown>]),
      );
      return await mapAsync(ids.filter((rid) => rows.has(rid) && !hidden.has(rid)), async (rid) => await recordTitle(fields, rows.get(rid)!, undefined, { reader: actor }));
    },
    sprint: async (sprintId) => (databaseId && (await databaseSettings(databaseId)).sprints?.find((s) => s.id === sprintId)?.name) || "",
    file: async (url) => {
      const fid = /^\/api\/files\/([0-9a-f-]{36})$/i.exec(url)?.[1];
      return (fid && (await one<{ name: string }>("SELECT name FROM files WHERE id=?", fid))?.name) || url.split("/").pop() || url;
    },
  };
}

export type PlaceholderRecord = Pick<Row, "id" | "page_id" | "created_by" | "created_at" | "updated_at" | "updated_by"> & {
  number?: number | null;
  cells: Cells;
};

// The text each placeholder becomes for one record. Properties only some
// people may read stay empty – and so do formulas, rollups and other
// derived properties that read one of them: the text is seen by everyone
// who sees the record.
// `render` gets the resolver; the names, titles and files it asks for are
// read from the database ahead (lib/resolve-ahead.ts).
export async function withPlaceholders<T>(
  page: Page,
  fields: Field[],
  record: PlaceholderRecord,
  actor: Identity | null,
  zone: string | undefined,
  render: (resolve: (key: string) => string | undefined) => T,
  // Whose rights decide which related records' titles show; by default
  // the actor's (an automation's task: its rule's creator, #489).
  reader: Identity | null = actor,
): Promise<T> {
  const tz = placeholderZone(zone);
  const space = await spaceName(page.space_id);
  return withLookups<PlaceholderFormat, T>(formatFor(reader, tz, page.id), (fmt) => render(placeholderResolver(page, fields, record, actor, tz, space, fmt)));
}
export const placeholderZone = (zone: string | undefined) => (zone && validZone(zone) ? zone : browserZone());
// The name of the space a page is in ({{Space}}).
export const spaceName = async (spaceId: string | null | undefined) =>
  spaceId ? ((await one<{ name: string }>("SELECT name FROM spaces WHERE id=?", spaceId))?.name ?? "") : "";

// What a built-in placeholder becomes, for records and pages alike;
// undefined keeps it as written.
export type BuiltinValues = {
  title: () => string | undefined;
  creator: string | null | undefined;
  actor: Identity | null;
  database?: string;
  space: string;
  // The moment, in the reader's time zone.
  now: Temporal.PlainDateTime;
};
export function builtinValue(builtin: Builtin, values: BuiltinValues, fmt: PlaceholderFormat): string | undefined {
  switch (builtin) {
    case "title":
      return values.title();
    case "today":
      return placeholderDate(values.now.toPlainDate().toString(), fmt);
    case "now":
      return placeholderDate(values.now.toString({ smallestUnit: "minute" }), fmt);
    case "creator":
      return values.creator ? fmt.person!(values.creator) : "";
    case "me":
      return values.actor?.name || "";
    case "database":
      return values.database;
    case "space":
      return values.space;
  }
}

function placeholderResolver(page: Page, fields: Field[], record: PlaceholderRecord, actor: Identity | null, tz: string, space: string, fmt: PlaceholderFormat) {
  const row = { ...record, number: record.number ?? null } as Row;
  const values = computedCells(row, fields);
  const blank = publicHiddenFieldIds(fields);
  const builtins: BuiltinValues = {
    title: () => (fields[0] ? placeholderValue(fields[0], values[fields[0].id], fmt) : ""),
    creator: record.created_by,
    actor,
    database: page.title || "",
    space,
    now: Temporal.Now.plainDateTimeISO(tz),
  };
  return (key: string): string | undefined => {
    const target = placeholderTarget(key, fields);
    if (!target) return undefined;
    if ("gone" in target) return "";
    // Formatted text (#126) as plain text: documents, titles and messages
    // take it as text (fillCells escapes it again for formatted text).
    if ("field" in target)
      return blank.has(target.field.id)
        ? ""
        : placeholderValue(target.field, isFormattedText(target.field, fields) ? toPlain(values[target.field.id]) : values[target.field.id], fmt);
    return builtinValue(target.builtin, builtins, fmt);
  };
}

// Text properties from a template with their placeholders filled.
function fillCells(cells: Cells, keys: Set<string>, fields: Field[], resolve: (key: string) => string | undefined) {
  const next = { ...cells };
  for (const f of fields)
    if (keys.has(f.id) && f.type === "text" && typeof next[f.id] === "string")
      next[f.id] = mapPlaceholders(
        next[f.id] as string,
        isFormattedText(f, fields)
          ? (key) => {
              const value = resolve(key);
              return value === undefined ? undefined : escapeInline(value);
            }
          : resolve,
      );
  return next;
}

/* ---------- A new record from a template ---------- */

// After a record was stored with a template's cells and before its
// document: fills the placeholders in the cells that came from the
// template (unchanged) and returns the template's text for the document.
export async function fillNewRecord(input: { page: Page; rowId: string; template: RowTemplate; actor: Identity | null; zone?: string }) {
  const fields = await fieldsOf(input.page.id);
  const raw = await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=?", input.rowId);
  const html = templateHtml(input.template, input.page.id, input.rowId);
  if (!raw) return html;
  const cells = JSON.parse(raw.cells) as Cells;
  const fromTemplate = JSON.parse(input.template.cells) as Cells;
  const keys = new Set(Object.keys(fromTemplate).filter((k) => cells[k] === fromTemplate[k]));
  const record = { ...raw, cells };
  const filled = await withPlaceholders(input.page, fields, record, input.actor, input.zone, (resolve) => fillCells(cells, keys, fields, resolve));
  if (JSON.stringify(filled) !== JSON.stringify(cells))
    await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(filled), input.rowId);
  return withPlaceholders(input.page, fields, { ...record, cells: filled }, input.actor, input.zone, (resolve) => mapHtmlPlaceholders(html, resolve));
}

// The template's cells for a record that is not stored yet (pages turned
// into records): text cells with placeholders filled from these cells.
export async function fillTemplateCells(page: Page, cells: Cells, keys: Iterable<string>, actor: Identity | null) {
  const fields = await fieldsOf(page.id);
  const record: PlaceholderRecord = {
    id: "",
    page_id: page.id,
    created_by: actor?.id || "",
    updated_by: actor?.id || "",
    created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    updated_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    cells,
  };
  return withPlaceholders(page, fields, record, actor, undefined, (resolve) => fillCells(cells, new Set(keys), fields, resolve));
}

/* ---------- An existing record ---------- */

// No text, no picture, no embed: what counts as an empty record document.
export function emptyDocument(html: string) {
  if (/<(img|iframe|video|audio|hr|svg|object|table)\b|data-(mermaid|drawing|url|src|file)=/i.test(html)) return false;
  return !html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .trim();
}

export type ApplyResult = {
  // "skipped": the record has text and the template only fills empty ones.
  document: "applied" | "appended" | "skipped";
  // Properties the template filled (were empty before).
  cells: Cells;
};

// The template on an existing record: empty properties get its values,
// the document its text (empty document) or the text below (append).
// `keep` decides which template properties may be written (permissions).
// The caller stores `cells`; the document is stored here, after a version
// of the previous text (`snapshotId`) when there was one.
export async function applyTemplate(input: {
  page: Page;
  row: Row;
  template: RowTemplate;
  actor: Identity | null;
  mode: ApplyMode;
  zone?: string;
  keep?: (field: Field, value: unknown) => unknown | undefined;
  snapshotId?: string;
  strict?: boolean;
}): Promise<ApplyResult> {
  const { page, row, template } = input;
  const fields = await fieldsOf(page.id);
  const current = (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Cells;
  const fromTemplate = JSON.parse(template.cells) as Cells;
  let patch: Cells = {};
  for (const [key, value] of Object.entries(fromTemplate)) {
    const field = fields.find((f) => f.id === key);
    if (!field || COMPUTED.has(field.type) || isEmptyValue(value, field.type) || !isEmptyValue(current[key], field.type)) continue;
    const kept = input.keep ? await input.keep(field, value) : value;
    if (kept !== undefined) patch[key] = kept;
  }
  const record = { ...row, cells: { ...current, ...patch } };
  const unfilled = patch;
  patch = await withPlaceholders(page, fields, record, input.actor, input.zone, (resolve) => fillCells(unfilled, new Set(Object.keys(unfilled)), fields, resolve));
  const d = await ensureRowDocument(row);
  const empty = emptyDocument(d.html);
  if (!empty && input.mode === "empty") {
    if (input.strict)
      throw new HttpError(409, "Der Eintrag hat schon Inhalt. Wähle „Unten anhängen“, um die Vorlage darunter einzufügen.");
    return { document: "skipped", cells: patch };
  }
  const text = await withPlaceholders(page, fields, { ...record, cells: { ...current, ...patch } }, input.actor, input.zone, (resolve) =>
    mapHtmlPlaceholders(templateHtml(template, page.id, row.id), resolve),
  );
  if (input.snapshotId || !empty)
    await run(
      "INSERT INTO row_snapshots(id,row_id,state,html,created_by,kind) VALUES(?,?,?,?,?,'auto')",
      input.snapshotId || id(),
      row.id,
      d.state,
      d.html,
      input.actor?.id || null,
    );
  await replaceRowDocument(row.id, empty ? text : d.html + text, input.actor?.id || row.updated_by || row.created_by);
  return { document: empty ? "applied" : "appended", cells: patch };
}

// row.template.apply: by hand, for people who may edit the record.
export const applyCommandSchema = z.object({
  rowId: z.uuid(),
  templateId: z.uuid(),
  mode: applyModeSchema,
  timeZone: z.string().max(100).optional(),
  // The version of the previous text, so "Undo" can bring it back.
  snapshotId: z.uuid().optional(),
});
export async function templateForApply(pageId: string, templateId: string) {
  const template = await one<RowTemplate>("SELECT * FROM row_templates WHERE id=? AND page_id=?", templateId, pageId);
  if (!template) throw new HttpError(404, "Eintragsvorlage nicht gefunden.");
  return template;
}
export async function prepareManualApply(user: Identity, pageId: string, body: unknown) {
  const input = applyCommandSchema.parse(body);
  if (input.snapshotId && await one("SELECT 1 FROM row_snapshots WHERE id=?", input.snapshotId))
    throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
  const { page, row } = await requireRow(user, pageId, input.rowId, true);
  return { input, page, row, template: await templateForApply(page.id, input.templateId) };
}

// Recorded in the audit log with the template's name.
export async function auditApply(actor: string, rowId: string, template: RowTemplate, how: string) {
  await audit(actor, "row.template.applied", rowId, `${template.name} (${how})`.slice(0, 300));
}
