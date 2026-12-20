import { z } from "zod";

// "Seitenleiste mit Tabs" (#1082, Settings → Appearance & language →
// Sidebar & opening): whether the sidebar shows a row of tabs – Pages,
// Chat, Calendar – below the navigation, each tab with its own content
// (modules/chat/sidebar-tabs.ts), or everything stacked in one list as before. On
// by default; with neither chat nor calendar there are no tabs anyway.
// Stored per person on the server (users.sidebar_tabs: NULL = the default,
// 0 = off, 1 = on), delivered with the bootstrap. Only the interface reads
// it.
export const DEFAULT_SIDEBAR_TABS = true;
export const sidebarTabsSchema = z.boolean();

// What a stored value means: only an explicit "off" turns the tabs off.
export function sidebarTabsOf(value: z.JSONType | undefined): boolean {
  return !(value === false || value === 0 || value === "0");
}

// Which tabs show and in which order (#1082 follow-up, modules/chat/sidebar-tabs.ts
// SidebarTabLayout): every tab id at most once in `order`, `hidden` a part
// of them. Stored per person in users.sidebar_tab_layout (NULL: the
// default), delivered with the bootstrap as `sidebarTabLayout`.
// The same ids as SIDEBAR_TABS (modules/chat/sidebar-tabs.ts; tests/sidebar-tabs-1082.test.ts).
const TAB_IDS = ["pages", "chat", "calendar", "mail", "tasks", "favorites"] as const;
const tabIdSchema = z.enum(TAB_IDS);
export const sidebarTabLayoutSchema = z
  .object({ order: z.array(tabIdSchema).max(TAB_IDS.length), hidden: z.array(tabIdSchema).max(TAB_IDS.length) })
  .refine((l) => new Set(l.order).size === l.order.length && new Set(l.hidden).size === l.hidden.length, "Each tab once");
