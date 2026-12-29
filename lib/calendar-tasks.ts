// "Meine Aufgaben" in the calendars (#1924): the tasks from documents that
// My tasks lists with a date – the same selection with the same rights
// (lib/doc-tasks.ts, lib/my-tasks-filter.ts) – as entries that can be ticked
// off where they stand: in "Alle Kalender" (lib/all-calendars.ts), the start
// page's agenda and the sidebar's Calendar tab (lib/home-widgets.ts).
// Records of databases are there through their own calendars.
import { myTasks } from "./doc-tasks";
import { MY_TASKS_DEFAULTS, docTaskShown } from "./my-tasks-filter";
import { pageAccess } from "./mobile-widgets";
import type { CalendarTick } from "./calendar-tick";
import type { Identity } from "./types";

type DocTask = Awaited<ReturnType<typeof myTasks>>[number];

// Whether the person can tick off tasks in a page.
const rank: Record<string, number> = { viewer: 1, editor: 2, owner: 3 };
export function editableIn(user: Identity) {
  const cache = new Map<string, boolean>();
  return async (pageId: string) => {
    if (!cache.has(pageId)) {
      const access = await pageAccess(user, pageId);
      cache.set(pageId, !!access && rank[access.role] >= 2 && !access.page.locked && !access.locked && !access.encrypted);
    }
    return cache.get(pageId)!;
  };
}
// What ticking it off needs, and what brings it back.
export const tickOf = (t: DocTask, canEdit: boolean): CalendarTick => ({
  index: t.index,
  text: t.text,
  ...(t.status && t.status !== "open" ? { status: t.status } : {}),
  ...(t.repeat ? { repeat: t.repeat } : {}),
  canEdit,
});
export const datedTasks = async (user: Identity, workspaceId: string, today: string) =>
  (await myTasks(user, workspaceId, false)).filter((t): t is DocTask & { due: string } => !!t.due && docTaskShown(t, { ...MY_TASKS_DEFAULTS, range: "dated" }, today));
