// Parts of a workspace archive (modules/import-export/archive.ts) beyond pages, records and
// files: database settings (done rule, workflow, automations, sprints),
// record access modes, time entries, the records' own history and the status log behind burndown
// charts, journal settings and the trackers of each day, the ink on PDF
// files, the synced-block flag, the exporter's start page and the page
// references inside blocks (embedded whiteboards, synced blocks, metrics,
// drawing blocks). All of them are optional in the manifest, so older
// archives import as before and older servers skip what they do not know.
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { fileInkVersionsTable } from "@/modules/platform/db-schema/file-ink-versions";
import { homeLayoutsTable } from "@/modules/platform/db-schema/home-layouts";
import { journalEntriesTable } from "@/modules/platform/db-schema/journal-entries";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowStatusLogTable } from "@/modules/platform/db-schema/row-status-log";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { settingsSchema, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { studyFieldIds } from "@/modules/study/study-content";
import { rowAccessModes } from "@/modules/shared/row-access-modes";
import { journalOptionsSchema, trackerSchema } from "@/modules/journal/journal-extras";
import { parseLayout, layoutBytes, MAX_LAYOUT_BYTES } from "@/modules/shared/home-layout-schema";
import { parseInk, serializeInk, inkText, INK_LIMITS } from "@/modules/shared/ink/model";
import { cleanRecognizedMap, parseRecognizedMap } from "@/modules/shared/ink/recognized";
import { archivedEntries, archivedEntrySchema, importEntries, type ArchivedEntry } from "@/modules/databases/record-entries";
import type { Field, Row } from "@/modules/shared/types";
import { remapBindings, remapFlowletBindings } from "@/modules/document-model/flowlet-copy";

// The value of the row an upsert would have inserted.
const excluded = (column: string) => sql`excluded.${sql.identifier(column)}`;

// ---- Manifest parts ----

export const rowAccessSchema = z.enum(rowAccessModes).default("inherit");
export const timeEntrySchema = z.object({
  row_id: z.string().uuid(),
  field_id: z.string().min(1).max(500),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  note: z.string().max(300).default(""),
});
export const statusEntrySchema = z.object({
  row_id: z.string().uuid(),
  done: z.number().int().min(0).max(1),
  at: z.number().int().min(0),
});
export const databaseExtras = {
  // Checked again on import (settingsSchema); Git secrets never leave.
  settings: z.unknown().optional(),
  // Grow with the records (modules/import-export/archive.ts MAX_ARCHIVE_ROWS); flowplan.json's
  // size limit bounds them.
  timeEntries: z.array(timeEntrySchema).max(500_000).optional(),
  statusLog: z.array(statusEntrySchema).max(500_000).optional(),
  // Calls, meetings, notes and attached mails of the records (#1440).
  recordEntries: z.array(archivedEntrySchema).max(500_000).optional(),
};
const entryValues = z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), z.union([z.number().min(-1e6).max(1e6), z.boolean()]));
export const pageExtras = {
  // The content of a synced block (not listed in the page tree).
  synced: z.number().int().min(0).max(1).optional(),
  // Journals: template, trackers and what the bar above each day shows.
  journal: z
    .object({
      template: z.string().max(50_000).default(""),
      trackers: z.array(trackerSchema).max(12).default([]),
      options: journalOptionsSchema.optional(),
    })
    .optional(),
  // Journal days: the tracker values and the place (no coordinates).
  journalEntry: z.object({ values: entryValues.default({}), place: z.string().max(120).default("") }).optional(),
};
export const fileInkSchema = z.object({ data: z.string().max(6_500_000), recognized: z.string().max(200_000).optional() });

// ---- Export ----

