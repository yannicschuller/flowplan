// A task of "Meine Aufgaben" in a calendar (#1924), as the browser gets it.
// Without imports from the server: the components read it as well.
import type { TaskStatus } from "./task-status";

// The fixed id of these tasks among the calendars that can be hidden.
export const TASKS_CALENDAR = "tasks";
export type CalendarTick = {
  index: number;
  // The task's whole text: how the server finds it again.
  text: string;
  // Its state unless open, and its repeat rule: undo brings them back.
  status?: TaskStatus;
  repeat?: string;
  canEdit: boolean;
};
