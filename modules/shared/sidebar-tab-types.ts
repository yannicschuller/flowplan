// The sidebar's tabs (#1082) and the person's layout of them, shared by the
// bootstrap (modules/shared/types.ts) and modules/chat/sidebar-tabs.ts, which reads and writes them.
export const SIDEBAR_TABS = ["pages", "chat", "calendar", "mail", "tasks", "favorites"] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number];
// Which tabs the person shows and in which order (users.sidebar_tab_layout,
// modules/app-shell/user-sidebar-tabs.ts): every tab once in `order`, `hidden` the ones
// switched off.
export type SidebarTabLayout = { order: SidebarTab[]; hidden: SidebarTab[] };
