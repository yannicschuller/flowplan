// Data and actions of the start page's widgets (modules/home/ui), for the
// signed-in person and one workspace:
//
//   POST /api/home/data      { workspaceId, today, zone, widgets: [{ id, kind, config }] }
//   POST /api/home/action    task.complete, habit.check, focus.*, timer.start, timer.stop, journal.note
//   GET  /api/home/options   calendars, habit databases, a database's views and properties,
//                            records to track time on (kind=time&q=…, #966)
//
// The data comes from the builders of the mobile widgets (modules/mobile/mobile-widgets.ts)
// – the same permissions, nothing of pages behind a journal PIN that was not
// entered, only a status for end-to-end encrypted spaces –, limited to the
// workspace the start page belongs to. Actions go through the mobile widget
// actions and so through the web app's commands.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { Fragment } from "@tiptap/pm/model";
import { Temporal } from "@js-temporal/polyfill";
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import { all, audit, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pageEditsTable } from "@/modules/platform/db-schema/page-edits";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { rowStatusLogTable } from "@/modules/platform/db-schema/row-status-log";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { cellText } from "@/modules/shared/cell-text";
import { ct } from "@/modules/platform/content-locale";
import { taskKey } from "@/modules/tasks/doc-tasks";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule } from "@/modules/database-model/database-settings-schema";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { myActivity as myActivityData } from "./my-activity";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { pagePreview } from "@/modules/documents/page-preview";
import { pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { deviceCalendarColors } from "@/modules/record-access/device-calendar-records";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { htmlText } from "@/modules/search/search-index";
import { dueMinutes, sortTasks, type OrderedTask } from "@/modules/database-model/task-order";
import { myTaskLists } from "@/modules/tasks/task-badges";
import { widgetTaskFilters } from "@/modules/tasks/home-task-filters";
import {
  calendarSourceList,
  colorOf,
  habitDatabases,
  sourceEvents,
  pageAccess,
  spaceInfo,
  url as recordUrl,
  widgetContext,
  widgetData,
  widgetOptions,
  writerOf,
  type Context,
} from "@/modules/mobile/mobile-widgets";
import { widgetAction } from "@/modules/mobile/mobile-widget-actions";
import { searchTimeTargets, timeSuggestions } from "./time-targets";
import { MAX_HOME_WIDGETS, serverWidgetKinds, widgetConfigs, type ServerWidgetKind, type WidgetConfig } from "@/modules/shared/home-layout-schema";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync, findAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { fitMonth, monthDays, monthOfDay } from "./home-month";

// Bytes per widget answer (the phone's widgets get 2 KB).
export const HOME_WIDGET_BYTES = 12_000;
const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<string, number>;
const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const untitled = () => ct("Ohne Titel", "Untitled");

// Per person and minute: one start page asks once per load and after changes.
function limit(user: Pick<Identity, "id">, what: "data" | "action" | "options") {
  const max = what === "data" ? 120 : 60;
  if (!allow(`home-${what}:${user.id}`, max, 60_000))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
}

// Pages of this workspace only: a layout shared across workspaces may name
// pages of another one, which then simply do not show here.
type Scope = {
  user: Identity;
  workspaceId: string;
  inside: (pageId: string | null | undefined) => Promise<boolean>;
  need: (pageId: string | null | undefined) => Promise<string>;
  // My tasks' lists, read once per request for the same range and filters
  // (two task widgets, a task widget and the week's numbers …). Different
  // ranges stay separate reads: each list is cut at 500 records.
  taskLists: (range: Parameters<typeof myTaskLists>[2], today: string, zone: string) => ReturnType<typeof myTaskLists>;
};
function scopeOf(user: Identity, workspaceId: string): Scope {
  const cache = new Map<string, string | null>();
  const inside = async (pageId: string | null | undefined) => {
    if (!pageId) return false;
    if (!cache.has(pageId)) {
      const [page] = await orm
        .select({ workspace_id: pagesTable.workspace_id })
        .from(pagesTable)
        .where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at)))
        .limit(1);
      cache.set(pageId, page?.workspace_id ?? null);
    }
    return cache.get(pageId) === workspaceId;
  };
  const need = async (pageId: string | null | undefined) => {
    if (!(await inside(pageId))) throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
    return pageId!;
  };
  const lists = new Map<string, ReturnType<typeof myTaskLists>>();
  const taskLists = (range: Parameters<typeof myTaskLists>[2], today: string, zone: string) => {
    const key = JSON.stringify([range, today, zone]);
    let found = lists.get(key);
    if (!found) lists.set(key, (found = myTaskLists(user, workspaceId, range, today, zone)));
    return found;
  };
  return { user, workspaceId, inside, need, taskLists };
}
// Whether the person can tick off tasks in a page.
function editableIn(user: Identity) {
  const cache = new Map<string, boolean>();
  return async (pageId: string) => {
    if (!cache.has(pageId)) {
      const access = await pageAccess(user, pageId);
      cache.set(pageId, !!access && rank[access.role] >= 2 && !access.page.locked && !access.locked && !access.encrypted);
    }
    return cache.get(pageId)!;
  };
}

