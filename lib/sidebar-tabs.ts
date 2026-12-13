// Tabs in the sidebar (#1082): below the navigation (workspace, search,
// home, inbox, My tasks) a row of icon tabs switches what the sidebar lists
// – Pages (favourites, collections, the spaces and their tree), Chat
// (channels and direct messages, while chat is on for the person) and
// Calendar (a small month, today's events and the next meetings, while
// calendar or scheduled meetings are on). With neither chat nor calendar
// there are no tabs: the sidebar is one list as before; the same when the
// person switched them off (lib/sidebar-tabs-pref.ts).
//
// The chosen tab is remembered on this device (localStorage, never needed:
// any failure means "Pages"). Opening a conversation from elsewhere (a
// notification, a link, the quick search) shows the Chat tab
// (components/workspace-app.tsx). Alt + 1 / 2 / 3 (⌥ 1 / 2 / 3 on the Mac)
// choose the 1st … 3rd tab shown – not ⌘/Ctrl + digit: those switch the
// browser's tabs and, in the desktop app, its own (lib/keymap.ts
// tabDigits). Arrow keys, Home and End move within the tab row.
import type { KeyLike } from "./keymap";
import type { ChannelSummary } from "./chat";
import { badgeOf } from "./chat-client";

export const SIDEBAR_TABS = ["pages", "chat", "calendar"] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number];
export const SIDEBAR_TAB_KEY = "flowplan.sidebar-tab";

// The tabs shown: none (one list) unless on and chat or calendar is there.
export function sidebarTabsShown(o: { on: boolean; chat: boolean; calendar: boolean }): SidebarTab[] {
  if (!o.on || (!o.chat && !o.calendar)) return [];
  return SIDEBAR_TABS.filter((tab) => tab === "pages" || (tab === "chat" ? o.chat : o.calendar));
}
export const isSidebarTab = (value: unknown): value is SidebarTab => typeof value === "string" && (SIDEBAR_TABS as readonly string[]).includes(value);
// The tab in effect: the chosen one while it is shown, else Pages.
export const currentSidebarTab = (chosen: unknown, shown: readonly SidebarTab[]): SidebarTab =>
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

// The tab Alt + 1 / 2 / 3 asks for (the 1st … 3rd shown), or null. By the
// physical key (event.code), so layouts with symbols on the digits work
// alike; never with Ctrl, ⌘ or Shift held, nor while an input method
// composes. On the Mac ⌥ + digit writes a character (¡ ™ £): there not
// while typing in a field or the editor.
export function sidebarTabShortcut(e: KeyLike, shown: readonly SidebarTab[], mac: boolean, typing: boolean): SidebarTab | null {
  if (!shown.length || e.isComposing || e.key === "Process") return null;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (mac && typing) return null;
  if (!mac && e.getModifierState?.("AltGraph")) return null;
  const digit = /^Digit([1-9])$/.exec(e.code || "");
  if (!digit) return null;
  return shown[Number(digit[1]) - 1] ?? null;
}

// The tab a key moves to within the tab row (roving focus), or null.
export function tabForKey(key: string, shown: readonly SidebarTab[], current: SidebarTab): SidebarTab | null {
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
// for none (lib/chat-client.ts chatBadgeTotal gives the count).
export const tabBadgeText = (count: number) => (count > 99 ? "99+" : count > 0 ? String(count) : "");

// "Ungelesene zuerst" in the Chat tab: conversations with new messages (a
// count or a dot, lib/chat-client.ts badgeOf) first, each part in its own
// order.
export function unreadFirstOrder<T extends Pick<ChannelSummary, "kind" | "unread" | "mentions" | "notify" | "archived"> & { joined?: boolean }>(items: readonly T[]): T[] {
  const unread = (c: T) => {
    const b = badgeOf(c);
    return b.count > 0 || b.dot;
  };
  return [...items.filter(unread), ...items.filter((c) => !unread(c))];
}
