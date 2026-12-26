// What "Meine Aufgaben" lists for a choice of its filters (#314), in one
// place for the list (modules/tasks/ui/my-tasks.tsx) and the sidebar's badge
// (modules/tasks/task-badges.ts, #976) – so the badge counts exactly the tasks and
// records My tasks shows with "Fällig: Heute", and the two cannot drift.
// No dependencies on the server: it runs in the browser as well.
import { inDueRange, type DueRange } from "@/modules/shared/due-range";
import { deviceZone } from "@/modules/shared/person-day";

export type TaskSource = "all" | "documents" | "databases";
// "mine": what the server gives me as mine – for documents every task it
// sends (given to me with @, my own dated to-dos and page, my journals), for
// records those with me in a person property. "all" widens the records to
// every one I can read; "own" is my page "Aufgaben" only.
export type TaskPerson = "mine" | "all" | "own";
export type MyTasksFilters = { source: TaskSource; person: TaskPerson; range: DueRange; done: boolean };
export const MY_TASKS_DEFAULTS: MyTasksFilters = { source: "all", person: "mine", range: "any", done: false };
// The sidebar's badge (#976): what My tasks shows with "Fällig: Heute" and
// otherwise its defaults – open tasks and records due today or overdue.
export const BADGE_FILTERS: MyTasksFilters = { ...MY_TASKS_DEFAULTS, range: "today" };

// Whether the records are asked for at all.
export const wantsRecords = (f: Pick<MyTasksFilters, "source" | "person">) => f.source !== "documents" && f.person !== "own";

// A task from a document of the server's list (modules/tasks/doc-tasks.ts myTasks,
// asked with `includeDone` = f.done – it leaves out completed ones
// otherwise): shown? The documents' side is filtered here, on `today` of the
// reader. (A task just ticked off stays in the list until it has settled.)
export const docTaskShown = (task: { due: string | null; checked: boolean; own?: boolean }, f: MyTasksFilters, today: string) =>
  f.source !== "databases" && (f.person !== "own" || !!task.own) && inDueRange(task.due, task.checked, f.range, today);

// The device's day and zone travel together so instants near midnight group
// on the same day as in the date picker. Saved views have neither.
export const recordDay = (today: string, zone = globalThis.window && today ? deviceZone() : null) => ({
  today,
  ...(zone && { zone }),
});

// The records' side is filtered by the server (modules/tasks/cross-records.ts): its
// filter for these choices. `tasks`: only databases whose records can be
// done (a status or checkbox).
export const recordsFilter = (f: Pick<MyTasksFilters, "person" | "range" | "done">, today: string, extra: { databases?: string[]; query?: string; zone?: string | null } = {}) => ({
  mine: f.person === "mine",
  open: !f.done,
  due: f.range,
  databases: extra.databases ?? [],
  query: extra.query ?? "",
  tasks: true,
  ...recordDay(today, extra.zone),
});

// The requests of My tasks' list for one workspace (modules/tasks/ui/my-tasks.tsx)
// – also asked for ahead by the sidebar's Aufgaben tab (modules/ui/tab-prefetch.ts),
// so both must build the same address.
export const myTasksUrl = (workspaceId: string, done: boolean) => `/api/tasks?workspace=${workspaceId}${done ? "&done=1" : ""}`;
export const myRecordsUrl = (workspaceId: string, f: Pick<MyTasksFilters, "person" | "range" | "done">, today: string, extra: { databases?: string[]; query?: string } = {}) =>
  `/api/records?workspace=${workspaceId}&filter=${encodeURIComponent(JSON.stringify(recordsFilter(f, today, extra)))}`;
// The sidebar's Aufgaben tab (modules/tasks/ui/sidebar-tasks.tsx): due in the next
// seven days.
export const SIDEBAR_TASK_FILTERS: MyTasksFilters = { ...MY_TASKS_DEFAULTS, range: "week" };
