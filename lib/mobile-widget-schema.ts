// The shapes of the mobile widget API (lib/mobile-widgets.ts and
// lib/mobile-widget-actions.ts): kinds, their configuration per widget
// instance, the data request and the actions. Only zod, so the OpenAPI
// document (lib/openapi.ts) describes the API from the same schemas.
import { z } from "zod";

export const widgetKinds = [
  "capture",
  "tasks",
  "calendar",
  "pinned",
  "counter",
  "journal",
  "time",
  "mentions",
  "forms",
  "focus",
  "meeting",
  "jobs",
  "incident",
  // "Karten fällig" (docs/specs/flashcards.md §10.2): new kinds go at the end.
  "study",
  // Widgets 2026: next appointment, continue reading, a dashboard's key
  // figure, a deadline countdown.
  "event",
  "reading",
  "metric",
  "deadline",
  // #1147: the inbox (all notifications or mentions) and the instance's
  // state for its administrators (the legacy admin widgets as one kind).
  "inbox",
  "status",
  // #1158: the instance's state on one widget (administrators), unread
  // chats, the next call, journal days and pages of earlier years, and
  // today's task progress with its streak.
  "cockpit",
  "chat",
  "call",
  "onthisday",
  "progress",
] as const;
export type WidgetKind = (typeof widgetKinds)[number];

// Caps of every widget answer.
export const MAX_ITEMS = 10;
export const MAX_WIDGET_BYTES = 2048;
// Lists a large widget fills with ten rows: tasks and pages (about 6 tasks
// fit into 2 KB).
export const LIST_WIDGET_BYTES = 4096;
export const MAX_WIDGETS = 16;

const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const viewId = z.string().min(1).max(100);
const source = z.object({ pageId: uuid, viewId: viewId.optional() });

// ---- Configuration per kind (what the app stores per widget instance) ----

