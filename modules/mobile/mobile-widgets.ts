// Configurable widgets, Live Activities and Shortcuts of the mobile apps
// (flowplan-app), on top of the device token of modules/mobile/mobile-devices.ts:
//
//   GET  /api/mobile/widgets/options?kind=…   what a widget instance can be set to
//   POST /api/mobile/widgets/data             the data of all configured widgets at once
//   POST /api/mobile/widgets/action           what a widget, Live Activity or Shortcut does
//                                             (modules/mobile/mobile-widget-actions.ts)
//
// Every answer is small (at most 10 items and about 2 KB per widget) and
// holds only what the person may see in the web app: the same page, record
// and property permissions, nothing of pages behind a journal PIN they have
// not entered ("locked") and only a status for end-to-end encrypted spaces,
// whose content the server cannot read anyway. Titles follow the language
// of the profile, else the app's (`lang`, Accept-Language).
import { serverError } from "@/modules/platform/request-context";
import { toPlain } from "@/modules/shared/inline-markdown";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or, sql as dsql } from "drizzle-orm";
import { all, one, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { captureTargetsTable } from "@/modules/platform/db-schema/capture-targets";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { meetingNotesTable } from "@/modules/platform/db-schema/meeting-notes";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pageVisitsTable } from "@/modules/platform/db-schema/page-visits";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowFavoritesTable } from "@/modules/platform/db-schema/row-favorites";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { usersTable } from "@/modules/platform/db-schema/users";
import { widgetCounterDaysTable } from "./db-schema/widget-counter-days";
import { widgetFocusTable } from "./db-schema/widget-focus";
import { runningTimeEntries } from "./mobile-indexes";
import { adminGroup } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { cellText } from "@/modules/shared/cell-text";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { doneRule, doneSchema, dueField, isDone, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { validZone } from "@/modules/shared/date-values";
import { openTasksEverywhere, taskKey } from "@/modules/tasks/doc-tasks";
import { priorityField, priorityRank, sortTasks, type OrderedTask } from "@/modules/database-model/task-order";
import { rewriteStoredDocument } from "@/modules/document-model/document-rewrite";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { assignedTo } from "@/modules/tasks/cross-records";
import { formatFieldNumber } from "@/modules/database-model/field-format";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { isLocale, localeTag, pickLocale, type Locale } from "@/modules/i18n/i18n";
import { hasOwnEntry, hasEntryData, journalSettings, dayEntry } from "@/modules/journal/journal-extras";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { pageLocationHash } from "@/modules/ui/page-location";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { fixedLanguage } from "@/modules/platform/user-locale";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { personJobs } from "@/modules/platform/background-jobs";
import { activeAlerts, workerStatuses } from "@/modules/admin/admin-ops";
import { diskUsage, liveNumbers } from "@/modules/platform/metrics";
import { scheduledBackupStatus } from "@/modules/admin/scheduled-backup";
import { stopRunning } from "@/modules/timetracking/time-tracking";
import { transcriptionEnabled } from "@/modules/transcription/transcribe";
import { identityFromDeviceToken } from "./device-session";
import type { WidgetTaskDetails } from "./widget-task-context";
import { widgetThemes } from "./mobile-widget-theme";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import {
  dataRequestSchema,
  MAX_ITEMS,
  MAX_WIDGET_BYTES,
  LIST_WIDGET_BYTES,
  widgetConfigs,
  type WidgetConfig,
  type WidgetKind,
} from "./mobile-widget-schema";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { clip, pageAccess, spaceInfo, untitled, type Access } from "./widget-page-access";
import { captureTargetList, listedPage, rank, readablePages, workspaceIds } from "@/modules/document-model/readable-pages";
import { url, parse, shift, type Context, isWidgetNumber, databaseOf, requireAccess, status, headingOf, loadView, rowTitle, calendarSourceList, type WidgetEvent, zonedDay, sourceEvents, chosenSources } from "./widget-data";
export { url, parse, shift, type Context, requireAccess, status, headingOf, rowTitle, calendarSourceList, type WidgetEvent, zonedDay, sourceEvents, chosenSources } from "./widget-data";

export { clip, pageAccess, spaceInfo, untitled, type Access };
export { captureTargetList, listedPage, rank, readablePages, workspaceIds };

export { MAX_ITEMS, MAX_WIDGET_BYTES, LIST_WIDGET_BYTES, MAX_WIDGETS, widgetKinds, type WidgetKind } from "./mobile-widget-schema";
const DETAIL = 60;
const uuid = z.uuid();

// ---- Device, language, limits ----

// The person behind the device token, with the rights of their session
// (reading only; actions get writing rights for exactly what they do).
export async function widgetUser(authorization: string | null) {
  return identityFromDeviceToken(authorization);
}
export const writerOf = (user: Identity): Identity => ({ ...user, apiScope: "write" });

// The profile's language wins; then what the app sends.
export async function widgetLocale(user: Pick<Identity, "id">, lang: string | null | undefined, acceptLanguage: string | null): Promise<Locale> {
  const locale = (await fixedLanguage(user.id)) ?? (isLocale(lang) ? lang : pickLocale(null, acceptLanguage));
  await ensureCatalog(locale);
  return locale;
}

// Per person and minute: data refreshes of all widgets, option lists,
// actions; uploads per hour (they may reach the transcription service);
// the capture sheet's shorthand while typing (flowplan#1042).
const LIMITS = { data: [60, 60_000], options: [60, 60_000], action: [30, 60_000], upload: [20, 3_600_000], parse: [120, 60_000] } as const;
export function limitWidgets(user: Pick<Identity, "id">, what: keyof typeof LIMITS) {
  const [max, windowMs] = LIMITS[what];
  if (!allow(`widgets-${what}:${user.id}`, max, windowMs))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
}

function localToday(zone: string) {
  return Temporal.Now.plainDateISO(zone).toString();
}

export function widgetContext(user: Identity, today?: string, zone?: string, now = Date.now()): Context {
  const tz = zone && validZone(zone) ? zone : "UTC";
  return { user, today: today || localToday(tz), zone: tz, now };
}

type StoredRow = typeof rowsTable.$inferSelect;
const cellMap = z.custom<Row["cells"]>(z.util.isObject);
function storedCells(text: string) {
  return cellMap.safeParse(parse<unknown>(text, {})).data ?? {};
}
const decodedRow = (row: StoredRow) => ({ ...row, cells: storedCells(row.cells) });

function visibleRowTitle(fields: Field[], shown: Field[], cells: Row["cells"]) {
  const first = fields[0];
  return (first && shown.includes(first) && clip(cellText(cells[first.id]))) || untitled();
}

async function cellsOf(rowId: string, pageId: string) {
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId))).limit(1);
  return row;
}
const te = timeEntriesTable;

// A property value as a short text.
const names = new Map<string, string>();
async function personName(id: string) {
  if (!names.has(id)) names.set(id, (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, id)).limit(1))[0]?.name || "");
  if (names.size > 2000) names.clear();
  return names.get(id) || "";
}
const widgetText = z.string();
export async function valueText(field: Field, value: Row["cells"][string]): Promise<string> {
  if (value === null || value === undefined || value === "") return "";
  switch (field.type) {
    case "person":
    case "created_by":
    case "updated_by":
      return (await mapAsync((Array.isArray(value) ? value : [value]), async (v) => await personName(String(v)))).filter(Boolean).join(", ");
    case "checkbox":
      return value === true ? "✓" : "";
    case "number":
      return isWidgetNumber(value) ? formatFieldNumber(value, field) : cellText(value);
    case "time":
      return isWidgetNumber(value) ? `${Math.round((value / 3600) * 10) / 10} h` : "";
    case "relation":
    case "files":
    case "checklist":
      return Array.isArray(value) && value.length ? String(value.length) : "";
    case "date":
      return widgetText.safeParse(value).data?.slice(0, 16).replace("T", " ") ?? "";
    // Formatted text (#126; the title never comes here): plain, one line.
    case "text":
      return toPlain(cellText(value)).replace(/\s*\n\s*/g, " ");
    default:
      return z.util.isObject(value) ? "" : cellText(value);
  }
}

