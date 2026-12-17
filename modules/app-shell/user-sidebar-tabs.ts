// The person's "Seitenleiste mit Tabs" (#1082, modules/shared/sidebar-tabs-pref.ts),
// kept in users.sidebar_tabs (NULL: never chosen, the default – tabs –
// applies), and which tabs show in which order, in
// users.sidebar_tab_layout (NULL: the default, modules/chat/sidebar-tabs.ts).
import { one, run } from "@/modules/platform/db";
import { sidebarTabLayoutSchema, sidebarTabsOf, sidebarTabsSchema } from "@/modules/shared/sidebar-tabs-pref";
import { sidebarTabLayoutOf } from "@/modules/chat/sidebar-tabs";
import { setLegacySidebarTabLayout, userLegacySidebarTabLayout } from "./user-sidebar-layout";
import type { Identity } from "@/modules/shared/types";

export async function userSidebarTabs(userId: string) {
  return sidebarTabsOf((await one<{ sidebar_tabs: number | null }>("SELECT sidebar_tabs FROM users WHERE id=?", userId))?.sidebar_tabs);
}
export async function setUserSidebarTabs(user: Identity, input: Parameters<typeof sidebarTabsSchema.parse>[0]) {
  const sidebarTabs = sidebarTabsSchema.parse(input);
  await run("UPDATE users SET sidebar_tabs=? WHERE id=?", sidebarTabs ? 1 : 0, user.id);
  return { sidebarTabs };
}
// Since the person's own sidebar (users.sidebar_layout,
// modules/app-shell/user-sidebar-layout.ts) both ways: read with Pages and
// Calendar in the order Home and Meetings have there, written to the
// column and – once the person has a layout of their own – into it.
export async function userSidebarTabLayout(userId: string) {
  return userLegacySidebarTabLayout(userId);
}
export async function setUserSidebarTabLayout(user: Identity, input: Parameters<typeof sidebarTabLayoutSchema.parse>[0]) {
  const sidebarTabLayout = sidebarTabLayoutOf(sidebarTabLayoutSchema.parse(input));
  await setLegacySidebarTabLayout(user.id, sidebarTabLayout);
  return { sidebarTabLayout };
}
