// The widgets of 2026 (modules/mobile/mobile-widgets.ts builds on the same helpers and
// loads this file when one of them is asked for):
//
//   event     "Nächster Termin" – the next 1–3 appointments of the person's
//             calendars, with "Join" for links of known video-meeting services
//   reading   "Weiterlesen" – pages opened last, or the library's books with
//             how far the person read
//   metric    "Kennzahl" – one number tile of a dashboard, with a sparkline
//   deadline  "Frist" – the due date of one record or document task
//   inbox     "Posteingang" (#1147) – the unread notifications, or mentions
//   status    "Instanzstatus" (#1147) – one view of the instance's state for
//             its administrators (modules/mobile/mobile-admin.ts, as the legacy admin
//             widgets read it from GET /api/mobile/admin-summary)
//
// The same rules as every widget: only what the person may see in the web
// app, pages behind a journal PIN and end-to-end encrypted spaces as a
// state only (`locked` / `encrypted`), at most about 2 KB per answer.
import { createHash } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { dashboardsTable } from "@/modules/platform/db-schema/dashboards";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { pageVisitsTable } from "@/modules/platform/db-schema/page-visits";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { widgetCounterDaysTable } from "./db-schema/widget-counter-days";
import { HttpError } from "@/modules/platform/http-error";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { computeMetric } from "@/modules/databases/dashboard-metric";
import { parseTiles } from "@/modules/shared/dashboard-schema";
import { doneRule, dueDates, dueField, isDone, recordDueField, shownDue, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { hasOffset, instantOf, isTimed, validDateValue } from "@/modules/shared/date-values";
import { openTasksEverywhere, taskKey } from "@/modules/tasks/doc-tasks";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { readingNow } from "@/modules/document-model/library";
import { libraryPages } from "@/modules/documents/library-pages";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { toPlain } from "@/modules/shared/inline-markdown";
import { cellText } from "@/modules/shared/cell-text";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { notificationUrl } from "@/modules/ui/page-location";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { clip, pageAccess, spaceInfo, untitled } from "./widget-page-access";
import { listedPage, rank, readablePages, workspaceIds } from "@/modules/document-model/readable-pages";
import { isInstanceAdmin } from "./widget-admin";
import {
  calendarSourceList,
  chosenSources,
  decodeWidgetRow,
  headingOf,
  isWidgetNumber,
  type StoredWidgetRow,
  parse,
  requireAccess,
  rowTitle,
  shift,
  sourceEvents,
  status,
  url,
  zonedDay,
  type Context,
  type WidgetEvent,
} from "./widget-data";
import type { WidgetConfig, WidgetKind } from "./mobile-widget-schema";

const iso = (ms: number) => new Date(ms).toISOString();

// ---- Join links of video meetings ----

// Known services only, by host and the shape of a meeting's path – never
// any other address, so a widget never offers "Join" for a link that is
// not a meeting. MEETING_HOSTS adds the hosts of the instance's own
// meeting service (a self-hosted Jitsi or BigBlueButton), comma-separated.
const MEETING_SERVICES: { host: RegExp; path: RegExp }[] = [
  // Zoom: /j/<id>, /w/<id>, /my/<name>, /s/<id>, /wc/<id>
  { host: /(^|\.)zoom\.us$/, path: /^\/(j|w|my|s|wc)\/[\w.-]+/ },
  { host: /(^|\.)zoomgov\.com$/, path: /^\/(j|w|my|s|wc)\/[\w.-]+/ },
  // Microsoft Teams
  { host: /^teams\.microsoft\.com$/, path: /^\/(l\/meetup-join|meet)\// },
  { host: /^teams\.live\.com$/, path: /^\/meet\// },
  // Google Meet: /abc-defg-hij, /lookup/…
  { host: /^meet\.google\.com$/, path: /^\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[\w-]+)/ },
  // Webex: <site>.webex.com/meet/…, /join/…, /<site>/j.php…
  { host: /(^|\.)webex\.com$/, path: /^\/[^/]+/ },
  // Jitsi Meet (the public service) and 8x8
  { host: /^meet\.jit\.si$/, path: /^\/[^/]+/ },
  { host: /^8x8\.vc$/, path: /^\/[^/]+/ },
  // Whereby
  { host: /^(?:[\w-]+\.)?whereby\.com$/, path: /^\/[^/]+/ },
];
export function meetingHosts(): string[] {
  return (process.env.MEETING_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h));
}
const LINK = /https:\/\/[^\s<>"'`()[\]{}]+/gi;
// The first link of a known meeting service in these texts, or null.
export function joinUrl(texts: (string | null | undefined)[], extra: string[] = meetingHosts()): string | null {
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.replace(/&amp;/g, "&").matchAll(LINK)) {
      const raw = match[0].replace(/[.,;:!?]+$/, "");
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        continue;
      }
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) continue;
      const host = parsed.hostname.toLowerCase();
      const known = MEETING_SERVICES.some((s) => s.host.test(host) && s.path.test(parsed.pathname)) || (extra.includes(host) && parsed.pathname.length > 1);
      if (known && parsed.href.length <= 1000) return parsed.href;
    }
  }
  return null;
}
const LOCATION = /^(ort|location|lieu|place|venue|raum|room|adresse|address|地点|地址|会议室)$/i;
const stripHtml = (html: string) => html.replace(/<a\b[^>]*href="([^"]*)"[^>]*>/gi, " $1 ").replace(/<[^>]+>/g, " ");