// What an action sends back unchanged: links and identities are never cut.
const KEEP_WHOLE = new Set(["url", "id", "pageId", "rowId", "fieldId", "viewId", "notificationId", "key", "source", "due", "day", "start", "end", "createdAt"]);
// Makes an answer fit: the longest list loses its last entries, then texts
// get shorter, until the JSON is at most MAX_WIDGET_BYTES (the start page of
// the web app, modules/home/home-widgets.ts, allows more).
export function capped<T extends { title: string }>(data: T, limit = MAX_WIDGET_BYTES): T & { truncated?: true } {
  const size = (value: T | unknown[]) => Buffer.byteLength(JSON.stringify(value));
  if (size(data) <= limit) return data;
  const copy: T & { truncated?: true } = structuredClone(data);
  const lists = () =>
    Object.entries<unknown>(copy)
      .filter((e): e is [string, unknown[]] => Array.isArray(e[1]) && e[1].length > 0)
      .sort((a, b) => size(b[1]) - size(a[1]));
  let guard = 0;
  while (size(copy) > limit && guard++ < 200) {
    const longest = lists()[0];
    if (!longest || longest[1].length <= 1) break;
    longest[1].pop();
    copy.truncated = true;
  }
  const shorten = <Value>(node: Value, max: number): Value | string | object => {
    const text = widgetText.safeParse(node);
    if (text.success) return text.data.length > max ? `${text.data.slice(0, max - 1)}…` : text.data;
    if (Array.isArray(node)) return node.map((v) => shorten(v, max));
    if (z.util.isObject(node)) return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, KEEP_WHOLE.has(k) ? v : shorten(v, max)]));
    return node;
  };
  for (const max of [60, 40, 24, 12]) {
    if (size(copy) <= limit) break;
    Object.assign(copy, shorten(copy, max));
    copy.truncated = true;
  }
  while (size(copy) > limit && lists()[0]) {
    lists()[0][1].pop();
    copy.truncated = true;
  }
  return copy;
}

// ---- 1. Quick capture ----

async function captureData(ctx: Context, config: WidgetConfig<"capture">) {
  const targetId =
    config.targetId ||
    (await orm.select({ page_id: captureTargetsTable.page_id }).from(captureTargetsTable).where(eq(captureTargetsTable.user_id, ctx.user.id)).orderBy(asc(captureTargetsTable.seq)).limit(1))[0]?.page_id;
  const access = await pageAccess(ctx.user, targetId);
  const usable = !!access && !access.locked && !access.encrypted && !access.page.locked && rank[access.role] >= 2;
  const space = access && await spaceInfo(access.page.space_id);
  return {
    title: ct("Schnell erfassen", "Quick capture"),
    target: usable
      ? { id: access!.page.id, name: clip(access!.page.title || untitled()), icon: access!.page.icon, kind: access!.page.kind, space: clip(space?.name || "", 40) }
      : null,
    voice: transcriptionEnabled(),
    actions: ["capture.note", "capture.task", "capture.upload"],
  };
}

// ---- 2. Interactive tasks ----

export type WidgetTask = {
  // Everything the "task.complete" action needs back: for document tasks
  // the position and the key (the text is shortened for showing).
  source: "doc" | "row";
  pageId: string;
  rowId: string | null;
  index?: number;
  key?: string;
  text: string;
  due: string | null;
  done: boolean;
  page: string;
  url: string;
  canEdit: boolean;
};
const taskDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/);
const dueFilter = (filter: "today" | "overdue" | "open", today: string) => (due: string | null) =>
  filter === "open" ? true : filter === "today" ? due === today : !!due && due < today;

// Open records the person stands in a person property of ("Assignee",
// "Verantwortlich"), in every database they may read across their
// workspaces: the web's "Records from databases" with "Assigned to me" and
// "Open only" (modules/tasks/cross-records.ts). Only what they may read counts: private
// records of others, databases behind a journal PIN and end-to-end encrypted
// spaces (lockedPageIds) stay out, and so does a person, date or done
// property hidden from them. Checking one off sets the database's "done"
// state (task.complete). The one definition of "my records" for every task
// list of the apps: this widget, the calendar widget, the overview's summary
// (modules/mobile/mobile-devices.ts) and Spotlight (modules/mobile/mobile-capture.ts).
// `done` (#1158, the "progress" widget): done records too, marked done.
export async function myRecordTasks(user: Identity, keep: (due: string | null) => boolean, options: { done?: boolean } = {}) {
  const out: (WidgetTask & { order: OrderedTask })[] = [];
  // Cells hold user ids; the LIKE only narrows, assignedTo() decides.
  const like = `%${user.id}%`;
  for (const wid of await workspaceIds(user)) {
    const locked = await lockedPageIds(user, wid);
    // Raw: the whole page row (p.*) is read as a Page for pageRole().
    const pages = await all<Page & { encrypted: number }>(
      `SELECT p.*,COALESCE(s.encrypted,0) encrypted FROM pages p JOIN spaces s ON s.id=p.space_id
       WHERE p.workspace_id=? AND p.kind='database' AND p.deleted_at IS NULL AND s.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM rows r WHERE r.page_id=p.id AND r.cells LIKE ?)
       ORDER BY lower(p.title) LIMIT 500`,
      wid,
      like,
    );
    for (const page of pages) {
      if (page.encrypted || locked.has(page.id)) continue;
      const role = await pageRole(user, page);
      if (!role) continue;
      const raw = await databaseOf(page.id);
      const fields = parse<Field[]>(raw?.fields, []);
      const shown = await visibleFields(user, page, fields);
      const people = shown.filter((f) => f.type === "person");
      if (!people.length) continue;
      const settings = parse<DatabaseSettings | undefined>(raw?.settings, undefined);
      const rule = doneRule(fields, settings);
      const ruleVisible = !!rule && shown.includes(rule.field);
      // As My tasks (modules/tasks/cross-records.ts, `tasks`): a database without a
      // "done" the person sees holds no tasks – assigned events of a
      // calendar are not overdue tasks (#1085).
      if (!ruleVisible) continue;
      const ruleWritable = !(await unwritableFieldIds(user, page, fields)).has(rule.field.id);
      // The database's due date (modules/database-model/database-settings-schema.ts); hidden
      // from the person or "no due date": the task shows without a date.
      const dueFound = dueField(fields, settings);
      const due = dueFound && shown.some((f) => f.id === dueFound.id) ? dueFound : undefined;
      const priority = priorityField(shown);
      const database = clip(page.title || untitled(), DETAIL);
      const rows = await visibleRows(
        user,
        page,
        // Raw: whole record rows, read as Rows for visibleRows().
        (await all<StoredRow>("SELECT * FROM rows WHERE page_id=? AND cells LIKE ? ORDER BY position LIMIT 2000", page.id, like)).map(decodedRow),
      );
      for (const [position, row] of rows.entries()) {
        if (!assignedTo(people, row.cells, user.id)) continue;
        const finished = ruleVisible && isDone(rule, row.cells);
        if (finished && !options.done) continue;
        const value = due ? row.cells[due.id] : null;
        const date = taskDate.safeParse(value).data?.slice(0, 10) ?? null;
        if (!keep(date)) continue;
        out.push({
          source: "row",
          pageId: page.id,
          rowId: row.id,
          text: visibleRowTitle(fields, shown, row.cells),
          due: date,
          done: finished,
          page: database,
          url: url(page.id, row.id),
          canEdit: ruleWritable && rank[row.role || role] >= 2 && !page.locked,
          // Equal dates: priority, then the database, then its own order.
          order: { due: date, priority: priorityRank(priority, row.cells[priority?.id ?? ""]), page: page.title, pageId: page.id, index: position },
        });
        if (out.length >= 500) return out;
      }
    }
  }
  return out;
}

const taskSettings = z.object({ done: doneSchema.optional() });

