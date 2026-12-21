// The person's sidebar (Notion-style): tabs, each with shortcut rows on top
// and sections below (favourites, collections, chat, the spaces …). Stored
// per person in users.sidebar_layout (modules/app-shell/user-sidebar-layout.ts,
// NULL: the default below), delivered with the bootstrap as `sidebarLayout`,
// written with profile.sidebarLayout. Browser and server read it alike.
//
// Every tab and row has a stable id of its own, independent of its kind:
// the built-in ones fixed (`home`, `sc-tasks`, `sec-spaces` …), the ones a
// person adds random. Kinds and fields this version does not know (written
// by a newer one) are kept as they are and only left out of the display, so
// an older client never deletes what a newer one wrote.
import { z } from "zod";
import { parsedJson, type JsonValue } from "./json-value";
import type { SidebarTabLayout } from "./sidebar-tab-types";

export const SIDEBAR_LAYOUT_MAX = {
  tabs: 12,
  rows: 40,
  bytes: 8192,
  limit: 50,
} as const;
export const SHORTCUT_ACTIONS = [
  "home",
  "search",
  "ask",
  "newPage",
  "meetings",
  "library",
  "inbox",
  "tasks",
  "journal",
  "study",
  "graph",
  "templates",
  "settings",
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
export const isShortcutAction = (
  value: string | undefined,
): value is ShortcutAction =>
  SHORTCUT_ACTIONS.some((action) => action === value);
export const SIDEBAR_TAB_KINDS = [
  "home",
  "meetings",
  "chat",
  "mail",
  "tasks",
  "custom",
] as const;
export const SIDEBAR_SECTION_KINDS = [
  "favorites",
  "spaces",
  "space",
  "collections",
  "chat",
  "recents",
  "upcoming",
  "databaseView",
  "private",
  "shared",
] as const;

const rowId = z.string().regex(/^[A-Za-z0-9_-]{1,24}$/);
const kind = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,23}$/);
const ref = z.string().min(1).max(64);
const label = z.string().max(60);

const shortcutSchema = z
  .object({
    id: rowId,
    kind,
    action: z.string().max(24).optional(),
    pageId: ref.optional(),
    workspaceId: ref.optional(),
  })
  .catchall(parsedJson)
  .refine(
    (s) => s.kind !== "action" || !!s.action,
    "An action shortcut names its action",
  )
  .refine(
    (s) => s.kind !== "page" || (!!s.pageId && !!s.workspaceId),
    "A page shortcut names its page and workspace",
  );
const sectionSchema = z
  .object({
    id: rowId,
    kind,
    spaceId: ref.optional(),
    pageId: ref.optional(),
    viewId: ref.optional(),
    workspaceId: ref.optional(),
    limit: z.number().int().min(1).max(SIDEBAR_LAYOUT_MAX.limit).optional(),
    // How its entries are ordered (Sort): "edited" the last edited first,
    // absent the manual order; a value of a later version is kept and
    // read as manual.
    sort: z.string().max(24).optional(),
    name: label.optional(),
  })
  .catchall(parsedJson)
  .refine(
    (s) => s.kind !== "space" || !!s.spaceId,
    "A space section names its space",
  )
  .refine(
    (s) =>
      s.kind !== "databaseView" ||
      (!!s.workspaceId && !!s.pageId && !!s.viewId),
    "A database view section names its workspace, page and view",
  );
const tabSchema = z
  .object({
    id: rowId,
    kind,
    name: label.optional(),
    icon: z.string().max(40).optional(),
    shortcuts: z.array(shortcutSchema).max(SIDEBAR_LAYOUT_MAX.rows),
    sections: z.array(sectionSchema).max(SIDEBAR_LAYOUT_MAX.rows),
  })
  .catchall(parsedJson);
// The strict form: what a write must be (profile.sidebarLayout answers 400
// otherwise – a broken or oversized layout is never replaced by the default).
export const sidebarLayoutSchema = z
  .object({
    v: z.literal(1),
    tabs: z.array(tabSchema).min(1).max(SIDEBAR_LAYOUT_MAX.tabs),
    // "Hide tab names": every tab shows only its icon.
    hideTabNames: z.boolean().optional(),
  })
  .catchall(parsedJson)
  .superRefine((layout, ctx) => {
    const ids = layout.tabs.flatMap((tab) => [
      tab.id,
      ...tab.shortcuts.map((s) => s.id),
      ...tab.sections.map((s) => s.id),
    ]);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: "custom",
        message: "Every tab and row has an id of its own",
      });
    if (
      new TextEncoder().encode(JSON.stringify(layout)).length >
      SIDEBAR_LAYOUT_MAX.bytes
    )
      ctx.addIssue({
        code: "custom",
        message: `At most ${SIDEBAR_LAYOUT_MAX.bytes} bytes`,
      });
  });