// The location and join link of one appointment: from its visible
// properties (a property named like a location, links, texts) and its
// description (the record's text – synced calendars put it there).
// A database's stored properties, settings and views (the end of a range,
// #1295), and a dashboard's tiles.
async function databaseOf(pageId: string) {
  const d = databasesTable;
  const [database] = await orm.select({ fields: d.fields, settings: d.settings, views: d.views }).from(d).where(eq(d.page_id, pageId)).limit(1);
  return database;
}
const tilesOf = async (pageId: string) =>
  (await orm.select({ tiles: dashboardsTable.tiles }).from(dashboardsTable).where(eq(dashboardsTable.page_id, pageId)).limit(1))[0]?.tiles;

export async function eventDetails(user: Identity, pageId: string, rowId: string, withJoin: boolean) {
  // Raw: the whole page row is read as a Page for visibleFields().
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  const [row] = await orm
    .select({ cells: rowsTable.cells, content: rowsTable.content })
    .from(rowsTable)
    .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId)))
    .limit(1);
  if (!page || !row) return {};
  const fields = await visibleFields(user, page, parse<Field[]>((await databaseOf(pageId))?.fields, []));
  const cells = parse<Row["cells"]>(row.cells, {});
  const place = fields.find((f) => (f.type === "text" || f.type === "url") && LOCATION.test(f.name.trim()));
  const location = place ? clip(toPlain(cellText(cells[place.id])).replace(/\s+/g, " "), 80) : "";
  let join: string | null = null;
  if (withJoin) {
    const texts = [
      place ? cellText(cells[place.id]) : "",
      ...fields.filter((f) => f.type === "url" || f.type === "text").map((f) => cellText(cells[f.id])),
      row.content ? stripHtml(row.content) : "",
    ];
    join = joinUrl(texts);
    if (!join) {
      const [doc] = await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1);
      if (doc?.html) join = joinUrl([stripHtml(doc.html)]);
    }
  }
  return { ...(!!location && { location }), ...(!!join && { joinUrl: join }) };
}

// ---- event: next appointment ----

const calendarRef = (ref: string) => {
  const at = ref.indexOf(":");
  return at < 0 ? { pageId: ref } : { pageId: ref.slice(0, at), viewId: ref.slice(at + 1) };
};

