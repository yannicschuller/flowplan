// The person's "Seitenleiste mit Tabs" (#1082, modules/shared/sidebar-tabs-pref.ts),
// kept in users.sidebar_tabs (NULL: never chosen, the default – tabs –
// applies), and which tabs show in which order, in
// users.sidebar_tab_layout (NULL: the default, modules/chat/sidebar-tabs.ts).
import { one, run } from "@/modules/platform/db";
import { sidebarTabLayoutSchema, sidebarTabsOf, sidebarTabsSchema } from "@/modules/shared/sidebar-tabs-pref";
import { formatSidebarTabLayout, sidebarTabLayoutOf } from "@/modules/chat/sidebar-tabs";
import type { Identity } from "@/modules/shared/types";

export async function userSidebarTabs(userId: string) {
  return sidebarTabsOf((await one<{ sidebar_tabs: number | null }>("SELECT sidebar_tabs FROM users WHERE id=?", userId))?.sidebar_tabs);
}
export async function setUserSidebarTabs(user: Identity, input: Parameters<typeof sidebarTabsSchema.parse>[0]) {
  const sidebarTabs = sidebarTabsSchema.parse(input);
  await run("UPDATE users SET sidebar_tabs=? WHERE id=?", sidebarTabs ? 1 : 0, user.id);
  return { sidebarTabs };
}
export async function userSidebarTabLayout(userId: string) {
  const stored = (await one<{ sidebar_tab_layout: string | null }>("SELECT sidebar_tab_layout FROM users WHERE id=?", userId))?.sidebar_tab_layout;
  return sidebarTabLayoutOf(stored ?? null);
}
export async function setUserSidebarTabLayout(user: Identity, input: Parameters<typeof sidebarTabLayoutSchema.parse>[0]) {
  const sidebarTabLayout = sidebarTabLayoutOf(sidebarTabLayoutSchema.parse(input));
  await run("UPDATE users SET sidebar_tab_layout=? WHERE id=?", formatSidebarTabLayout(sidebarTabLayout), user.id);
  return { sidebarTabLayout };
}
