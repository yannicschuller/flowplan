// Tabs in the sidebar (#1082): below the navigation (workspace, search,
// home, inbox, My tasks) a row of icon tabs switches what the sidebar lists
// – Pages (favourites, collections, the spaces and their tree), Chat
// (channels and direct messages, while chat is on for the person) and
// Calendar (a small month, today's events and the next meetings, while
// calendar or scheduled meetings are on). With neither chat nor calendar
// there are no tabs: the sidebar is one list as before; the same when the
// person switched them off (modules/shared/sidebar-tabs-pref.ts).
//
// The chosen tab is remembered on this device (localStorage, never needed:
// any failure means "Pages"). Opening a conversation from elsewhere (a
// notification, a link, the quick search) shows the Chat tab
// (modules/app-shell/ui/workspace-app.tsx). Alt + 1 / 2 / 3 … (⌥ 1 / 2 / 3 on the Mac)
// choose the 1st, 2nd, 3rd … tab shown – not ⌘/Ctrl + digit: those switch
// the browser's tabs and, in the desktop app, its own (modules/ui/keymap.ts
// tabDigits). Arrow keys, Home and End move within the tab row.
//
// Which tabs show and their order are the person's (the tab row's menu,
// SidebarTabLayout below): the extra tabs Aufgaben and Favoriten, hiding
// one, dragging them or Alt + ← / → to reorder.
import type { KeyLike } from "@/modules/ui/keymap";
import type { JsonValue } from "@/modules/shared/json-value";
import type { ChannelSummary } from "./chat";
import { badgeOf } from "./chat-client";
import { SIDEBAR_TABS, type SidebarTab, type SidebarTabLayout } from "@/modules/shared/sidebar-tab-types";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
export { SIDEBAR_TABS, type SidebarTab, type SidebarTabLayout } from "@/modules/shared/sidebar-tab-types";

export const SIDEBAR_TAB_KEY = "flowplan.sidebar-tab";
// The extra tabs (#1082 follow-up), hidden until the person shows them:
// "Aufgaben" (a compact My tasks) and "Favoriten" (the favourites, then no
// longer above the tree in the Pages tab).
export const EXTRA_SIDEBAR_TABS: readonly SidebarTab[] = ["tasks", "favorites"];

// Which tabs the person shows and in which order (users.sidebar_tab_layout,
// modules/app-shell/user-sidebar-tabs.ts): every tab once in `order`, `hidden` the ones
// switched off. Stored compactly as "pages,chat,-calendar,tasks,-favorites"
// ("-": hidden); NULL is the default below.
export const DEFAULT_SIDEBAR_TAB_LAYOUT: SidebarTabLayout = { order: [...SIDEBAR_TABS], hidden: [...EXTRA_SIDEBAR_TABS] };
// Any value read as a layout: unknown tabs and repeats drop out, missing
// tabs follow at the end with their default visibility. A string (the column)
// or an object (the API, the bootstrap).
export function sidebarTabLayoutOf(value: JsonValue | undefined): SidebarTabLayout {
  let order: JsonValue[] = [],
    hidden: JsonValue[] = [];
  const text = z.string().safeParse(value);
  const stored = storedObject.safeParse(value).data;
  if (text.success) {
    for (const part of text.data.split(",")) {
      const off = part.startsWith("-");
      const id = off ? part.slice(1) : part;
      order.push(id);
      if (off) hidden.push(id);
    }
  } else if (stored) {
    if (Array.isArray(stored.order)) order = stored.order;
    if (Array.isArray(stored.hidden)) hidden = stored.hidden;
  } else if (!Array.isArray(value)) return { order: [...DEFAULT_SIDEBAR_TAB_LAYOUT.order], hidden: [...DEFAULT_SIDEBAR_TAB_LAYOUT.hidden] };
  const seen: SidebarTab[] = [];
  for (const id of order) if (isSidebarTab(id) && !seen.includes(id)) seen.push(id);
  // A tab the stored order does not know (added later) follows at the end.
  for (const tab of SIDEBAR_TABS) if (!seen.includes(tab)) seen.push(tab);
  const known = new Set(order.filter(isSidebarTab));
  const off = SIDEBAR_TABS.filter((tab) => (known.has(tab) ? hidden.includes(tab) : DEFAULT_SIDEBAR_TAB_LAYOUT.hidden.includes(tab)));
  return { order: seen, hidden: off };
}
// The column's text, or null for the default (nothing stored).
export function formatSidebarTabLayout(layout: SidebarTabLayout): string | null {
  const l = sidebarTabLayoutOf(layout);
  const text = l.order.map((tab) => (l.hidden.includes(tab) ? `-${tab}` : tab)).join(",");
  const plain = DEFAULT_SIDEBAR_TAB_LAYOUT.order.map((tab) => (DEFAULT_SIDEBAR_TAB_LAYOUT.hidden.includes(tab) ? `-${tab}` : tab)).join(",");
  return text === plain ? null : text;
}
export const sameSidebarTabLayout = (a: SidebarTabLayout, b: SidebarTabLayout) =>
  formatSidebarTabLayout(a) === formatSidebarTabLayout(b);