// ---- Builders ----

// Records of end-to-end encrypted spaces stay out of the lists that show
// titles: the server cannot show them.
async function shownRecords<R extends { spaceId: string }>(records: R[]) {
  const encrypted = new Map<string, boolean>();
  return await filterAsync(records, async (r) => {
    if (!encrypted.has(r.spaceId)) encrypted.set(r.spaceId, !!(await spaceInfo(r.spaceId))?.encrypted);
    return !encrypted.get(r.spaceId);
  });
}

const tasks = async (ctx: Context, scope: Scope, config: WidgetConfig<"tasks">) => {
  const { today } = ctx;
  const keep = (due: string | null) =>
    config.filter === "open" ? true : config.filter === "today" ? due === today : config.filter === "overdue" ? !!due && due < today : !!due && due <= today;
  if (config.source === "view") {
    if (!config.pageId) return { unconfigured: true, items: [], total: 0 };
    await scope.need(config.pageId);
    // The phone's filters know "today", "overdue" and "open"; "due" is both.
    const data = await widgetData(ctx, "tasks", { source: "view", pageId: config.pageId, viewId: config.viewId, filter: config.filter === "due" ? "open" : config.filter, max: 10, details: false }, HOME_WIDGET_BYTES);
    const items = (data.items || []).filter((t) => keep(t.due));
    return { ...data, items: items.slice(0, config.max), total: config.filter === "due" ? items.length : data.total };
  }
  // What My tasks lists (#1019): the tasks from documents and the open
  // records of task databases given to the person, from the same lists –
  // with the widget's own filters of My tasks (#1029). The browser shows
  // this until the widget's list (modules/tasks/ui/my-tasks.tsx) has loaded.
  const canEdit = editableIn(ctx.user);
  const lists = await scope.taskLists(widgetTaskFilters(config), today, ctx.zone);
  const readable = await shownRecords(lists.records);
  type Entry = OrderedTask & ({ doc: (typeof lists.tasks)[number] } | { record: (typeof lists.records)[number] });
  const entries: Entry[] = [
    ...lists.tasks.map((t) => ({ due: t.due, page: t.title, pageId: t.pageId, rowId: t.rowId, index: t.index, doc: t })),
    // #1028: a record with a time on its day goes by that time (modules/database-model/task-order.ts).
    ...readable.map((r) => ({ due: r.due, time: r.due ? dueMinutes(r.dueAt, ctx.zone, r.due) : null, priority: r.priority, page: r.database, pageId: r.pageId, rowId: r.rowId, record: r })),
  ];
  const sorted = sortTasks(entries, today);
  return {
    title: ct("Meine Aufgaben", "My tasks"),
    total: sorted.length,
    items: await mapAsync(sorted.slice(0, config.max), async (entry) => {
      if ("record" in entry) {
        const r = entry.record;
        return {
          source: "row",
          pageId: r.pageId,
          rowId: r.rowId,
          text: clip(r.title || untitled(), 200),
          due: r.due,
          done: !!r.done,
          page: clip(r.database || untitled(), 80),
          icon: r.icon,
          canEdit: r.doneEditable,
        };
      }
      const t = entry.doc;
      return {
        source: "doc",
        pageId: t.pageId,
        rowId: t.rowId,
        index: t.index,
        key: taskKey(t.text),
        text: clip(t.text, 200),
        due: t.due,
        done: !!t.checked,
        page: clip(t.title || untitled(), 80),
        icon: t.icon,
        canEdit: await canEdit(t.pageId),
      };
    }),
  };
};

