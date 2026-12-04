// What the menu of a task in My tasks offers (#882, components/my-task-
// menu.tsx): opened by a right click, the context-menu key or Shift+F10 on
// a row, or a long press on phones. Only what the person may do shows –
// never a disabled item.
import type { RecordStatuses } from "./cross-records";

export type StatusOption = { name: string; color: RecordStatuses["options"][number]["color"] };

// The status options a record may get from `current`: those its workflow
// allows next (lib/automations.ts checkWorkflow), all without a rule for
// `current`; the current one always, to show it ticked.
export function recordStatusChoices(statuses: RecordStatuses | undefined, current: string): StatusOption[] {
  if (!statuses) return [];
  const allowed = statuses.transitions?.[current];
  return statuses.options.filter((option) => !allowed || option.name === current || allowed.includes(option.name));
}

export type MenuSections = { status: boolean; move: boolean; open: boolean; remove: boolean };
// The parts of the menu. `editable`: may change the task (a document task:
// its page; a record: the record) – undefined from older servers counts as
// yes, the server still checks. `movable`: has a due date to set.
// `statusChoices`: a record's options (a document task always has its five
// states). Done tasks are not moved (as the board and the list do).
export function menuSections(entry: {
  kind: "task" | "record";
  editable?: boolean;
  statusEditable?: boolean;
  movable: boolean;
  checked: boolean;
  statusChoices?: number;
}): MenuSections {
  const editable = entry.editable !== false;
  return {
    status: editable && (entry.kind === "task" ? true : entry.statusEditable !== false && (entry.statusChoices ?? 0) > 1),
    move: editable && entry.movable && !entry.checked,
    open: true,
    remove: editable,
  };
}

// The keys that open the menu of the focused row: the context-menu key
// (and the "Apps" key some keyboards send as it) or Shift+F10.
export const isMenuKey = (e: { key: string; shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) =>
  e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