// A received layout is checked for size and depth before the schema reads it:
// the schema's JSON check of unknown fields recurses, so a value nested
// thousands of levels deep would overflow the stack (HTTP 500) instead of
// answering 400.
const MAX_DEPTH = 32;
function jsonWithinLimits(text: string): boolean {
  if (new TextEncoder().encode(text).length > SIDEBAR_LAYOUT_MAX.bytes)
    return false;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") {
      if (++depth > MAX_DEPTH) return false;
    } else if (c === "}" || c === "]") depth--;
  }
  return true;
}
const withinLimits = z.custom<JsonValue>(
  (value) => {
    try {
      const text = JSON.stringify(value);
      return text !== undefined && jsonWithinLimits(text);
    } catch {
      return false;
    }
  },
  {
    message: `At most ${SIDEBAR_LAYOUT_MAX.bytes} bytes and ${MAX_DEPTH} levels`,
  },
);
// What profile.sidebarLayout reads from a request.
export const sidebarLayoutInput = withinLimits.pipe(sidebarLayoutSchema);
export type SidebarShortcut = z.output<typeof shortcutSchema>;
export type SidebarSection = z.output<typeof sectionSchema>;
export type SidebarLayoutTab = z.output<typeof tabSchema>;
export type SidebarLayout = z.output<typeof sidebarLayoutSchema>;

