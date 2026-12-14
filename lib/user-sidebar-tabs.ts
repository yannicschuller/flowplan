// The person's "Seitenleiste mit Tabs" (#1082, lib/sidebar-tabs-pref.ts),
// kept in users.sidebar_tabs (NULL: never chosen, the default – tabs –
// applies), and which tabs show in which order, in
// users.sidebar_tab_layout (NULL: the default, lib/sidebar-tabs.ts).
import { one, run } from "./db";
import { sidebarTabLayoutSchema, sidebarTabsOf, sidebarTabsSchema } from "./sidebar-tabs-pref";
import { formatSidebarTabLayout, sidebarTabLayoutOf } from "./sidebar-tabs";
import type { Identity } from "./types";

export async function userSidebarTabs(userId: string) {
  return sidebarTabsOf((await one<{ sidebar_tabs: number | null }>("SELECT sidebar_tabs FROM users WHERE id=?", userId))?.sidebar_tabs);
}
export async function setUserSidebarTabs(user: Identity, input: unknown) {
  const sidebarTabs = sidebarTabsSchema.parse(input);
  await run("UPDATE users SET sidebar_tabs=? WHERE id=?", sidebarTabs ? 1 : 0, user.id);
  return { sidebarTabs };
}
export async function userSidebarTabLayout(userId: string) {
  const stored = (await one<{ sidebar_tab_layout: string | null }>("SELECT sidebar_tab_layout FROM users WHERE id=?", userId))?.sidebar_tab_layout;
  return sidebarTabLayoutOf(stored ?? null);
}
export async function setUserSidebarTabLayout(user: Identity, input: unknown) {
  const sidebarTabLayout = sidebarTabLayoutOf(sidebarTabLayoutSchema.parse(input));
  await run("UPDATE users SET sidebar_tab_layout=? WHERE id=?", formatSidebarTabLayout(sidebarTabLayout), user.id);
  return { sidebarTabLayout };
}