// What is there to show at all: Pages and Favourites always, Chat while
// chat is on, Calendar while calendar or meetings are on, Mail while the
// instance offers the mail client to the person (docs/specs/mail.md; hiding
// the tab in the row's menu is the person's "Mail ausblenden"), Tasks while
// My tasks is in the navigation.
export type SidebarTabsAvailable = { chat: boolean; calendar: boolean; mail?: boolean; tasks?: boolean };
export const sidebarTabAvailable = (tab: SidebarTab, a: SidebarTabsAvailable) =>
  tab === "chat" ? a.chat : tab === "calendar" ? a.calendar : tab === "mail" ? a.mail === true : tab === "tasks" ? a.tasks !== false : true;

// The tabs shown, in the person's order: none (one list) unless switched on
// and chat, calendar or an extra tab is there to show. At least one tab
// stays: with all available ones hidden, Pages.
export function sidebarTabsShown(o: { on: boolean; layout?: SidebarTabLayout } & SidebarTabsAvailable): SidebarTab[] {
  const layout = o.layout ?? DEFAULT_SIDEBAR_TAB_LAYOUT;
  const available = layout.order.filter((tab) => sidebarTabAvailable(tab, o));
  const shown = available.filter((tab) => !layout.hidden.includes(tab));
  if (!o.on || (!o.chat && !o.calendar && !o.mail && !shown.some((tab) => EXTRA_SIDEBAR_TABS.includes(tab)))) return [];
  return shown.length ? shown : ["pages"];
}
// The tabs the menu offers to show or hide, in the person's order.
export const sidebarTabsOffered = (layout: SidebarTabLayout, a: SidebarTabsAvailable) => layout.order.filter((tab) => sidebarTabAvailable(tab, a));

// Shows or hides a tab. The last tab shown stays (unchanged layout).
export function setSidebarTabShown(layout: SidebarTabLayout, tab: SidebarTab, show: boolean, a: SidebarTabsAvailable): SidebarTabLayout {
  const hidden = show ? layout.hidden.filter((x) => x !== tab) : [...new Set([...layout.hidden, tab])];
  const next = { order: [...layout.order], hidden: SIDEBAR_TABS.filter((x) => hidden.includes(x)) };
  if (!show && !sidebarTabsOffered(next, a).some((x) => !next.hidden.includes(x))) return layout;
  return next;
}
// Moves a tab one place left (-1) or right (+1) among the tabs shown (the
// hidden and unavailable ones keep their places between them), or to the
// place of another shown tab (`to`: before it moving left, after it moving
// right). Unchanged when there is no such place.
export function moveSidebarTab(layout: SidebarTabLayout, tab: SidebarTab, shown: readonly SidebarTab[], step: -1 | 1 | { to: SidebarTab }): SidebarTabLayout {
  const from = shown.indexOf(tab);
  if (from < 0) return layout;
  const target = step === -1 || step === 1 ? shown[from + step] : step.to;
  if (!target || target === tab || !shown.includes(target)) return layout;
  const right = shown.indexOf(target) > from;
  const order = layout.order.filter((x) => x !== tab);
  order.splice(order.indexOf(target) + (right ? 1 : 0), 0, tab);
  return { order, hidden: [...layout.hidden] };
}
// The shown tab a dragged tab lands on: the one whose middle the pointer
// passed (`mids`: the middles of the shown tabs from left to right).
export function sidebarTabDropTarget<Tab extends string>(shown: readonly Tab[], tab: Tab, x: number, mids: readonly number[]): Tab | null {
  const from = shown.indexOf(tab);
  if (from < 0 || mids.length !== shown.length) return null;
  let to = from;
  while (to < shown.length - 1 && x > mids[to + 1]) to++;
  while (to > 0 && x < mids[to - 1]) to--;
  return to === from ? null : shown[to];
}