export async function eventData(ctx: Context, config: WidgetConfig<"event">) {
  const length = config.within === "today" ? 1 : config.within === "48h" ? 3 : 7;
  const days = Array.from({ length }, (_, i) => shift(ctx.today, i));
  const horizon = config.within === "48h" ? ctx.now + 48 * 3_600_000 : null;
  const lastDay = horizon ? zonedDay(horizon, ctx.zone) : days[days.length - 1];
  const sources = await chosenSources(ctx.user, (config.calendars ?? []).map(calendarRef));
  const events: WidgetEvent[] = [];
  for (const s of sources) events.push(...(await sourceEvents(ctx.user, s, days, ctx.zone, s.label)));
  // Not over yet, and within the range; an all-day entry counts on its days
  // and sorts after the timed ones of its first day.
  const endOfDay = (d: string) => Temporal.PlainDate.from(d).add({ days: 1 }).toZonedDateTime({ timeZone: ctx.zone }).epochMilliseconds - 1;
  const upcoming = events
    .filter((e) => (e.timed ? e.endMs! > ctx.now && (!horizon || e.startMs! < horizon) : e.end >= ctx.today && e.day <= lastDay))
    .map((e) => ({ e, at: e.timed ? e.startMs! : endOfDay(e.day < ctx.today ? ctx.today : e.day) }))
    .sort((a, b) => a.at - b.at || a.e.title.localeCompare(b.e.title));
  const seen = new Set<string>();
  const next = upcoming.filter(({ e }) => {
    const key = `${e.rowId}@${e.start}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const items = await mapAsync(next.slice(0, config.max), async ({ e }) => ({
    id: `${e.rowId}@${e.timed ? e.start : e.day}`,
    title: e.title,
    start: e.start,
    end: e.end,
    allDay: !e.timed,
    ...(await eventDetails(ctx.user, e.pageId, e.rowId, config.showJoin)),
    calendarName: e.calendar,
    url: e.url,
  }));
  return { title: ct("Nächster Termin", "Next appointment"), total: next.length, items };
}

// ---- reading: continue reading ----

type ReadingItem = { id: string; title: string; icon: string; kind: string; url: string; lastOpened: string; progress?: number; detail?: string; locked?: true; encrypted?: true };

async function recentReading(ctx: Context, max: number) {
  const items: ReadingItem[] = [];
  const pv = pageVisitsTable;
  for (const v of await orm.select({ page_id: pv.page_id, seen_at: pv.seen_at }).from(pv).where(eq(pv.user_id, ctx.user.id)).orderBy(desc(pv.seen_at)).limit(100)) {
    const access = await pageAccess(ctx.user, v.page_id);
    if (!access || access.page.journal_date) continue;
    const base = { id: access.page.id, kind: access.page.kind, url: url(access.page.id), lastOpened: iso(Number(v.seen_at)) };
    // Behind a PIN or end-to-end encrypted: that it is there, nothing of it.
    items.push(access.locked || access.encrypted ? { ...base, title: "", icon: "", ...status(access) } : { ...base, title: clip(access.page.title || untitled()), icon: access.page.icon });
    if (items.length >= max) break;
  }
  return items;
}

async function libraryReading(ctx: Context, max: number) {
  const found: (ReadingItem & { at: number })[] = [];
  for (const wid of await workspaceIds(ctx.user)) {
    const { spaces, pages } = await libraryPages(ctx.user, wid);
    if (!spaces.length) continue;
    const v = pageVisitsTable,
      p = pagesTable;
    const visits = (
      await orm
        .select({ page_id: v.page_id, seen_at: v.seen_at })
        .from(v)
        .innerJoin(p, eq(p.id, v.page_id))
        .where(and(eq(v.user_id, ctx.user.id), eq(p.workspace_id, wid), isNull(p.deleted_at)))
        .orderBy(desc(v.seen_at))
        .limit(300)
    ).map((visit) => ({ pageId: visit.page_id, seenAt: Number(visit.seen_at) }));
    const encrypted = new Set<string>();
    for (const s of spaces) if ((await spaceInfo(s.id))?.encrypted) encrypted.add(s.id);
    for (const r of readingNow(pages, spaces.map((s) => s.id), visits, max)) {
      const base = { id: r.page.id, kind: "book", url: url(r.page.id), lastOpened: iso(r.seenAt), at: r.seenAt };
      found.push(
        encrypted.has(r.spaceId)
          ? { ...base, title: "", icon: "", encrypted: true }
          : {
              ...base,
              title: clip(r.book.title || untitled()),
              icon: r.book.icon,
              // How far into the book: the page read last of all its pages.
              progress: Math.round((r.position / Math.max(1, r.total)) * 100) / 100,
              ...(r.page.id !== r.book.id && { detail: clip(r.page.title || untitled(), 60) }),
            },
      );
    }
  }
  return found
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map(({ at: _at, ...item }) => item);
}

export async function readingData(ctx: Context, config: WidgetConfig<"reading">) {
  const items = config.source === "library" ? await libraryReading(ctx, config.max) : await recentReading(ctx, config.max);
  return { title: config.source === "library" ? ct("Weiterlesen", "Continue reading") : ct("Zuletzt geöffnet", "Recently opened"), source: config.source, items };
}

// ---- metric: a dashboard's key figure ----

const SERIES_DAYS = 30;

export async function metricData(ctx: Context, config: WidgetConfig<"metric">) {
  const access = await requireAccess(ctx.user, config.dashboardId);
  if (access.page.kind !== "dashboard") throw new HttpError(400, ct("Kein Dashboard.", "Not a dashboard."));
  const heading = headingOf(access);
  if (access.locked || access.encrypted) return { title: heading, ...status(access), url: url(access.page.id) };
  const tile = parseTiles(await tilesOf(access.page.id)).find((t) => t.id === config.widgetId);
  if (!tile || tile.type !== "number") throw new HttpError(404, ct("Kachel nicht gefunden.", "Tile not found."));
  // The source as the dashboard shows it: readable, in the dashboard's
  // workspace, not behind a PIN (modules/home/dashboard.ts); otherwise nothing of it.
  const source = await pageAccess(ctx.user, tile.source);
  if (!source || source.page.kind !== "database" || source.page.workspace_id !== access.page.workspace_id || source.locked)
    return { title: heading, label: clip(tile.title || "", 40), available: false, url: url(access.page.id) };
  if (source.encrypted) return { title: heading, label: clip(tile.title || "", 40), encrypted: true, url: url(access.page.id) };
  const metric = await computeMetric(ctx.user, { source: tile.source, view: tile.view, aggregate: tile.aggregate, field: tile.field });
  // One value per day, as the counter widget keeps it (widget_counter_days).
  const key = createHash("sha256").update(JSON.stringify(["metric", ctx.user.id, config.dashboardId, config.widgetId])).digest("hex");
  const c = widgetCounterDaysTable;
  await orm
    .insert(c)
    .values({ key, user_id: ctx.user.id, day: ctx.today, value: metric.value, at: ctx.now })
    .onConflictDoUpdate({ target: [c.key, c.day], set: { value: sql`excluded.value`, at: sql`excluded.at` } });
  const stored = await orm
    .select({ day: c.day, value: c.value })
    .from(c)
    .where(and(eq(c.key, key), gte(c.day, shift(ctx.today, -(SERIES_DAYS - 1))), lte(c.day, ctx.today)))
    .orderBy(asc(c.day));
  const series = stored.map((r) => r.value).filter((v): v is number => Number.isFinite(v));
  const before = stored.filter((r) => r.day < ctx.today && isWidgetNumber(r.value)).pop();
  const label = tile.title || [metric.source, metric.view].filter(Boolean).join(" · ") || untitled();
  const percent = metric.field && tile.aggregate !== "count" && (await visibleFields(ctx.user, source.page, parse<Field[]>((await databaseOf(source.page.id))?.fields, []))).find((f) => f.id === tile.field)?.format === "percent";
  return {
    title: heading,
    label: clip(label, 60),
    value: metric.value,
    ...(!!percent && { unit: "%" }),
    formatted: metric.formatted,
    ...(series.length > 1 && { series }),
    ...(!!before && metric.value !== null && { delta: Math.round((metric.value - Number(before.value)) * 1e6) / 1e6 }),
    ...(tile.target !== null && { target: tile.target }),
    url: url(access.page.id),
  };
}

// ---- deadline: one due date ----

// A database's views, for the end of a range (#1295).
const viewList = (raw: string | null | undefined) => {
  const views = parse<View[]>(raw, []);
  return Array.isArray(views) ? views : [];
};

// A stored date as the answer gives it: a day as it is, a time as an
// instant (UTC ISO; a time without offset in the phone's zone).
function dueOf(value: Row["cells"][string], zone: string): { due: string; allDay: boolean; ms: number } | null {
  if (!validDateValue(value)) return null;
  if (!isTimed(value)) return { due: value.slice(0, 10), allDay: true, ms: Temporal.PlainDate.from(value.slice(0, 10)).add({ days: 1 }).toZonedDateTime({ timeZone: zone }).epochMilliseconds };
  try {
    const instant = hasOffset(value) ? Temporal.Instant.from(value) : instantOf(value, zone);
    return { due: instant.toString(), allDay: false, ms: instant.epochMilliseconds };
  } catch {
    return null;
  }
}

export async function deadlineData(ctx: Context, config: WidgetConfig<"deadline">) {
  const access = await requireAccess(ctx.user, config.pageId);
  const heading = headingOf(access);
  if (access.locked || access.encrypted) return { title: heading, ...status(access), url: url(access.page.id, config.rowId) };
  // `completable` (#1147): "deadline.done" can mark it done here – the
  // person may edit the page, and a record's database knows "done".
  const writable = rank[access.role] >= 2 && !access.page.locked;
  const answer = (title: string, due: ReturnType<typeof dueOf>, done: boolean, link: string, completable = writable) => ({
    title,
    page: heading,
    due: due?.due ?? null,
    allDay: due?.allDay ?? true,
    done,
    overdue: !done && !!due && due.ms <= ctx.now,
    completable,
    url: link,
  });
  if (config.taskKey) {
    // A document task (the page's own document, or a record's with rowId).
    if (config.rowId && access.page.kind === "database" && (await hiddenRowIds(ctx.user, access.page)).has(config.rowId))
      throw new HttpError(404, ct("Eintrag nicht gefunden.", "Record not found."));
    const t = docTasksTable;
    const tasks = (
      await orm
        .select({ idx: t.idx, text: t.text, due: t.due, checked: t.checked })
        .from(t)
        .where(and(eq(t.page_id, access.page.id), eq(t.row_id, config.rowId ?? "")))
        .orderBy(asc(t.idx))
        .limit(5000)
    ).filter((task) => taskKey(task.text) === config.taskKey);
    const task = tasks.find((t) => t.idx === config.index) ?? tasks[0];
    if (!task) throw new HttpError(404, ct("Aufgabe nicht gefunden.", "Task not found."));
    return answer(clip(task.text, 120), task.due ? dueOf(task.due, ctx.zone) : null, !!task.checked, url(access.page.id, config.rowId));
  }
  if (access.page.kind !== "database") throw new HttpError(400, ct("Keine Datenbank.", "Not a database."));
  const raw = await databaseOf(access.page.id);
  const fields = parse<Field[]>(raw?.fields, []);
  const settings = parse<DatabaseSettings | undefined>(raw?.settings, undefined);
  const shown = await visibleFields(ctx.user, access.page, fields);
  // Raw: the whole record row is read as a Row for visibleRows().
  const stored = await one<StoredWidgetRow>("SELECT * FROM rows WHERE id=? AND page_id=?", config.rowId ?? "", access.page.id);
  const [row] = stored ? await visibleRows(ctx.user, access.page, [decodeWidgetRow(stored)]) : [];
  if (!row) throw new HttpError(404, ct("Eintrag nicht gefunden.", "Record not found."));
  // The database's due date (a range's end, #1295) and done state, only
  // when the person may read them.
  const dueFound = recordDueField(shownDue(dueDates(fields, settings, viewList(raw?.views)), (f) => shown.some((s) => s.id === f.id)), row.cells);
  const due = dueFound ? dueOf(row.cells[dueFound.id], ctx.zone) : null;
  const rule = doneRule(fields, settings);
  const done = !!rule && shown.includes(rule.field) && isDone(rule, row.cells);
  return answer(rowTitle({ fields, shown }, row), due, done, url(access.page.id, row.id), writable && !!rule && shown.includes(rule.field));
}

// The index of a deadline's document task (its configuration may name only
// the key): the one at `index` with that key, else the first.
export async function deadlineTaskIndex(pageId: string, rowId: string | null | undefined, key: string, index?: number) {
  const tasks = (await all<{ idx: number; text: string }>("SELECT idx,text FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx LIMIT 5000", pageId, rowId ?? "")).filter(
    (t) => taskKey(t.text) === key,
  );
  return (tasks.find((t) => t.idx === index) ?? tasks[0])?.idx ?? null;
}

// ---- inbox: unread notifications ----

type InboxRow = { id: string; kind: string | null; body: string | null; page_id: string | null; row_id: string | null; thread_id: string | null; link: string | null; created_at: string };
export const inboxFilter = (filter: "all" | "mentions") => (filter === "mentions" ? " AND kind='mention'" : "");
const msOf = (sqlTime: string) => Date.parse(`${sqlTime.replace(" ", "T")}Z`);

// What the inbox shows, unread only, newest first: the page's (or record's)
// title with the line in the reader's language. Like the inbox and push:
// nothing of pages gone or no longer readable, records hidden from the
// reader or chat messages gone; behind a journal PIN or in an end-to-end
// encrypted space only that there is something.
export async function inboxData(ctx: Context, config: WidgetConfig<"inbox">) {
  const { user } = ctx;
  const where = `user_id=? AND push_only IS NULL AND read_at IS NULL${inboxFilter(config.filter)}`;
  const unread = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE ${where}`, user.id))?.n || 0);
  const rows = await all<InboxRow>(`SELECT id,kind,body,page_id,row_id,thread_id,link,created_at FROM notifications WHERE ${where} ORDER BY created_at DESC, seq DESC LIMIT 100`, user.id);
  const locale = contentLocale();
  const chat = rows.some((n) => !n.page_id && n.link?.startsWith("#chat/")) ? await import("@/modules/chat/chat-access") : null;
  const items: { id: string; title: string; text?: string; at: number; link: string }[] = [];
  for (const n of rows) {
    if (items.length >= config.max) break;
    const access = n.page_id ? await pageAccess(user, n.page_id) : null;
    if (n.page_id && !access) continue;
    if (access && n.row_id && (await hiddenRowIds(user, access.page)).has(n.row_id)) continue;
    if (chat && !n.page_id && n.link?.startsWith("#chat/") && !(await chat.chatLinkReadable(user.id, n.link))) continue;
    const line = clip(toPlain(localizedMessage(n.body || "", locale)), 160);
    const base = { id: n.id, at: msOf(n.created_at), link: notificationUrl(n) };
    if (access && (access.locked || access.encrypted)) {
      items.push({ ...base, title: headingOf(access) || ct("Geschützte Seite", "Protected page"), text: ct("Neue Mitteilung in einer geschützten Seite", "New notification in a protected page") });
      continue;
    }
    let title = access ? clip(access.page.title || untitled()) : "";
    if (access && n.row_id && access.page.kind === "database") {
      const fields = parse<Field[]>((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", access.page.id))?.fields, []);
      const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", n.row_id, access.page.id);
      const first = fields[0];
      const record = row && first && (await visibleFields(user, access.page, fields)).includes(first) ? clip(cellText(parse<Row["cells"]>(row.cells, {})[first.id])) : "";
      if (record) title = record;
    }
    items.push(title ? { ...base, title, ...(!!line && { text: line }) } : { ...base, title: line || ct("Mitteilung", "Notification") });
  }
  return { title: config.filter === "mentions" ? ct("Erwähnungen", "Mentions") : ct("Posteingang", "Inbox"), filter: config.filter, unread, items, url: "/#inbox" };
}

// ---- status: the instance's state (administrators) ----

export const STATUS_METRICS = ["activeNow", "requestsPerMinute", "errorRate", "errorsHour", "signinsToday"] as const;
type StatusMetric = (typeof STATUS_METRICS)[number];
const STATUS_URL = {
  health: "/#settings/instance",
  errors: "/#settings/instance/monitoring/errors",
  live: "/#settings/instance/monitoring",
  backup: "/#settings/instance/storage/backup",
  disk: "/#settings/instance/storage",
  database: "/#settings/instance/storage",
  quota: "/#settings/instance/storage",
} as const;

// What the legacy admin widgets showed (GET /api/mobile/admin-summary), one
// view per widget: numbers, states and codes only (the app words them).
// Everyone but the instance's administrators gets 403, decided anew on
// every refresh (isInstanceAdmin). The update check answers from its stored
// result: a refresh never reaches GitHub.
export async function statusData(ctx: Context, config: WidgetConfig<"status">) {
  if (!(await isInstanceAdmin(ctx.user))) throw new HttpError(403, ct("Nur für die Administration.", "Administrators only."));
  const [{ mobileAdminSummary }, { knownUpdate }] = await Promise.all([import("./mobile-admin"), import("@/modules/admin/update-check")]);
  const s = await mobileAdminSummary(
    ctx.now,
    await knownUpdate().catch((error) => {
      console.warn("Status widget: update check", error);
      return null;
    }),
  );
  const titles = {
    health: ct("Instanz", "Instance"),
    errors: ct("Fehler", "Errors"),
    live: ct("Live", "Live"),
    backup: ct("Sicherung", "Backup"),
    disk: ct("Festplatte", "Disk"),
    database: ct("Datenbank und Dateien", "Database and files"),
    quota: ct("Kontingent", "Quota"),
  };
  const base = { title: titles[config.show], show: config.show, state: s.health.state, at: s.at, url: STATUS_URL[config.show] };
  const disk = s.storage.disk;
  switch (config.show) {
    case "health":
      return {
        ...base,
        problems: s.health.problems,
        notices: s.health.notices,
        failingWorkers: s.health.failingWorkers,
        nearlyFull: s.health.nearlyFull,
        // The traffic light's other parts; null: statistics off / no disk figures.
        errorsHour: s.live?.errorsHour ?? null,
        errorRate: s.live?.errorRate ?? null,
        backup: s.backup,
        diskFree: disk && disk.total > 0 ? Math.round((disk.free / disk.total) * 1000) / 1000 : null,
        version: s.version,
        update: s.update,
      };
    case "errors":
      return s.live
        ? { ...base, metrics: true, errorsHour: s.live.errorsHour, errorRate: s.live.errorRate, requestsPerMinute: s.live.requestsPerMinute }
        : { ...base, metrics: false };
    case "live": {
      const metric: StatusMetric = STATUS_METRICS.find((value) => value === config.metric) ?? "activeNow";
      if (!s.live) return { ...base, metric, metrics: false };
      // Requests per hour, the last 24 hours, oldest first (null: not collected).
      return { ...base, metric, metrics: true, value: s.live[metric], series: s.live.requests24h.slice(-24) };
    }
    case "backup":
      return { ...base, ...s.backup };
    case "disk":
      return { ...base, unit: "bytes", used: disk ? disk.total - disk.free : null, total: disk?.total ?? null };
    case "database":
      return { ...base, unit: "bytes", used: s.storage.bytes, total: disk?.total ?? null };
    case "quota":
      // The fullest workspace with a quota: its share only, never its name.
      return { ...base, unit: "share", used: s.storage.fullestQuota, total: 1, nearlyFull: s.storage.nearlyFull, workspaces: s.storage.workspaces };
  }
}

// ---- Option lists ----

async function dashboardChoices(user: Identity) {
  const out: (ReturnType<typeof listedPage> & { widgets: { id: string; name: string }[] })[] = [];
  for (const page of await readablePages(user, ["dashboard"], 200)) {
    if (page.encrypted || page.pinLocked) continue;
    const tiles = parseTiles(await tilesOf(page.id)).filter((t) => t.type === "number");
    if (!tiles.length) continue;
    const widgets = await mapAsync(tiles, async (t) => {
      if (t.title) return { id: t.id, name: clip(t.title, 40) };
      const source = await pageAccess(user, "source" in t ? t.source : null);
      return { id: t.id, name: source && !source.locked && !source.encrypted ? clip(source.page.title || untitled(), 40) : ct("Kennzahl", "Key figure") };
    });
    out.push({ ...listedPage(page), widgets });
    if (out.length >= 100) break;
  }
  return out;
}

async function deadlineChoices(user: Identity, pageId: string | null) {
  const databases: ReturnType<typeof listedPage>[] = [];
  for (const page of await readablePages(user, ["database"], 400)) {
    if (page.encrypted || page.pinLocked) continue;
    const raw = await databaseOf(page.id);
    const fields = parse<Field[]>(raw?.fields, []);
    const due = dueField(fields, parse<DatabaseSettings | undefined>(raw?.settings, undefined), viewList(raw?.views));
    if (due && (await visibleFields(user, page, fields)).some((f) => f.id === due.id)) databases.push(listedPage(page));
    if (databases.length >= 100) break;
  }
  // The records of one database with a due date, the next first.
  let records: { id: string; title: string; due: string; done: boolean }[] | undefined;
  if (pageId) {
    const access = await requireAccess(user, pageId);
    if (access.page.kind === "database" && !access.locked && !access.encrypted) {
      const raw = await databaseOf(pageId);
      const fields = parse<Field[]>(raw?.fields, []);
      const settings = parse<DatabaseSettings | undefined>(raw?.settings, undefined);
      const shown = await visibleFields(user, access.page, fields);
      const due = shownDue(dueDates(fields, settings, viewList(raw?.views)), (f) => shown.some((s) => s.id === f.id));
      const rule = doneRule(fields, settings);
      if (due) {
        // Raw: whole record rows, read as Rows for visibleRows().
        const rows = await visibleRows(
          user,
          access.page,
          (await all<StoredWidgetRow>("SELECT * FROM rows WHERE page_id=? ORDER BY position LIMIT 2000", pageId)).map(decodeWidgetRow),
        );
        records = rows
          .flatMap((r) => {
            // A range whose end is empty on the record: its start (#1295).
            const value = r.cells[(recordDueField(due, r.cells) ?? due.field).id];
            return validDateValue(value) ? [{ id: r.id, title: rowTitle({ fields, shown }, r), due: value, done: !!rule && shown.includes(rule.field) && isDone(rule, r.cells) }] : [];
          })
          .sort((a, b) => Number(a.done) - Number(b.done) || a.due.localeCompare(b.due))
          .slice(0, 50);
      } else records = [];
    }
  }
  // The person's open document tasks with a due date ("Meine Aufgaben").
  const tasks = (await openTasksEverywhere(user))
    .filter((t) => t.due)
    .slice(0, 50)
    .map((t) => ({ pageId: t.pageId, rowId: t.rowId, index: t.index, taskKey: taskKey(t.text), text: clip(t.text, 80), due: t.due, page: clip(t.title || untitled(), 40) }));
  return { databases, ...(!!records && { records }), tasks };
}

export async function kindOptions(user: Identity, kind: Extract<WidgetKind, "event" | "reading" | "metric" | "deadline" | "inbox" | "status">, pageId: string | null) {
  const t = (de: string, en: string) => ct(de, en);
  switch (kind) {
    case "event":
      return {
        kind,
        calendars: (await calendarSourceList(user)).map((c) => ({ id: `${c.pageId}:${c.viewId}`, ...c })),
        within: [
          { id: "today", name: t("Heute", "Today") },
          { id: "48h", name: t("Nächste 48 Stunden", "Next 48 hours") },
          { id: "week", name: t("Diese Woche", "This week") },
        ],
        max: 3,
      };
    case "reading":
      return {
        kind,
        sources: [
          { id: "recent", name: t("Zuletzt geöffnet", "Recently opened") },
          { id: "library", name: t("Bücher der Bibliothek", "Library books") },
        ],
        max: 6,
      };
    case "metric":
      return { kind, dashboards: await dashboardChoices(user) };
    case "deadline":
      return { kind, ...(await deadlineChoices(user, pageId)) };
    case "inbox":
      return {
        kind,
        filters: [
          { id: "all", name: t("Alle Mitteilungen", "All notifications") },
          { id: "mentions", name: t("Nur Erwähnungen", "Mentions only") },
        ],
        max: 10,
      };
    case "status":
      return {
        kind,
        // false: not an administrator (the widget shows the refused state).
        available: await isInstanceAdmin(user),
        show: [
          { id: "health", name: t("Zustand", "Health") },
          { id: "errors", name: t("Fehler", "Errors") },
          { id: "live", name: t("Live-Zahl", "Live number") },
          { id: "backup", name: t("Letzte Sicherung", "Last backup") },
          { id: "disk", name: t("Festplatte", "Disk") },
          { id: "database", name: t("Datenbank und Dateien", "Database and files") },
          { id: "quota", name: t("Vollster Arbeitsbereich", "Fullest workspace") },
        ],
        metrics: [
          { id: "activeNow", name: t("Gerade aktiv", "Active now") },
          { id: "requestsPerMinute", name: t("Anfragen pro Minute", "Requests per minute") },
          { id: "errorRate", name: t("Fehlerrate (1 Std.)", "Error rate (1 h)") },
          { id: "errorsHour", name: t("Fehler (1 Std.)", "Errors (1 h)") },
          { id: "signinsToday", name: t("Anmeldungen heute", "Sign-ins today") },
        ],
      };
  }
}
