// The personal start page (modules/home/ui): which widgets it shows, in
// which order and size, with what settings, and how it looks. Only zod and
// plain data, so the browser and the server (modules/home/home-layout.ts) check a
// layout with the same rules.
//
// Stored per person and workspace (or as the person's default for all
// workspaces, or as a workspace's default for its members) as JSON with a
// `version`. parseLayout() reads every stored version and never throws:
// unknown widgets are dropped, broken settings fall back to their defaults.
// saveSchema() is the strict check for what the browser sends.
import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import { storedObject } from "@/modules/shared/stored-object";
import { homeWidgetKinds, type HomeWidgetKind } from "@/modules/shared/home-widget-kinds";
import { DUE_RANGES } from "@/modules/shared/due-range";
import { bindingsSchema } from "@/modules/shared/flowlet-bindings";

export const LAYOUT_VERSION = 1;
// Caps: widgets per start page, bytes of a stored layout, text of a note.
export const MAX_HOME_WIDGETS = 24;
export const MAX_LAYOUT_BYTES = 24_000;
export const MAX_NOTE_LENGTH = 4000;
export const MAX_LINKS = 20;
// The state a Flowlet widget keeps (its block data, JSON): far below a
// document block's 64 KB, as it lives in the layout (#1496).
export const MAX_FLOWLET_WIDGET_DATA = 4000;

// Widgets; new kinds go at the end. Server kinds get their data from
// POST /api/home/data (modules/home/home-widgets.ts), the others from the bootstrap.
export const serverWidgetKinds = ["tasks", "journal", "calendar", "database", "pinned", "focus", "habits", "counter", "activity", "stats", "instance", "myActivity", "study"] as const satisfies readonly HomeWidgetKind[];
export type ServerWidgetKind = (typeof serverWidgetKinds)[number];
export const isServerKind = (kind: HomeWidgetKind): kind is ServerWidgetKind => serverWidgetKinds.some((entry) => entry === kind);

// Width in the grid: one column, two, three, or the whole row. The grid has
// one column on phones, two on tablets and three or four on wide screens;
// a widget never gets wider than the grid.
export const widgetSizes = ["s", "m", "l", "full"] as const;
export type WidgetSize = (typeof widgetSizes)[number];

export const activityPeriods = ["week", "month", "year"] as const;
export type ActivityPeriod = (typeof activityPeriods)[number];

const uuid = z.uuid();
const viewId = z.string().min(1).max(100);
// #1029: the filters of My tasks (modules/tasks/my-tasks-filter.ts) a "Meine
// Aufgaben" widget keeps for itself – chosen in its own filter menu.
export const widgetTaskFiltersSchema = z
  .object({
    source: z.enum(["all", "documents", "databases"]),
    person: z.enum(["mine", "all", "own"]),
    range: z.enum(DUE_RANGES),
    done: z.boolean(),
  })
  .strict();
const title = z.string().trim().max(60).optional();
// Recently edited/viewed: at most 12 cards or rows, 24 in a row (#1495).
export const RECENT_MAX = 12;
export const RECENT_ROW_MAX = 24;
const count = (min: number, max: number, fallback: number) => z.number().int().min(min).max(max).default(fallback);
// Links of a bookmarks widget: web and mail addresses only.
export const linkUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(value), "Ungültige Adresse.");

// A Flowlet widget's state: JSON text of at most MAX_FLOWLET_WIDGET_DATA.
const flowletData = z
  .string()
  .max(MAX_FLOWLET_WIDGET_DATA)
  .refine((v) => {
    try {
      JSON.parse(v);
      return true;
    } catch {
      return false;
    }
  }, "Ungültige Daten.");

