import { withLookups, type LookupPass } from "@/modules/shared/resolve-ahead";
// Applying a record template with its placeholders (modules/database-model/record-placeholders.ts):
// to a new record (row.create, capture, scheduled rules), to an existing one
// by hand (row.template.apply) or by an automation ("apply template").
// An existing record's text is never overwritten: the template fills an
// empty document or is appended below it, and fills only empty properties.
import { escapeInline, isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { audit, id, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { computedCells } from "@/modules/database-model/database";
import { contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { browserZone, Temporal, validZone } from "@/modules/shared/date-values";
import { cellText } from "@/modules/shared/cell-text";
import { databaseSettings } from "./database-settings-store";
import { isCellText, isEmptyValue } from "@/modules/database-model/empty-value";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { selectedRowTemplate, type RowTemplate } from "./row-documents";
import { ensureRowDocument, replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import {
  mapHtmlPlaceholders,
  mapPlaceholders,
  mapTextCells,
  placeholderDate,
  placeholderTarget,
  placeholderValue,
  showKey,
  storeKey,
  APPLY_MODES,
  TEMPLATE_UNCARRIED_TYPES,
  type ApplyMode,
  type Builtin,
  type PlaceholderFormat,
} from "@/modules/database-model/record-placeholders";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

type Cells = Row["cells"];
const applyModeSchema = z.enum(APPLY_MODES).default("empty");

const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields || "[]");

/* ---------- Storing and editing templates ---------- */

// Editing: the stored ids as the current names again.
function showTemplatePlaceholders(html: string, cells: Cells, fields: Field[]) {
  return {
    html: mapHtmlPlaceholders(html, (key) => showKey(key, fields)),
    cells: mapTextCells(cells, fields, (text) => mapPlaceholders(text, (key) => showKey(key, fields))),
  };
}

// A template as a draft record to edit (row.create with rawTemplate).
export function rawTemplate(template: RowTemplate, fields: Field[]) {
  const shown = showTemplatePlaceholders(template.html, JSON.parse(template.cells), fields);
  return { html: shown.html, cells: JSON.stringify(shown.cells) };
}

// Names in the stored templates of a database as ids (before a rename,
// with the properties as they were).
export async function storeTemplateNames(pageId: string, fields: Field[]) {
  const store = (key: string) => storeKey(key, fields);
  for (const t of await orm
    .select({ id: rowTemplatesTable.id, cells: rowTemplatesTable.cells, html: rowTemplatesTable.html })
    .from(rowTemplatesTable)
    .where(eq(rowTemplatesTable.page_id, pageId))) {
    if (!t.html.includes("{{") && !t.cells.includes("{{")) continue;
    const html = mapHtmlPlaceholders(t.html, store);
    const cells = JSON.stringify(mapTextCells(JSON.parse(t.cells), fields, (text) => mapPlaceholders(text, store)));
    if (html !== t.html || cells !== t.cells) await orm.update(rowTemplatesTable).set({ html, cells }).where(eq(rowTemplatesTable.id, t.id));
  }
}

/* ---------- Values of a record ---------- */

const names = async (ids: string[]) =>
  ids.length
    ? new Map(
        (await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, ids))).map((u) => [u.id, u.name]),
      )
    : new Map<string, string>();

// How values become text for `actor` (modules/shared/resolve-ahead.ts lookups).
// `databaseId`: whose sprints a sprint property names.
export function formatFor(actor: Identity | null, zone: string, databaseId?: string) {
  const people = new Map<string, string>();
  return (pass: LookupPass): PlaceholderFormat => ({
    tag: localeTag(contentLocale()),
    zone,
    person: pass.read(async (uid: string) => {
      if (!people.has(uid)) people.set(uid, (await names([uid])).get(uid) || "");
      return people.get(uid)!;
    }),
    // Titles of the related records the person may see.
    relation: pass.read(async (field: Field, ids: string[]) => {
      if (!field.relationPage || !ids.length) return [];
      // Raw: read as a Page.
      const target = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", field.relationPage);
      if (!target || (actor && !(await pageRole(actor, target)))) return [];
      const hidden = actor ? (await hiddenRowIds(actor, target)) : new Set<string>();
      const titleId = (await fieldsOf(target.id))[0]?.id || "title";
      const rows = new Map(
        (await orm
          .select({ id: rowsTable.id, cells: rowsTable.cells })
          .from(rowsTable)
          .where(and(eq(rowsTable.page_id, target.id), inArray(rowsTable.id, ids)))).map((r) => [r.id, cellText(JSON.parse(r.cells)[titleId])]),
      );
      return ids.filter((rid) => rows.has(rid) && !hidden.has(rid)).map((rid) => rows.get(rid)!);
    }),
    sprint: pass.read(async (sprintId: string) => (databaseId && (await databaseSettings(databaseId)).sprints?.find((s) => s.id === sprintId)?.name) || ""),
    file: pass.read(async (url: string) => {
      const fid = /^\/api\/files\/([0-9a-f-]{36})$/i.exec(url)?.[1];
      return (fid && (await orm.select({ name: filesTable.name }).from(filesTable).where(eq(filesTable.id, fid)).limit(1))[0]?.name) || url.split("/").pop() || url;
    }),
  });
}

type PlaceholderRecord = Pick<Row, "id" | "page_id" | "created_by" | "created_at" | "updated_at" | "updated_by"> & {
  number?: number | null;
  cells: Cells;
};

// The text each placeholder becomes for one record. Properties only some
// people may read stay empty – and so do formulas, rollups and other
// derived properties that read one of them: the text is seen by everyone
// who sees the record.
// `render` gets the resolver; the names, titles and files it asks for are
// read from the database ahead (modules/shared/resolve-ahead.ts).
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
  spaceId ? ((await orm.select({ name: spacesTable.name }).from(spacesTable).where(eq(spacesTable.id, spaceId)).limit(1))[0]?.name ?? "") : "";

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
      return values.creator ? fmt.person?.(values.creator) ?? undefined : "";
    case "me":
      return values.actor?.name || "";
    case "database":
      return values.database;
    case "space":
      return values.space;
  }
}

