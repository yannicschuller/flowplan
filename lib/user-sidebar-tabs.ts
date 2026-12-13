// The person's "Seitenleiste mit Tabs" (#1082, lib/sidebar-tabs-pref.ts),
// kept in users.sidebar_tabs (NULL: never chosen, the default – tabs –
// applies).
import { one, run } from "./db";
import { sidebarTabsOf, sidebarTabsSchema } from "./sidebar-tabs-pref";
import type { Identity } from "./types";

export async function userSidebarTabs(userId: string) {
  return sidebarTabsOf((await one<{ sidebar_tabs: number | null }>("SELECT sidebar_tabs FROM users WHERE id=?", userId))?.sidebar_tabs);
}
export async function setUserSidebarTabs(user: Identity, input: unknown) {
  const sidebarTabs = sidebarTabsSchema.parse(input);
  await run("UPDATE users SET sidebar_tabs=? WHERE id=?", sidebarTabs ? 1 : 0, user.id);
  return { sidebarTabs };
}