export async function exportDatabaseExtras(pageId: string, visibleRows: Set<string>) {
  const raw = (await orm.select({ settings: databasesTable.settings }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.settings;
  let settings: DatabaseSettings | undefined;
  try {
    const parsed = settingsSchema.parse(JSON.parse(raw || "{}"));
    // Credentials of the Git connection and who set up a rule stay here.
    delete parsed.git;
    parsed.automations = parsed.automations?.map(({ createdBy: _by, since: _since, ...a }) => a);
    if (!parsed.automations?.length) delete parsed.automations;
    settings = Object.keys(parsed).length ? parsed : undefined;
  } catch {}
  const te = timeEntriesTable;
  const timeEntries = (
    await orm
      .select({ row_id: te.row_id, field_id: te.field_id, start: te.start, end: te.end, note: te.note })
      .from(te)
      .where(and(eq(te.page_id, pageId), isNotNull(te.end)))
      .orderBy(asc(te.start))
  ).filter((e) => visibleRows.has(e.row_id));
  const log = rowStatusLogTable;
  const statusLog = (
    await orm.select({ row_id: log.row_id, done: log.done, at: log.at }).from(log).where(eq(log.page_id, pageId)).orderBy(asc(log.at))
  ).filter((e) => visibleRows.has(e.row_id));
  const recordEntries = (await archivedEntries(pageId)).filter((e) => visibleRows.has(e.row_id));
  return {
    ...(!!settings && { settings }),
    ...(!!recordEntries.length && { recordEntries }),
    ...(!!timeEntries.length && { timeEntries }),
    ...(!!statusLog.length && { statusLog }),
  };
}

export async function exportPageExtras(page: { id: string; kind: string; synced?: number; journal_date?: string | null; parent_id: string | null }) {
  const out: { [K in keyof typeof pageExtras]?: z.infer<(typeof pageExtras)[K]> } = {};
  if (page.synced) out.synced = 1;
  if (page.kind === "journal") {
    const js = journalSettingsTable;
    const [row] = await orm.select({ template: js.template, trackers: js.trackers, options: js.options }).from(js).where(eq(js.page_id, page.id)).limit(1);
    if (row)
      out.journal = {
        template: row.template || "",
        trackers: z.array(trackerSchema).max(12).catch([]).parse(safeJson(row.trackers, [])),
        options: journalOptionsSchema.catch(() => journalOptionsSchema.parse({})).parse(safeJson(row.options, {})),
      };
  }
  if (page.journal_date) {
    const je = journalEntriesTable;
    const [entry] = await orm.select({ data: je.data, place: je.place }).from(je).where(eq(je.page_id, page.id)).limit(1);
    if (entry) out.journalEntry = { values: entryValues.catch({}).parse(safeJson(entry.data, {})), place: entry.place || "" };
  }
  return out;
}

export async function exportFileInk(fileId: string) {
  const [row] = await orm.select({ data: fileInkTable.data, recognized: fileInkTable.recognized }).from(fileInkTable).where(eq(fileInkTable.file_id, fileId)).limit(1);
  if (!row) return {};
  const doc = parseInk(row.data);
  if (!Object.values(doc.pages).some((items) => items.length)) return {};
  const recognized = parseRecognizedMap(row.recognized);
  return { ink: { data: serializeInk(doc), ...(Object.keys(recognized).length > 0 && { recognized: JSON.stringify(recognized) }) } };
}

// The exporter's own start page of this workspace, if they set one up.
export async function exportHomeLayout(userId: string, workspaceId: string) {
  const h = homeLayoutsTable;
  const [row] = await orm.select({ layout: h.layout }).from(h).where(and(eq(h.user_id, userId), eq(h.workspace_id, workspaceId))).limit(1);
  return row ? { home: parseLayout(row.layout) } : {};
}

// ---- Import ----

type Maps = { pages: Map<string, string>; rows: Map<string, string>; spaces: Map<string, string>; rewriteUrl: (value: string) => string };

// Page references inside block attributes that the link rewriting does not
// cover; unknown references stay as they are (they show as missing).
export function remapBlockAttributes(attrs: Record<string, string>, pages: Map<string, string>) {
  for (const key of ["data-whiteboard", "data-synced-block", "data-ink-page"])
    if (attrs[key] && pages.has(attrs[key])) attrs[key] = pages.get(attrs[key])!;
  if (attrs["data-ink-from"]) {
    const [page, block] = attrs["data-ink-from"].split("/");
    if (pages.has(page)) attrs["data-ink-from"] = `${pages.get(page)}/${block}`;
  }
  if (attrs["data-metric"]) {
    const metric = safeJson(attrs["data-metric"], {});
    if (metric === null) throw new TypeError("Cannot read properties of null (reading 'source')");
    if (z.util.isObject(metric) && isText(metric.source) && pages.has(metric.source)) attrs["data-metric"] = JSON.stringify({ ...metric, source: pages.get(metric.source) });
  }
  // A Flowlet's data sources (#1318): imported databases, others cleared.
  return remapFlowletBindings(attrs, pages);
}

// Settings of an imported database: rules act for the person importing,
// people who are not members become "whoever triggered the rule".
export async function importDatabaseSettings(
  pageId: string,
  raw: Parameters<typeof settingsSchema.safeParse>[0],
  ctx: { user: string; fields: Field[]; members: Set<string>; templates: Map<string, string>; person: (value: string) => string; pages?: Map<string, string> },
) {
  if (raw === undefined) return;
  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) return;
  const settings = parsed.data;
  delete settings.git;
  const known = new Set(ctx.fields.map((f) => f.id));
  const person = new Set(ctx.fields.filter((f) => f.type === "person").map((f) => f.id));
  const since = new Date().toISOString();
  // A person in a rule: a member (the exporter becomes the importer) or "@actor".
  const who = (value: Row["cells"][string]) => {
    if (!isText(value)) return value;
    return !value.startsWith("@") && !ctx.members.has(value) ? "@actor" : ctx.person(value);
  };
  if (settings.done && !known.has(settings.done.field)) delete settings.done;
  if (settings.due && "field" in settings.due && !known.has(settings.due.field)) delete settings.due;
  if (settings.workflow && !known.has(settings.workflow.field)) delete settings.workflow;
  if (settings.pointsField && !known.has(settings.pointsField)) delete settings.pointsField;
  if (settings.mentionColor && !known.has(settings.mentionColor)) delete settings.mentionColor;
  if (settings.vocabulary?.colorField && !known.has(settings.vocabulary.colorField)) delete settings.vocabulary.colorField;
  // Flashcards: a mapping whose properties are missing is no deck.
  if (settings.study && studyFieldIds(settings.study).some((id) => !known.has(id))) delete settings.study;
  settings.automations = settings.automations?.map((a) => ({
    ...a,
    createdBy: ctx.user,
    since,
    // A task into a database not imported with it is left out (#380).
    actions: a.actions.filter((action) => action.type !== "task" || action.target !== "database" || ctx.pages?.has(action.database)).map((action) => {
      if (action.type === "task")
        return {
          ...action,
          assignee: action.assignee.startsWith("field:") || !action.assignee ? action.assignee : String(who(action.assignee)),
          database: action.target === "database" ? ctx.pages!.get(action.database)! : action.database,
        };
      if (action.type === "notify" && !action.to.startsWith("field:")) return { ...action, to: String(who(action.to)) };
      if (action.type === "set" && person.has(action.field)) return { ...action, value: who(action.value) };
      if (action.type === "create")
        return {
          ...action,
          template: ctx.templates.get(action.template) || "",
          cells: Object.fromEntries(Object.entries(action.cells).map(([k, v]) => [k, person.has(k) ? who(v) : v])),
        };
      return action;
    }),
  })).filter((a) => a.actions.length);
  await orm.update(databasesTable).set({ settings: JSON.stringify(settings) }).where(eq(databasesTable.page_id, pageId));
}

export async function importDatabaseHistory(
  pageId: string,
  data: { timeEntries?: z.infer<typeof timeEntrySchema>[]; statusLog?: z.infer<typeof statusEntrySchema>[]; recordEntries?: ArchivedEntry[] },
  ctx: { user: string; rows: Map<string, string>; fields: Field[] },
) {
  const timeFields = new Set(ctx.fields.filter((f) => f.type === "time").map((f) => f.id));
  for (const e of data.timeEntries || [])
    if (ctx.rows.has(e.row_id) && timeFields.has(e.field_id) && e.end >= e.start)
      await orm.insert(timeEntriesTable).values({
        id: id(),
        page_id: pageId,
        row_id: ctx.rows.get(e.row_id)!,
        field_id: e.field_id,
        user_id: ctx.user,
        start: e.start,
        end: e.end,
        note: e.note,
      });
  await importEntries(pageId, data.recordEntries || [], ctx.rows);
  for (const e of data.statusLog || [])
    if (ctx.rows.has(e.row_id))
      await orm.insert(rowStatusLogTable).values({ id: id(), page_id: pageId, row_id: ctx.rows.get(e.row_id)!, done: e.done, at: e.at });
}

export async function importPageExtras(
  pageId: string,
  p: { synced?: number; journal?: { template: string; trackers: z.infer<typeof trackerSchema>[]; options?: z.infer<typeof journalOptionsSchema> }; journalEntry?: { values: Record<string, number | boolean>; place: string } },
  rewriteHtml: (html: string) => string,
) {
  if (p.synced) await orm.update(pagesTable).set({ synced: 1 }).where(eq(pagesTable.id, pageId));
  if (p.journal) {
    if (new Set(p.journal.trackers.map((t) => t.id)).size !== p.journal.trackers.length) return;
    await orm
      .insert(journalSettingsTable)
      .values({
        page_id: pageId,
        template: p.journal.template ? rewriteHtml(p.journal.template) : "",
        trackers: JSON.stringify(p.journal.trackers),
        options: JSON.stringify(p.journal.options || { place: true, events: true }),
      })
      .onConflictDoUpdate({
        target: journalSettingsTable.page_id,
        set: { template: excluded("template"), trackers: excluded("trackers"), options: excluded("options") },
      });
  }
  if (p.journalEntry)
    await orm
      .insert(journalEntriesTable)
      .values({ page_id: pageId, data: JSON.stringify(p.journalEntry.values), place: p.journalEntry.place, updated_at: Date.now() })
      .onConflictDoUpdate({ target: journalEntriesTable.page_id, set: { data: excluded("data"), place: excluded("place") } });
}

export async function importFileInk(fileId: string, ink: z.infer<typeof fileInkSchema> | undefined, user: string) {
  if (!ink) return;
  const doc = parseInk(ink.data);
  const data = serializeInk(doc);
  if (!Object.values(doc.pages).some((items) => items.length) || data.length > INK_LIMITS.bytes) return;
  const recognized = cleanRecognizedMap(safeJson(ink.recognized || "{}", {}));
  for (const key of Object.keys(recognized)) if (!doc.pages[key]?.length) delete recognized[key];
  const now = Date.now();
  await orm.insert(fileInkTable).values({
    file_id: fileId,
    data,
    text: inkText(doc).slice(0, 100000),
    recognized: JSON.stringify(recognized),
    version: 1,
    updated_by: user,
    updated_at: now,
  });
  await orm.insert(fileInkVersionsTable).values({ file_id: fileId, version: 1, data, created_by: user, created_at: now });
}

// The start page comes along only for someone who has not set one up yet
// (neither for this workspace nor as their own default); "Reset" undoes it.
export async function importHomeLayout(user: string, workspaceId: string, raw: Parameters<typeof parseLayout>[0], maps: Maps) {
  if (raw === undefined) return;
  const h = homeLayoutsTable;
  if ((await orm.select({ one: sql`1` }).from(h).where(and(eq(h.user_id, user), inArray(h.workspace_id, [workspaceId, ""]))).limit(1)).length) return;
  const layout = parseLayout(raw);
  layout.widgets = layout.widgets.filter(({ config }) => {
    if ("pageId" in config && config.pageId !== undefined) {
      if (!maps.pages.has(config.pageId)) return false;
      config.pageId = maps.pages.get(config.pageId);
    }
    if ("journalId" in config && config.journalId !== undefined) {
      if (!maps.pages.has(config.journalId)) return false;
      config.journalId = maps.pages.get(config.journalId);
    }
    if ("targetId" in config && config.targetId !== undefined) {
      if (!maps.pages.has(config.targetId)) return false;
      config.targetId = maps.pages.get(config.targetId);
    }
    // A Flowlet's data sources (#1318): imported databases, others cleared.
    if ("bindings" in config) config.bindings = remapBindings(config.bindings, maps.pages);
    if ("spaceId" in config && config.spaceId !== undefined) {
      if (!maps.spaces.has(config.spaceId)) delete config.spaceId;
      else config.spaceId = maps.spaces.get(config.spaceId);
    }
    if ("sources" in config)
      config.sources = config.sources
        .filter((s) => maps.pages.has(s.pageId))
        .map((s) => ({ ...s, pageId: maps.pages.get(s.pageId)! }));
    return true;
  });
  if (layout.appearance.header.type === "image") {
    const value = maps.rewriteUrl(layout.appearance.header.value);
    layout.appearance.header = value === layout.appearance.header.value ? { type: "none", value: "", position: 50 } : { ...layout.appearance.header, value };
  }
  const clean = parseLayout(layout);
  if (layoutBytes(clean) > MAX_LAYOUT_BYTES) return;
  await orm.insert(h).values({ user_id: user, workspace_id: workspaceId, layout: JSON.stringify(clean), updated_at: Date.now() });
}

function isText(value: Row["cells"][string]): value is string {
  return z.util.getParsedType(value) === "string";
}

function safeJson(value: string | null | undefined, fallback: z.JSONType): z.JSONType {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}
