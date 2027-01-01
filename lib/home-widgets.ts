// Data and actions of the start page's widgets (components/home), for the
// signed-in person and one workspace:
//
//   POST /api/home/data      { workspaceId, today, zone, widgets: [{ id, kind, config }] }
//   POST /api/home/action    task.complete, habit.check, focus.*, timer.start, timer.stop, journal.note
//   GET  /api/home/options   calendars, habit databases, a database's views and properties,
//                            records to track time on (kind=time&q=…, #966)
//
// The data comes from the builders of the mobile widgets (lib/mobile-widgets.ts)
// – the same permissions, nothing of pages behind a journal PIN that was not
// entered, only a status for end-to-end encrypted spaces –, limited to the
// workspace the start page belongs to. Actions go through the mobile widget
// actions and so through the web app's commands.
import { recordTitle } from "./record-title";
import { serverError } from "./request-context";
import { z } from "zod";
import { Fragment } from "@tiptap/pm/model";
import { Temporal } from "@js-temporal/polyfill";
import { all, audit, one, transaction } from "./db";
import { HttpError } from "./auth";
import { allow } from "./action-limits";
import { command } from "./api";
import { ct } from "./content-locale";
import { taskKey } from "./doc-tasks";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { hiddenFieldsFor, visibleFields } from "./field-access";
import { databaseSettings } from "./database-settings";
import { doneRule } from "./database-settings-schema";
import { lockedPageIds, requireUnlocked } from "./journal-extras";
import { recordPageEdit } from "./page-activity";
import { myActivity as myActivityData } from "./my-activity";
import { shownPageIcon } from "./page-link-icons";
import { pagePreview } from "./page-preview";
import { pageRole, requireMember, requirePage } from "./permissions";
import { datedTasks, editableIn, tickOf } from "./calendar-tasks";
import { deviceCalendarColors } from "./device-calendar-records";
import { icalEvents, icalSources, type IcalSource } from "./ical-calendars";
import { hiddenRowIds } from "./row-access";
import { excerptText } from "./search-index";
import { dueMinutes, sortTasks, type OrderedTask } from "./task-order";
import { myTaskLists } from "./task-badges";
import { widgetTaskFilters } from "./home-task-filters";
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
  zonedDay,
  type Context,
  type WidgetTask,
} from "./mobile-widgets";
import { widgetAction } from "./mobile-widget-actions";
import { searchTimeTargets, timeSuggestions } from "./time-targets";
import { dataWidgetKinds, MAX_HOME_WIDGETS, widgetConfigs, type DataWidgetKind, type WidgetConfig } from "./home-layout-schema";
import type { Field, Identity, Page } from "./types";
import { filterAsync, findAsync, flatMapAsync, mapAsync } from "./each-async";
import { fitMonth, monthDays, monthOfDay } from "./home-month";
import { labelsFor } from "./link-labels-server";
import { withRecordValues } from "./record-values-server";
import { topPageValues } from "./subspaces";

// Bytes per widget answer (the phone's widgets get 2 KB).
export const HOME_WIDGET_BYTES = 12_000;
const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rank: Record<string, number> = { viewer: 1, editor: 2, owner: 3 };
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
    if (!cache.has(pageId)) cache.set(pageId, (await one<{ workspace_id: string }>("SELECT workspace_id FROM pages WHERE id=? AND deleted_at IS NULL", pageId))?.workspace_id ?? null);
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
// ---- Builders ----

type Builder<K extends DataWidgetKind> = (ctx: Context, scope: Scope, config: WidgetConfig<K>) => Record<string, unknown> | Promise<Record<string, unknown>>;

// Records of end-to-end encrypted spaces stay out of the lists that show
// titles: the server cannot show them.
async function shownRecords<R extends { spaceId: string }>(records: R[]) {
  const encrypted = new Map<string, boolean>();
  return await filterAsync(records, async (r) => {
    if (!encrypted.has(r.spaceId)) encrypted.set(r.spaceId, !!(await spaceInfo(r.spaceId))?.encrypted);
    return !encrypted.get(r.spaceId);
  });
}