async function tasksData(ctx: Context, config: WidgetConfig<"tasks">) {
  const { user, today } = ctx;
  const keep = dueFilter(config.filter, today);
  // With what puts them in order (modules/database-model/task-order.ts), dropped before sending.
  let items: (WidgetTask & { order: OrderedTask })[] = [];
  let heading = ct("Meine Aufgaben", "My tasks");
  if (config.source === "mine") {
    // A task given to the person can sit in a page they may only read.
    const editable = new Map<string, boolean>();
    const canEdit = async (pageId: string) => {
      if (!editable.has(pageId)) {
        const access = await pageAccess(user, pageId);
        editable.set(pageId, !!access && rank[access.role] >= 2 && !access.page.locked && !access.locked && !access.encrypted);
      }
      return editable.get(pageId)!;
    };
    items = await mapAsync((await openTasksEverywhere(user))
      .filter((t) => t.assigned || t.journal || t.due || t.fromMyPages)
      .filter((t) => keep(t.due)), async (t) => ({
        source: "doc" as const,
        pageId: t.pageId,
        rowId: t.rowId,
        index: t.index,
        key: taskKey(t.text),
        text: clip(t.text, 120),
        due: t.due,
        done: false,
        page: clip(t.title || untitled(), DETAIL),
        url: url(t.pageId, t.rowId),
        canEdit: await canEdit(t.pageId),
        order: { due: t.due, page: t.title, pageId: t.pageId, rowId: t.rowId, index: t.index },
      }));
    items.push(...(await myRecordTasks(user, keep)));
  } else if (config.source === "page") {
    const access = await requireAccess(user, config.pageId);
    heading = headingOf(access);
    if (access.locked || access.encrypted) return { title: heading, ...status(access), items: [], total: 0 };
    const hidden = access.page.kind === "database" ? (await hiddenRowIds(user, access.page)) : new Set<string>();
    const seen = new Set<string>();
    const d = docTasksTable,
      r = rowsTable;
    for (const t of await orm
      .select({ row_id: d.row_id, idx: d.idx, text: d.text, due: d.due })
      .from(d)
      .where(
        and(
          eq(d.page_id, access.page.id),
          eq(d.checked, 0),
          or(eq(d.row_id, ""), dsql`exists (select 1 from ${r} where ${r.id} = ${d.row_id} and ${r.page_id} = ${d.page_id})`),
        ),
      )
      .orderBy(dsql`case when ${d.due} is null then 1 else 0 end`, asc(d.due), asc(d.row_id), asc(d.idx))
      .limit(500)) {
      const key = `${t.row_id}:${t.idx}`;
      if (seen.has(key) || (t.row_id && hidden.has(t.row_id)) || !keep(t.due)) continue;
      seen.add(key);
      items.push({
        source: "doc",
        pageId: access.page.id,
        rowId: t.row_id || null,
        index: t.idx,
        key: taskKey(t.text),
        text: clip(t.text, 120),
        due: t.due,
        done: false,
        page: heading,
        url: url(access.page.id, t.row_id || null),
        canEdit: rank[access.role] >= 2 && !access.page.locked,
        order: { due: t.due, rowId: t.row_id, index: t.idx },
      });
    }
  } else {
    const access = await requireAccess(user, config.pageId);
    heading = headingOf(access);
    if (access.locked || access.encrypted) return { title: heading, ...status(access), items: [], total: 0 };
    const loaded = await loadView(user, access.page, config.viewId);
    if (config.viewId) heading = clip(`${access.page.title || untitled()} · ${loaded.view.name}`, 40);
    const rule = doneRule(loaded.fields, taskSettings.safeParse(loaded.settings).data);
    const ruleVisible = !!rule && loaded.shown.includes(rule.field);
    const { start } = scheduleFields(loaded.shown, loaded.view);
    const priority = priorityField(loaded.shown);
    for (const [position, row] of loaded.rows.entries()) {
      if (ruleVisible && isDone(rule, row.cells)) continue;
      const raw = start ? row.cells[start.id] : null;
      const due = taskDate.safeParse(raw).data?.slice(0, 10) ?? null;
      if (!keep(due)) continue;
      items.push({
        source: "row",
        pageId: access.page.id,
        rowId: row.id,
        text: rowTitle(loaded, row),
        due,
        done: false,
        page: heading,
        url: url(access.page.id, row.id),
        canEdit: ruleVisible && rank[row.role || access.role] >= 2 && !access.page.locked,
        // Equal dates: priority, then the view's own order.
        order: { due, priority: priorityRank(priority, row.cells[priority?.id ?? ""]), index: position },
      });
    }
  }
  const sorted = sortTasks(
    items.map((item) => ({ ...item.order, item })),
    today,
  ).map(({ item: { order: _order, ...item } }) => item);
  // Overdue among all of them, not only the ones sent ("24 offen · 10 überfällig").
  const overdue = sorted.filter((t) => !!t.due && t.due.slice(0, 10) < today).length;
  const sent = sorted.slice(0, config.max);
  if (!config.details) return { title: heading, total: sorted.length, overdue, items: sent };
  const data = { title: heading, total: sorted.length, overdue, items: await withDetails(user, sent) };
  fitDetails(data);
  return data;
}

// "Tags und Relationen zeigen" (#1033, modules/mobile/widget-task-context.ts): each
// task with the record it belongs to and its tags.
async function withDetails<T extends WidgetTask>(user: Identity, items: T[]) {
  const { widgetTaskDetails } = await import("./widget-task-context");
  const details = await widgetTaskDetails(user, items);
  return items.map((item, i) => ({ ...item, ...details[i] }));
}
// A list too long with them keeps every task: from the last task up, a
// task loses its tags, then its context, before capped() would drop tasks.
export function fitDetails(data: { title?: string; total?: number; overdue?: number; items: (WidgetTask & WidgetTaskDetails)[] }, limit = LIST_WIDGET_BYTES) {
  const size = () => Buffer.byteLength(JSON.stringify(data));
  for (let i = data.items.length - 1; i >= 0 && size() > limit; i--)
    for (const key of ["tags", "context"] as const)
      if (size() > limit && key in data.items[i]) {
        const { [key]: _gone, ...rest } = data.items[i];
        data.items[i] = rest;
      }
  return data;
}

const sortEvents = (a: WidgetEvent, b: WidgetEvent) =>
  a.day.localeCompare(b.day) || Number(a.timed) - Number(b.timed) || (a.startMs ?? 0) - (b.startMs ?? 0) || a.title.localeCompare(b.title);