export const widgetConfigs = {
  capture: z.object({ targetId: uuid.optional() }),
  tasks: z.object({
    source: z.enum(["mine", "view", "page"]).default("mine"),
    pageId: uuid.optional(),
    viewId: viewId.optional(),
    filter: z.enum(["today", "overdue", "open"]).default("open"),
    max: z.number().int().min(1).max(MAX_ITEMS).default(5),
    // "Tags und Relationen zeigen" (#1033): each task with `context` (the
    // record it belongs to and its database) and `tags`.
    details: z.boolean().default(true).describe("Each task with `context` ({ title, database }: the record it belongs to – the record of a task in a record's document, a record's first related record) and `tags` (at most 3 tag names), only where the person may read them; left out when empty"),
  }),
  calendar: z.object({
    sources: z.array(source).max(10).default([]),
    range: z.enum(["today", "3days", "week"]).default("today"),
    tasks: z.boolean().default(true),
    max: z.number().int().min(1).max(MAX_ITEMS).default(MAX_ITEMS),
  }),
  pinned: z.object({
    // "recent": the pages the person opened last (app shortcuts on Android).
    mode: z.enum(["favorites", "page", "recent"]).default("favorites"),
    pageId: uuid.optional(),
    viewId: viewId.optional(),
    properties: z.array(z.string().min(1).max(100)).max(3).default([]),
    max: z.number().int().min(1).max(MAX_ITEMS).default(6),
  }),
  counter: z.object({
    pageId: uuid,
    viewId: viewId.optional(),
    aggregate: z.enum(["count", "sum", "average"]).default("count"),
    fieldId: z.string().min(1).max(100).optional(),
    groupFieldId: z.string().min(1).max(100).optional(),
    groupValue: z.string().max(500).optional(),
    history: z.boolean().default(true),
  }),
  journal: z.object({ journalId: uuid.optional(), habitsId: uuid.optional() }),
  time: z.object({}),
  mentions: z.object({
    show: z.enum(["all", "mentions", "assignments"]).default("all"),
    unreadOnly: z.boolean().default(true),
    max: z.number().int().min(1).max(MAX_ITEMS).default(5),
  }),
  forms: z.object({
    pageId: uuid,
    // The app's "last seen" (ms or ISO); default: the last 24 hours.
    since: z.union([z.number().int().min(0), z.iso.datetime({ offset: true })]).optional(),
    max: z.number().int().min(1).max(5).default(3),
  }),
  focus: z.object({}),
  meeting: z.object({ sources: z.array(source).max(10).default([]), journalId: uuid.optional() }),
  jobs: z.object({}),
  incident: z.object({}),
  // All decks, or the chosen ones.
  study: z.object({ pageIds: z.array(uuid).max(20).optional() }),
  // Calendars as the "calendar" widget's sources: "<pageId>:<viewId>" (or
  // a database's id alone: its default view); none: all calendars.
  event: z.object({
    calendars: z.array(z.string().regex(/^[0-9a-f-]{36}(:.{1,100})?$/i)).max(10).optional(),
    within: z.enum(["today", "48h", "week"]).default("48h"),
    showJoin: z.boolean().default(true),
    max: z.number().int().min(1).max(3).default(3),
  }),
  reading: z.object({ source: z.enum(["recent", "library"]).default("recent"), max: z.number().int().min(1).max(6).default(4) }),
  // A number tile of a dashboard (its id in dashboards.tiles).
  metric: z.object({ dashboardId: uuid, widgetId: z.string().min(1).max(40) }),
  // A record of a database (pageId + rowId) or a document task (pageId,
  // rowId of a record's document or none, taskKey and index as the tasks
  // widget's answer names them).
  deadline: z
    .object({ pageId: uuid, rowId: uuid.optional(), taskKey: z.string().min(1).max(64).optional(), index: z.number().int().min(0).max(5000).optional() })
    .refine((c) => !!c.rowId || !!c.taskKey, { message: "rowId or taskKey" }),
  // Unread inbox notifications, newest first: all of them or mentions only.
  inbox: z.object({ filter: z.enum(["all", "mentions"]).default("all"), max: z.number().int().min(1).max(MAX_ITEMS).default(5) }),
  // One view of the instance's state (administrators only); `metric` names
  // the live number for show "live" (unknown names: "activeNow").
  status: z.object({
    show: z.enum(["health", "backup", "disk", "database", "quota", "errors", "live"]).default("health"),
    metric: z.string().max(40).optional(),
  }),
  cockpit: z.object({}),
  chat: z.object({ max: z.number().int().min(1).max(MAX_ITEMS).default(5) }),
  // Calendars as the "calendar" widget's sources; none: all calendars.
  call: z.object({ sources: z.array(source).max(10).optional() }),
  onthisday: z.object({
    years: z.array(z.number().int().min(1).max(100)).min(1).max(10).default([1, 2, 5]),
    include: z.enum(["journal", "pages", "both"]).default("both"),
  }),
  progress: z.object({}),
} satisfies Record<WidgetKind, z.ZodType>;
export type WidgetConfig<K extends WidgetKind> = z.infer<(typeof widgetConfigs)[K]>;

export const dataRequestSchema = z.object({
  // The phone's day and time zone: "today" is the person's day.
  today: day.optional(),
  zone: z.string().max(100).optional(),
  lang: z.string().max(10).optional(),
  // `id` is echoed back so the app finds each answer. The apps send each
  // widget's settings key ("<kind>:<settings as JSON>"): with chosen pages
  // and views it is far longer than 100 characters (#1018). The body's own
  // limit (32 KB) bounds it.
  widgets: z
    .array(z.object({ id: z.string().max(4096).optional(), kind: z.enum(widgetKinds), config: z.record(z.string(), z.unknown()).default({}) }))
    .min(1)
    .max(MAX_WIDGETS),
});

// ---- Actions of widgets, Live Activities and Shortcuts ----

export const widgetActions = [
  "capture.note",
  "capture.task",
  "capture.upload",
  "capture.share",
  "task.complete",
  "habit.check",
  "journal.track",
  "timer.start",
  "timer.stop",
  "focus.start",
  "focus.stop",
  "mention.read",
  "mention.readAll",
  "meeting.note",
  // #1147
  "inbox.read",
  "inbox.readAll",
  "deadline.done",
] as const;
export type WidgetAction = (typeof widgetActions)[number];

const shorthand = {
  parse: z.boolean().optional(),
  today: day.optional(),
  locale: z.enum(["de", "en", "fr"]).optional(),
  zone: z.string().max(100).optional(),
};

// "+ Property" (flowplan#1936): values by property id for a new record of the
// database `targetId`, as GET /api/mobile/capture/fields lists them. More
// than the instance takes is ignored (lib/capture-fields.ts).
// `templateId` (#1937): a record template of it; null: none, missing: the default.
const captureFieldsInput = { fields: z.record(z.string().max(200), z.unknown()).optional(), templateId: uuid.nullable().optional() };