const tasks: Builder<"tasks"> = async (ctx, scope, config) => {
  const { today } = ctx;
  const keep = (due: string | null) =>
    config.filter === "open" ? true : config.filter === "today" ? due === today : config.filter === "overdue" ? !!due && due < today : !!due && due <= today;
  if (config.source === "view") {
    if (!config.pageId) return { unconfigured: true, items: [], total: 0 };
    await scope.need(config.pageId);
    // The phone's filters know "today", "overdue" and "open"; "due" is both.
    const data = await widgetData(ctx, "tasks", { source: "view", pageId: config.pageId, viewId: config.viewId, filter: config.filter === "due" ? "open" : config.filter, max: 10, details: false }, HOME_WIDGET_BYTES);
    const items = ((data.items as WidgetTask[] | undefined) || []).filter((t) => keep(t.due));
    return { ...data, items: items.slice(0, config.max), total: config.filter === "due" ? items.length : data.total };
  }
  // What My tasks lists (#1019): the tasks from documents and the open
  // records of task databases given to the person, from the same lists –
  // with the widget's own filters of My tasks (#1029). The browser shows
  // this until the widget's list (components/my-tasks.tsx) has loaded.
  const canEdit = editableIn(ctx.user);
  const lists = await scope.taskLists(widgetTaskFilters(config), today, ctx.zone);
  const readable = await shownRecords(lists.records);
  type Entry = OrderedTask & ({ doc: (typeof lists.tasks)[number] } | { record: (typeof lists.records)[number] });
  const entries: Entry[] = [
    ...lists.tasks.map((t) => ({ due: t.due, page: t.title, pageId: t.pageId, rowId: t.rowId, index: t.index, doc: t })),
    // #1028: a record with a time on its day goes by that time (lib/task-order.ts).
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

type CalendarSource = { pageId: string; viewId?: string };
// The entries of the calendars on these days, each once, on its first day:
// databases, iCal links (#1924) and My tasks. `stale`: calendars whose link
// does not answer, `pending`: links that are still loading (the browser asks
// again).
async function agendaItems(ctx: Context, scope: Scope, config: WidgetConfig<"calendar">, sources: CalendarSource[], links: IcalSource[], days: string[]) {
  const first = days[0],
    last = days[days.length - 1];
  const seen = new Set<string>();
  const items: Record<string, unknown>[] = (await flatMapAsync(sources, async (s) => await sourceEvents(ctx.user, s, days, ctx.zone)))
    .filter((e) => {
      const key = `${e.rowId}:${e.day}:${e.start}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((e) => ({ type: "event", title: e.title, day: e.day, start: e.start, end: e.end, timed: e.timed, calendar: e.calendar, url: e.url, ...colorOf(ctx, e.pageId) }));
  const external = await icalEvents(links, first, last, ctx.zone);
  const link = new Map(external.calendars.map((c) => [c.id, c]));
  for (const e of external.items) {
    const day = e.timed ? zonedDay(Date.parse(e.start), ctx.zone) : e.start;
    const { name, color } = link.get(e.calendar)!;
    items.push({ type: "event", title: clip(e.title, 120), day: day < first ? first : day, start: e.start, end: e.end, timed: e.timed, calendar: name, ...(color ? { color } : {}), external: { calendar: e.calendar, key: e.key } });
  }
  // My tasks of these days, as My tasks lists them (#1019): the tasks from
  // documents and the records of task databases given to the person.
  if (config.tasks) {
    const inside = (due: string | null): due is string => !!due && due >= first && due <= last;
    const canEdit = editableIn(ctx.user);
    const lists = config.tasks === "documents" ? { tasks: await datedTasks(ctx.user, scope.workspaceId, ctx.today), records: [] } : await scope.taskLists("dated", ctx.today, ctx.zone);
    for (const t of lists.tasks)
      if (inside(t.due))
        items.push({ type: "task", title: clip(t.text, 120), day: t.due, start: t.due, end: t.due, timed: false, calendar: clip(t.title || untitled(), 40), pageId: t.pageId, rowId: t.rowId, tick: tickOf(t, await canEdit(t.pageId)) });
    // A record a chosen calendar already shows on that day stays an event
    // (the default task database has a calendar view).
    const shown = new Set(items.map((i) => `${i.url}:${i.day}`));
    for (const r of await shownRecords(lists.records))
      if (inside(r.due) && !shown.has(`${recordUrl(r.pageId, r.rowId)}:${r.due}`))
        items.push({ type: "task", title: clip(r.title || untitled(), 120), day: r.due, start: r.due, end: r.due, timed: false, calendar: clip(r.database || untitled(), 40), pageId: r.pageId, rowId: r.rowId, ...(r.doneEditable ? { tickRecord: true } : {}) });
  }
  items.sort(
    (a, b) =>
      String(a.day).localeCompare(String(b.day)) ||
      Number(b.type === "event") - Number(a.type === "event") ||
      Number(a.timed) - Number(b.timed) ||
      String(a.start).localeCompare(String(b.start)) ||
      String(a.title).localeCompare(String(b.title)),
  );
  const stale = external.calendars.filter((c) => c.state === "failed").map((c) => c.name);
  return { items, calendars: sources.length + links.length, ...(stale.length ? { stale } : {}), ...(external.calendars.some((c) => c.state === "pending") ? { pending: true } : {}) };
}

// A chosen calendar whose view was deleted, or that the person cannot read
// (right now), takes none of the ten places (#2081).
async function hasView(user: Identity, source: { pageId: string; viewId?: string }) {
  const access = await pageAccess(user, source.pageId);
  if (!access || access.locked || access.encrypted) return false;
  const views = (await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", source.pageId))?.views;
  return !!views && (!source.viewId || (JSON.parse(views) as { id: string }[]).some((v) => v.id === source.viewId));
}

const calendar: Builder<"calendar"> = async (context, scope, config) => {
  // The iCal calendars among the chosen ones (nothing chosen: all).
  const chosen = new Set(config.sources.map((s) => s.pageId));
  const links = (await icalSources(context.user, scope.workspaceId)).filter((s) => !chosen.size || chosen.has(s.id));
  const link = new Set(links.map((s) => s.id));
  const sources = (await filterAsync(config.sources.length ? config.sources : await calendarSourceList(context.user, 60), async (s) => !link.has(s.pageId) && (await scope.inside(s.pageId)) && (!chosen.size || (await hasView(context.user, s)))))
    .slice(0, 10)
    .map((s) => ({ pageId: s.pageId, ...(s.viewId ? { viewId: s.viewId } : {}) }));
  // Entries of a device calendar in its colour (#1737).
  const ctx: Context = { ...context, colors: await deviceCalendarColors(sources.map((s) => s.pageId)) };
  if (config.display === "month") return await calendarMonth(ctx, scope, config, sources, links);
  const length = config.range === "today" ? 1 : config.range === "3days" ? 3 : 7;
  const days = Array.from({ length }, (_, i) => Temporal.PlainDate.from(ctx.today).add({ days: i }).toString());
  const { items, ...rest } = await agendaItems(ctx, scope, config, sources, links, days);
  return { from: days[0], to: days[days.length - 1], ...rest, total: items.length, items: fitMonth(items, LIST_BYTES, config.max).items };
};

// The "Month" display (#1495): the entries of one month – the month of
// today, or the one the widget pages to –, from the same sources, with the
// same permissions and the same tasks as the list. Every day's number of
// entries (the grid's marks), and the entries themselves while they fit;
// a day left out is asked for on its own (display "list", range "today").
export const MONTH_BYTES = 40_000;
export const MONTH_ITEMS = 400;
const LIST_BYTES = 30_000;
async function calendarMonth(ctx: Context, scope: Scope, config: WidgetConfig<"calendar">, sources: CalendarSource[], links: IcalSource[]) {
  const month = config.month ?? monthOfDay(ctx.today);
  const days = monthDays(month);
  const { items, ...rest } = await agendaItems(ctx, scope, config, sources, links, days);
  return { display: "month", month, from: days[0], to: days[days.length - 1], ...rest, ...fitMonth(items, MONTH_BYTES, MONTH_ITEMS) };
}

// The person's journal in this workspace: their own first.
async function defaultJournal(user: Identity, workspaceId: string) {
  return (await findAsync(await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='journal' AND deleted_at IS NULL ORDER BY (created_by=?) DESC, position", workspaceId, user.id), async (p) => await pageRole(user, p)))?.id;
}
const journal: Builder<"journal"> = async (ctx, scope, config) => {
  const journalId = config.journalId ?? await defaultJournal(ctx.user, scope.workspaceId);
  if (!journalId) return { journal: null };
  await scope.need(journalId);
  const data = (await widgetData(ctx, "journal", { journalId }, HOME_WIDGET_BYTES)) as { journal: Record<string, unknown> | null };
  const entry = data.journal;
  let excerpt = "";
  if (entry && !entry.locked && !entry.encrypted) {
    const today = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journalId, ctx.today);
    if (today && await pageRole(ctx.user, today)) excerpt = clip(excerptText(await withRecordValues(ctx.user, await labelsFor(ctx.user, (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", today.id))?.html || ""))), 280);
  }
  return { journal: entry ? { ...entry, excerpt } : null };
};

const database: Builder<"database"> = async (ctx, scope, config) => {
  if (!config.pageId) return { unconfigured: true, items: [], total: 0 };
  await scope.need(config.pageId);
  return await widgetData(ctx, "pinned", { mode: "page", pageId: config.pageId, viewId: config.viewId, properties: config.properties, max: config.max }, HOME_WIDGET_BYTES);
};

const pinned: Builder<"pinned"> = async (ctx, scope, config) => {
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
    ...(children ? { total: children.total, items: children.items, properties: children.properties } : {}),
  };
};

const focus: Builder<"focus"> = async (ctx, scope) => {
  const state = await widgetData(ctx, "focus", {}, HOME_WIDGET_BYTES);
  const time = await widgetData(ctx, "time", {}, HOME_WIDGET_BYTES);
  const timer = time.timer as { rowId: string } | null;
  // "Worauf buchen?" (#966): what is scheduled now, next today, tracked
  // recently – records of this workspace the person may track on.
  const suggestions = await timeSuggestions(scope.user, scope.workspaceId, { today: ctx.today, zone: ctx.zone, now: ctx.now, running: timer });
  return { ...state, timer, today: time.today, week: time.week, todaySeconds: time.todaySeconds, weekSeconds: time.weekSeconds, recent: time.recent, suggestions };
};

const habits: Builder<"habits"> = async (ctx, scope, config) => {
  const pageId = config.pageId ?? (await findAsync(await habitDatabases(ctx.user), (d) => scope.inside(d.id)))?.id;
  if (!pageId) return { habits: null };
  await scope.need(pageId);
  // The journal part is not needed; any readable journal keeps it cheap.
  return { habits: ((await widgetData(ctx, "journal", { habitsId: pageId }, HOME_WIDGET_BYTES)) as { habits: unknown }).habits };
};

const counter: Builder<"counter"> = async (ctx, scope, config) => {
  if (!config.pageId) return { unconfigured: true };
  await scope.need(config.pageId);
  return await widgetData(ctx, "counter", { ...config, pageId: config.pageId }, HOME_WIDGET_BYTES);
};

// Who changed what lately: page edits (lib/page-activity.ts) and records,
// only where the person may read, never behind a PIN or encrypted.
const activity: Builder<"activity"> = async (ctx, scope, config) => {
  const { user, workspaceId } = scope;
  const hidden = await lockedPageIds(user, workspaceId);
  const readable = new Map<string, Page | null>();
  const page = async (id: string) => {
    if (!readable.has(id)) {
      const p = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND COALESCE(synced,0)=0", id);
      readable.set(id, p && !hidden.has(p.id) && await pageRole(user, p) ? p : null);
    }
    return readable.get(id);
  };
  const names = new Map<string, string>();
  const nameOf = async (id: string | null) => {
    if (!id) return "";
    if (!names.has(id)) names.set(id, (await one<{ name: string }>("SELECT name FROM users WHERE id=?", id))?.name || "");
    return names.get(id)!;
  };
  const items: { type: "page" | "record"; pageId: string; rowId?: string; title: string; page?: string; icon: string; by: string; mine: boolean; at: number }[] = [];
  for (const e of await all<{ page_id: string; user_id: string; at: number }>(
    "SELECT e.page_id,e.user_id,e.at FROM page_edits e JOIN pages p ON p.id=e.page_id WHERE p.workspace_id=? ORDER BY e.at DESC LIMIT 200",
    workspaceId,
  )) {
    const p = await page(e.page_id);
    if (!p) continue;
    items.push({ type: "page", pageId: p.id, title: clip(p.title || untitled(), 80), icon: shownPageIcon(p.icon, p.kind), by: await nameOf(e.user_id), mine: e.user_id === user.id, at: e.at });
    if (items.length >= config.max * 2) break;
  }
  if (config.records) {
    const fieldsOf = new Map<string, { fields: Field[]; shown: Field[]; hidden: Set<string> }>();
    const candidates = await all<{ id: string; page_id: string; cells: string; updated_at: string; updated_by: string | null }>(
      `SELECT r.id,r.page_id,r.cells,r.updated_at,r.updated_by FROM rows r JOIN pages p ON p.id=r.page_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL ORDER BY r.updated_at DESC LIMIT 200`,
      workspaceId,
    );
    let records = 0;
    for (const r of candidates) {
      const p = await page(r.page_id);
      if (!p || p.kind !== "database") continue;
      if (!fieldsOf.has(p.id)) {
        const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", p.id))?.fields || "[]") as Field[];
        fieldsOf.set(p.id, { fields, shown: await visibleFields(user, p, fields), hidden: await hiddenRowIds(user, p) });
      }
      const { fields, shown, hidden: privateRows } = fieldsOf.get(p.id)!;
      // Private records of others stay hidden.
      if (privateRows.has(r.id)) continue;
      const first = fields[0];
      let cells: Record<string, unknown> = {};
      try {
        cells = JSON.parse(r.cells);
      } catch {}
      const title = (first && shown.includes(first) ? clip(await recordTitle(fields, cells), 80) : "") || untitled();
      const at = Date.parse(`${r.updated_at.replace(" ", "T")}Z`);
      items.push({ type: "record", pageId: p.id, rowId: r.id, title, page: clip(p.title || untitled(), 60), icon: p.icon, by: await nameOf(r.updated_by), mine: r.updated_by === user.id, at: Number.isFinite(at) ? at : 0 });
      if (++records >= config.max) break;
    }
  }
  items.sort((a, b) => b.at - a.at);
  return { items: items.slice(0, config.max) };
};

// This week in numbers (Monday to today, in the person's time zone).
const stats: Builder<"stats"> = async (ctx, scope) => {
  const { user, workspaceId } = scope;
  const today = Temporal.PlainDate.from(ctx.today);
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  const from = monday.toZonedDateTime({ timeZone: ctx.zone }).epochMilliseconds;
  const hidden = await lockedPageIds(user, workspaceId);
  const readable = new Map<string, boolean>();
  const canRead = async (id: string) => {
    if (!readable.has(id)) {
      const p = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", id);
      readable.set(id, !!p && !hidden.has(id) && !!(await pageRole(user, p)));
    }
    return readable.get(id)!;
  };
  const edits = await filterAsync(await all<{ page_id: string; user_id: string }>(
    "SELECT e.page_id,e.user_id FROM page_edits e JOIN pages p ON p.id=e.page_id WHERE p.workspace_id=? AND e.at>=? LIMIT 5000",
    workspaceId,
    from,
  ), async (e) => await canRead(e.page_id));
  // Records that became done this week (lib/automations.ts writes the log):
  // only records the person may see, and only in databases whose done
  // property they may read (as lib/journal-completed.ts).
  const hiddenRows = new Map<string, Set<string> | null>();
  const countable = async (pageId: string, rowId: string) => {
    if (!(await canRead(pageId))) return false;
    if (!hiddenRows.has(pageId)) {
      const p = (await one<Page & { fields: string | null }>("SELECT p.*,d.fields FROM pages p LEFT JOIN databases d ON d.page_id=p.id WHERE p.id=?", pageId))!;
      const fields = JSON.parse(p.fields || "[]") as Field[];
      const rule = doneRule(fields, await databaseSettings(pageId));
      const statusHidden = !rule || (await hiddenFieldsFor(user, p, fields)).has(rule.field.id);
      hiddenRows.set(pageId, statusHidden ? null : await hiddenRowIds(user, p));
    }
    const hiddenHere = hiddenRows.get(pageId);
    return !!hiddenHere && !hiddenHere.has(rowId);
  };
  const done = await filterAsync(await all<{ page_id: string; row_id: string }>(
    "SELECT l.page_id,l.row_id FROM row_status_log l JOIN pages p ON p.id=l.page_id WHERE p.workspace_id=? AND l.done=1 AND l.at>=? LIMIT 5000",
    workspaceId,
    from,
  ), async (l) => await countable(l.page_id, l.row_id));
  // Open and overdue as My tasks counts them (#1019): tasks from documents
  // and the records of task databases given to the person.
  const lists = await scope.taskLists("any", ctx.today, ctx.zone);
  const open = [...lists.tasks, ...lists.records];
  // The same sum as the focus widget and the mobile widget (#1044).
  const time = (await widgetData(ctx, "time", {}, HOME_WIDGET_BYTES)) as { week?: number; weekSeconds?: number };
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

const instance: Builder<"instance"> = async (ctx) => await widgetData(ctx, "incident", {}, HOME_WIDGET_BYTES);

// The person's own pages created and edited (lib/my-activity.ts): only
// their numbers, never anyone else's.
const myActivity: Builder<"myActivity"> = async (ctx, scope, config) => await myActivityData(scope.user, scope.workspaceId, ctx.today, ctx.zone, config.period);

// "Karten für heute": what is left today per deck (lib/study-stats.ts, the
// same counts as #study), the person's own; at most 8 decks.
const study: Builder<"study"> = async (ctx, scope, config) => {
  const { studyDue } = await import("./study-stats");
  const due = await studyDue(scope.user, { workspaceId: scope.workspaceId, zone: ctx.zone, ...(config.pageIds.length ? { pageIds: config.pageIds } : {}) });
  const decks = due.decks.filter((d) => d.total > 0);
  return {
    due: decks.reduce((sum, d) => sum + d.new + d.learning + d.review, 0),
    decks: decks.slice(0, 8).map((d) => ({ pageId: d.pageId, title: clip(d.title, 80), icon: d.icon, new: d.new, learning: d.learning, review: d.review })),
    more: Math.max(0, decks.length - 8),
    streak: due.streak,
  };
};

// "In deinem Arbeitsbereich" (#2121): the chosen property of the top-level
// pages, by page id, as the cards of a space's overview get it. Long texts
// are cut: the widget shows two lines.
const pages: Builder<"pages"> = async (_ctx, scope, config) => {
  const values = config.propertyId ? await topPageValues(scope.user, scope.workspaceId, config.propertyId, config.spaceId) : {};
  return { values: Object.fromEntries(Object.entries(values).map(([pageId, value]) => [pageId, typeof value === "string" ? clip(value, 300) : value])) };
};

const builders: { [K in DataWidgetKind]: Builder<K> } = { pages, tasks, calendar, journal, database, pinned, focus, habits, counter, activity, stats, instance, myActivity, study };

export const homeDataSchema = z.object({
  workspaceId: uuid,
  // The browser's day and time zone: "today" is the person's day.
  today: day.optional(),
  zone: z.string().max(100).optional(),
  widgets: z
    .array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/i), kind: z.enum(dataWidgetKinds), config: z.record(z.string(), z.unknown()).default({}) }))
    .max(MAX_HOME_WIDGETS),
});

// Each widget answers on its own: one that fails does not take the others.
export async function homeData(user: Identity, input: unknown, now = Date.now()) {
  const request = homeDataSchema.parse(input);
  await requireMember(user, request.workspaceId);
  limit(user, "data");
  const ctx = widgetContext(user, request.today, request.zone, now);
  const scope = scopeOf(user, request.workspaceId);
  return {
    at: now,
    today: ctx.today,
    widgets: await mapAsync(request.widgets, async (w) => {
      try {
        const config = widgetConfigs[w.kind].parse(w.config);
        return { id: w.id, kind: w.kind, ok: true as const, data: await (builders[w.kind] as Builder<typeof w.kind>)(ctx, scope, config as never) };
      } catch (error) {
        const status = error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : serverError(error);
        if (status === 500) console.error("Home widget", w.kind, error);
        return {
          id: w.id,
          kind: w.kind,
          ok: false as const,
          status,
          error: status === 500 ? ct("Fehler", "Error") : error instanceof z.ZodError ? ct("Ungültige Einstellung.", "Invalid setting.") : (error as Error).message,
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
  const { dayId } = (await command(writer, { action: "journal.roll", pageId: input.journalId, date: input.today, write: true })) as { dayId: string };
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

export async function homeAction(user: Identity, input: unknown) {
  const { action } = z.object({ action: z.enum(homeActions) }).passthrough().parse(input);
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
      // `kind` "ical": an iCal link (#1924), chosen by its id like a page.
      return {
        calendars: [
          ...(await filterAsync(await calendarSourceList(user, 60), (c) => scope.inside(c.pageId))),
          ...(await icalSources(user, workspaceId)).map((s) => ({ pageId: s.id, name: "", database: s.name, synced: null, kind: "ical" as const })),
        ],
      };
    case "habits":
      return { habits: await filterAsync(await habitDatabases(user), (d) => scope.inside(d.id)) };
    case "study": {
      const { readableDecks } = await import("./study-stats");
      return { decks: (await readableDecks(user, workspaceId)).map((d) => ({ id: d.page.id, name: d.page.title })) };
    }
    case "time":
      // "Worauf buchen?" of the focus widget (#966): records of this
      // workspace the person may track time on.
      return { targets: await searchTimeTargets(user, workspaceId, z.string().max(200).catch("").parse(query.q ?? "")) };
    case "database": {
      // Views and properties of one database.
      const pageId = await scope.need(uuid.parse(query.pageId));
      return { database: ((await widgetOptions(user, "pinned", { pageId })) as { database: unknown }).database };
    }
    default:
      throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  }
}