const calendar = async (context: Context, scope: Scope, config: WidgetConfig<"calendar">) => {
  const sources = (await filterAsync(config.sources.length ? config.sources : await calendarSourceList(context.user, 60), (s) => scope.inside(s.pageId)))
    .slice(0, 10)
    .map((s) => ({ pageId: s.pageId, ...(!!s.viewId && { viewId: s.viewId }) }));
  // Entries of a device calendar in its colour (#1737).
  const ctx: Context = { ...context, colors: await deviceCalendarColors(sources.map((s) => s.pageId)) };
  if (config.display === "month") return await calendarMonth(ctx, scope, config, sources);
  const length = config.range === "today" ? 1 : config.range === "3days" ? 3 : 7;
  const last = Temporal.PlainDate.from(ctx.today).add({ days: length - 1 }).toString();
  // No calendar here: an empty source list would mean "all workspaces".
  const data = sources.length
    ? (await widgetData(ctx, "calendar", { sources, range: config.range, tasks: false, max: 10, ...(config.after !== undefined && { after: config.after }) }, HOME_WIDGET_BYTES))
    : { from: ctx.today, to: last, items: [], total: 0 };
  type CalendarItem = (typeof data.items)[number];
  type TaskItem = Omit<CalendarItem, "url"> & { type: "task"; pageId: string; rowId: string | null; url?: never };
  const items: (CalendarItem | TaskItem)[] = [...(data.items || [])];
  // My tasks of these days, as My tasks lists them (#1019): the tasks from
  // documents and the records of task databases given to the person.
  if (config.tasks) {
    const lists = await scope.taskLists("dated", ctx.today, ctx.zone);
    const inside = (due: string | null): due is string => !!due && due >= ctx.today && due <= last;
    for (const t of lists.tasks)
      if (inside(t.due))
        items.push({ type: "task", title: clip(t.text, 120), day: t.due, start: t.due, end: t.due, timed: false, calendar: clip(t.title || untitled(), 40), pageId: t.pageId, rowId: t.rowId });
    // A record a chosen calendar already shows on that day stays an event
    // (the default task database has a calendar view).
    const shown = new Set(items.map((i) => `${i.url}:${i.day}`));
    for (const r of await shownRecords(lists.records))
      if (inside(r.due) && !shown.has(`${recordUrl(r.pageId, r.rowId)}:${r.due}`))
        items.push({ type: "task", title: clip(r.title || untitled(), 120), day: r.due, start: r.due, end: r.due, timed: false, calendar: clip(r.database || untitled(), 40), pageId: r.pageId, rowId: r.rowId });
  }
  items.sort((a, b) => String(a.day).localeCompare(String(b.day)) || Number(b.type === "event") - Number(a.type === "event") || String(a.start).localeCompare(String(b.start)));
  return { from: ctx.today, to: last, calendars: sources.length, sourcePages: sources.map((s) => s.pageId), total: items.length, items: items.slice(0, config.max) };
};

