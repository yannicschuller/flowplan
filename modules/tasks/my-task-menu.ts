// What the menu of a task in My tasks offers (#882, modules/tasks/ui/my-task-
// menu.tsx): opened by a right click, the context-menu key or Shift+F10 on
// a row, or a long press on phones. Only what the person may do shows –
// never a disabled item.
import type { RecordStatuses } from "./cross-records";

export type StatusOption = { name: string; color: RecordStatuses["options"][number]["color"] };

// The status options a record may get from `current`: those its workflow
// allows next (modules/workflows/automations.ts checkWorkflow), all without a rule for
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

// "Titel bearbeiten" (#962: a double click on the title, the menu's item):
// a document task when the person may change its page (undefined from
// older servers counts as yes, the server still checks), a record only
// when the server named its title property and the person may write it.
export function titleEditable(entry: { kind: "task" | "record"; editable?: boolean; titleField?: string | null; titleEditable?: boolean }): boolean {
  if (entry.editable === false) return false;
  return entry.kind === "task" || (!!entry.titleField && entry.titleEditable === true);
}

// The keys that open the menu of the focused row: the context-menu key
// (and the "Apps" key some keyboards send as it) or Shift+F10.
export const isMenuKey = (e: { key: string; shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }) =>
  e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);

// "Zuweisen …" (#1089): a document task when the person may change its page
// (undefined from older servers counts as yes, the server still checks); a
// record only when the server named its assignment property and the person
// may write it.
export function assignEditable(entry: { kind: "task" | "record"; editable?: boolean; assignField?: string | null; assignEditable?: boolean }): boolean {
  if (entry.editable === false) return false;
  return entry.kind === "task" || (!!entry.assignField && entry.assignEditable === true);
}

// #1131: where the dialog opens at a chip – its right edge at the chip's,
// below it (above when it does not fit below), always inside the window
// with a margin. `chip` the chip's box, `size` the dialog's, `view` the window's.
const GAP = 6;
const EDGE = 12;
export function anchorPlace(
  chip: { left: number; right: number; top: number; bottom: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
) {
  const clamp = (value: number, max: number) => Math.max(EDGE, Math.min(value, max));
  const left = clamp(chip.right - size.width, view.width - size.width - EDGE);
  const below = chip.bottom + GAP;
  const above = chip.top - GAP - size.height;
  const top = below + size.height <= view.height - EDGE || above < EDGE ? clamp(below, view.height - size.height - EDGE) : above;
  return { left: Math.round(left), top: Math.round(top) };
}