// The neighbouring shown tab a swipe on the tab strip goes to (phones): a
// swipe to the left shows the next one, to the right the previous one – none past the ends.
export function swipeSidebarTab<Tab extends string>(shown: readonly Tab[], current: Tab, direction: "left" | "right"): Tab | null {
  const at = shown.indexOf(current);
  if (at < 0) return null;
  return shown[at + (direction === "left" ? 1 : -1)] ?? null;
}

// The Calendar tab's dot: a scheduled meeting is on (or its call started)
// or begins within SOON_MS.
export const MEETING_SOON_MS = 15 * 60_000;
// `callRunning` (#1126): the occurrence's call runs, also past its end.
export function meetingStatus(list: readonly { status: string; start: number; end: number; call?: boolean; callRunning?: boolean }[], now: number): "live" | "soon" | null {
  let soon = false;
  for (const m of list) {
    if (m.status !== "scheduled" || (m.end <= now && !m.callRunning)) continue;
    if ((m.callRunning ?? m.call) || m.start <= now) return "live";
    if (m.start - now <= MEETING_SOON_MS) soon = true;
  }
  return soon ? "soon" : null;
}
// The Chat tab's mention dot: unread @mentions in conversations that are
// not muted (modules/chat/chat-client.ts badgeOf counts them the same way).
export function mentionTotal(list: readonly { mentions: number; notify?: string }[]) {
  return list.reduce((sum, c) => sum + (c.notify === "muted" ? 0 : Math.max(0, c.mentions || 0)), 0);
}

export const isSidebarTab = (value: JsonValue | undefined): value is SidebarTab => typeof value === "string" && SIDEBAR_TABS.some((entry) => entry === value);
// The tab in effect: the chosen one while it is shown, else Pages.
export const currentSidebarTab = (chosen: string | null, shown: readonly SidebarTab[]): SidebarTab =>
  isSidebarTab(chosen) && shown.includes(chosen) ? chosen : "pages";

// The tab a place belongs to when it is opened: a conversation shows the
// Chat tab; anything else leaves the tab as it is (null).
export const tabForPlace = (screen: string): SidebarTab | null => (screen === "chat" ? "chat" : null);

// The tab chosen on this device ("pages" when nothing is stored or storage
// is not available).
export function storedSidebarTab(storage: Pick<Storage, "getItem"> | null = safeStorage()): SidebarTab {
  try {
    const value = storage?.getItem(SIDEBAR_TAB_KEY);
    return isSidebarTab(value) ? value : "pages";
  } catch {
    return "pages";
  }
}
export function storeSidebarTab(tab: SidebarTab, storage: Pick<Storage, "setItem" | "removeItem"> | null = safeStorage()) {
  try {
    if (tab === "pages") storage?.removeItem(SIDEBAR_TAB_KEY);
    else storage?.setItem(SIDEBAR_TAB_KEY, tab);
  } catch {
    // Private mode or storage switched off: only for this visit.
  }
}
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// The tab Alt + 1 … 9 asks for (the 1st … 9th shown, in the person's
// order), or null. By the
// physical key (event.code), so layouts with symbols on the digits work
// alike; never with Ctrl, ⌘ or Shift held, nor while an input method
// composes. On the Mac ⌥ + digit writes a character (¡ ™ £): there not
// while typing in a field or the editor.
export function sidebarTabShortcut<Tab extends string>(e: KeyLike, shown: readonly Tab[], mac: boolean, typing: boolean): Tab | null {
  if (!shown.length || e.isComposing || e.key === "Process") return null;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (mac && typing) return null;
  if (!mac && e.getModifierState?.("AltGraph")) return null;
  const digit = /^Digit([1-9])$/.exec(e.code || "");
  if (!digit) return null;
  return shown[Number(digit[1]) - 1] ?? null;
}

