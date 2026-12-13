import { z } from "zod";

// "Seitenleiste mit Tabs" (#1082, Settings → Appearance & language →
// Sidebar & opening): whether the sidebar shows a row of tabs – Pages,
// Chat, Calendar – below the navigation, each tab with its own content
// (lib/sidebar-tabs.ts), or everything stacked in one list as before. On
// by default; with neither chat nor calendar there are no tabs anyway.
// Stored per person on the server (users.sidebar_tabs: NULL = the default,
// 0 = off, 1 = on), delivered with the bootstrap. Only the interface reads
// it.
export const DEFAULT_SIDEBAR_TABS = true;
export const sidebarTabsSchema = z.boolean();

// What a stored value means: only an explicit "off" turns the tabs off.
export function sidebarTabsOf(value: unknown): boolean {
  return !(value === false || value === 0 || value === "0");
}