// The built-in tabs and rows, with their fixed ids.
export const HOME_TAB_ID = "home";
export const MEETINGS_TAB_ID = "meetings";
const action = (id: string, name: ShortcutAction): SidebarShortcut => ({
  id,
  kind: "action",
  action: name,
});
const section = (id: string, name: string): SidebarSection => ({
  id,
  kind: name,
});
export function defaultSidebarLayout(): SidebarLayout {
  return {
    v: 1,
    tabs: [
      {
        id: HOME_TAB_ID,
        kind: "home",
        shortcuts: [
          action("sc-tasks", "tasks"),
          action("sc-library", "library"),
          action("sc-new-page", "newPage"),
        ],
        sections: [
          section("sec-favorites", "favorites"),
          section("sec-collections", "collections"),
          section("sec-chat", "chat"),
          section("sec-spaces", "spaces"),
        ],
      },
      { id: MEETINGS_TAB_ID, kind: "meetings", shortcuts: [], sections: [] },
    ],
  };
}
// An id for a tab or row a person adds (P2 onwards).
export const newSidebarRowId = () =>
  `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// Two layouts are the same when their JSON is, whatever the order of keys.
function canonical(value: JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && z.util.isObject(value))
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}
export const sameSidebarLayout = (a: SidebarLayout, b: SidebarLayout) =>
  canonical(a) === canonical(b);
export const isDefaultSidebarLayout = (layout: SidebarLayout) =>
  sameSidebarLayout(layout, defaultSidebarLayout());

// What a stored or received value means, leniently: a valid layout as it
// is; otherwise the tabs and rows that are valid (an id seen before drops
// out), and the default when none is left or the value is no layout at
// all. A string is read as JSON (the column).
const loose = z
  .object({ v: z.literal(1), tabs: z.array(parsedJson) })
  .catchall(parsedJson);
const looseTab = tabSchema.extend({
  shortcuts: z.array(parsedJson),
  sections: z.array(parsedJson),
});
// A section of an older version may hold any `sort` (null among them): a
// value that is no sort is left out rather than costing the section.
function withoutBrokenSort(row: JsonValue): JsonValue {
  if (row === null || Array.isArray(row) || !z.util.isObject(row) || !("sort" in row)) return row;
  if (sectionSchema.shape.sort.safeParse(row.sort).success) return row;
  const { sort: _broken, ...rest } = row;
  return rest;
}
export function sidebarLayoutOf(value: JsonValue | undefined): SidebarLayout {
  let input = value;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      input = parsedJson.parse(JSON.parse(text.data));
    } catch {
      return defaultSidebarLayout();
    }
  }
  const strict = sidebarLayoutSchema.safeParse(input);
  if (strict.success) return strict.data;
  const doc = loose.safeParse(input);
  if (!doc.success) return defaultSidebarLayout();
  const seen = new Set<string>();
  const fresh = (id: string) => !seen.has(id) && !!seen.add(id);
  const tabs: SidebarLayoutTab[] = [];
  for (const raw of doc.data.tabs) {
    const tab = looseTab.safeParse(raw).data;
    if (!tab || tabs.length >= SIDEBAR_LAYOUT_MAX.tabs || !fresh(tab.id))
      continue;
    const shortcuts = tab.shortcuts
      .flatMap((row) => shortcutSchema.safeParse(row).data ?? [])
      .filter((row) => fresh(row.id));
    const sections = tab.sections
      .flatMap((row) => sectionSchema.safeParse(withoutBrokenSort(row)).data ?? [])
      .filter((row) => fresh(row.id));
    tabs.push({
      ...tab,
      shortcuts: shortcuts.slice(0, SIDEBAR_LAYOUT_MAX.rows),
      sections: sections.slice(0, SIDEBAR_LAYOUT_MAX.rows),
    });
  }
  // A broken "hide tab names" is left out rather than costing the layout.
  const { hideTabNames, ...rest } = doc.data;
  const salvage: JsonValue = { ...rest, tabs };
  const hidden = z.boolean().safeParse(hideTabNames);
  if (hidden.success) salvage.hideTabNames = hidden.data;
  const salvaged = sidebarLayoutSchema.safeParse(salvage);
  return salvaged.success ? salvaged.data : defaultSidebarLayout();
}

// The older tab layout (users.sidebar_tab_layout, modules/chat/sidebar-tabs.ts)
// and this one, both ways: only the order of the built-in Home ("pages")
// and Meetings ("calendar") tabs carries over.
const legacyIdOf = (tabId: string) =>
  tabId === HOME_TAB_ID
    ? "pages"
    : tabId === MEETINGS_TAB_ID
      ? "calendar"
      : null;
// The built-in Home and Meetings tabs in the older layout's order, in the
// places they hold; every other tab and row stays as it is.
export function withLegacyTabOrder(
  layout: SidebarLayout,
  legacy: SidebarTabLayout,
): SidebarLayout {
  const slots = layout.tabs.flatMap((tab, at) => (
    legacyIdOf(tab.id) ? [at] : []),
  );
  if (slots.length < 2) return layout;
  const rank = (tab: SidebarLayoutTab) =>
    legacy.order.findIndex((id) => id === legacyIdOf(tab.id));
  const ordered = slots
    .map((at) => layout.tabs[at])
    .sort((a, b) => rank(a) - rank(b));
  const tabs = [...layout.tabs];
  slots.forEach((slot, k) => (tabs[slot] = ordered[k]));
  return { ...layout, tabs };
}
// A person who never saved a layout: the default in their older order.
export const sidebarLayoutFromLegacy = (legacy: SidebarTabLayout) =>
  withLegacyTabOrder(defaultSidebarLayout(), legacy);
// The older layout as older clients should see it: Pages and Calendar in
// the order Home and Meetings have here, the rest as stored.
export function legacyTabLayoutOf(
  legacy: SidebarTabLayout,
  layout: SidebarLayout,
): SidebarTabLayout {
  const home = layout.tabs.findIndex((tab) => tab.id === HOME_TAB_ID);
  const meetings = layout.tabs.findIndex((tab) => tab.id === MEETINGS_TAB_ID);
  const pages = legacy.order.indexOf("pages");
  const calendar = legacy.order.indexOf("calendar");
  if (
    home < 0 ||
    meetings < 0 ||
    pages < 0 ||
    calendar < 0 ||
    home < meetings === pages < calendar
  )
    return legacy;
  const order = [...legacy.order];
  order[pages] = "calendar";
  order[calendar] = "pages";
  return { order, hidden: [...legacy.hidden] };
}

// What shows: the tabs this version knows and can show here – Home and
// custom tabs always, Meetings while calendar or meetings are on. Unknown
// kinds are skipped (kept in the layout). With none left, the default Home
// tab stands in, so there is always one.
// `chat`: the Chat tab (P3) shows only while the chat is on; `mail`: the
// Mail tab only while the instance offers the mail client (docs/specs/mail.md).
export type SidebarAvailability = { calendar: boolean; chat?: boolean; mail?: boolean };
// Whether a section of this kind can show here (and "+ Add section" offers
// it): the chat while it is on, upcoming meetings and events while the
// calendar or meetings are (both never for guests: `available`); kinds of
// later versions never.
export function sectionKindAvailable(kind: string, available: SidebarAvailability): boolean {
  if (kind === "chat") return !!available.chat;
  if (kind === "upcoming") return available.calendar;
  return SIDEBAR_SECTION_KINDS.some((known) => known === kind);
}
export function visibleSidebarTabs(
  layout: SidebarLayout,
  available: SidebarAvailability,
): SidebarLayoutTab[] {
  const shown = layout.tabs.filter(
    (tab) =>
      tab.kind === "home" ||
      tab.kind === "custom" ||
      (tab.kind === "meetings" && available.calendar) ||
      (tab.kind === "chat" && !!available.chat) ||
      (tab.kind === "mail" && !!available.mail),
  );
  return shown.length ? shown : defaultSidebarLayout().tabs.slice(0, 1);
}
// The tabs listed one below the other when there is no tab row (the tabs
// are off, or only one shows): Meetings and Mail are left out beside
// others – the month and events, the mail folders belong in a tab – unless
// rows were added to them, and shown when one is the only one.
export function stackedSidebarTabs(
  visible: readonly SidebarLayoutTab[],
): SidebarLayoutTab[] {
  const listed = visible.filter((tab) => (tab.kind !== "meetings" && tab.kind !== "mail") || tab.shortcuts.length + tab.sections.length > 0);
  return listed.length ? listed : [...visible];
}
// The tab in effect: the chosen one while it shows, else the first. Only
// exact ids: the older names a device stored ("pages", "calendar") are
// turned into ids once, when read (sidebar-layout-client.ts), so a custom
// tab may carry those ids too.
export function resolveSidebarTabId(
  chosen: string | null,
  shown: readonly string[],
): string {
  return chosen && shown.includes(chosen) ? chosen : (shown[0] ?? HOME_TAB_ID);
}
// A tab name stored on a device before the layout, as a tab id.
export const tabIdOfStored = (stored: string): string =>
  stored === "pages"
    ? HOME_TAB_ID
    : stored === "calendar"
      ? MEETINGS_TAB_ID
      : stored;

// Changes, each a pure function of the layout it is made on – so a change
// refused as made on an older layout (409) is simply made again on the
// fresh one (modules/app-shell/ui/sidebar/sidebar-layout-client.ts).
export type SidebarLayoutOp = {
  name: string;
  apply: (layout: SidebarLayout) => SidebarLayout;
  // Made on a layout it no longer fits (a delete confirmed for rows that
  // changed meanwhile): the error it is refused with; `apply` then changes
  // nothing there. The queue drops it and goes on.
  refused?: (layout: SidebarLayout) => Error | null;
  // Saved: the layout it was made on (the server's base).
  saved?: (base: SidebarLayout) => void;
};
// A tab moved one place left (-1) or right (+1) among the tabs shown (the
// others keep their places between them), or to the place of another shown
// tab (`to`, a drop on that tab: before it moving left, after it moving
// right). The tabs shown are worked out from the layout the move is made
// on, so a move made again on a newer layout (after a 409) takes the
// neighbour there, not the one it had when asked. Unchanged when there is
// no such place.
export type SidebarTabStep = -1 | 1 | { to: string };
export function moveSidebarLayoutTab(
  layout: SidebarLayout,
  tabId: string,
  available: SidebarAvailability,
  step: SidebarTabStep,
): SidebarLayout {
  const shown = visibleSidebarTabs(layout, available).map((tab) => tab.id);
  const from = shown.indexOf(tabId);
  if (from < 0 || !layout.tabs.some((tab) => tab.id === tabId)) return layout;
  const target = step === -1 || step === 1 ? shown[from + step] : step.to;
  if (
    !target ||
    target === tabId ||
    !shown.includes(target) ||
    !layout.tabs.some((tab) => tab.id === target)
  )
    return layout;
  const right = shown.indexOf(target) > from;
  const moving = layout.tabs.find((tab) => tab.id === tabId)!;
  const tabs = layout.tabs.filter((tab) => tab.id !== tabId);
  tabs.splice(
    tabs.findIndex((tab) => tab.id === target) + (right ? 1 : 0),
    0,
    moving,
  );
  return { ...layout, tabs };
}
export const moveTabOp = (
  tabId: string,
  available: SidebarAvailability,
  step: SidebarTabStep,
): SidebarLayoutOp => ({
  name: "moveTab",
  apply: (layout) => moveSidebarLayoutTab(layout, tabId, available, step),
});

// Rows (P2): shortcuts and sections, each list of a tab on its own. Every
// change names its rows by id and the tab it saw them in, and does nothing
// when the row is no longer there (gone, or moved to another tab meanwhile),
// so made again on a newer layout it never touches anything else; rows it
// does not know (a later version's) keep their places and fields.
export type SidebarRowList = "shortcuts" | "sections";
export type SidebarRow = SidebarShortcut | SidebarSection;
// Where a row is: its tab, its list and its place there. With `tabId`
// only in that tab.
export function findSidebarRow(layout: SidebarLayout, rowId: string, tabId?: string): { tab: SidebarLayoutTab; list: SidebarRowList; index: number } | null {
  for (const tab of layout.tabs) {
    if (tabId !== undefined && tab.id !== tabId) continue;
    for (const list of ["shortcuts", "sections"] as const) {
      const index = tab[list].findIndex((row) => row.id === rowId);
      if (index >= 0) return { tab, list, index };
    }
  }
  return null;
}
// Whether a shown tab is one of the layout's own – the Home put in when no
// tab of the layout shows (visibleSidebarTabs) is not, and its rows are not
// edited (they would change a hidden tab's rows of the same id).
export const isStoredSidebarTab = (layout: SidebarLayout, tab: SidebarLayoutTab) => layout.tabs.some((own) => own.id === tab.id && own.kind === tab.kind);
const withTab = (layout: SidebarLayout, tabId: string, change: (tab: SidebarLayoutTab) => SidebarLayoutTab): SidebarLayout => ({
  ...layout,
  tabs: layout.tabs.map((tab) => (tab.id === tabId ? change(tab) : tab)),
});
const withRows = (tab: SidebarLayoutTab, list: SidebarRowList, rows: SidebarRow[]): SidebarLayoutTab =>
  list === "shortcuts"
    ? { ...tab, shortcuts: rows.flatMap((row) => shortcutSchema.safeParse(row).data ?? []) }
    : { ...tab, sections: rows.flatMap((row) => sectionSchema.safeParse(row).data ?? []) };

// Why a layout cannot be saved (the caps of SIDEBAR_LAYOUT_MAX), or null.
export type SidebarLayoutProblem = "tabs" | "rows" | "bytes" | "invalid";
export function sidebarLayoutProblem(layout: SidebarLayout): SidebarLayoutProblem | null {
  if (sidebarLayoutSchema.safeParse(layout).success) return null;
  if (layout.tabs.length > SIDEBAR_LAYOUT_MAX.tabs) return "tabs";
  if (layout.tabs.some((tab) => tab.shortcuts.length > SIDEBAR_LAYOUT_MAX.rows || tab.sections.length > SIDEBAR_LAYOUT_MAX.rows)) return "rows";
  if (new TextEncoder().encode(JSON.stringify(layout)).length > SIDEBAR_LAYOUT_MAX.bytes) return "bytes";
  return "invalid";
}

// The built-in sections: each at most once in the whole layout, like the
// sections of recent pages, upcoming meetings and the private and shared
// spaces.
export const BUILT_IN_SECTIONS: readonly string[] = ["favorites", "collections", "spaces", "chat"];
export const ONCE_SECTIONS: readonly string[] = [...BUILT_IN_SECTIONS, "recents", "upcoming", "private", "shared"];
// The row already in the layout that `row` would repeat: a section kept
// once anywhere, a space's section anywhere, a database view's section
// (the same view of the same page) anywhere, the same place or page as a
// shortcut in the same tab. Null when it repeats nothing.
export function sidebarRowTwin(layout: SidebarLayout, tabId: string, list: SidebarRowList, row: SidebarRow): { tab: SidebarLayoutTab; row: SidebarRow } | null {
  for (const tab of layout.tabs) {
    if (list === "sections")
      for (const own of tab.sections) {
        if (ONCE_SECTIONS.includes(row.kind) && own.kind === row.kind) return { tab, row: own };
        if (row.kind === "space" && own.kind === "space" && own.spaceId === row.spaceId) return { tab, row: own };
        if (row.kind === "databaseView" && own.kind === "databaseView" && own.pageId === row.pageId && own.viewId === row.viewId && own.workspaceId === row.workspaceId) return { tab, row: own };
      }
    if (list === "shortcuts" && tab.id === tabId)
      for (const own of tab.shortcuts) {
        if (row.kind === "action" && own.kind === "action" && own.action === row.action) return { tab, row: own };
        if (row.kind === "page" && own.kind === "page" && own.pageId === row.pageId && own.workspaceId === row.workspaceId) return { tab, row: own };
      }
  }
  return null;
}

// A row added at the end of a tab's list (or at `index`), with the id it
// was given when the person added it. Nothing when the tab is gone, the
// row is there already (made again after a 409) or it would repeat
// another (sidebarRowTwin: two devices adding Collections on the same
// layout keep one).
export function addSidebarRow(layout: SidebarLayout, tabId: string, list: SidebarRowList, row: SidebarRow, index?: number): SidebarLayout {
  if (findSidebarRow(layout, row.id) || !layout.tabs.some((tab) => tab.id === tabId) || sidebarRowTwin(layout, tabId, list, row)) return layout;
  return withTab(layout, tabId, (tab) => {
    const rows: SidebarRow[] = [...tab[list]];
    rows.splice(index === undefined ? rows.length : Math.max(0, Math.min(index, rows.length)), 0, row);
    return withRows(tab, list, rows);
  });
}
export const addRowOp = (tabId: string, list: SidebarRowList, row: SidebarRow, index?: number): SidebarLayoutOp => ({
  name: "addRow",
  apply: (layout) => addSidebarRow(layout, tabId, list, row, index),
});
// A new action shortcut, a page shortcut or a section, each with a new id.
export const newActionShortcut = (name: ShortcutAction): SidebarShortcut => ({ id: newSidebarRowId(), kind: "action", action: name });
export const newPageShortcut = (pageId: string, workspaceId: string): SidebarShortcut => ({ id: newSidebarRowId(), kind: "page", pageId, workspaceId });
export const newSection = (kind: string, spaceId?: string): SidebarSection => (spaceId ? { id: newSidebarRowId(), kind, spaceId } : { id: newSidebarRowId(), kind });
export const newDatabaseViewSection = (workspaceId: string, pageId: string, viewId: string): SidebarSection => ({ id: newSidebarRowId(), kind: "databaseView", workspaceId, pageId, viewId });

// A row taken out of the sidebar.
export function removeSidebarRow(layout: SidebarLayout, tabId: string, rowId: string): SidebarLayout {
  const at = findSidebarRow(layout, rowId, tabId);
  if (!at) return layout;
  return withTab(layout, tabId, (tab) => withRows(tab, at.list, tab[at.list].filter((row) => row.id !== rowId)));
}
export const removeRowOp = (tabId: string, rowId: string): SidebarLayoutOp => ({
  name: "removeRow",
  apply: (layout) => removeSidebarRow(layout, tabId, rowId),
});

// A row moved within its list: one place up (-1) or down (+1) among the
// rows `shown` lets through (the others keep their places between them –
// worked out on the layout the move is made on), or to the place of
// another row of the same list (`to`, a drop: before it moving up, after
// it moving down). Nothing when there is no such place.
export type SidebarRowStep = -1 | 1 | { to: string };
export function moveSidebarRow(layout: SidebarLayout, tabId: string, rowId: string, step: SidebarRowStep, shown: (row: SidebarRow) => boolean = () => true): SidebarLayout {
  const at = findSidebarRow(layout, rowId, tabId);
  if (!at) return layout;
  const rows: SidebarRow[] = at.tab[at.list];
  const visible = rows.filter((row) => row.id === rowId || shown(row)).map((row) => row.id);
  const from = visible.indexOf(rowId);
  const target = step === -1 || step === 1 ? visible[from + step] : step.to;
  if (!target || target === rowId || !rows.some((row) => row.id === target)) return layout;
  const down = rows.findIndex((row) => row.id === target) > at.index;
  const moving = rows[at.index];
  const rest = rows.filter((row) => row.id !== rowId);
  rest.splice(rest.findIndex((row) => row.id === target) + (down ? 1 : 0), 0, moving);
  return withTab(layout, tabId, (tab) => withRows(tab, at.list, rest));
}
export const moveRowOp = (tabId: string, rowId: string, step: SidebarRowStep, shown?: (row: SidebarRow) => boolean): SidebarLayoutOp => ({
  name: "moveRow",
  apply: (layout) => moveSidebarRow(layout, tabId, rowId, step, shown),
});

// A row moved to the end of the same list of another tab, keeping its id
// and settings.
export function moveSidebarRowToTab(layout: SidebarLayout, fromTabId: string, rowId: string, toTabId: string): SidebarLayout {
  const at = findSidebarRow(layout, rowId, fromTabId);
  if (!at || fromTabId === toTabId || !layout.tabs.some((tab) => tab.id === toTabId)) return layout;
  const row = at.tab[at.list][at.index];
  const removed = removeSidebarRow(layout, fromTabId, rowId);
  return withTab(removed, toTabId, (tab) => withRows(tab, at.list, [...tab[at.list], row]));
}
export const moveRowToTabOp = (fromTabId: string, rowId: string, toTabId: string): SidebarLayoutOp => ({
  name: "moveRowToTab",
  apply: (layout) => moveSidebarRowToTab(layout, fromTabId, rowId, toTabId),
});

// How many entries a section lists (Show N); undefined: all of them.
export const SECTION_LIMITS = [3, 5, 10] as const;
export function setSidebarRowLimit(layout: SidebarLayout, tabId: string, rowId: string, limit: number | undefined): SidebarLayout {
  const at = findSidebarRow(layout, rowId, tabId);
  if (!at || at.list !== "sections") return layout;
  return withTab(layout, tabId, (tab) =>
    withRows(
      tab,
      "sections",
      tab.sections.map((row) => {
        if (row.id !== rowId) return row;
        const { limit: _old, ...rest } = row;
        return limit === undefined ? rest : { ...rest, limit };
      }),
    ),
  );
}
export const setLimitOp = (tabId: string, rowId: string, limit: number | undefined): SidebarLayoutOp => ({
  name: "setLimit",
  apply: (layout) => setSidebarRowLimit(layout, tabId, rowId, limit),
});
// The sections whose entries Show N limits.
export const LIMITED_SECTIONS: readonly string[] = ["favorites", "collections", "chat", "spaces", "space", "recents", "upcoming", "databaseView", "private", "shared"];
// The sections that list a few entries until the person chooses: the
// chat's direct conversations, recent pages, upcoming meetings and a
// database view's rows. Their "All" is stored as the cap.
const DEFAULT_LIMITS = new Map([
  ["chat", 8],
  ["recents", 5],
  ["upcoming", 5],
  ["databaseView", 5],
]);
export const sectionDefaultLimit = (kind: string): number | undefined => DEFAULT_LIMITS.get(kind);
// A section's limit as drawn: undefined lists all; a section with a
// default (`fallback`) keeps it without a limit, and its "All" (stored as
// the cap, since no limit means the default there) lists all of them.
export const shownLimit = (limit: number | undefined, fallback?: number): number | undefined =>
  limit === undefined ? fallback : limit >= SIDEBAR_LAYOUT_MAX.limit ? undefined : limit;

// Sort (sections that list pages in an order of their own): the last
// edited first, or (undefined) the manual order.
export type SidebarSectionSort = "edited";
export const SORTED_SECTIONS: readonly string[] = ["favorites"];
export const sectionSortOf = (row: { sort?: string }): SidebarSectionSort | undefined => (row.sort === "edited" ? "edited" : undefined);
export function setSidebarRowSort(layout: SidebarLayout, tabId: string, rowId: string, sort: SidebarSectionSort | undefined): SidebarLayout {
  const at = findSidebarRow(layout, rowId, tabId);
  if (!at || at.list !== "sections") return layout;
  return withTab(layout, tabId, (tab) =>
    withRows(
      tab,
      "sections",
      tab.sections.map((row) => {
        if (row.id !== rowId) return row;
        const { sort: _old, ...rest } = row;
        return sort === undefined ? rest : { ...rest, sort };
      }),
    ),
  );
}
export const setSortOp = (tabId: string, rowId: string, sort: SidebarSectionSort | undefined): SidebarLayoutOp => ({
  name: "setSort",
  apply: (layout) => setSidebarRowSort(layout, tabId, rowId, sort),
});

// "Hide tab names": the tabs show only their icons (true), or their names
// as well while there is room (absent).
export function setSidebarTabNamesHidden(layout: SidebarLayout, hidden: boolean): SidebarLayout {
  const { hideTabNames: _old, ...rest } = layout;
  return hidden ? { ...rest, hideTabNames: true } : rest;
}
export const setTabNamesHiddenOp = (hidden: boolean): SidebarLayoutOp => ({
  name: "setTabNamesHidden",
  apply: (layout) => setSidebarTabNamesHidden(layout, hidden),
});

// Tabs (P3): added (a blank tab of one's own or a preset), renamed, given
// an icon, removed. Like the rows' changes, each names its tab by id and
// does nothing when it is gone; a tab's id is given when it is added.
export const CHAT_TAB_ID = "chat";
// The icons a tab can be given (a small fixed set; drawn by
// modules/app-shell/ui/sidebar-tabs.tsx).
export const SIDEBAR_TAB_ICONS = ["house", "calendar", "chats", "star", "folder", "book", "briefcase", "lightning", "heart", "flag"] as const;
export type SidebarTabIcon = (typeof SIDEBAR_TAB_ICONS)[number];
export const isSidebarTabIcon = (value: string | undefined): value is SidebarTabIcon => SIDEBAR_TAB_ICONS.some((icon) => icon === value);
// A tab of one's own, empty, with the name it starts with.
export const newCustomTab = (name: string): SidebarLayoutTab => ({ id: newSidebarRowId(), kind: "custom", name: name.slice(0, 60), shortcuts: [], sections: [] });

// A tab added at the end. Nothing when its id is there already (made again
// after a 409) or, for a built-in kind (Meetings, Chat), a tab of that kind
// is. The Chat tab takes the chat section along from where it is (its id
// and settings), else gets a new one.
export function addSidebarTab(layout: SidebarLayout, tab: SidebarLayoutTab): SidebarLayout {
  if (layout.tabs.some((own) => own.id === tab.id || (tab.kind !== "custom" && own.kind === tab.kind))) return layout;
  if (tab.kind !== "custom" && !sidebarIdFree(layout, tab.id)) return layout;
  if (tab.kind !== "chat") return { ...layout, tabs: [...layout.tabs, tab] };
  const kept = layout.tabs.flatMap((own) => own.sections.filter((row) => row.kind === "chat").map((row) => ({ own, row })))[0];
  const without = kept ? removeSidebarRow(layout, kept.own.id, kept.row.id) : layout;
  return { ...without, tabs: [...without.tabs, { ...tab, sections: [kept?.row ?? tab.sections[0] ?? newSection("chat")] }] };
}
export const addTabOp = (tab: SidebarLayoutTab): SidebarLayoutOp => ({
  name: "addTab",
  apply: (layout) => addSidebarTab(layout, tab),
});
// The built-in tabs offered again once removed: Meetings (empty: its
// calendar shows on top), Chat (with the chat section) and Mail (empty: the
// mail client's folders show on top).
export type SidebarTabPreset = "meetings" | "chat" | "mail";
export const MAIL_TAB_ID = "mail";
// No tab or row of the layout has this id.
export const sidebarIdFree = (layout: SidebarLayout, id: string) =>
  !layout.tabs.some((tab) => tab.id === id || tab.shortcuts.some((row) => row.id === id) || tab.sections.some((row) => row.id === id));
// The built-in tabs offered by the "+": not there by kind, and their fixed
// id taken by nothing else (else adding one would do nothing).
export function offeredSidebarPresets(layout: SidebarLayout, available: SidebarAvailability): SidebarTabPreset[] {
  const kinds: SidebarTabPreset[] = [...(available.calendar ? (["meetings"] as const) : []), ...(available.chat ? (["chat"] as const) : []), ...(available.mail ? (["mail"] as const) : [])];
  return kinds.filter((kind) => !layout.tabs.some((tab) => tab.kind === kind) && sidebarIdFree(layout, presetTab(kind).id));
}
export const presetTab = (kind: SidebarTabPreset): SidebarLayoutTab =>
  kind === "meetings"
    ? { id: MEETINGS_TAB_ID, kind: "meetings", shortcuts: [], sections: [] }
    : kind === "mail"
      ? { id: MAIL_TAB_ID, kind: "mail", shortcuts: [], sections: [] }
      : { id: CHAT_TAB_ID, kind: "chat", shortcuts: [], sections: [newSection("chat")] };

// A tab's name: trimmed, at most 60 characters; empty takes the name off,
// so a built-in tab shows its default (in the person's language) again.
export function renameSidebarTab(layout: SidebarLayout, tabId: string, name: string): SidebarLayout {
  if (!layout.tabs.some((tab) => tab.id === tabId)) return layout;
  const trimmed = name.trim().slice(0, 60);
  return withTab(layout, tabId, (tab) => {
    const { name: _old, ...rest } = tab;
    return trimmed ? { ...rest, name: trimmed } : rest;
  });
}
export const renameTabOp = (tabId: string, name: string): SidebarLayoutOp => ({
  name: "renameTab",
  apply: (layout) => renameSidebarTab(layout, tabId, name),
});
// A tab's icon; undefined: the one of its kind.
export function setSidebarTabIcon(layout: SidebarLayout, tabId: string, icon: SidebarTabIcon | undefined): SidebarLayout {
  if (!layout.tabs.some((tab) => tab.id === tabId)) return layout;
  return withTab(layout, tabId, (tab) => {
    const { icon: _old, ...rest } = tab;
    return icon ? { ...rest, icon } : rest;
  });
}
export const setTabIconOp = (tabId: string, icon: SidebarTabIcon | undefined): SidebarLayoutOp => ({
  name: "setTabIcon",
  apply: (layout) => setSidebarTabIcon(layout, tabId, icon),
});
// A tab removed with its rows. Never the last tab that shows (worked out on
// the layout the change is made on): nothing then. Built-in sections it
// held are gone too, so "+ Add section" offers them as new.
export function removeSidebarTab(layout: SidebarLayout, tabId: string, available: SidebarAvailability, seen?: readonly string[]): SidebarLayout {
  if (!layout.tabs.some((tab) => tab.id === tabId)) return layout;
  if (seen && unseenSidebarRows(layout, tabId, seen)) return layout;
  const shown = visibleSidebarTabs(layout, available).filter((tab) => isStoredSidebarTab(layout, tab));
  if (shown.length <= 1 && shown.some((tab) => tab.id === tabId)) return layout;
  if (layout.tabs.length <= 1) return layout;
  return { ...layout, tabs: layout.tabs.filter((tab) => tab.id !== tabId) };
}
// Rows in the tab that were not there when the delete was confirmed.
const unseenSidebarRows = (layout: SidebarLayout, tabId: string, seen: readonly string[]) => {
  const tab = layout.tabs.find((own) => own.id === tabId);
  return !!tab && [...tab.shortcuts, ...tab.sections].some((row) => !seen.includes(row.id));
};
export const sidebarTabRowIds = (tab: SidebarLayoutTab) => [...tab.shortcuts, ...tab.sections].map((row) => row.id);
// A delete confirmed for a tab that got rows since (another device): it
// deletes nothing and asks to confirm again.
export class SidebarTabChangedError extends Error {
  constructor(
    readonly tabId: string,
    readonly change: "delete" | "reset" = "delete",
  ) {
    super(`The sidebar tab "${tabId}" changed since its ${change} was confirmed`);
    this.name = "SidebarTabChangedError";
  }
}
// `seen`: the tab's row ids when the delete was confirmed; `saved` gets the
// layout the delete was made on (its neighbours there).
export const removeTabOp = (tabId: string, available: SidebarAvailability, seen?: readonly string[], saved?: (base: SidebarLayout) => void): SidebarLayoutOp => ({
  name: "removeTab",
  apply: (layout) => removeSidebarTab(layout, tabId, available, seen),
  refused: (layout) => (seen && unseenSidebarRows(layout, tabId, seen) ? new SidebarTabChangedError(tabId) : null),
  saved,
});
// Whether a tab may be removed: not the last one that shows.
export const removableSidebarTab = (layout: SidebarLayout, tabId: string, available: SidebarAvailability) => removeSidebarTab(layout, tabId, available) !== layout;
// The tab shown after `tabId` is removed: its right neighbour, else its left one.
export function neighbourSidebarTab(shown: readonly string[], tabId: string): string | null {
  const at = shown.indexOf(tabId);
  if (at < 0) return null;
  return shown[at + 1] ?? shown[at - 1] ?? null;
}

// "Reset tab": a built-in tab (Home, Meetings, Chat) gets the rows it
// starts with again; the rows it had are gone. A built-in section that sits
// in another tab now stays there (the Chat tab keeps the chat), and a
// default row whose id another tab holds comes back with a new id. Custom
// tabs have no rows to start with: nothing then. `seen`: the tab's rows
// when the reset was confirmed; any change to them since (a row added,
// removed, moved or set otherwise, e.g. its sort) refuses the reset.
export const resettableSidebarTab = (tab: { kind: string }) => tab.kind === "home" || tab.kind === "meetings" || tab.kind === "chat";
type StartingRows = Pick<SidebarLayoutTab, "shortcuts" | "sections">;
export const sidebarTabRows = (tab: SidebarLayoutTab): StartingRows => ({ shortcuts: tab.shortcuts, sections: tab.sections });
const tabRowsChanged = (layout: SidebarLayout, tabId: string, seen: StartingRows) => {
  const tab = layout.tabs.find((own) => own.id === tabId);
  return !!tab && canonical(sidebarTabRows(tab)) !== canonical(seen);
};
function startingRows(kind: string): StartingRows {
  if (kind === "home") return defaultSidebarLayout().tabs[0];
  if (kind === "chat") return { shortcuts: [], sections: [section(`${CHAT_TAB_ID}-sec`, "chat")] };
  return { shortcuts: [], sections: [] };
}
export function resetSidebarTab(layout: SidebarLayout, tabId: string, fresh: (id: string) => string = () => newSidebarRowId(), seen?: StartingRows): SidebarLayout {
  const tab = layout.tabs.find((own) => own.id === tabId);
  if (!tab || !resettableSidebarTab(tab)) return layout;
  if (seen && tabRowsChanged(layout, tabId, seen)) return layout;
  // The layout without this tab's rows: where the others are.
  const others: SidebarLayout = withTab(layout, tabId, (own) => ({ ...own, shortcuts: [], sections: [] }));
  const start = startingRows(tab.kind);
  const kept = (list: SidebarRowList, rows: SidebarRow[]) => {
    const out: SidebarRow[] = [];
    for (const row of rows) {
      if (list === "sections" && sidebarRowTwin(others, tabId, list, row)) continue;
      const id = sidebarIdFree(others, row.id) && !out.some((own) => own.id === row.id) ? row.id : fresh(row.id);
      out.push({ ...row, id });
    }
    return out;
  };
  return withTab(others, tabId, (own) => withRows(withRows(own, "shortcuts", kept("shortcuts", start.shortcuts)), "sections", kept("sections", start.sections)));
}
// Whether a reset would change the tab.
export const sidebarTabChangedFromStart = (layout: SidebarLayout, tabId: string) => {
  const tab = layout.tabs.find((own) => own.id === tabId);
  if (!tab) return false;
  const reset = resetSidebarTab(layout, tabId, (id) => id);
  return !sameSidebarLayout(reset, layout);
};
// Ids for rows made again are chosen when the reset is asked for, so the
// same reset made again after a 409 gives them the same ids.
export const resetTabOp = (tabId: string, seen?: StartingRows): SidebarLayoutOp => {
  const ids = new Map<string, string>();
  const fresh = (id: string) => ids.get(id) ?? (ids.set(id, newSidebarRowId()), ids.get(id)!);
  return {
    name: "resetTab",
    apply: (layout) => resetSidebarTab(layout, tabId, fresh, seen),
    refused: (layout) => (seen && tabRowsChanged(layout, tabId, seen) ? new SidebarTabChangedError(tabId, "reset") : null),
  };
};