// Its bindings (modules/flowlets/flowlet-manifest.ts), as JSON text like a block's
// data-plugin-bindings: "" for none.
const flowletBindings = z
  .string()
  .max(MAX_FLOWLET_WIDGET_DATA)
  .refine((v) => {
    if (!v) return true;
    try {
      return bindingsSchema.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, "Ungültige Verknüpfung.");

export const widgetConfigs = {
  greeting: z.object({
    title,
    showDate: z.boolean().default(true),
    showMessage: z.boolean().default(true),
    // Own words under the greeting instead of the default line.
    message: z.string().trim().max(140).default(""),
  }),
  recent: z.object({
    title,
    mode: z.enum(["edited", "viewed"]).default("edited"),
    // "row" (#1495): one line of cards that scrolls sideways, up to 24.
    style: z.enum(["cards", "list", "row"]).default("cards"),
    max: count(2, RECENT_ROW_MAX, 4),
  }),
  quick: z.object({
    title,
    actions: z
      .array(z.enum(["page", "capture", "database", "journal", "whiteboard"]))
      .max(5)
      .default(["page", "capture", "database"]),
  }),
  pages: z.object({ title, spaceId: uuid.optional() }),
  favorites: z.object({ title, max: count(3, 20, 8) }),
  tasks: z.object({
    title,
    // "mine": the tasks of "My tasks" in this workspace; "view": the open
    // records of a database view (done by the database's done rule).
    source: z.enum(["mine", "view"]).default("mine"),
    pageId: uuid.optional(),
    viewId: viewId.optional(),
    // "due": overdue and due today.
    filter: z.enum(["due", "today", "overdue", "open"]).default("due"),
    // "mine" (#1029): My tasks' filters, set in the widget's own menu; none
    // yet: from `filter` (modules/tasks/home-task-filters.ts).
    mine: widgetTaskFiltersSchema.optional(),
    max: count(1, 10, 6),
  }),
  inbox: z.object({ title, unreadOnly: z.boolean().default(false), max: count(1, 10, 5) }),
  journal: z.object({ title, journalId: uuid.optional(), quickWrite: z.boolean().default(true) }),
  calendar: z.object({
    title,
    range: z.enum(["today", "3days", "week"]).default("week"),
    // Calendar and timeline views (also those synced with CalDAV, Google or
    // Microsoft 365); none: all of this workspace.
    sources: z.array(z.object({ pageId: uuid, viewId: viewId.optional() })).max(10).default([]),
    tasks: z.boolean().default(true),
    max: count(1, 10, 8),
    // Epoch ms: timed events that ended by then are left out before `max`
    // (the sidebar's Upcoming section).
    after: z.number().int().nonnegative().optional(),
    // "month" (#1495): a month grid with marks on days with events; `range`
    // and `max` are the list's. `month` (YYYY-MM) is only asked for by the
    // widget itself when paging, never saved: none is the month of today.
    display: z.enum(["list", "month"]).default("list"),
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  }),
  database: z.object({
    title,
    pageId: uuid.optional(),
    viewId: viewId.optional(),
    properties: z.array(z.string().min(1).max(100)).max(3).default([]),
    style: z.enum(["list", "table", "board"]).default("list"),
    max: count(1, 10, 6),
  }),
  pinned: z.object({ title, pageId: uuid.optional(), preview: z.boolean().default(true) }),
  capture: z.object({ title, targetId: uuid.optional() }),
  focus: z.object({ title, minutes: count(5, 120, 25) }),
  habits: z.object({ title, pageId: uuid.optional() }),
  counter: z.object({
    title,
    pageId: uuid.optional(),
    viewId: viewId.optional(),
    aggregate: z.enum(["count", "sum", "average"]).default("count"),
    fieldId: z.string().min(1).max(100).optional(),
    history: z.boolean().default(true),
  }),
  notes: z.object({ title, text: z.string().max(MAX_NOTE_LENGTH).default("") }),
  activity: z.object({ title, max: count(3, 15, 8), records: z.boolean().default(true) }),
  stats: z.object({ title }),
  links: z.object({
    title,
    links: z
      .array(z.object({ title: z.string().trim().max(80).default(""), url: linkUrl }))
      .max(MAX_LINKS)
      .default([]),
  }),
  instance: z.object({ title }),
  // Pages the person created and edited (modules/home/my-activity.ts), per week,
  // month or year – chosen on the widget itself (home.config).
  myActivity: z.object({ title, period: z.enum(activityPeriods).default("week") }),
  // "Fällige Karten" (docs/specs/flashcards.md §10.1): the decks with cards
  // due today – all, or the chosen ones.
  study: z.object({ title, pageIds: z.array(uuid).max(20).default([]) }),
  // A Flowlet's block (#1496, docs/specs/flowlets.md): which Flowlet and
  // block, its name as it was added, its bindings to databases and its
  // state. The Flowlet itself may be gone or switched off meanwhile – the
  // widget then shows a placeholder and keeps its settings.
  flowlet: z.object({
    title,
    pluginId: uuid.optional(),
    blockType: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).optional(),
    label: z.string().trim().max(80).default(""),
    bindings: flowletBindings.default(""),
    data: flowletData.default("null"),
  }),
} satisfies Record<HomeWidgetKind, z.ZodType>;
export type WidgetConfig<K extends HomeWidgetKind> = z.infer<(typeof widgetConfigs)[K]>;

// The size a widget gets when it is added.
export const defaultSizes = {
  greeting: "full",
  recent: "full",
  quick: "full",
  pages: "full",
  favorites: "s",
  tasks: "m",
  inbox: "m",
  journal: "m",
  calendar: "m",
  database: "m",
  pinned: "m",
  capture: "s",
  focus: "s",
  habits: "s",
  counter: "s",
  notes: "s",
  activity: "m",
  stats: "m",
  links: "s",
  instance: "s",
  myActivity: "m",
  study: "s",
  flowlet: "m",
} satisfies Record<HomeWidgetKind, WidgetSize>;

const widgetId = z.string().regex(/^[a-z0-9-]{1,40}$/i);
const widgetOption = <K extends HomeWidgetKind>(kind: K) =>
  z.object({ id: widgetId, kind: z.literal(kind), size: z.enum(widgetSizes), config: widgetConfigs[kind] });

export const widgetSchema = z.discriminatedUnion("kind", [
  widgetOption("greeting"),
  widgetOption("recent"),
  widgetOption("quick"),
  widgetOption("pages"),
  widgetOption("favorites"),
  widgetOption("tasks"),
  widgetOption("inbox"),
  widgetOption("journal"),
  widgetOption("calendar"),
  widgetOption("database"),
  widgetOption("pinned"),
  widgetOption("capture"),
  widgetOption("focus"),
  widgetOption("habits"),
  widgetOption("counter"),
  widgetOption("notes"),
  widgetOption("activity"),
  widgetOption("stats"),
  widgetOption("links"),
  widgetOption("instance"),
  widgetOption("myActivity"),
  widgetOption("study"),
  widgetOption("flowlet"),
]);
export type HomeWidget = { [K in HomeWidgetKind]: { id: string; kind: K; size: WidgetSize; config: WidgetConfig<K> } }[HomeWidgetKind];

// Header: nothing, a colour, a gradient or an image the person may see
// (a page cover or other image of this instance, /api/files/<id>).
export const headerGradients = ["dawn", "ocean", "forest", "dusk", "sand", "slate"] as const;
const fileUrl = /^\/api\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const headerSchema = z
  .object({
    type: z.enum(["none", "color", "gradient", "image"]).default("none"),
    value: z.string().max(120).default(""),
    // Vertical crop of an image, as with page covers.
    position: z.number().min(0).max(100).default(50),
  })
  .refine(
    (h) =>
      h.type === "none" ||
      (h.type === "color" && /^#[0-9a-f]{6}$/i.test(h.value)) ||
      (h.type === "gradient" && isOneOf(headerGradients, h.value)) ||
      (h.type === "image" && fileUrl.test(h.value)),
    "Ungültiger Kopfbereich.",
  );
export const appearanceSchema = z.object({
  header: headerSchema.default({ type: "none", value: "", position: 50 }),
  density: z.enum(["comfortable", "compact"]).default("comfortable"),
  background: z.enum(["none", "dots", "grid", "tint"]).default("none"),
  // An emoji for the start page (shown with the header), "" for none.
  icon: z
    .string()
    .max(32)
    .refine((v) => v === "" || (!/[<>"'`\\/]/.test(v) && [...v].length <= 8), "Ungültiges Symbol.")
    .default(""),
  width: z.enum(["normal", "wide"]).default("normal"),
});
export type HomeAppearance = z.infer<typeof appearanceSchema>;

export const layoutSchema = z.object({
  version: z.literal(LAYOUT_VERSION),
  widgets: z.array(widgetSchema).max(MAX_HOME_WIDGETS),
  appearance: appearanceSchema,
});
export type HomeLayout = { version: typeof LAYOUT_VERSION; widgets: HomeWidget[]; appearance: HomeAppearance };

const appearanceDefaults = (): HomeAppearance => appearanceSchema.parse({});

export function makeWidget<K extends HomeWidgetKind>(kind: K, id: string, config: Partial<WidgetConfig<K>> = {}, size?: WidgetSize): HomeWidget {
  return widgetSchema.parse({ id, kind, size: size ?? defaultSizes[kind], config });
}

// What everybody starts with: the start page as it always was – greeting,
// recently edited and viewed pages, quick starts and the workspace's pages.
export function defaultLayout(): HomeLayout {
  return {
    version: LAYOUT_VERSION,
    widgets: [
      makeWidget("greeting", "greeting"),
      makeWidget("recent", "recent"),
      makeWidget("recent", "visited", { mode: "viewed", style: "list", max: 8 }),
      makeWidget("quick", "quick"),
      makeWidget("pages", "pages"),
    ],
    appearance: appearanceDefaults(),
  };
}

// Any stored or received value as a valid layout. Version 0 (before the
// version field) was a plain list of widgets; a newer version than this
// code knows falls back to the default instead of losing data on save.
export function parseLayout(raw: JsonValue | undefined): HomeLayout {
  let value = raw;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      value = JSON.parse(text.data);
    } catch {
      return defaultLayout();
    }
  }
  if (Array.isArray(value)) value = { version: LAYOUT_VERSION, widgets: value };
  const input = storedObject.safeParse(value).data;
  if (!input) return defaultLayout();
  if (input.version !== undefined && input.version !== LAYOUT_VERSION) return defaultLayout();
  const widgets: HomeWidget[] = [];
  const ids = new Set<string>();
  for (const item of Array.isArray(input.widgets) ? input.widgets : []) {
    if (widgets.length >= MAX_HOME_WIDGETS) break;
    const widget = parseWidget(item);
    if (!widget) continue;
    // Two widgets with one id would share their data and settings.
    let id = widget.id;
    for (let n = 2; ids.has(id); n++) id = `${widget.id.slice(0, 36)}-${n}`;
    ids.add(id);
    widgets.push({ ...widget, id });
  }
  const appearance = appearanceSchema.safeParse(input.appearance ?? {});
  return {
    version: LAYOUT_VERSION,
    widgets,
    appearance: appearance.success ? appearance.data : repairAppearance(input.appearance),
  };
}
function parseWidget(item: JsonValue | undefined): HomeWidget | null {
  const parsed = widgetSchema.safeParse(item);
  if (parsed.success) return parsed.data;
  const w = storedObject.safeParse(item).data;
  if (!w) return null;
  if (!isOneOf(homeWidgetKinds, w.kind)) return null;
  const kind: HomeWidgetKind = w.kind;
  const id = widgetId.safeParse(w.id).data ?? `${kind}-${Math.random().toString(36).slice(2, 8)}`;
  const size = isOneOf(widgetSizes, w.size) ? w.size : defaultSizes[kind];
  // Keep the settings that are still valid, one by one.
  const schema: z.ZodObject<Record<string, z.ZodType>> = widgetConfigs[kind];
  const source = storedObject.safeParse(w.config).data ?? {};
  const kept: Record<string, JsonValue | undefined> = {};
  for (const [key, field] of Object.entries(schema.shape))
    if (key in source && field.safeParse(source[key]).success) kept[key] = source[key];
  return widgetSchema.safeParse({ id, kind, size, config: kept }).data ?? null;
}
function repairAppearance(raw: JsonValue | undefined): HomeAppearance {
  const out = appearanceDefaults();
  const stored = storedObject.safeParse(raw).data;
  if (!stored) return out;
  const appearanceFields = appearanceSchema.shape;
  for (const key of appearanceSchema.keyof().options) {
    const parsed = appearanceFields[key].safeParse(stored[key]);
    if (parsed.success) Object.assign(out, { [key]: parsed.data });
  }
  return out;
}

// Settings a widget changes on the start page itself, outside the editor
// (command home.config): only these keys, only for these kinds.
export const inlineConfigs = {
  myActivity: z.object({ period: z.enum(activityPeriods) }).strict(),
  tasks: z.object({ mine: widgetTaskFiltersSchema }).strict(),
  // A Flowlet's state and its bindings, as its block changes them.
  flowlet: z.object({ data: flowletData.optional(), bindings: flowletBindings.optional() }).strict(),
} satisfies Partial<Record<HomeWidgetKind, z.ZodObject>>;
export type InlineKind = keyof typeof inlineConfigs;

// What the browser sends when the person saves: strictly checked.
export const saveSchema = z.object({
  workspaceId: uuid,
  // "workspace": this workspace only; "personal": the person's default for
  // every workspace they have not set up on its own.
  scope: z.enum(["workspace", "personal"]).default("workspace"),
  layout: layoutSchema,
});
export function layoutBytes(layout: HomeLayout) {
  return new TextEncoder().encode(JSON.stringify(layout)).length;
}