// The "Month" display (#1495): the entries of one month – the month of
// today, or the one the widget pages to –, from the same sources, with the
// same permissions and the same tasks as the list. Every day's number of
// entries (the grid's marks), and the entries themselves while they fit;
// a day left out is asked for on its own (display "list", range "today").
export const MONTH_BYTES = 40_000;
export const MONTH_ITEMS = 400;
async function calendarMonth(ctx: Context, scope: Scope, config: WidgetConfig<"calendar">, sources: { pageId: string; viewId?: string }[]) {
  const month = config.month ?? monthOfDay(ctx.today);
  const days = monthDays(month);
  const first = days[0],
    last = days[days.length - 1];
  const events = await flatMapAsync(sources, async (s) => await sourceEvents(ctx.user, s, days, ctx.zone));
  const seen = new Set<string>();
  type MonthItem = { type: "event" | "task"; title: string; day: string; start: string; end: string; timed: boolean; calendar: string; color?: string; url?: string; pageId?: string; rowId?: string | null };
  const items: MonthItem[] = events
    .filter((e) => {
      const key = `${e.rowId}:${e.day}:${e.start}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((e) => ({ type: "event" as const, title: e.title, day: e.day, start: e.start, end: e.end, timed: e.timed, calendar: e.calendar, url: e.url, ...colorOf(ctx, e.pageId) }));
  if (config.tasks) {
    const lists = await scope.taskLists("dated", ctx.today, ctx.zone);
    const inside = (due: string | null): due is string => !!due && due >= first && due <= last;
    for (const t of lists.tasks)
      if (inside(t.due))
        items.push({ type: "task", title: clip(t.text, 120), day: t.due, start: t.due, end: t.due, timed: false, calendar: clip(t.title || untitled(), 40), pageId: t.pageId, rowId: t.rowId });
    const shown = new Set(items.map((i) => `${i.url}:${i.day}`));
    for (const r of await shownRecords(lists.records))
      if (inside(r.due) && !shown.has(`${recordUrl(r.pageId, r.rowId)}:${r.due}`))
        items.push({ type: "task", title: clip(r.title || untitled(), 120), day: r.due, start: r.due, end: r.due, timed: false, calendar: clip(r.database || untitled(), 40), pageId: r.pageId, rowId: r.rowId });
  }
  items.sort(
    (a, b) =>
      String(a.day).localeCompare(String(b.day)) ||
      Number(b.type === "event") - Number(a.type === "event") ||
      Number(a.timed) - Number(b.timed) ||
      String(a.start).localeCompare(String(b.start)) ||
      String(a.title).localeCompare(String(b.title)),
  );
  return { display: "month", month, from: first, to: last, calendars: sources.length, ...fitMonth(items, MONTH_BYTES, MONTH_ITEMS) };
}

// The person's journal in this workspace: their own first.
async function defaultJournal(user: Identity, workspaceId: string) {
  // Raw: read as a Page.
  return (await findAsync(await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='journal' AND deleted_at IS NULL ORDER BY (created_by=?) DESC, position", workspaceId, user.id), async (p) => await pageRole(user, p)))?.id;
}
const journal = async (ctx: Context, scope: Scope, config: WidgetConfig<"journal">) => {
  const journalId = config.journalId ?? await defaultJournal(ctx.user, scope.workspaceId);
  if (!journalId) return { journal: null };
  await scope.need(journalId);
  const data = await widgetData(ctx, "journal", { journalId }, HOME_WIDGET_BYTES);
  const entry = data.journal;
  let excerpt = "";
  if (entry && !entry.locked && !("encrypted" in entry && entry.encrypted)) {
    // Raw: read as a Page.
    const today = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journalId, ctx.today);
    if (today && await pageRole(ctx.user, today)) {
      const [doc] = await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, today.id)).limit(1);
      excerpt = clip(htmlText(doc?.html || ""), 280);
    }
  }
  return { journal: entry ? { ...entry, excerpt } : null };
};

const database = async (ctx: Context, scope: Scope, config: WidgetConfig<"database">) => {
  if (!config.pageId) return { unconfigured: true, items: [], total: 0 };
  await scope.need(config.pageId);
  return await widgetData(ctx, "pinned", { mode: "page", pageId: config.pageId, viewId: config.viewId, properties: config.properties, max: config.max }, HOME_WIDGET_BYTES);
};

const pinned = async (ctx: Context, scope: Scope, config: WidgetConfig<"pinned">) => {
  if (!config.pageId) return { unconfigured: true };
  await scope.need(config.pageId);
  const access = await pageAccess(ctx.user, config.pageId);
  if (!access) throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  const base = { id: access.page.id, kind: access.page.kind };
  // Behind a PIN or end-to-end encrypted: no content, the title comes from
  // the sidebar (decrypted in the browser).
  if (access.locked || access.encrypted) return { ...base, ...(access.encrypted ? { encrypted: true } : { locked: true }) };
  const children = config.preview ? (await widgetData(ctx, "pinned", { mode: "page", pageId: access.page.id, max: 5 }, HOME_WIDGET_BYTES)) : null;
  const preview = config.preview && access.page.kind === "document" ? (await pagePreview(ctx.user, access.page.id)) : null;
  return {
    ...base,
    title: clip(access.page.title || untitled(), 120),
    icon: access.page.icon,
    cover: access.page.cover,
    updatedAt: access.page.updated_at,
    excerpt: preview?.excerpt || "",
    ...(!!children && { total: children.total, items: children.items, properties: children.properties }),
  };
};

const focus = async (ctx: Context, scope: Scope) => {
  const state = await widgetData(ctx, "focus", {}, HOME_WIDGET_BYTES);
  const time = await widgetData(ctx, "time", {}, HOME_WIDGET_BYTES);
  const timer = time.timer;
  // "Worauf buchen?" (#966): what is scheduled now, next today, tracked
  // recently – records of this workspace the person may track on.
  const suggestions = await timeSuggestions(scope.user, scope.workspaceId, { today: ctx.today, zone: ctx.zone, now: ctx.now, running: timer });
  return { ...state, timer, today: time.today, week: time.week, todaySeconds: time.todaySeconds, weekSeconds: time.weekSeconds, recent: time.recent, suggestions };
};

const habits = async (ctx: Context, scope: Scope, config: WidgetConfig<"habits">) => {
  const pageId = config.pageId ?? (await findAsync(await habitDatabases(ctx.user), (d) => scope.inside(d.id)))?.id;
  if (!pageId) return { habits: null };
  await scope.need(pageId);
  // The journal part is not needed; any readable journal keeps it cheap.
  return { habits: (await widgetData(ctx, "journal", { habitsId: pageId }, HOME_WIDGET_BYTES)).habits };
};

const counter = async (ctx: Context, scope: Scope, config: WidgetConfig<"counter">) => {
  if (!config.pageId) return { unconfigured: true };
  await scope.need(config.pageId);
  return await widgetData(ctx, "counter", { ...config, pageId: config.pageId }, HOME_WIDGET_BYTES);
};

// Who changed what lately: page edits (modules/documents/page-activity.ts) and records,
// only where the person may read, never behind a PIN or encrypted.
const activity = async (ctx: Context, scope: Scope, config: WidgetConfig<"activity">) => {
  const { user, workspaceId } = scope;
  const hidden = await lockedPageIds(user, workspaceId);
  const readable = new Map<string, Page | null>();
  const page = async (id: string) => {
    if (!readable.has(id)) {
      // Raw: read as a Page.
      const p = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND COALESCE(synced,0)=0", id);
      readable.set(id, p && !hidden.has(p.id) && await pageRole(user, p) ? p : null);
    }
    return readable.get(id);
  };
  const names = new Map<string, string>();
  const nameOf = async (id: string | null) => {
    if (!id) return "";
    if (!names.has(id)) names.set(id, (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, id)).limit(1))[0]?.name || "");
    return names.get(id)!;
  };
  const items: { type: "page" | "record"; pageId: string; rowId?: string; title: string; page?: string; icon: string; by: string; mine: boolean; at: number }[] = [];
  for (const e of await orm
    .select({ page_id: pageEditsTable.page_id, user_id: pageEditsTable.user_id, at: pageEditsTable.at })
    .from(pageEditsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, pageEditsTable.page_id))
    .where(eq(pagesTable.workspace_id, workspaceId))
    .orderBy(desc(pageEditsTable.at))
    .limit(200)) {
    const p = await page(e.page_id);
    if (!p) continue;
    items.push({ type: "page", pageId: p.id, title: clip(p.title || untitled(), 80), icon: shownPageIcon(p.icon, p.kind), by: await nameOf(e.user_id), mine: e.user_id === user.id, at: e.at });
    if (items.length >= config.max * 2) break;
  }
  if (config.records) {
    const fieldsOf = new Map<string, { fields: Field[]; shown: Field[]; hidden: Set<string> }>();
    const r = rowsTable;
    const candidates = await orm
      .select({ id: r.id, page_id: r.page_id, cells: r.cells, updated_at: r.updated_at, updated_by: r.updated_by })
      .from(r)
      .innerJoin(pagesTable, eq(pagesTable.id, r.page_id))
      .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at)))
      .orderBy(desc(r.updated_at))
      .limit(200);
    let records = 0;
    for (const r of candidates) {
      const p = await page(r.page_id!);
      if (!p || p.kind !== "database") continue;
      if (!fieldsOf.has(p.id)) {
        const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, p.id)).limit(1);
        const fields: Field[] = JSON.parse(db?.fields || "[]");
        fieldsOf.set(p.id, { fields, shown: await visibleFields(user, p, fields), hidden: await hiddenRowIds(user, p) });
      }
      const { fields, shown, hidden: privateRows } = fieldsOf.get(p.id)!;
      // Private records of others stay hidden.
      if (privateRows.has(r.id)) continue;
      const first = fields[0];
      let cells: Row["cells"] = {};
      try {
        cells = JSON.parse(r.cells);
      } catch {}
      const title = (first && shown.includes(first) ? clip(cellText(cells[first.id]), 80) : "") || untitled();
      const at = Date.parse(`${r.updated_at!.replace(" ", "T")}Z`);
      items.push({ type: "record", pageId: p.id, rowId: r.id, title, page: clip(p.title || untitled(), 60), icon: p.icon, by: await nameOf(r.updated_by), mine: r.updated_by === user.id, at: Number.isFinite(at) ? at : 0 });
      if (++records >= config.max) break;
    }
  }
  items.sort((a, b) => b.at - a.at);
  return { items: items.slice(0, config.max) };
};

// This week in numbers (Monday to today, in the person's time zone).
const stats = async (ctx: Context, scope: Scope) => {
  const { user, workspaceId } = scope;
  const today = Temporal.PlainDate.from(ctx.today);
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  const from = monday.toZonedDateTime({ timeZone: ctx.zone }).epochMilliseconds;
  const hidden = await lockedPageIds(user, workspaceId);
  const readable = new Map<string, boolean>();
  const canRead = async (id: string) => {
    if (!readable.has(id)) {
      // Raw: read as a Page.
      const p = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", id);
      readable.set(id, !!p && !hidden.has(id) && !!(await pageRole(user, p)));
    }
    return readable.get(id)!;
  };
  const edits = await filterAsync(await orm
    .select({ page_id: pageEditsTable.page_id, user_id: pageEditsTable.user_id })
    .from(pageEditsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, pageEditsTable.page_id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), gte(pageEditsTable.at, from)))
    .limit(5000), async (e) => await canRead(e.page_id));
  // Records that became done this week (modules/workflows/automations.ts writes the log):
  // only records the person may see, and only in databases whose done
  // property they may read (as modules/journal/journal-completed.ts).
  const hiddenRows = new Map<string, Set<string> | null>();
  const countable = async (pageId: string, rowId: string) => {
    if (!(await canRead(pageId))) return false;
    if (!hiddenRows.has(pageId)) {
      // Raw: read as a Page.
      const p = (await one<Page & { fields: string | null }>("SELECT p.*,d.fields FROM pages p LEFT JOIN databases d ON d.page_id=p.id WHERE p.id=?", pageId))!;
      const fields: Field[] = JSON.parse(p.fields || "[]");
      const rule = doneRule(fields, await databaseSettings(pageId));
      const statusHidden = !rule || (await hiddenFieldsFor(user, p, fields)).has(rule.field.id);
      hiddenRows.set(pageId, statusHidden ? null : await hiddenRowIds(user, p));
    }
    const hiddenHere = hiddenRows.get(pageId);
    return !!hiddenHere && !hiddenHere.has(rowId);
  };
  const l = rowStatusLogTable;
  const done = await filterAsync(await orm
    .select({ page_id: l.page_id, row_id: l.row_id })
    .from(l)
    .innerJoin(pagesTable, eq(pagesTable.id, l.page_id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), eq(l.done, 1), gte(l.at, from)))
    .limit(5000), async (row) => await countable(row.page_id, row.row_id));
  // Open and overdue as My tasks counts them (#1019): tasks from documents
  // and the records of task databases given to the person.
  const lists = await scope.taskLists("any", ctx.today, ctx.zone);
  const open = [...lists.tasks, ...lists.records];
  // The same sum as the focus widget and the mobile widget (#1044).
  const time = await widgetData(ctx, "time", {}, HOME_WIDGET_BYTES);
  return {
    from: monday.toString(),
    pagesEdited: new Set(edits.map((e) => e.page_id)).size,
    pagesEditedByMe: new Set(edits.filter((e) => e.user_id === user.id).map((e) => e.page_id)).size,
    recordsDone: new Set(done.map((d) => d.row_id)).size,
    openTasks: open.length,
    overdueTasks: open.filter((t) => t.due && t.due < ctx.today).length,
    hours: time.week ?? 0,
    seconds: time.weekSeconds ?? 0,
  };
};

const instance = async (ctx: Context) => await widgetData(ctx, "incident", {}, HOME_WIDGET_BYTES);

// The person's own pages created and edited (modules/home/my-activity.ts): only
// their numbers, never anyone else's.
const myActivity = async (ctx: Context, scope: Scope, config: WidgetConfig<"myActivity">) => await myActivityData(scope.user, scope.workspaceId, ctx.today, ctx.zone, config.period);

// "Fällige Karten": what is left today per deck (modules/study/study-stats.ts, the
// same counts as #study), the person's own; at most 8 decks.
const study = async (ctx: Context, scope: Scope, config: WidgetConfig<"study">) => {
  const { studyDue } = await import("@/modules/study/study-stats");
  const due = await studyDue(scope.user, { workspaceId: scope.workspaceId, zone: ctx.zone, ...(!!config.pageIds.length && { pageIds: config.pageIds }) });
  const decks = due.decks.filter((d) => d.total > 0);
  return {
    due: decks.reduce((sum, d) => sum + d.new + d.learning + d.review, 0),
    decks: decks.slice(0, 8).map((d) => ({ pageId: d.pageId, title: clip(d.title, 80), icon: d.icon, new: d.new, learning: d.learning, review: d.review })),
    more: Math.max(0, decks.length - 8),
    streak: due.streak,
  };
};

const builders = { tasks, calendar, journal, database, pinned, focus, habits, counter, activity, stats, instance, myActivity, study };
type BuilderResults = { [K in ServerWidgetKind]: ReturnType<(typeof builders)[K]> };
type WidgetBuilders = { [K in ServerWidgetKind]: (ctx: Context, scope: Scope, config: WidgetConfig<K>) => BuilderResults[K] };
const build: WidgetBuilders = builders;
const configs: { [K in ServerWidgetKind]: z.ZodType<WidgetConfig<K>> } = widgetConfigs;

export const homeDataSchema = z.object({
  workspaceId: uuid,
  // The browser's day and time zone: "today" is the person's day.
  today: day.optional(),
  zone: z.string().max(100).optional(),
  widgets: z
    .array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/i), kind: z.enum(serverWidgetKinds), config: z.record(z.string(), z.unknown()).default({}) }))
    .max(MAX_HOME_WIDGETS),
});

// Each widget answers on its own: one that fails does not take the others.
export async function homeData(user: Identity, input: Parameters<typeof homeDataSchema.parse>[0], now = Date.now()) {
  const request = homeDataSchema.parse(input);
  await requireMember(user, request.workspaceId);
  limit(user, "data");
  const ctx = widgetContext(user, request.today, request.zone, now);
  const scope = scopeOf(user, request.workspaceId);
  const dataFor = <K extends ServerWidgetKind>(kind: K, config: (typeof request.widgets)[number]["config"]) =>
    build[kind](ctx, scope, configs[kind].parse(config));
  return {
    at: now,
    today: ctx.today,
    widgets: await mapAsync(request.widgets, async (w) => {
      try {
        return { id: w.id, kind: w.kind, ok: true as const, data: await dataFor(w.kind, w.config) };
      } catch (error) {
        const status = error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : serverError(error);
        if (status === 500) console.error("Home widget", w.kind, error);
        return {
          id: w.id,
          kind: w.kind,
          ok: false as const,
          status,
          error: status !== 500 && error instanceof HttpError ? error.message : error instanceof z.ZodError ? ct("Ungültige Einstellung.", "Invalid setting.") : ct("Fehler", "Error"),
        };
      }
    }),
  };
}

// ---- Actions ----

const homeActions = ["task.complete", "habit.check", "focus.start", "focus.stop", "timer.start", "timer.stop", "journal.note"] as const;
const journalNote = z.object({ action: z.literal("journal.note"), journalId: uuid, today: day, text: z.string().trim().min(1).max(4000) });

// A few lines at the end of today's journal entry, as if typed there.
async function writeJournal(user: Identity, input: z.infer<typeof journalNote>) {
  const writer = writerOf(user);
  const access = await pageAccess(user, input.journalId);
  if (!access || access.page.kind !== "journal") throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  if (access.encrypted) throw new HttpError(409, ct("Für verschlüsselte Seiten nicht verfügbar.", "Not available for encrypted pages."));
  if (access.locked) throw new HttpError(423, ct("Dieses Journal ist gesperrt.", "This journal is locked."));
  const rolled = await registeredCommandRunner()(writer, { action: "journal.roll", pageId: input.journalId, date: input.today, write: true });
  const { dayId } = z.object({ dayId: z.string() }).parse(rolled);
  const dayPage = await requirePage(writer, dayId, true);
  await requireUnlocked(writer, dayPage);
  if (dayPage.locked) throw new HttpError(409, ct("Diese Seite ist schreibgeschützt.", "This page is read-only."));
  const schema = rewriteSchema();
  const paragraphs = input.text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) =>
      schema.nodeFromJSON({
        type: "paragraph",
        content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
      }),
    );
  let publish: () => void = () => {};
  await transaction(async () => {
    const result = await rewriteDocument(dayPage.id, null, writer.id, (doc) => doc.type.create(doc.attrs, doc.content.append(Fragment.from(paragraphs)), doc.marks));
    if (result) publish = result.publish;
    await recordPageEdit(writer, dayPage.id);
    await audit(writer.id, "journal.note", dayPage.id);
  }, writer);
  publish();
  return { ok: true, action: "journal.note", dayId };
}

const actionSchema = z.object({ action: z.enum(homeActions) }).passthrough();
export async function homeAction(user: Identity, input: Parameters<typeof actionSchema.parse>[0]) {
  const { action } = actionSchema.parse(input);
  limit(user, "action");
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (action === "journal.note") return await writeJournal(user, journalNote.parse(input));
  return widgetAction(user, input);
}

// ---- Options for the widget settings ----

export async function homeOptions(user: Identity, query: { workspaceId: string | null; kind: string | null; pageId?: string | null; q?: string | null }) {
  const workspaceId = uuid.parse(query.workspaceId);
  await requireMember(user, workspaceId);
  limit(user, "options");
  const scope = scopeOf(user, workspaceId);
  switch (query.kind) {
    case "calendar":
      return { calendars: await filterAsync(await calendarSourceList(user, 60), (c) => scope.inside(c.pageId)) };
    case "habits":
      return { habits: await filterAsync(await habitDatabases(user), (d) => scope.inside(d.id)) };
    case "study": {
      const { readableDecks } = await import("@/modules/study/study-stats");
      return { decks: (await readableDecks(user, workspaceId)).map((d) => ({ id: d.page.id, name: d.page.title })) };
    }
    case "time":
      // "Worauf buchen?" of the focus widget (#966): records of this
      // workspace the person may track time on.
      return { targets: await searchTimeTargets(user, workspaceId, z.string().max(200).catch("").parse(query.q ?? "")) };
    case "database": {
      // Views and properties of one database.
      const pageId = await scope.need(uuid.parse(query.pageId));
      const options = await widgetOptions(user, "pinned", { pageId });
      return { database: "database" in options ? options.database : undefined };
    }
    default:
      throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  }
}