function placeholderResolver(page: Page, fields: Field[], record: PlaceholderRecord, actor: Identity | null, tz: string, space: string, fmt: PlaceholderFormat) {
  const row: Row = { position: 0, version: 0, ...record, number: record.number ?? null };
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
  for (const f of fields) {
    if (!keys.has(f.id) || f.type !== "text") continue;
    const text = next[f.id];
    if (isCellText(text))
      next[f.id] = mapPlaceholders(
        text,
        isFormattedText(f, fields)
          ? (key) => {
              const value = resolve(key);
              return value === undefined ? undefined : escapeInline(value);
            }
          : resolve,
      );
  }
  return next;
}

/* ---------- A new record from a template ---------- */

// After a record was stored with a template's cells and before its
// document: fills the placeholders in the cells that came from the
// template (unchanged) and returns the template's text for the document.
export async function fillNewRecord(input: { page: Page; rowId: string; template: RowTemplate; actor: Identity | null; zone?: string }) {
  const fields = await fieldsOf(input.page.id);
  // Raw: read as a Row.
  const raw = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=?", input.rowId);
  if (!raw) return input.template.html;
  const cells: Cells = JSON.parse(raw.cells);
  const fromTemplate: Cells = JSON.parse(input.template.cells);
  const keys = new Set(Object.keys(fromTemplate).filter((k) => cells[k] === fromTemplate[k]));
  const record = { ...raw, cells };
  const filled = await withPlaceholders(input.page, fields, record, input.actor, input.zone, (resolve) => fillCells(cells, keys, fields, resolve));
  if (JSON.stringify(filled) !== JSON.stringify(cells))
    await orm.update(rowsTable).set({ cells: JSON.stringify(filled) }).where(eq(rowsTable.id, input.rowId));
  return withPlaceholders(input.page, fields, { ...record, cells: filled }, input.actor, input.zone, (resolve) => mapHtmlPlaceholders(input.template.html, resolve));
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
  keep?: (field: Field, value: Cells[string]) => Cells[string] | Promise<Cells[string]>;
  snapshotId?: string;
  strict?: boolean;
}): Promise<ApplyResult> {
  const { page, row, template } = input;
  const fields = await fieldsOf(page.id);
  const current: Cells = isCellText(row.cells) ? JSON.parse(row.cells) : row.cells;
  const fromTemplate: Cells = JSON.parse(template.cells);
  let patch: Cells = {};
  for (const [key, value] of Object.entries(fromTemplate)) {
    const field = fields.find((f) => f.id === key);
    if (!field || TEMPLATE_UNCARRIED_TYPES.has(field.type) || isEmptyValue(value, field.type) || !isEmptyValue(current[key], field.type)) continue;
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
    mapHtmlPlaceholders(template.html, resolve),
  );
  if (input.snapshotId || !empty)
    await orm.insert(rowSnapshotsTable).values({
      id: input.snapshotId || id(),
      row_id: row.id,
      state: d.state,
      html: d.html,
      created_by: input.actor?.id || null,
      kind: "auto",
    });
  await replaceRowDocument(row.id, empty ? text : d.html + text, input.actor?.id || row.updated_by || row.created_by);
  return { document: empty ? "applied" : "appended", cells: patch };
}

// row.template.apply: by hand, for people who may edit the record.
const applyCommandSchema = z.object({
  rowId: z.uuid(),
  templateId: z.uuid(),
  mode: applyModeSchema,
  timeZone: z.string().max(100).optional(),
  // The version of the previous text, so "Undo" can bring it back.
  snapshotId: z.uuid().optional(),
});
export async function prepareManualApply(user: Identity, pageId: string, body: Parameters<CommandRunner>[1]) {
  const input = applyCommandSchema.parse(body);
  if (input.snapshotId && (await orm.select({ one: sql`1` }).from(rowSnapshotsTable).where(eq(rowSnapshotsTable.id, input.snapshotId)).limit(1)).length)
    throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
  const { page, row } = await requireRow(user, pageId, input.rowId, true);
  const template = await selectedRowTemplate(page.id, input.templateId);
  if (!template) throw new HttpError(404, "Datensatzvorlage nicht gefunden.");
  return { input, page, row, template };
}

// Recorded in the audit log with the template's name.
export async function auditApply(actor: string, rowId: string, template: RowTemplate, how: string) {
  await audit(actor, "row.template.applied", rowId, `${template.name} (${how})`.slice(0, 300));
}
