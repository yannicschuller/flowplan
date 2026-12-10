// The numbers of the sidebar's "Meine Aufgaben" entry (bootstrap `dueTasks`
// and `newTasks`).
//
// #976: "due" is what My tasks lists with "Fällig: Heute" (today and
// overdue) and its other filters at their defaults – the open tasks from
// documents (lib/doc-tasks.ts myTasks) and the open records with the person
// in a person property (lib/cross-records.ts) – built from the same lists
// and the same filter (lib/my-tasks-filter.ts), with the same rights. Before,
// only the tasks from documents counted.
import { myTasks } from "./doc-tasks";
import { crossRecords } from "./cross-records";
import { BADGE_FILTERS, MY_TASKS_DEFAULTS, docTaskShown, recordsFilter, wantsRecords, type MyTasksFilters } from "./my-tasks-filter";
import type { DueRange } from "./due-range";
import type { Identity } from "./types";

// The server's day (as the morning reminders of lib/doc-tasks.ts).
export function serverToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// What the badge counts, as My tasks lists it.
export async function dueTasksAndRecords(user: Identity, workspaceId: string, today = serverToday()) {
  const f = BADGE_FILTERS;
  const tasks = await myTasks(user, workspaceId, f.done);
  return {
    tasks: tasks.filter((task) => docTaskShown(task, f, today)),
    records: wantsRecords(f) ? (await crossRecords(user, workspaceId, recordsFilter(f, today), undefined, { listDatabases: false })).records : [],
    // "Neu" (#208): given to the person by others since they last opened My tasks.
    fresh: tasks.filter((task) => task.fresh).length,
  };
}

// Both numbers of the sidebar entry at once: due (today or earlier) and new.
export async function taskBadges(user: Identity, workspaceId: string, today = serverToday()) {
  const { tasks, records, fresh } = await dueTasksAndRecords(user, workspaceId, today);
  return { due: tasks.length + records.length, fresh };
}

// What My tasks lists for a date range, its other filters at their
// defaults: the start page's "Meine Aufgaben" widget (lib/home-widgets.ts)
// and the dashboard's tile (lib/dashboard.ts). #1019: both read only the
// tasks from documents, so the records of a task database given to the
// person – a new account's usual tasks – never showed there.
// #1029: the widget passes all of its filters (lib/home-task-filters.ts).
export async function myTaskLists(user: Identity, workspaceId: string, range: DueRange | MyTasksFilters, today = serverToday()) {
  const f: MyTasksFilters = typeof range === "string" ? { ...MY_TASKS_DEFAULTS, range } : range;
  return {
    tasks: (await myTasks(user, workspaceId, f.done)).filter((task) => docTaskShown(task, f, today)),
    records: wantsRecords(f) ? (await crossRecords(user, workspaceId, recordsFilter(f, today), undefined, { listDatabases: false })).records : [],
  };
}