// The tab a key moves to within the tab row (roving focus), or null.
export function tabForKey<Tab extends string>(key: string, shown: readonly Tab[], current: Tab): Tab | null {
  if (!shown.length) return null;
  const at = Math.max(0, shown.indexOf(current));
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return shown[(at + 1) % shown.length];
    case "ArrowLeft":
    case "ArrowUp":
      return shown[(at - 1 + shown.length) % shown.length];
    case "Home":
      return shown[0];
    case "End":
      return shown[shown.length - 1];
    default:
      return null;
  }
}

// The number on an inactive Chat tab: unread messages, "99+" above 99, ""
// for none (modules/chat/chat-client.ts chatBadgeTotal gives the count).
export const tabBadgeText = (count: number) => (count > 99 ? "99+" : count > 0 ? String(count) : "");

// "Ungelesene zuerst" in the Chat tab: conversations with new messages (a
// count or a dot, modules/chat/chat-client.ts badgeOf) first, each part in its own
// order.
export function unreadFirstOrder<T extends Pick<ChannelSummary, "kind" | "unread" | "mentions" | "notify" | "archived"> & { joined?: boolean }>(items: readonly T[]): T[] {
  const unread = (c: T) => {
    const b = badgeOf(c);
    return b.count > 0 || b.dot;
  };
  return [...items.filter(unread), ...items.filter((c) => !unread(c))];
}

// How much of the tab names the row shows (modules/app-shell/ui/sidebar-tabs.tsx,
// measured on the row): "all" every tab named (the phone's drawer, when
// every full name fits), "active" icons with the chosen tab's full name,
// "icons" only icons (too narrow even for that). A name is never cut
// short. Going to more names waits until there is SIDEBAR_TAB_LABELS_SLACK
// px to spare, so a width right at the edge does not flip back and forth;
// going to fewer happens at once (nothing may be cut).
export type SidebarTabLabels = "all" | "active" | "icons";
export const SIDEBAR_TAB_LABELS_SLACK = 12;
const LABEL_RANK = { icons: 0, active: 1, all: 2 } satisfies Record<SidebarTabLabels, number>;
export function sidebarTabLabels(o: { width: number; all: number; active: number; current: SidebarTabLabels | null }): SidebarTabLabels {
  const fits = (need: number, mode: SidebarTabLabels) => o.width >= need + (o.current && LABEL_RANK[mode] > LABEL_RANK[o.current] ? SIDEBAR_TAB_LABELS_SLACK : 0);
  if (fits(o.all, "all")) return "all";
  if (fits(o.active, "active")) return "active";
  return "icons";
}

// The width the row needs for each of them: every tab's padding and icon
// (at least its minimum width), the gaps between, and the names' widths.
// "active" counts the chosen tab's name (index `active`; -1: none).
export function sidebarTabWidths(o: { names: readonly number[]; active: number; icon: number; padding: number; gap: number; between: number; min: number }) {
  const bare = Math.max(o.min, o.padding + o.icon);
  const named = (w: number) => Math.max(o.min, o.padding + o.icon + o.gap + w);
  const gaps = o.between * Math.max(0, o.names.length - 1);
  const all = o.names.reduce((sum, w) => sum + named(w), 0) + gaps;
  const active = o.names.reduce((sum, w, i) => sum + (i === o.active ? named(w) : bare), 0) + gaps;
  return { all: Math.ceil(all), active: Math.ceil(active) };
}
