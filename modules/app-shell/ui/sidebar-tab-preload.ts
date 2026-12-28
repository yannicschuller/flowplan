// The sidebar's tabs (#1082) load their content the first time they are
// chosen: the panel's code (its own chunk, kept out of the first load – the
// JavaScript budgets, scripts/quality-check.mjs) and its data. Asked for
// ahead here as soon as the person shows the intent – the pointer rests on
// a tab, a finger or the mouse presses it, the keyboard reaches it – so the
// panel is mostly there when it shows (modules/app-shell/ui/sidebar-tabs.tsx
// onIntent). Not while idle after the start: the budgets count every
// script of the first load. Only while online (a chunk that fails offline
// counts as a stale copy of the app, modules/platform/stale-copy.ts) and once per tab
// and workspace; what failed is tried again the next time.
import { localToday } from "@/modules/document-model/task-due";
import { deviceZone } from "@/modules/shared/person-day";
import { myRecordsUrl, myTasksUrl, SIDEBAR_TASK_FILTERS, wantsRecords } from "@/modules/tasks/my-tasks-filter";
import { tabPrefetch } from "@/modules/ui/tab-prefetch";
import type { SidebarTab } from "@/modules/chat/sidebar-tabs";
import { api } from "@/modules/ui/ui/ui";
import { prefetchSidebarCalendar } from "@/modules/scheduling/ui/sidebar-calendar-data";

// The panels' chunks: next/dynamic in modules/app-shell/ui/workspace-app.tsx loads the
// same modules, so a chunk asked for here is not fetched again.
export const loadSidebarTasks = () => import("@/modules/tasks/ui/sidebar-tasks");
export const loadSidebarCalendar = () => import("@/modules/scheduling/ui/sidebar-calendar");
export const loadSidebarMail = () => import("@/modules/mail/ui/mail-sidebar");
export const loadChatNav = () => import("@/modules/chat/ui/chat-nav");

const CHUNKS = {
  tasks: loadSidebarTasks,
  calendar: loadSidebarCalendar,
  mail: loadSidebarMail,
  chat: loadChatNav,
} satisfies Partial<Record<SidebarTab, () => Promise<object>>>;
const hasChunk = (tab: SidebarTab): tab is keyof typeof CHUNKS => Object.hasOwn(CHUNKS, tab);

// A request asked for ahead that failed: the cache drops it and the panel
// asks again itself when it opens, which reports its own failure.
function prefetchFailed() {
  return "prefetch-failed" as const;
}

// The panels' first data (the chat's list is kept by its store anyway,
// modules/chat/ui/chat-store.ts; mail asks its own runtime once unlocked).
function prefetchData(tab: SidebarTab, workspaceId: string, meetings: boolean) {
  if (tab === "tasks") {
    const tasks = myTasksUrl(workspaceId, SIDEBAR_TASK_FILTERS.done);
    tabPrefetch.prefetch(tasks, () => api(tasks)).catch(prefetchFailed);
    if (wantsRecords(SIDEBAR_TASK_FILTERS)) {
      const records = myRecordsUrl(workspaceId, SIDEBAR_TASK_FILTERS, localToday(), { zone: deviceZone() });
      tabPrefetch.prefetch(records, () => api(records)).catch(prefetchFailed);
    }
  } else if (tab === "calendar") prefetchSidebarCalendar(workspaceId, meetings);
}

const chunksAsked = new Set<SidebarTab>();
export function preloadSidebarTab(tab: SidebarTab, { workspaceId, meetings, data = true }: { workspaceId: string; meetings: boolean; data?: boolean }) {
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  } catch {}
  if (hasChunk(tab) && !chunksAsked.has(tab)) {
    chunksAsked.add(tab);
    // Failed (offline after all, a new build): the next intent tries again.
    CHUNKS[tab]().catch(() => chunksAsked.delete(tab));
  }
  if (data) prefetchData(tab, workspaceId, meetings);
}