export const actionSchemas = {
  // `parse` (flowplan#1042): the title's shorthand ("morgen 15 Uhr", "jeden
  // Montag", "!1h", #tag, @name) is read as "Aufgabe hinzufügen …" reads
  // it (lib/personal-tasks.ts captureWithShorthand), with the device's
  // `today`, `locale` and `zone` – also when the capture arrives later.
  // `rowId` (#1930): an entry of the database `targetId`, appended to its text.
  "capture.note": z.object({ targetId: uuid, rowId: uuid.optional(), title: z.string().trim().min(1).max(300), text: z.string().max(20_000).optional(), due: day.optional(), ...captureFieldsInput, ...shorthand }),
  "capture.task": z.object({ targetId: uuid, rowId: uuid.optional(), title: z.string().trim().min(1).max(300), text: z.string().max(20_000).optional(), due: day.optional(), ...captureFieldsInput, ...shorthand }),
  "capture.upload": z.object({
    targetId: uuid,
    rowId: uuid.optional(),
    type: z.enum(["photo", "voice"]),
    title: z.string().trim().max(300).optional(),
    transcribe: z.boolean().default(true),
  }),
  // "Share" from another app (Android share target, iOS share extension):
  // text, a link and/or files (photos, PDFs) in one capture. Multipart with
  // any number of "file" parts up to SHARE_MAX_FILES, or JSON without files.
  "capture.share": z.object({
    targetId: uuid,
    title: z.string().trim().max(300).optional(),
    text: z.string().max(20_000).optional(),
    url: z.string().trim().max(2000).optional(),
  }),
  "task.complete": z.object({
    source: z.enum(["doc", "row"]),
    pageId: uuid,
    rowId: uuid.nullable().optional(),
    index: z.number().int().min(0).max(5000).optional(),
    // A document task: its position and its `key` from the widget's answer
    // (or its text, from app builds before the key).
    key: z.string().min(1).max(64).optional(),
    text: z.string().max(500).optional(),
    done: z.boolean().default(true),
  }),
  "habit.check": z.object({ pageId: uuid, fieldId: z.string().min(1).max(100), done: z.boolean(), today: day }),
  "journal.track": z.object({
    journalId: uuid,
    today: day,
    trackerId: z.string().regex(/^[a-z0-9-]{1,40}$/),
    value: z.union([z.number().min(-1e6).max(1e6), z.boolean(), z.null()]),
  }),
  "timer.start": z.object({ pageId: uuid, rowId: uuid, fieldId: z.string().min(1).max(500) }),
  "timer.stop": z.object({}),
  "focus.start": z.object({
    minutes: z.number().int().min(1).max(180).default(25),
    breakMinutes: z.number().int().min(0).max(60).default(5),
    pageId: uuid.optional(),
    rowId: uuid.optional(),
    fieldId: z.string().min(1).max(500).optional(),
  }),
  "focus.stop": z.object({}),
  "mention.read": z.object({ notificationId: z.string().min(1).max(100), read: z.boolean().default(true) }),
  "mention.readAll": z.object({}),
  "meeting.note": z.object({
    pageId: uuid,
    rowId: uuid,
    date: day,
    start: z.string().max(40),
    end: z.string().max(40).default(""),
    timed: z.boolean().default(true),
    zone: z.string().max(100).optional(),
    journalId: uuid.optional(),
  }),
  // One inbox notification read (or unread again), any kind.
  "inbox.read": z.object({ id: z.string().min(1).max(100), read: z.boolean().default(true) }),
  // Every unread notification of the inbox read, or only the mentions.
  "inbox.readAll": z.object({ filter: z.enum(["all", "mentions"]).default("all") }),
  // The deadline widget's record or document task done (or open again):
  // its configuration as the widget has it.
  "deadline.done": z
    .object({ pageId: uuid, rowId: uuid.optional(), taskKey: z.string().min(1).max(64).optional(), index: z.number().int().min(0).max(5000).optional(), done: z.boolean().default(true) })
    .refine((c) => !!c.rowId || !!c.taskKey, { message: "rowId or taskKey" }),
} satisfies Record<WidgetAction, z.ZodType>;