async function calendarData(ctx: Context, config: WidgetConfig<"calendar">) {
  const length = config.range === "today" ? 1 : config.range === "3days" ? 3 : 7;
  const days = Array.from({ length }, (_, i) => shift(ctx.today, i));
  const events = await flatMapAsync(await chosenSources(ctx.user, config.sources), async (s) => await sourceEvents(ctx.user, s, days, ctx.zone, s.label));
  const seen = new Set<string>();
  type CalendarItem = Pick<WidgetEvent, "title" | "timed" | "calendar" | "url"> & {
    type: "event" | "task";
    day: string | null;
    start: string | null;
    end: string | null;
  };
  const items = events
    .filter((e) => {
      const key = `${e.rowId}:${e.day}:${e.start}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(sortEvents)
    .map<CalendarItem>((e) => ({ type: "event", title: e.title, day: e.day, start: e.start, end: e.end, timed: e.timed, calendar: e.calendar, url: e.url }));
  if (config.tasks) {
    const last = days[days.length - 1];
    for (const t of (await openTasksEverywhere(ctx.user)).filter((t) => t.due && t.due >= ctx.today && t.due <= last && (t.assigned || t.journal || t.due)))
      items.push({ type: "task", title: clip(t.text), day: t.due, start: t.due, end: t.due, timed: false, calendar: clip(t.title || untitled(), 40), url: url(t.pageId, t.rowId) });
    // Records assigned to the person, due in the range, as in the Tasks
    // widget; one a chosen calendar already shows on that day stays an event.
    const shown = new Set(events.map((e) => `${e.rowId}:${e.day}`));
    for (const t of await myRecordTasks(ctx.user, (due) => !!due && due >= ctx.today && due <= last))
      if (!shown.has(`${t.rowId}:${t.due}`))
        items.push({ type: "task", title: clip(t.text), day: t.due, start: t.due, end: t.due, timed: false, calendar: clip(t.page, 40), url: t.url });
    items.sort((a, b) => String(a.day).localeCompare(String(b.day)) || Number(b.type === "event") - Number(a.type === "event"));
  }
  return {
    title: config.range === "today" ? ct("Heute", "Today") : config.range === "3days" ? ct("Nächste 3 Tage", "Next 3 days") : ct("Diese Woche", "This week"),
    from: days[0],
    to: days[days.length - 1],
    total: items.length,
    items: items.slice(0, config.max),
  };
}

// A meeting note of this appointment, if there is one the person can open.
async function meetingNote(user: Identity, rowId: string, date: string) {
  for (const note of await orm.select({ page_id: meetingNotesTable.page_id }).from(meetingNotesTable).where(eq(meetingNotesTable.event_key, `row:${rowId}@${date}`))) {
    const access = await pageAccess(user, note.page_id);
    if (access && !access.locked) return note.page_id;
  }
  return null;
}
// Journals the person may write to: where a meeting note can be created.
export async function writableJournals(user: Identity, workspaceId?: string) {
  return await filterAsync(await readablePages(user, ["journal"], 100), 
    async (j) => (!workspaceId || j.workspace_id === workspaceId) && !j.encrypted && !j.pinLocked && !j.locked && rank[await pageRole(user, j) || ""] >= 2,
  );
}
// A meeting is a timed entry within one day (#1124): all-day entries,
// entries of 24 hours or more and entries that run past midnight in the
// person's time zone are not meetings – neither for the widget nor for the
// Live Activity / ongoing notification the app makes from its "now" (whose
// clock counts down to the end: a multi-day entry showed "45:50:35").
export function meetingLike(e: Pick<WidgetEvent, "timed" | "startMs" | "endMs">, zone: string) {
  if (!e.timed || e.startMs == null || e.endMs == null || e.endMs <= e.startMs) return false;
  if (e.endMs - e.startMs >= 24 * 3_600_000) return false;
  return zonedDay(e.startMs, zone) === zonedDay(e.endMs - 1, zone);
}
async function meetingData(ctx: Context, config: WidgetConfig<"meeting">) {
  const days = [ctx.today, shift(ctx.today, 1)];
  const events = (await flatMapAsync(await chosenSources(ctx.user, config.sources), async (s) => await sourceEvents(ctx.user, s, days, ctx.zone, s.label)))
    .filter((e) => meetingLike(e, ctx.zone) && e.endMs! > ctx.now)
    .sort((a, b) => a.startMs! - b.startMs!);
  const unique = events.filter((e, i) => events.findIndex((o) => o.rowId === e.rowId && o.startMs === e.startMs) === i);
  const view = async (e: WidgetEvent | undefined) => {
    if (!e) return null;
    const date = zonedDay(e.startMs!, ctx.zone);
    const noteId = await meetingNote(ctx.user, e.rowId, date);
    const [page] = await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, e.pageId)).limit(1);
    return {
      title: e.title,
      start: e.start,
      end: e.end,
      startMs: e.startMs,
      endMs: e.endMs,
      calendar: e.calendar,
      url: e.url,
      pageId: e.pageId,
      rowId: e.rowId,
      date,
      note: noteId ? { id: noteId, url: url(noteId) } : null,
      canCreateNote:
        !noteId && (config.journalId ? !!(await writableJournals(ctx.user)).find((j) => j.id === config.journalId) : (await writableJournals(ctx.user, page?.workspace_id ?? undefined)).length > 0),
    };
  };
  const now = unique.find((e) => e.startMs! <= ctx.now && e.endMs! > ctx.now);
  const next = unique.find((e) => e.startMs! > ctx.now);
  return { title: ct("Besprechung", "Meeting"), now: await view(now), next: await view(next) };
}

// ---- 4. Pinned page / favorites ----

async function pinnedData(ctx: Context, config: WidgetConfig<"pinned">) {
  const { user } = ctx;
  if (config.mode === "favorites") {
    const items = [];
    for (const f of await orm.select({ page_id: favoritesTable.page_id }).from(favoritesTable).where(eq(favoritesTable.user_id, user.id)).orderBy(asc(favoritesTable.seq))) {
      const access = await pageAccess(user, f.page_id);
      if (!access) continue;
      items.push(
        access.encrypted || access.locked
          ? { id: access.page.id, kind: access.page.kind, title: "", ...status(access), url: url(access.page.id) }
          : { id: access.page.id, kind: access.page.kind, title: clip(access.page.title || untitled()), icon: access.page.icon, url: url(access.page.id) },
      );
      if (items.length >= MAX_ITEMS * 2) break;
    }
    const rf = rowFavoritesTable;
    for (const f of await orm.select({ page_id: rf.page_id, row_id: rf.row_id }).from(rf).where(eq(rf.user_id, user.id)).orderBy(asc(rf.seq))) {
      const access = await pageAccess(user, f.page_id);
      if (!access || access.locked || access.encrypted || (await hiddenRowIds(user, access.page)).has(f.row_id)) continue;
      const fields = parse<Field[]>((await databaseOf(access.page.id))?.fields, []);
      const shown = await visibleFields(user, access.page, fields);
      const row = await cellsOf(f.row_id, access.page.id);
      if (!row) continue;
      const title = visibleRowTitle(fields, shown, storedCells(row.cells));
      items.push({ id: f.row_id, kind: "record", title, detail: clip(access.page.title || untitled(), DETAIL), url: url(access.page.id, f.row_id) });
      if (items.length >= MAX_ITEMS * 2) break;
    }
    return { title: ct("Favoriten", "Favorites"), total: items.length, items: items.slice(0, config.max) };
  }
  if (config.mode === "recent") {
    // Last opened first; pages behind a PIN or end-to-end encrypted are left
    // out (their titles are not shown outside the app).
    const items = [];
    const pv = pageVisitsTable;
    for (const v of await orm.select({ page_id: pv.page_id }).from(pv).where(eq(pv.user_id, user.id)).orderBy(desc(pv.seen_at)).limit(100)) {
      const access = await pageAccess(user, v.page_id);
      if (!access || access.locked || access.encrypted || access.page.journal_date) continue;
      items.push({ id: access.page.id, kind: access.page.kind, title: clip(access.page.title || untitled()), icon: access.page.icon, url: url(access.page.id) });
      if (items.length >= config.max) break;
    }
    return { title: ct("Zuletzt geöffnet", "Recently opened"), total: items.length, items };
  }
  const access = await requireAccess(user, config.pageId);
  const heading = headingOf(access);
  if (access.locked || access.encrypted) return { title: heading, ...status(access), url: url(access.page.id), items: [] };
  if (access.page.kind === "database") {
    const loaded = await loadView(user, access.page, config.viewId);
    const props = config.properties.map((id) => loaded.shown.find((f) => f.id === id)).filter((f): f is Field => !!f && f !== loaded.fields[0]);
    return {
      title: heading,
      view: loaded.view.name,
      url: url(access.page.id),
      total: loaded.rows.length,
      properties: props.map((f) => clip(f.name, 30)),
      items: await mapAsync(loaded.rows.slice(0, config.max), async (row) => ({
        id: row.id,
        title: rowTitle(loaded, row),
        values: await mapAsync(props, async (f) => clip(await valueText(f, row.cells[f.id]), 40)),
        url: url(access.page.id, row.id),
      })),
    };
  }
  // Documents, journals, whiteboards: the pages below.
  const locked = await lockedPageIds(user, access.page.workspace_id);
  // Raw: whole page rows, read as Pages for pageRole().
  const children = await filterAsync(await all<Page>(
    `SELECT * FROM pages WHERE parent_id=? AND deleted_at IS NULL AND COALESCE(synced,0)=0 ORDER BY ${access.page.kind === "journal" ? "journal_date DESC" : "position"} LIMIT 200`,
    access.page.id,
  ), async (p) => await pageRole(user, p) && !locked.has(p.id));
  return {
    title: heading,
    url: url(access.page.id),
    total: children.length,
    items: children.slice(0, config.max).map((p) => ({ id: p.id, kind: p.kind, title: clip(p.title || untitled()), icon: p.icon, url: url(p.id) })),
  };
}

// ---- 5. Database counter ----

// History: a tiny table with one value per widget configuration and day,
// written when the widget refreshes. Created/updated timestamps alone cannot
// tell how many records a filtered view showed on an earlier day (records
// change, move between groups, get deleted; only the last change is kept),
// so days before the first snapshot are estimated from the records shown
// now and their creation date ("estimated": true) – exact from then on.
const HISTORY_DAYS = 14;

function aggregate(values: number[], how: "count" | "sum" | "average", rows: number) {
  if (how === "count") return rows;
  if (!values.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return how === "sum" ? sum : sum / values.length;
}
const numericCell = z.union([z.number(), z.string().trim().min(1).transform(Number)]).catch(NaN);

async function counterData(ctx: Context, config: WidgetConfig<"counter">) {
  const access = await requireAccess(ctx.user, config.pageId);
  const heading = headingOf(access);
  if (access.locked || access.encrypted) return { title: heading, ...status(access) };
  const loaded = await loadView(ctx.user, access.page, config.viewId);
  const field = config.fieldId ? loaded.shown.find((f) => f.id === config.fieldId) : undefined;
  if (config.aggregate !== "count" && !field) throw new HttpError(400, ct("Eigenschaft fehlt.", "Property missing."));
  const group = config.groupFieldId ? loaded.shown.find((f) => f.id === config.groupFieldId) : undefined;
  if (config.groupFieldId && !group) throw new HttpError(400, ct("Eigenschaft fehlt.", "Property missing."));
  const inGroup = (row: Row) => {
    if (!group || config.groupValue === undefined) return true;
    const v = row.cells[group.id];
    if (group.type === "checkbox") return String(v === true) === config.groupValue;
    if (Array.isArray(v)) return v.map(String).includes(config.groupValue);
    return (v === null || v === undefined ? "" : String(v)) === config.groupValue;
  };
  const rows = loaded.rows.filter(inGroup);
  const numbers = (list: Row[]) => (field ? list.map((r) => numericCell.parse(r.cells[field.id])).filter((n) => Number.isFinite(n)) : []);
  const value = aggregate(numbers(rows), config.aggregate, rows.length);
  const format = (v: number | null) =>
    v === null
      ? "–"
      : field?.type === "number" && config.aggregate !== "count"
        ? formatFieldNumber(v, field)
        : v.toLocaleString(localeTag(contentLocale()), { maximumFractionDigits: 2 });
  let history: { day: string; value: number | null; estimated?: true }[] | undefined;
  if (config.history) {
    const key = createHash("sha256")
      .update(JSON.stringify([ctx.user.id, config.pageId, config.viewId || "", config.aggregate, config.fieldId || "", config.groupFieldId || "", config.groupValue ?? null]))
      .digest("hex");
    const c = widgetCounterDaysTable;
    await orm
      .insert(c)
      .values({ key, user_id: ctx.user.id, day: ctx.today, value, at: ctx.now })
      .onConflictDoUpdate({ target: [c.key, c.day], set: { value: dsql`excluded.value`, at: dsql`excluded.at` } });
    if (Math.random() < 0.05) await orm.delete(c).where(lt(c.at, ctx.now - 40 * 86_400_000));
    const stored = new Map(
      (await orm.select({ day: c.day, value: c.value }).from(c).where(and(eq(c.key, key), gte(c.day, shift(ctx.today, -(HISTORY_DAYS - 1)))))).map((r) => [r.day, r.value]),
    );
    history = Array.from({ length: HISTORY_DAYS }, (_, i) => shift(ctx.today, i - (HISTORY_DAYS - 1))).map((d) => {
      if (stored.has(d)) return { day: d, value: stored.get(d)! };
      // Records shown now that existed at the end of that day (created_at is UTC).
      const existed = rows.filter((r) => String(r.created_at).slice(0, 10) <= d);
      return { day: d, value: aggregate(numbers(existed), config.aggregate, existed.length), estimated: true as const };
    });
  }
  return {
    title: heading,
    view: loaded.view.name,
    label:
      config.aggregate === "count"
        ? ct("Einträge", "Records")
        : `${config.aggregate === "sum" ? ct("Summe", "Sum") : ct("Durchschnitt", "Average")} ${clip(field!.name, 30)}`,
    ...(!!group && config.groupValue !== undefined && { group: clip(`${group.name}: ${config.groupValue || "–"}`, 40) }),
    value,
    formatted: format(value),
    records: rows.length,
    url: url(access.page.id),
    ...(!!history && { history }),
  };
}

// ---- 6. Journal and habits ----

export async function habitDatabases(user: Identity) {
  const out: { id: string; name: string; habits: { id: string; name: string }[] }[] = [];
  for (const page of await readablePages(user, ["database"], 400)) {
    if (page.pinLocked || page.encrypted) continue;
    const fields = await visibleFields(user, page, parse<Field[]>((await databaseOf(page.id))?.fields, []));
    const checks = fields.filter((f) => f.type === "checkbox");
    if (!checks.length || !fields.some((f) => f.type === "date")) continue;
    out.push({ id: page.id, name: clip(page.title || untitled(), 40), habits: checks.slice(0, 8).map((f) => ({ id: f.id, name: clip(f.name, 30) })) });
    if (out.length >= 50) break;
  }
  return out;
}
// The record of a habit database for a day: its date property is that day.
export async function habitDay(user: Identity, page: Page, date: string) {
  const fields = parse<Field[]>((await databaseOf(page.id))?.fields, []);
  const shown = await visibleFields(user, page, fields);
  const dateField = shown.find((f) => f.type === "date");
  const checks = shown.filter((f) => f.type === "checkbox").slice(0, 8);
  if (!dateField) return { fields, shown, dateField, checks, row: null };
  // Raw: whole record rows with sql.jsonKey(), read as Rows for visibleRows().
  const candidates = (await all<StoredRow>(
    `SELECT * FROM rows WHERE page_id=? AND substr(${sql.jsonKey("cells")},1,10)=? ORDER BY created_at LIMIT 20`,
    page.id,
    dateField.id.replace(/"/g, ""),
    date,
  )).map(decodedRow);
  const row = (await visibleRows(user, page, candidates)).at(0) ?? null;
  return { fields, shown, dateField, checks, row };
}
const writtenOn = async (dayPage: Page, date: string) => {
  const [doc] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, dayPage.id)).limit(1);
  let own = false;
  if (doc)
    rewriteStoredDocument(doc.state, doc.html ?? "", (node) => {
      own = hasOwnEntry(node, date);
      return null;
    });
  return own || await hasEntryData(dayPage.id);
};
async function journalData(ctx: Context, config: WidgetConfig<"journal">) {
  const { user, today } = ctx;
  const journals = await readablePages(user, ["journal"], 100);
  const chosen = config.journalId
    ? journals.find((j) => j.id === config.journalId)
    : journals.find((j) => j.created_by === user.id) || journals[0];
  let journal = null;
  if (config.journalId && !chosen) throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  if (chosen) {
    const access = await requireAccess(user, chosen.id);
    if (access.locked) journal = { id: chosen.id, name: clip(chosen.title || untitled(), 40), locked: true, url: url(chosen.id) };
    else {
      // Raw: whole page rows, read as Pages.
      const days = await all<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date IS NOT NULL AND journal_date<=? AND deleted_at IS NULL ORDER BY journal_date DESC LIMIT 400", chosen.id, today);
      const todayPage = days.find((d) => d.journal_date === today);
      // E2EE: whether a day exists, never what it says.
      const written = !!todayPage && (access.encrypted || await writtenOn(todayPage, today));
      const dates = new Set(days.map((d) => d.journal_date!));
      let streak = 0;
      for (let d = written ? today : shift(today, -1); dates.has(d); d = shift(d, -1)) streak++;
      const trackers =
        access.encrypted || !todayPage
          ? []
          : await (async () => {
              const values = (await dayEntry(todayPage.id)).values;
              return (await journalSettings(chosen.id))
                .trackers.slice(0, 6)
                .map((t) => ({ id: t.id, name: clip(t.name, 30), kind: t.kind, value: values[t.id] ?? null }));
            })();
      journal = {
        id: chosen.id,
        name: access.encrypted ? "" : clip(chosen.title || untitled(), 40),
        ...(access.encrypted && { encrypted: true }),
        written,
        streak,
        today: todayPage ? url(todayPage.id) : url(chosen.id),
        canWrite: rank[access.role] >= 2 && !access.page.locked,
        trackers,
      };
    }
  }
  let habits = null;
  if (config.habitsId) {
    const access = await requireAccess(user, config.habitsId);
    if (access.locked || access.encrypted) habits = { id: access.page.id, ...status(access) };
    else {
      const { checks, row } = await habitDay(user, access.page, today);
      const done = checks.filter((f) => row?.cells[f.id] === true).length;
      habits = {
        id: access.page.id,
        name: clip(access.page.title || untitled(), 40),
        done,
        total: checks.length,
        items: checks.map((f) => ({ fieldId: f.id, name: clip(f.name, 30), done: row?.cells[f.id] === true })),
        canWrite: rank[row?.role || access.role] >= 2 && !access.page.locked,
        url: row ? url(access.page.id, row.id) : url(access.page.id),
      };
    }
  }
  return { title: ct("Journal", "Journal"), journal, habits };
}

// ---- 7. Time this week ----

// Records the person tracked time on recently, to start their timer again.
export async function recentTimers(user: Identity, max = 8) {
  const out: { pageId: string; rowId: string; fieldId: string; title: string; database: string }[] = [];
  const seen = new Set<string>();
  for (const e of await orm
    .select({ page_id: te.page_id, row_id: te.row_id, field_id: te.field_id })
    .from(te)
    .where(eq(te.user_id, user.id))
    .groupBy(te.page_id, te.row_id, te.field_id)
    .orderBy(desc(dsql`max(${te.start})`))
    .limit(50)) {
    if (out.length >= max || seen.has(e.row_id)) continue;
    const timer = await timerView(user, e.page_id, e.row_id, e.field_id);
    if (!timer) continue;
    seen.add(e.row_id);
    out.push({ pageId: e.page_id, rowId: e.row_id, fieldId: e.field_id, title: timer.title, database: timer.database });
  }
  return out;
}
async function timerView(user: Identity, pageId: string, rowId: string, fieldId: string) {
  const access = await pageAccess(user, pageId);
  if (!access || access.locked || access.encrypted || (await hiddenRowIds(user, access.page)).has(rowId)) return null;
  const fields = parse<Field[]>((await databaseOf(pageId))?.fields, []);
  const shown = await visibleFields(user, access.page, fields);
  if (!shown.some((f) => f.id === fieldId && f.type === "time")) return null;
  const row = await cellsOf(rowId, pageId);
  if (!row) return null;
  const title = visibleRowTitle(fields, shown, storedCells(row.cells));
  return { title, database: clip(access.page.title || untitled(), 40), url: url(pageId, rowId), canWrite: rank[access.role] >= 2 };
}
export async function runningTimer(user: Identity) {
  const [entry] = await orm
    .select({ page_id: te.page_id, row_id: te.row_id, field_id: te.field_id, start: te.start })
    .from(te)
    .where(and(eq(te.user_id, user.id), runningTimeEntries()))
    .orderBy(desc(te.start))
    .limit(1);
  if (!entry) return null;
  const view = await timerView(user, entry.page_id, entry.row_id, entry.field_id);
  // Still running, but no longer readable: the clock without a title.
  return { start: entry.start, pageId: entry.page_id, rowId: entry.row_id, fieldId: entry.field_id, title: view?.title || "", database: view?.database || "", url: view?.url || "/" };
}
// The week (Monday to Sunday) around `today` in the person's time zone.
export function weekWindow(today: string, zone: string) {
  const day = Temporal.PlainDate.from(today);
  const monday = day.subtract({ days: day.dayOfWeek - 1 });
  return {
    days: Array.from({ length: 7 }, (_, i) => monday.add({ days: i }).toString()),
    from: monday.toZonedDateTime({ timeZone: zone }).epochMilliseconds,
    until: monday.add({ days: 7 }).toZonedDateTime({ timeZone: zone }).epochMilliseconds,
  };
}
// Seconds tracked per day of the week in the person's time zone (#1044). A
// finished entry counts in full, as in the time reports and on the record –
// also time added by hand that ends later today (modules/timetracking/time-tracking.ts puts
// it on its day), which used to count only up to now ("20 h + 3 h =
// 22,6 h"). Only a running timer counts up to now. An entry over midnight
// counts for both days.
export function weekSeconds(entries: { start: number; end: number | null }[], today: string, zone: string, now: number) {
  const { days, from, until } = weekWindow(today, zone);
  const seconds = new Map(days.map((d) => [d, 0]));
  for (const e of entries) {
    let at = Math.max(e.start, from);
    const end = Math.min(e.end ?? Math.max(now, e.start), until);
    while (at < end) {
      const d = zonedDay(at, zone);
      if (!seconds.has(d)) break;
      const next = Temporal.PlainDate.from(d).add({ days: 1 }).toZonedDateTime({ timeZone: zone }).epochMilliseconds;
      const stop = Math.min(end, next);
      seconds.set(d, seconds.get(d)! + (stop - at) / 1000);
      at = stop;
    }
  }
  return { days, seconds };
}
async function timeData(ctx: Context) {
  await finishFocus(ctx.user, ctx.now);
  const { from, until } = weekWindow(ctx.today, ctx.zone);
  const entries = await orm
    .select({ start: te.start, end: te.end })
    .from(te)
    .where(and(eq(te.user_id, ctx.user.id), or(runningTimeEntries(), gt(te.end, from)), lt(te.start, until)));
  const { days, seconds } = weekSeconds(entries, ctx.today, ctx.zone, ctx.now);
  const hours = (s: number) => Math.round((s / 3600) * 100) / 100;
  const week = [...seconds.values()].reduce((a, b) => a + b, 0);
  return {
    title: ct("Zeit diese Woche", "Time this week"),
    today: hours(seconds.get(ctx.today) || 0),
    week: hours(week),
    // Exact seconds, shown as "23h" / "22h 36m" like time everywhere else.
    todaySeconds: Math.round(seconds.get(ctx.today) || 0),
    weekSeconds: Math.round(week),
    days: days.map((d) => ({ day: d, hours: hours(seconds.get(d) || 0) })),
    timer: await runningTimer(ctx.user),
    recent: await recentTimers(ctx.user, 3),
  };
}

// ---- 8. Mentions and assignments ----

const ASSIGNMENT = /hat dir eine Aufgabe/;
async function mentionsData(ctx: Context, config: WidgetConfig<"mentions">) {
  const { user } = ctx;
  const n = notificationsTable;
  const mentions = and(eq(n.user_id, user.id), eq(n.kind, "mention"));
  const rows = await orm
    .select({ id: n.id, body: n.body, page_id: n.page_id, row_id: n.row_id, thread_id: n.thread_id, read_at: n.read_at, created_at: n.created_at })
    .from(n)
    .where(config.unreadOnly ? and(mentions, isNull(n.read_at)) : mentions)
    .orderBy(desc(n.created_at), desc(n.seq))
    .limit(100);
  const unread = await orm.select({ body: n.body }).from(n).where(and(mentions, isNull(n.read_at))).limit(1000);
  const locale = contentLocale();
  const items = [];
  for (const n of rows) {
    const type = ASSIGNMENT.test(n.body || "") ? "assignment" : "mention";
    if (config.show !== "all" && `${type}s` !== config.show) continue;
    const access = await pageAccess(user, n.page_id);
    // Like the inbox: gone or hidden pages and records lead nowhere.
    if (!access || (n.row_id && (await hiddenRowIds(user, access.page)).has(n.row_id))) continue;
    const secret = access.locked || access.encrypted;
    if (n.created_at === null) throw new TypeError("Missing notification timestamp");
    items.push({
      id: n.id,
      type,
      text: secret
        ? type === "assignment"
          ? ct("Neue Aufgabe in einer geschützten Seite", "New task in a protected page")
          : ct("Erwähnung in einer geschützten Seite", "Mention in a protected page")
        : clip(localizedMessage(n.body || "", locale), 160),
      ...(secret && status(access)),
      read: !!n.read_at,
      createdAt: `${n.created_at.replace(" ", "T")}Z`,
      url: `/${pageLocationHash({ pageId: access.page.id, ...(!!n.row_id && { rowId: n.row_id }), ...(!!n.thread_id && { threadId: n.thread_id }) })}`,
    });
    if (items.length >= config.max) break;
  }
  return {
    title: config.show === "assignments" ? ct("Neue Aufgaben", "New assignments") : ct("Erwähnungen", "Mentions"),
    unread: {
      mentions: unread.filter((n) => !ASSIGNMENT.test(n.body || "")).length,
      assignments: unread.filter((n) => ASSIGNMENT.test(n.body || "")).length,
    },
    items,
  };
}

// ---- 9. Form responses ----

export async function formList(user: Identity) {
  const forms = new Set((await orm.select({ page_id: formsTable.page_id }).from(formsTable)).map((f) => f.page_id));
  return (await filterAsync(await readablePages(user, ["database"], 400), async (p) => !p.pinLocked && !p.encrypted && (forms.has(p.id) || parse<View[]>((await databaseOf(p.id))?.views, []).some((v) => v.type === "form"))))
    .slice(0, 100)
    .map(listedPage);
}
async function formsData(ctx: Context, config: WidgetConfig<"forms">) {
  const access = await requireAccess(ctx.user, config.pageId);
  const heading = headingOf(access);
  if (access.locked || access.encrypted) return { title: heading, ...status(access) };
  if (access.page.kind !== "database") throw new HttpError(400, ct("Keine Datenbank.", "Not a database."));
  const since = config.since === undefined ? ctx.now - 86_400_000 : isWidgetNumber(config.since) ? config.since : Date.parse(config.since);
  const sinceSql = new Date(since).toISOString().replace("T", " ").slice(0, 19);
  const fields = parse<Field[]>((await databaseOf(access.page.id))?.fields, []);
  const shown = await visibleFields(ctx.user, access.page, fields);
  // Raw: whole record rows, read as Rows for visibleRows().
  const rows = await visibleRows(
    ctx.user,
    access.page,
    await all<StoredRow>("SELECT * FROM rows WHERE page_id=? ORDER BY created_at DESC, number DESC LIMIT 2000", access.page.id),
  );
  const fresh = rows.filter((r) => String(r.created_at) >= sinceSql);
  return {
    title: heading,
    total: rows.length,
    new: fresh.length,
    since: new Date(since).toISOString(),
    url: url(access.page.id),
    items: rows.slice(0, config.max).map((r) => {
      const cells = storedCells(r.cells);
      return {
        id: r.id,
        title: (fields[0] && shown.includes(fields[0]) ? clip(cellText(cells[fields[0].id])) : "") || untitled(),
        createdAt: `${String(r.created_at).replace(" ", "T")}Z`,
        new: String(r.created_at) >= sinceSql,
        url: url(access.page.id, r.id),
      };
    }),
  };
}

// ---- 10. Focus / Pomodoro ----

type FocusRow = { user_id: string; started_at: number; focus_ms: number; break_ms: number; page_id: string | null; row_id: string | null; field_id: string | null; timer: number; stopped_at: number | null };
export async function focusRow(user: Identity) {
  // Raw: the whole row is read as a FocusRow.
  return await one<FocusRow>("SELECT * FROM widget_focus WHERE user_id=?", user.id) || null;
}
// A focus session whose focus time is over stops its timer at that moment,
// so the time recorded is the focus time (not when the phone asked next).
export async function finishFocus(user: Identity, now = Date.now()) {
  const focus = await focusRow(user);
  if (!focus || !focus.timer || focus.stopped_at) return;
  const end = focus.started_at + focus.focus_ms;
  if (now < end) return;
  const [running] = await orm.select({ row_id: te.row_id, start: te.start }).from(te).where(and(eq(te.user_id, user.id), runningTimeEntries())).limit(1);
  if (running && running.row_id === focus.row_id && running.start >= focus.started_at - 5000) await stopRunning(user.id, end);
  await orm.update(widgetFocusTable).set({ stopped_at: end }).where(eq(widgetFocusTable.user_id, user.id));
}
export async function focusState(user: Identity, now = Date.now()) {
  await finishFocus(user, now);
  const focus = await focusRow(user);
  const idle = { phase: "idle" as const, startedAt: null, focusEndsAt: null, breakEndsAt: null, task: null };
  if (!focus) return idle;
  const focusEnd = focus.started_at + focus.focus_ms,
    breakEnd = focusEnd + focus.break_ms;
  const stoppedEarly = focus.stopped_at !== null && focus.stopped_at < focusEnd;
  if (stoppedEarly || now >= breakEnd) return idle;
  const task = focus.page_id && focus.row_id && focus.field_id ? (await timerView(user, focus.page_id, focus.row_id, focus.field_id)) : null;
  return {
    phase: now < focusEnd ? ("focus" as const) : ("break" as const),
    startedAt: focus.started_at,
    focusEndsAt: focusEnd,
    breakEndsAt: breakEnd,
    task: task ? { title: task.title, database: task.database, url: task.url } : null,
  };
}
async function focusData(ctx: Context) {
  return { title: ct("Fokus", "Focus"), ...(await focusState(ctx.user, ctx.now)), durations: [15, 25, 45, 50, 90], breaks: [0, 5, 10, 15] };
}

// ---- 12. Long-running jobs ----

async function jobsData(ctx: Context) {
  const jobs = await personJobs(ctx.user);
  const name = (kind: string) =>
    kind === "import" ? ct("Import", "Import") : kind === "export" ? ct("Export", "Export") : kind === "archive" ? ct("Archiv", "Archive") : ct("Git-Export", "Git export");
  return {
    title: ct("Laufende Aufgaben", "Running jobs"),
    running: jobs.filter((j) => j.status === "running").length,
    items: jobs.slice(0, MAX_ITEMS).map((j) => ({ ...j, name: name(j.kind), label: clip(j.label, 60), progress: j.progress === null ? null : Math.round(j.progress * 100) })),
  };
}

// ---- 13. Admin incident ----

// Whether this device's person administers the instance – decided anew on
// every request: the groups come fresh from the session behind this device
// token (widgetUser, modules/mobile/mobile-devices.ts) – removing the right ends that
// session –, the account must be active and a local account still an admin.
export async function isInstanceAdmin(user: Identity) {
  if (user.demo || !user.groups.includes(adminGroup())) return false;
  if (!(await orm.select({ one: dsql`1` }).from(usersTable).where(and(eq(usersTable.id, user.id), eq(usersTable.disabled, 0))).limit(1)).length) return false;
  const [local] = await orm.select({ is_admin: localAccountsTable.is_admin }).from(localAccountsTable).where(eq(localAccountsTable.user_id, user.id)).limit(1);
  return !local || !!local.is_admin;
}
export const INCIDENT_ERROR_RATE = 0.05;
const INCIDENT_MIN_REQUESTS = 20;
export async function incidentState(now = Date.now()) {
  const issues: { code: "backup_failed" | "error_rate" | "worker_failing" | "disk_full" | "storage_high" | "login_failures"; text: string; value?: number }[] = [];
  const backup = await scheduledBackupStatus();
  if (backup.enabled && backup.last?.error) issues.push({ code: "backup_failed", text: ct("Backup fehlgeschlagen", "Backup failed") });
  const live = await liveNumbers(now);
  if (live.requestsHour >= INCIDENT_MIN_REQUESTS && live.errorRate > INCIDENT_ERROR_RATE)
    issues.push({ code: "error_rate", text: ct("Fehlerquote erhöht", "Error rate raised"), value: Math.round(live.errorRate * 1000) / 10 });
  const failing = (await workerStatuses(now)).filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - 86_400_000 && w.key !== "backup");
  if (failing.length) issues.push({ code: "worker_failing", text: ct("Hintergrunddienst fehlerhaft", "Background worker failing"), value: failing.length });
  const disk = diskUsage();
  if (disk && disk.total > 0 && (disk.total - disk.free) / disk.total > 0.9)
    issues.push({ code: "disk_full", text: ct("Speicherplatz über 90 %", "Disk over 90 %"), value: Math.round(((disk.total - disk.free) / disk.total) * 100) });
  for (const alert of await activeAlerts(now)) {
    if (alert.event === "storage_high") issues.push({ code: "storage_high", text: ct("Arbeitsbereich fast voll", "Workspace nearly full") });
    if (alert.event === "login_failures") issues.push({ code: "login_failures", text: ct("Viele fehlgeschlagene Anmeldungen", "Many failed sign-ins"), value: Number(alert.detail) || undefined });
  }
  const critical = issues.some((i) => i.code === "backup_failed" || i.code === "disk_full" || i.code === "error_rate");
  return { level: !issues.length ? ("ok" as const) : critical ? ("critical" as const) : ("warning" as const), issues: issues.slice(0, 6) };
}
async function incidentData(ctx: Context) {
  if (!(await isInstanceAdmin(ctx.user))) throw new HttpError(403, ct("Nur für die Administration.", "Administrators only."));
  return { title: ct("Instanz", "Instance"), ...(await incidentState(ctx.now)), url: "/#settings=admin" };
}

// ---- 14. Flashcards due ----

// "Karten fällig" (docs/specs/flashcards.md §10.2): what is left today in
// all decks of the person's workspaces (or the chosen ones) – the same
// counts as #study (modules/study/study-stats.ts) – the next deck first. A tap opens
// #study; a deck's row opens the deck.
async function studyData(ctx: Context, config: WidgetConfig<"study">) {
  const { studyDueEverywhere } = await import("@/modules/study/study-stats");
  const due = await studyDueEverywhere(ctx.user, ctx.zone, config.pageIds);
  const open = due.decks.filter((d) => d.new + d.learning + d.review > 0);
  return {
    title: ct("Karten fällig", "Cards due"),
    due: due.due,
    new: due.new,
    streak: due.streak,
    decks: open.slice(0, 5).map((d) => ({ pageId: d.pageId, title: clip(d.title || untitled(), 40), due: d.new + d.learning + d.review, new: d.new, url: url(d.pageId) })),
    more: Math.max(0, open.length - 5),
    url: "/#study",
  };
}

// ---- Data of many widgets at once ----

const builders = {
  capture: captureData,
  tasks: tasksData,
  calendar: calendarData,
  pinned: pinnedData,
  counter: counterData,
  journal: journalData,
  time: timeData,
  mentions: mentionsData,
  forms: formsData,
  focus: focusData,
  meeting: meetingData,
  jobs: jobsData,
  incident: incidentData,
  study: studyData,
  // modules/mobile/mobile-widget-kinds.ts, loaded when used (it builds on this file).
  event: async (ctx, config) => (await import("./mobile-widget-kinds")).eventData(ctx, config),
  reading: async (ctx, config) => (await import("./mobile-widget-kinds")).readingData(ctx, config),
  metric: async (ctx, config) => (await import("./mobile-widget-kinds")).metricData(ctx, config),
  deadline: async (ctx, config) => (await import("./mobile-widget-kinds")).deadlineData(ctx, config),
  inbox: async (ctx, config) => (await import("./mobile-widget-kinds")).inboxData(ctx, config),
  status: async (ctx, config) => (await import("./mobile-widget-kinds")).statusData(ctx, config),
  // #1158: modules/mobile/mobile-widget-cockpit.ts and modules/mobile/mobile-widget-day.ts.
  cockpit: async (ctx) => (await import("./mobile-widget-cockpit")).cockpitData(ctx),
  chat: async (ctx, config) => (await import("./mobile-widget-day")).chatData(ctx, config),
  call: async (ctx, config) => (await import("./mobile-widget-day")).callData(ctx, config),
  onthisday: async (ctx, config) => (await import("./mobile-widget-day")).onThisDayData(ctx, config),
  progress: async (ctx) => (await import("./mobile-widget-day")).progressData(ctx),
} satisfies { [K in WidgetKind]: (ctx: Context, config: WidgetConfig<K>) => Promise<{ title: string }> };

type WidgetResults = { [K in WidgetKind]: Awaited<ReturnType<(typeof builders)[K]>> };
type WidgetBuilders = { [K in WidgetKind]: (ctx: Context, config: WidgetConfig<K>) => Promise<WidgetResults[K]> };
const build: WidgetBuilders = builders;
const configs: { [K in WidgetKind]: z.ZodType<WidgetConfig<K>> } = widgetConfigs;

export async function widgetData<K extends WidgetKind>(ctx: Context, kind: K, config: Parameters<(typeof configs)[K]["parse"]>[0], limit = kind === "tasks" || kind === "pinned" ? LIST_WIDGET_BYTES : MAX_WIDGET_BYTES) {
  const parsed = configs[kind].parse(config ?? {});
  return capped(await build[kind](ctx, parsed), limit);
}

// Each widget answers on its own: one that fails (a page gone, no access)
// does not take the others with it. Every answer carries the colours of the
// workspace its content belongs to (modules/mobile/mobile-widget-theme.ts).
// `host`: the request's host, for the instance branding's accent (a
// domain profile's own, modules/publishing/branding.ts).
export async function widgetsData(user: Identity, input: Parameters<typeof dataRequestSchema.parse>[0], now = Date.now(), host: string | null = null) {
  const request = dataRequestSchema.parse(input);
  const ctx = widgetContext(user, request.today, request.zone, now);
  const locale = contentLocale();
  const themeFor = await widgetThemes(user, host);
  return {
    at: now,
    today: ctx.today,
    zone: ctx.zone,
    widgets: await mapAsync(request.widgets, async (w) => {
      const theme = await themeFor(w.config);
      try {
        return { id: w.id ?? null, kind: w.kind, ok: true as const, data: await widgetData(ctx, w.kind, w.config), theme };
      } catch (error) {
        const status = error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : serverError(error);
        if (status === 500) console.error("Widget", w.kind, error);
        return {
          id: w.id ?? null,
          kind: w.kind,
          ok: false as const,
          theme,
          status,
          error:
            error instanceof HttpError && status !== 500
              ? localizedMessage(error.message, locale)
              : error instanceof z.ZodError
                ? ct("Ungültige Einstellung.", "Invalid setting.")
                : ct("Fehler", "Error"),
        };
      }
    }),
  };
}

// ---- Option lists for configuring a widget ----

export async function widgetOptions(user: Identity, kind: WidgetKind, query: { pageId?: string | null } = {}) {
  const pageId = query.pageId ? uuid.parse(query.pageId) : null;
  // Views and properties of one database, for the second step of a picker.
  const databaseDetail = async () => {
    if (!pageId) return null;
    const access = await requireAccess(user, pageId);
    if (access.locked || access.encrypted) return { id: pageId, ...status(access) };
    if (access.page.kind !== "database") return { id: pageId, kind: access.page.kind, name: clip(access.page.title || untitled()) };
    const raw = await databaseOf(pageId);
    const fields = await visibleFields(user, access.page, parse<Field[]>(raw?.fields, []));
    return {
      id: pageId,
      kind: "database",
      name: clip(access.page.title || untitled()),
      views: parse<View[]>(raw?.views, []).filter((v) => v.type !== "form").map((v) => ({ id: v.id, name: clip(v.name, 40), type: v.type })),
      properties: fields.map((f) => ({
        id: f.id,
        name: clip(f.name, 40),
        type: f.type,
        ...(["select", "multiselect"].includes(f.type) ? { values: (f.options || []).slice(0, 50) } : f.type === "checkbox" ? { values: ["true", "false"] } : {}),
      })),
    };
  };
  const t = (de: string, en: string) => ct(de, en);
  switch (kind) {
    case "capture":
      // share: the instance takes "capture.share" (apps fall back to the web share target).
      return { kind, targets: await captureTargetList(user), voice: transcriptionEnabled(), share: true };
    case "tasks":
      return {
        kind,
        sources: [
          { id: "mine", name: t("Meine Aufgaben", "My tasks") },
          { id: "view", name: t("Ansicht einer Datenbank", "Database view") },
          { id: "page", name: t("Aufgaben einer Seite", "Tasks of a page") },
        ],
        filters: [
          { id: "today", name: t("Heute fällig", "Due today") },
          { id: "overdue", name: t("Überfällig", "Overdue") },
          { id: "open", name: t("Alle offenen", "All open") },
        ],
        max: MAX_ITEMS,
        databases: (await readablePages(user, ["database"])).filter((p) => !p.pinLocked && !p.encrypted).map(listedPage),
        pages: await (async () => {
          const ids = new Set(
            (
              await orm
                .selectDistinct({ page_id: docTasksTable.page_id })
                .from(docTasksTable)
                .where(
                  and(
                    eq(docTasksTable.checked, 0),
                    inArray(docTasksTable.workspace_id, orm.select({ id: membersTable.workspace_id }).from(membersTable).where(eq(membersTable.user_id, user.id))),
                  ),
                )
                .limit(2000)
            ).map((r) => r.page_id),
          );
          return (await readablePages(user, ["document", "database", "journal"], 2000))
            .filter((p) => ids.has(p.id) && !p.pinLocked && !p.encrypted)
            .slice(0, 100)
            .map(listedPage);
        })(),
        database: await databaseDetail(),
      };
    case "calendar":
    case "meeting":
      return {
        kind,
        calendars: await calendarSourceList(user),
        ...(kind === "calendar"
          ? {
              ranges: [
                { id: "today", name: t("Heute", "Today") },
                { id: "3days", name: t("Nächste 3 Tage", "Next 3 days") },
                { id: "week", name: t("Diese Woche", "This week") },
              ],
            }
          : { journals: (await writableJournals(user)).map(listedPage) }),
      };
    case "pinned":
      return {
        kind,
        modes: [
          { id: "favorites", name: t("Favoriten", "Favorites") },
          { id: "page", name: t("Seite oder Ansicht", "Page or view") },
          { id: "recent", name: t("Zuletzt geöffnet", "Recently opened") },
        ],
        // Rows (config `max`) and shown properties of a view (`properties`).
        max: MAX_ITEMS,
        maxProperties: 3,
        pages: (await readablePages(user, ["document", "database", "journal", "whiteboard", "dashboard", "notebook"])).filter((p) => !p.journal_date).map(listedPage),
        database: await databaseDetail(),
      };
    case "counter":
      return {
        kind,
        aggregates: [
          { id: "count", name: t("Anzahl", "Count") },
          { id: "sum", name: t("Summe", "Sum") },
          { id: "average", name: t("Durchschnitt", "Average") },
        ],
        databases: (await readablePages(user, ["database"])).filter((p) => !p.pinLocked && !p.encrypted).map(listedPage),
        database: await databaseDetail(),
      };
    case "journal":
      return { kind, journals: (await readablePages(user, ["journal"], 100)).map(listedPage), habits: await habitDatabases(user) };
    case "time":
      return { kind, recent: await recentTimers(user) };
    case "mentions":
      return {
        kind,
        show: [
          { id: "all", name: t("Erwähnungen und Aufgaben", "Mentions and assignments") },
          { id: "mentions", name: t("Nur Erwähnungen", "Mentions only") },
          { id: "assignments", name: t("Nur neue Aufgaben", "New assignments only") },
        ],
        max: MAX_ITEMS,
      };
    case "forms":
      return { kind, forms: await formList(user) };
    case "focus":
      return { kind, durations: [15, 25, 45, 50, 90], breaks: [0, 5, 10, 15], recent: await recentTimers(user) };
    case "jobs":
      return { kind };
    case "incident":
      return { kind, available: await isInstanceAdmin(user) };
    case "study": {
      const { studyDueEverywhere } = await import("@/modules/study/study-stats");
      return { kind, decks: (await studyDueEverywhere(user)).decks.slice(0, 100).map((d) => ({ id: d.pageId, name: clip(d.title || untitled()), icon: d.icon })) };
    }
    case "event":
    case "reading":
    case "metric":
    case "deadline":
    case "inbox":
    case "status":
      return await (await import("./mobile-widget-kinds")).kindOptions(user, kind, pageId);
    case "cockpit":
      // false: not an administrator (the widget shows the refused state).
      return { kind, available: await isInstanceAdmin(user) };
    case "chat":
    case "call":
    case "onthisday":
    case "progress":
      return await (await import("./mobile-widget-day")).dayOptions(user, kind);
  }
}
