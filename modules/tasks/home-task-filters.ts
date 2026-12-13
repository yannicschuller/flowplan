// The filters of a start page's "Meine Aufgaben" widget (#1029): the same
// as My tasks' (modules/tasks/my-tasks-filter.ts – source, person, due range,
// completed ones), kept in the widget's settings (`mine`, home.config).
// A widget set up before has only `filter`, the four choices the widget
// offered then; it reads as the due range of My tasks closest to it.
// No dependencies: it runs in the browser and on the server.
import { MY_TASKS_DEFAULTS, type MyTasksFilters } from "@/modules/tasks/my-tasks-filter";
import type { DueRange } from "@/modules/shared/due-range";

export type WidgetTaskFilter = "due" | "today" | "overdue" | "open";
// "Heute fällig" before #1029 was today alone; My tasks' "Heute" keeps
// what is overdue, as that is due by then too.
const LEGACY = { due: "today", today: "today", overdue: "overdue", open: "any" } satisfies Record<WidgetTaskFilter, DueRange>;

export function widgetTaskFilters(config: { filter?: WidgetTaskFilter; mine?: MyTasksFilters }): MyTasksFilters {
  if (config.mine) return { ...config.mine };
  return { ...MY_TASKS_DEFAULTS, range: LEGACY[config.filter ?? "due"] ?? "today" };
}

// The filters besides the due range that differ from My tasks' defaults:
// the "+n" on the widget's filter chip.
export function otherWidgetFilters(f: MyTasksFilters): number {
  return Number(f.source !== MY_TASKS_DEFAULTS.source) + Number(f.person !== MY_TASKS_DEFAULTS.person) + Number(f.done !== MY_TASKS_DEFAULTS.done);
}
