"use client";
// "Meine Aufgaben": one list of everything I have to do, grouped by due
// date – tasks from documents given to me (@me in the task), my own dated
// to-dos, the tasks in my journals and those of my own task page, and
// records from databases that can be done (a status or checkbox) with me in
// a person property. Tasks of my other workspaces follow in their own
// section. Ticking one off changes the document or the record it lives in.
//
// #208: "Aufgabe hinzufügen …" at the top writes a task into my own page
// "Aufgaben" (lib/personal-tasks.ts, made on first use in my private
// space); tasks others gave me since I last looked are marked "Neu" until I
// open My tasks again.
//
// #457: the chip at the end of the field chooses where it writes – the own
// page (default) or a task database the person may add records to
// (lib/my-task-target.ts, command `task.target`). Then the task becomes a
// record of it; when that database can no longer take tasks they go to the
// own page and a line below the field says why.
//
// #803: the chip offers the journals the person may write in as well
// ("Journal · heute"): then the task goes into today's day of the journal,
// in this device's time zone (sent along as `zone`).
//
// #314: the two tabs ("Aufgaben aus Dokumenten", "Einträge aus
// Datenbanken") became this one list. The filter row – Quelle, Person, the
// date range and "Erledigte zeigen" – applies to both sources and is
// remembered on this device; the database picker, the search and the saved
// views only exist for records and say so. The server answers the two
// sources separately (/api/tasks, /api/records); they are merged here.
//
// #511: "Auch Aufgaben ohne Person aus meinen Seiten" in the filter row adds
// the unassigned tasks without a date in pages I created (dated ones are
// always there). Stored per person on the server (lib/unassigned-tasks-
// pref.ts, command `tasks.unassigned`), so the widgets and the apps follow.
//
// Phones (design review): "Filter (n)" opens a bottom sheet, so the tasks
// start on the first screen; since #612 (below) every screen size works
// that way, with a panel instead of the sheet on larger screens.
//
// #564: "Dieser Arbeitsbereich / Alle Arbeitsbereiche" shows the tasks and
// records of all the person's workspaces in one list (GET /api/tasks/all,
// lib/all-workspace-tasks.ts), each with its workspace's label, narrowed
// with the workspace chips; then the section "Aus anderen Arbeitsbereichen"
// is not shown, nor the records' database tools and saved views (they
// belong to one workspace). "Liste / Board" shows the due groups as
// columns (components/my-tasks-board.tsx, loaded when chosen): a card moved
// to another column gets that column's date (lib/board-due.ts). Both
// choices, and the chosen workspaces, are kept on this device like the
// filters.
//
// #612: the top holds only "Aufgabe hinzufügen", "Filter (n)" and "Liste /
// Board". Everything else – the workspaces, Quelle, Person, the date range,
// "Erledigte zeigen", the unassigned tasks, the tools for records and the
// link to the own page – is behind "Filter": a panel below the chip on
// larger screens, the bottom sheet on phones, with the same content. The
// filters that differ from the default show as chips below the row
// (lib/task-filter-count.ts), each removing its filter, with "Zurücksetzen"
// when there are several.
//
// #810: a recurring task shows 🔁 (its rule as the title); ticking it off
// adds the next one to its document (lib/doc-tasks.ts changeDocTask), which
// the list shows after reloading. "Meine Erinnerungen" above the list are
// the person's reminders of pages and records (components/my-reminders.tsx).
//
// #864: the list moves its rows like the board its cards – dragged with the
// mouse or a pen to another due group (a handle shows on hover; while a row
// is dragged, the groups it can go to and are still empty show as places to
// drop it), or with "Verschieben nach …" at the end of the row from the
// keyboard and on phones, where nothing is dragged. Same dates, same rules
// (lib/board-due.ts, components/move-to-menu.tsx); within its own group a
// row is not reordered (the order is by date), and neither "Überfällig" nor
// "Erledigt" takes one.
//
// #865: "Suchen …" next to "Filter" narrows the list and the board to the
// tasks whose title, or the name of whose page or database, has every word
// typed – without case or accents (lib/task-search.ts); "/" goes to it, Esc
// empties it, and on phones it is a button that opens the field. Kept only
// while My tasks is open. While a new task is typed into "Aufgabe
// hinzufügen …", up to five open tasks like it show below the field (a
// listbox; ↓ goes into it, Enter on a chosen one shows that task in the
// list, Enter otherwise still adds the new one).
//
// #882: a right click on a row or card – the context-menu key or Shift+F10
// on a focused one, a long press on touch screens – opens the task's menu
// (components/my-task-menu.tsx): a task in a document gets the editor's
// five states (task.update with `status`), a record its status options
// (row.update); then "Verschieben nach …", "Öffnen", and "Aufgabe löschen"
// (task.delete, "Rückgängig" puts it back with task.restore) or "In den
// Papierkorb" (row.delete, "Rückgängig" restores it). Only what the person
// may do shows: the server marks tasks and records `editable`.
//
// #961: a click on a due group's header (a button with its chevron and
// count, Enter or Space from the keyboard) folds the group's rows away and
// unfolds them again. Which groups are folded is kept per person on the
// server (lib/my-tasks-folded.ts, command `tasks.folded`, delivered with the
// bootstrap), so every device shows the same; the board's columns do not
// fold. #1115: while the search has text, every group with hits shows
// unfolded; a group folded by hand then stays folded only for this search.
// The stored folds are not touched – clearing the search brings them back.
//
// #962: a double click on a title (mouse and pen) makes it a field in its
// place (components/task-title-edit.tsx) – Enter or leaving it saves,
// Escape cancels; on phones "Titel bearbeiten" in the row's menu does the
// same. A task's new text is written into its line in the document
// (task.update with `newText`, lib/task-line-edit.ts: mentions, formatting
// and subtasks stay), a record's into its title property (row.update).
// Only where the person may change it; a single click keeps doing what it
// did.
//
// #971: several tasks at once. Cmd/Ctrl+click toggles a row or card in the
// selection, Shift+click adds the range from the last one clicked (not on
// the box, a field or a button's own action); on touch screens "Auswählen"
// in the row's menu starts a selection where a tap toggles a row. Esc
// empties it. While something is selected, a bar offers "Fälligkeit …",
// "Erledigt", "In Seite verschieben …", "Löschen" and "Auswahl aufheben";
// dragging a selected row or card takes all selected ones to that group.
// One command for the batch (tasks.batch, lib/my-tasks-batch.ts) with each
// task's own checks: what the person may not change is skipped and
// counted; one "Rückgängig" puts the whole batch back.
//
// #973: a bell at the end of each row (in the row's menu on touch screens)
// turns a reminder of the task on or off and chooses when – at the due
// time, 10 minutes, 1 hour or 1 day before, or "Eigene …"
// (components/task-bell.tsx). "!" on its own in "Aufgabe hinzufügen …"
// reminds at the due time, "!30m", "!1h", "!1d" that long before
// (lib/task-reminder-parse.ts); a chip below the field shows when.
//
// #978: "Wiederholen …" in a row's menu sets, changes or removes the repeat
// rule of a task (task.update `repeat`, #810) or a record (row.repeat on its
// due date property) – components/my-task-repeat-dialog.tsx. A record that
// repeats shows 🔁 as a task does. A repeat in "Aufgabe hinzufügen …"
// ("jeden Montag", "every 2 weeks", lib/task-repeat-parse.ts) shows as a
// repeat chip below the field before saving.
//
// #1023: Tab in "Aufgabe hinzufügen …" searches the destination as quick
// capture does (lib/capture-target-keys.ts): the target chip's panel opens
// with a search field; Alt+↓/↑ switch the destination directly.
//
// #1024: the due date the text names ("morgen", "Freitag 15:00", or the
// first day of a repeat) shows as a date chip before the repeat and
// reminder ones (lib/task-draft-due.ts).
//
// #1121: every chip – these three, a record's state, people and due date,
// its properties (components/task-properties.tsx) – starts with the icon of
// its property's type, as in the table's column headers
// (components/field-type-icon.tsx); the reminder with a bell, the repeat
// with the repeat icon.
//
// #1026: ticking a task or record off shows "… erledigt · Rückgängig";
// ⌘Z / Ctrl+Z (not while typing in a field or the editor, not with a
// dialog open) brings back the last one ticked off here – pressed again,
// the one before, up to the last UNDO_KEEP of this visit. A task gets its
// state from before (task.update, a recurring task's next occurrence goes
// again), a record the value of its status or checkbox from before
// (row.update) – the steps of tasks.batch.undo (lib/my-tasks-batch.ts),
// which runs them. "Erledigt" of a selection counts as one.
//
// #1027: a task in a record's document shows its database and, after "›",
// the record (its icon and title; a click opens it) – where the person may
// see the record's title (lib/task-record-context.ts).
//
// #1028: within a day, the records whose due date has a time come after
// those without one, by their time in this device's time zone
// (lib/task-order.ts dueMinutes) – the tasks from documents have a day only.
//
// #1029: with `widget`, this is the start page's "Meine Aufgaben" widget
// (components/home/widgets.tsx, loaded when the widget shows) – the same
// list, field and rows in a compact form: "Aufgabe hinzufügen …" with its
// chips and destination, one filter chip next to the widget's title (the
// same filters, kept in the widget's settings instead of on this device),
// the rows without group headings up to the widget's number, each with
// "⋯" for its menu. No search, board, selection, dragging, reminders list
// or other workspaces; ⌘Z / Ctrl+Z brings back a tick-off while the focus
// is in the widget (or nowhere, after its own tick-off).
//
// #1031: "Verschieben nach …" (the row's button, the card's, the submenu
// of the task's menu – in the widget too) offers the person's postpone
// options (lib/postpone-options.ts, Settings → Darstellung & Sprache →
// Editor → "Aufgaben verschieben") with where each moves the task, then
// "Datum wählen …" and "Kein Datum". A record keeps or gets a time of day
// by the options' rule (row.update with a date and time); a task in a
// document changes its day only. On a selected card every selected task
// moves, each by the same rule (tasks.batch with each item's own `due`).
// Dragging to a group keeps the group's dates (lib/board-due.ts).
import { DateField, DatePill } from "./date-picker";
import { clockOptions } from "@/lib/clock";
import { useClockVersion } from "@/lib/use-clock";
import { useLocale, useT } from "./i18n";
import { localeTag } from "@/lib/i18n";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { otherWidgetFilters } from "@/lib/home-task-filters";
import dynamic from "next/dynamic";
import { loadView } from "./load-view";
import { WorkspaceIcon } from "./workspace-icon";
import type { BoardCard } from "./my-tasks-board";
import { DURATION, EASE_OUT, prefersReducedMotion } from "@/lib/motion";
import { CalendarBlank, CaretRight, CheckSquare, DotsSixVertical, DotsThree, FunnelSimple, MagnifyingGlass, Plus, SlidersHorizontal, UserPlus, X } from "@phosphor-icons/react";
import { matchesSearch, similarTasks } from "@/lib/task-search";
import { captureFieldKey, captureSearchKey, filterCaptureTargets, stepCaptureTarget } from "@/lib/capture-target-keys";
import { MoveToButton, useMoveMenu, type MoveItem } from "./move-to-menu";
import { useTaskMenu, type TaskMenuRow, type TaskMenuTarget } from "./my-task-menu";
import { assignEditable, menuSections, recordStatusChoices, titleEditable } from "@/lib/my-task-menu";
import { TaskTitleEdit } from "./task-title-edit";
import { journalDay, MyTaskMoveDialog, type TaskMoveResult, type TaskMoveSource } from "./my-task-move-dialog";
import { foldGroup, useFoldedGroups } from "@/lib/my-tasks-folded-client";
import { FOLDABLE_GROUPS, isFoldableGroup, shownFolded, withGroupFolded, type FoldableGroup } from "@/lib/my-tasks-folded";
import type { RemovedTask } from "@/lib/doc-task-remove";
import type { RecordStatuses } from "@/lib/cross-records";
import { dismissToast, showToast, showUndo, UNDO_COMBO } from "./toast";
import { eventMatches, isMacPlatform, singleKeyOff } from "@/lib/keymap";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { compareTimes, dueDay, dueMinutes } from "@/lib/task-order";
import { valueOnDay } from "@/lib/postpone-options";
import { shownPageIcon } from "@/lib/page-link-icons";
import { DROP_TARGETS, TASK_DRAG_TYPE, canDrag, dropDue, shiftDay, takesDrop, type BoardColumn } from "@/lib/board-due";
import { TaskPropertiesPicker, TaskPropertyChips } from "./task-properties";
import type { TaskPropertiesOfDatabase, TaskPropertyField } from "@/lib/my-task-properties";
import { addedTask, countTasks } from "@/lib/my-task-added";
import { optimistic } from "@/lib/optimistic";
import { taskTicked } from "@/lib/task-done-sound-client";
import { api, Modal, PageIcon, SHEET_MEDIA } from "./ui";
import { Button, EmptyState } from "./ui-kit";
import { activeTaskFilters, type TaskFilterKey } from "@/lib/task-filter-count";
import { RecordRow, RecordTools, RecordViews, type RecordsResult, type RecordView, type TaskRecord } from "./my-records";
import { ChipPopover } from "./chip-popover";
import { PropertyChipIcon, REMINDER_ICON, REPEAT_ICON } from "./field-type-icon";
import { LoadState } from "./load-state";
import { ListSkeleton } from "./skeleton";
import { dueLabel, dueState, localToday } from "@/lib/task-due";
import { dueCells } from "@/lib/due-move";
import { dueGroupName, groupByDue } from "@/lib/due-groups";
import { DUE_RANGES, type DueRange } from "@/lib/due-range";
import { docTaskShown, MY_TASKS_DEFAULTS, myRecordsUrl, myTasksUrl, recordsFilter, wantsRecords, type MyTasksFilters, type TaskPerson, type TaskSource } from "@/lib/my-tasks-filter";
import { isClosedStatus, statusName, type TaskStatus } from "@/lib/task-status";
import { TaskStatusIcon } from "./task-status-menu";
import type { TaskTarget, TaskTargetProblem } from "@/lib/my-task-target";
import { formatTaskRepeat, parseTaskRepeat, taskRepeatText, type TaskRepeat } from "@/lib/task-repeat";
import { repeatInText } from "@/lib/task-repeat-parse";
import { draftDue } from "@/lib/task-draft-due";
import { recordRuleOf, repeatEditable } from "@/lib/my-task-repeat";
import { MyTaskRepeatDialog } from "./my-task-repeat-dialog";
import { MyTaskAssignDialog, type AssignItem } from "./my-task-assign-dialog";
import { MyReminders } from "./my-reminders";
import { TaskBell, useBellChoices, type BellTarget } from "./task-bell";
import { PAGE_REMINDERS_CHANGED } from "./page-reminder-open";
import { quickReminder, isTaskReminder, recordReminder, reminderLocalDate } from "@/lib/task-reminder-parse";
import type { PageReminder } from "@/lib/page-reminders";
import { PullToRefresh } from "./pull-to-refresh-lazy";
import { useToolbarKeys } from "./toolbar-keys";
import { prefetchedOr } from "@/lib/tab-prefetch";
import { recordsDeleted } from "@/lib/unfinished-imports";

type Task = {
  pageId: string;
  rowId: string | null;
  index: number;
  text: string;
  checked: boolean;
  // In progress, deferred, cancelled (#201); older servers send none.
  status?: TaskStatus;
  due: string | null;
  // A recurring task's rule (#810, lib/task-repeat.ts).
  repeat?: string;
  assigned: boolean;
  journal?: boolean;
  // In my own task page (#208).
  own?: boolean;
  // Given to me by someone else since I last opened My tasks.
  fresh?: boolean;
  // Unassigned and undated in a page I created: only with the switch (#511).
  fromMyPages?: boolean;
  title: string;
  icon: string;
  workspaceId?: string;
  // May change it (#882); older servers send none.
  editable?: boolean;
  // #1027: the record whose document holds it – null when its title is
  // hidden from the person; older servers send none.
  record?: { title: string; icon: string } | null;
};
// The icon of the page a task is in (#1577): a task of a record names its
// database, which shows the database symbol without an icon of its own.
const taskSourceIcon = (task: Task) => (task.rowId ? shownPageIcon(task.icon, "database") : task.icon);
type Others = { workspaceId: string; name: string; tasks: Task[] }[];
type Personal = { pageId: string | null; pageTitle?: string; pageIcon?: string; canAdd: boolean; target?: TaskTarget };
type TargetDatabase = { id: string; title: string; icon: string; space: string };
type AddResult = {
  // Where it went; a record's id with a database chosen.
  pageId?: string;
  rowId?: string | null;
  target?: "page" | "database" | "journal";
  title?: string;
  unassigned?: string | null;
  unassignedReason?: "access" | "property" | null;
  fallback?: TaskTargetProblem | null;
  // #973: when the reminder "!" asked for goes off (null: its time had passed).
  reminder?: string | null;
};
// One line of the list: a task in a document or a record of a database.
// `time` (#1028): when on its day it starts, in minutes (records only).
type Entry =
  | { kind: "task"; key: string; due: string | null; time: null; checked: boolean; task: Task }
  | { kind: "record"; key: string; due: string | null; time: number | null; checked: boolean; record: TaskRecord };
// #1026: what brings back one tick-off (or one "Erledigt" of a selection):
// the steps of tasks.batch.undo, the keys of its rows.
type TickUndo = { id: number; keys: string[]; steps: unknown[]; toast?: number };
// How many tick-offs ⌘Z / Ctrl+Z can bring back, the latest first.
const UNDO_KEEP = 10;
// "Zuweisen …" (#1089): one task or record to give to other people.
type AssignTarget = { kind: "task"; key: string; task: Task } | { kind: "record"; key: string; record: TaskRecord };
// What moving an entry needs – a card of the board and a row of the list (#864).
type Mover = Pick<BoardCard, "key" | "due" | "dueAt" | "canTime" | "checked" | "busy" | "movable" | "onMove">;

// The filters and what they let through: lib/my-tasks-filter.ts, shared
// with the sidebar's badge (#976).
type Source = TaskSource;
type Person = TaskPerson;
type Filters = MyTasksFilters;
const DEFAULTS: Filters = MY_TASKS_DEFAULTS;
const FILTERS_KEY = "flowplan.myTasks.filters";
// Before #314 only "Alle / Aus Dokumenten & Datenbanken / Eigene" was kept;
// "Eigene" carries over.
const OLD_FILTER_KEY = "flowplan.myTasks.filter";
// #564: which workspaces and how (kept on this device).
type Scope = "here" | "all";
type Layout = "list" | "board";
const SCOPE_KEY = "flowplan.myTasks.scope";
const LAYOUT_KEY = "flowplan.myTasks.layout";
const WORKSPACES_KEY = "flowplan.myTasks.workspaces";
type WorkspaceChoice = { id: string; name: string; icon?: string | null };
type AllResult = {
  workspaces: { id: string; name: string }[];
  tasks: Task[];
  records: (TaskRecord & { workspaceId: string })[];
  properties?: TaskPropertiesOfDatabase[];
  statuses?: RecordStatuses[];
  limited: boolean;
  tasksLimited?: boolean;
  workspacesLimited?: boolean;
  personal?: Personal;
  unassigned?: boolean;
};
const MyTasksBoard = dynamic(() => loadView(() => import("./my-tasks-board").then((m) => ({ default: m.MyTasksBoard }))), {
  ssr: false,
  loading: () => <ListSkeleton rows={4} />,
});
const stored = <T extends string>(key: string, options: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key);
    if (options.includes(value as T)) return value as T;
  } catch {}
  return fallback;
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
function storedWorkspaces(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(WORKSPACES_KEY) || "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
}
const taskKey = (task: Task) => `${task.pageId}:${task.rowId}:${task.index}`;
const recordKey = (r: TaskRecord) => `record:${r.pageId}:${r.rowId}`;
// The device's today, for "morgen", "Freitag" … in a new task and the date ranges.
const today = () => localToday();
// This device's zone: "in 2 Stunden" (#1266) counts from now there, as task.add reads it.
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
// Someone is typing: ⌘Z / Ctrl+Z belongs to the field or the editor. A
// box just ticked keeps the focus – that is no typing.
const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);
const typingIn = (el: Element | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    (el instanceof HTMLInputElement ? !NOT_TYPED.has(el.type) : /^(TEXTAREA|SELECT)$/.test(el.tagName)) ||
    !!el.closest("[contenteditable='true']"));

// Phones: the compact filter row and the sheets.
function usePhoneLayout(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(SHEET_MEDIA);
      query?.addEventListener("change", onChange);
      return () => query?.removeEventListener("change", onChange);
    },
    () => !!window.matchMedia?.(SHEET_MEDIA).matches,
    () => false,
  );
}

// The element that scrolls the list (the main pane), for keeping a row in place (#864).
function scrollerOf(el: HTMLElement): Element {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement || document.documentElement;
}

function storedFilters(): Filters {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    if (raw) {
      const value = JSON.parse(raw) as Partial<Filters>;
      return {
        source: value.source === "documents" || value.source === "databases" ? value.source : "all",
        person: value.person === "all" || value.person === "own" ? value.person : "mine",
        range: DUE_RANGES.includes(value.range as DueRange) ? (value.range as DueRange) : "any",
        done: value.done === true,
      };
    }
    if (localStorage.getItem(OLD_FILTER_KEY) === "own") return { ...DEFAULTS, person: "own" };
  } catch {}
  return DEFAULTS;
}

// #1029: the start page's widget – its filters (kept in its settings), its
// number of rows, its heading (given the filter chip and the count), what
// shows while the lists load, and a number the start page counts up when
// its widgets reload (the list loads again).
export type MyTasksWidget = {
  filters: Filters;
  onFilters: (next: Filters) => void;
  max: number;
  heading: (tools: ReactNode, count: number | null) => ReactNode;
  placeholder: ReactNode;
  refresh: number;
};
// The widget that ticked off last: ⌘Z with the focus nowhere is its.
let lastTicker: object | null = null;

export function MyTasks({
  workspaceId,
  onOpen,
  onError,
  onChanged,
  onSeen,
  workspaces = [],
  widget,
}: {
  // #1029: the compact list of the start page's widget.
  widget?: MyTasksWidget;
  workspaceId: string;
  // The person's workspaces (the bootstrap's), for "Alle Arbeitsbereiche"
  // and the labels' icons (#564).
  workspaces?: WorkspaceChoice[];
  onOpen: (pageId: string, rowId: string | null) => void;
  onError: (message: string) => void;
  onChanged: () => void;
  // My tasks opened: the badge of new tasks goes (#208).
  onSeen?: () => void;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const locale = useLocale();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  // Dates and times in the page's language tag ("English" is "en-GB": 24
  // hours, "13 Dec"), never the bare "en" (Intl reads it as US English,
  // #1117); `clock` renders the chips again when the clock changes.
  const tag = localeTag(locale);
  const clock = useClockVersion();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  // Why the list did not come (components/load-state.tsx).
  const [failed, setFailed] = useState<unknown>(null);
  const [others, setOthers] = useState<Others>([]);
  const [personal, setPersonal] = useState<Personal>({ pageId: null, canAdd: false });
  // "Auch Aufgaben ohne Person aus meinen Seiten" (#511), as the server keeps it.
  const [unassigned, setUnassigned] = useState(false);
  const [unassignedBusy, setUnassignedBusy] = useState(false);
  const [records, setRecords] = useState<RecordsResult | null>(null);
  const [ownFilters, setFiltersState] = useState<Filters>(DEFAULTS);
  // #1029: the widget's filters come from its settings.
  const compact = !!widget;
  const filters = widget ? widget.filters : ownFilters;
  const widgetFilters = useRef(filters);
  widgetFilters.current = filters;
  // Ids and radio groups of their own: a start page may hold two widgets.
  const rid = useId();
  const uid = (name: string) => (compact ? `${name}${rid}` : name);
  // Records only: which database, a search, the saved view shown. Not kept
  // on the device – a saved view is the way to keep them.
  const [database, setDatabase] = useState("");
  const [query, setQuery] = useState("");
  const [view, setView] = useState("");
  // "Filter": its panel (larger screens) or sheet (phones).
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The row with "Filter" and the chips of the filters set, for the focus
  // after a chip is removed.
  const filterRow = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  // The target chip: its panel and the databases it offers (loaded on opening).
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetDatabases, setTargetDatabases] = useState<TargetDatabase[] | null>(null);
  const [targetJournals, setTargetJournals] = useState<TargetDatabase[]>([]);
  const [targetBusy, setTargetBusy] = useState(false);
  // #1023: the panel's destination search, as in quick capture
  // (lib/capture-target-keys.ts) – what is typed and the highlighted one
  // (-1: the current destination); opened with Tab from the field, Esc
  // goes back to the field.
  const [targetQuery, setTargetQuery] = useState("");
  const [targetActive, setTargetActive] = useState(-1);
  const targetFromField = useRef(false);
  // #865: the search (only here, while My tasks is open); on phones the
  // field opens from a button.
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  // The open tasks like the one being typed: shown while the field has the
  // focus; the one chosen with the arrow keys (-1: none, Enter adds).
  const [addFocused, setAddFocused] = useState(false);
  const [similarActive, setSimilarActive] = useState(-1);
  // A row shown on request (a similar task chosen): highlighted briefly.
  const [flash, setFlash] = useState<string | null>(null);
  // The task just added, until the list shows it (below, `addedKey`).
  const [added, setAdded] = useState<{ pageId: string; rowId: string | null; before: Map<string, number>; text: string; where: string; asked: boolean } | null>(null);
  // "Neu" stays on the tasks that were new when the list opened, while it is open.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // The filters of this device come first; nothing loads before them, so
  // the list is not fetched twice (or shown with the wrong filters).
  const [ready, setReady] = useState(false);
  const [scope, setScopeState] = useState<Scope>("here");
  const [layout, setLayoutState] = useState<Layout>("list");
  // The workspace chips of "Alle Arbeitsbereiche": none chosen means all.
  const [chosen, setChosen] = useState<string[]>([]);
  // All the person's workspaces as the server knows them (names), with the
  // bootstrap's icons.
  const [allWorkspaces, setAllWorkspaces] = useState<{ id: string; name: string }[]>([]);
  const [allLimits, setAllLimits] = useState({ tasks: false, workspaces: false });
  useEffect(() => {
    // The widget (#1029): this workspace, as a list, its own filters.
    if (!compact) {
      setFiltersState(storedFilters());
      setScopeState(stored<Scope>(SCOPE_KEY, ["here", "all"], "here"));
      setLayoutState(stored<Layout>(LAYOUT_KEY, ["list", "board"], "list"));
      setChosen(storedWorkspaces());
    }
    setReady(true);
  }, [compact]);
  // "/" goes to the search – unless someone is typing or a dialog is open.
  useEffect(() => {
    if (compact) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || singleKeyOff(e)) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="dialog"], [role="menu"]'))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      setSearchOpen(true);
      requestAnimationFrame(() => searchInput.current?.focus());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [compact]);
  // Only with more than one workspace; a stored "all" waits for a second one.
  const everywhere = scope === "all" && workspaces.length > 1;
  const setScope = (next: Scope) => {
    if (next === scope) return;
    keep(SCOPE_KEY, next);
    // The other list loads; nothing of the old one stays meanwhile.
    setTasks(null);
    setRecords(null);
    setFailed(null);
    setOthers([]);
    // The database, search and saved view belong to one workspace.
    setDatabase("");
    setQuery("");
    setView("");
    setScopeState(next);
  };
  const setLayout = (next: Layout) => {
    keep(LAYOUT_KEY, next);
    setLayoutState(next);
  };
  const toggleWorkspace = (id: string | null) =>
    setChosen((current) => {
      const next = id === null ? [] : current.includes(id) ? current.filter((w) => w !== id) : [...current, id];
      keep(WORKSPACES_KEY, JSON.stringify(next));
      return next;
    });
  const setFilters = (patch: Partial<Filters>, keepView = false) => {
    if (!keepView) setView("");
    if (widget) {
      // Into the widget's settings; several changes in a row add up.
      const next = { ...widgetFilters.current, ...patch };
      widgetFilters.current = next;
      widget.onFilters(next);
      return;
    }
    setFiltersState((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(FILTERS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const { source, person, range, done } = filters;
  // Records take part unless only documents or only my own page are asked for.
  const wantRecords = wantsRecords(filters);
  const [busy, setBusy] = useState("");
  // #962: the row whose title is a field now (its key).
  const [editing, setEditing] = useState<string | null>(null);
  // #969: "In Seite verschieben …" open for this task or record.
  const [moving, setMoving] = useState<{ source: TaskMoveSource; title: string; where: string; workspaceId: string; open: () => void } | null>(null);
  // #978: "Wiederholen …" open for this task or record.
  // #1089: "Zuweisen …" – the task or record of a menu, or a selection.
  // #1131: `anchor` – the people chip it was opened from.
  const [assigning, setAssigning] = useState<{ key: string | null; title: string; targets: AssignTarget[]; anchor?: HTMLElement } | null>(null);
  const [repeating, setRepeating] = useState<{ key: string; kind: "task" | "record"; title: string; rule: TaskRepeat | null; due: string | null; save: (rule: TaskRepeat | null) => Promise<boolean> } | null>(null);
  // #973: the person's reminders (the rows' bells).
  const [reminders, setReminders] = useState<PageReminder[]>([]);
  const loadReminders = useCallback(
    () =>
      void api<{ reminders: PageReminder[] }>("/api/command", { action: "pageReminder.list", ...(scope === "all" ? {} : { workspaceId }) })
        .then((r) => setReminders(r.reminders))
        .catch(() => {}),
    [scope, workspaceId],
  );
  useEffect(() => {
    loadReminders();
    window.addEventListener(PAGE_REMINDERS_CHANGED, loadReminders);
    return () => window.removeEventListener(PAGE_REMINDERS_CHANGED, loadReminders);
  }, [loadReminders]);
  const bellChoices = useBellChoices(onError);
  const bellOfTask = (task: Task): BellTarget => ({
    pageId: task.pageId,
    rowId: task.rowId,
    note: task.text,
    title: task.text || t("Ohne Text", "No text"),
    due: task.due,
    // A done task's reminder waits (#1025) – unless an open task with the
    // same text has it (the next one of a recurring task).
    reminder:
      task.checked && tasks?.some((o) => !o.checked && o.pageId === task.pageId && (o.rowId || null) === (task.rowId || null) && o.text === task.text)
        ? undefined
        : reminders.find((r) => r.pageId === task.pageId && (r.rowId || null) === (task.rowId || null) && isTaskReminder(r, task.text)),
    done: task.checked,
  });
  const bellOfRecord = (record: TaskRecord): BellTarget => ({
    pageId: record.pageId,
    rowId: record.rowId,
    note: record.title,
    title: record.title || t("Ohne Titel", "Untitled"),
    // With its time of day: the choices count from it.
    due: record.dueAt ?? record.due,
    reminder: recordReminder(reminders, record),
    done: !!record.done,
  });
  const remindOf = (bell: BellTarget) => ({ on: !!bell.reminder, paused: !!bell.reminder && !!bell.done, choices: bellChoices(bell) });
  // #971: the selection (entry keys), the touch screens' selection mode,
  // the row a Shift+click counts from, the bar's state.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const selectAnchor = useRef<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchDue, setBatchDue] = useState(false);
  const [batchMove, setBatchMove] = useState(false);
  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setSelecting(false);
    setBatchDue(false);
    selectAnchor.current = null;
  }, []);
  const startSelecting = (key: string) => {
    setSelecting(true);
    setSelected((current) => new Set(current).add(key));
    selectAnchor.current = key;
  };
  // Esc empties the selection (not while typing or in a dialog).
  const anySelected = selected.size > 0;
  useEffect(() => {
    if (!anySelected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="dialog"], [role="menu"]'))) return;
      clearSelection();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [anySelected, clearSelection]);
  // #961: the due groups folded (the person's, from the server).
  const folded = useFoldedGroups();
  // Tasks just ticked off stay in their group, struck through, until they
  // have folded away (height and opacity) – then the reload drops them.
  const [settling, setSettling] = useState<Set<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  // #864: the row being dragged and the group it is over; "Verschieben nach …".
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragged = useRef<string | null>(null);
  const move = useMoveMenu();
  // #882: the menu of a row or card.
  const taskMenu = useTaskMenu();
  // A row's place on the screen before the empty groups to drop in come or
  // go: kept there, so nothing jumps under the pointer.
  const anchor = useRef<{ key: string; top: number } | null>(null);
  const keepAnchor = (key: string) => {
    const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(key)}"]`);
    anchor.current = el ? { key, top: el.getBoundingClientRect().top } : null;
  };
  useLayoutEffect(() => {
    const was = anchor.current;
    anchor.current = null;
    if (!was) return;
    const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(was.key)}"]`);
    if (!el) return;
    const shift = el.getBoundingClientRect().top - was.top;
    if (Math.abs(shift) >= 1) scrollerOf(el).scrollBy({ top: shift, behavior: "instant" });
  }, [dragging]);
  // An answer for the other choice of workspaces, arriving late, is dropped.
  const everywhereNow = useRef(everywhere);
  everywhereNow.current = everywhere;
  const tasksAsked = useRef(false);
  const recordsAsked = useRef(false);
  // Before the first answer the list itself says it; later, a message.
  const listed = useRef(false);
  const loadFailed = useCallback(
    (error: unknown) => {
      setFailed(error);
      if (listed.current) onError((error as Error).message);
    },
    [onError],
  );
  // Only the latest answer counts, and the destination chosen while one was
  // on its way stays: it still says the one from before.
  const tasksTurn = useRef(0);
  const targetTurn = useRef(0);
  const takePersonal = useCallback((next: Personal | undefined, asked: number) => {
    if (next) setPersonal((now) => (asked === targetTurn.current ? next : { ...next, target: now.target }));
  }, []);
  const loadTasks = useCallback(async () => {
    if (!ready) return;
    const turn = ++tasksTurn.current,
      target = targetTurn.current;
    try {
      // The first list may have been asked for ahead (the sidebar's tab
      // hovered, lib/tab-prefetch.ts); every later one asks the server.
      const url = myTasksUrl(workspaceId, done);
      const ask = () => api<{ tasks: Task[]; others?: Others; personal?: Personal; unassigned?: boolean }>(url);
      const first = !tasksAsked.current;
      tasksAsked.current = true;
      const result = await (first ? prefetchedOr(url, ask) : ask());
      if (turn !== tasksTurn.current || everywhereNow.current) return;
      setTasks(result.tasks);
      setOthers(result.others || []);
      takePersonal(result.personal, target);
      setUnassigned(result.unassigned === true);
      const now = [...result.tasks, ...(result.others || []).flatMap((w) => w.tasks)].filter((task) => task.fresh).map(taskKey);
      if (now.length) setFresh((current) => new Set([...current, ...now]));
      // Opened: what was new counts as seen from now on (once per opening) –
      // not by the start page's widget, which shows "Neu" as well (#1029).
      if (!seen.current && !compact) {
        seen.current = true;
        void api("/api/command", { action: "tasks.seen" })
          .then(() => onSeen?.())
          .catch(() => {});
      }
    } catch (e) {
      if (turn === tasksTurn.current) loadFailed(e);
    }
  }, [ready, workspaceId, done, loadFailed, onSeen, compact, takePersonal]);
  // The records' filter: the shared choices plus the record-only ones;
  // `tasks` leaves out databases without a status or checkbox (#314). The
  // day is added when asking (a saved view keeps neither).
  const recordFilter = useMemo(() => {
    const { today: _today, ...filter } = recordsFilter({ person, range, done }, "", { databases: database ? [database] : [], query });
    return filter;
  }, [person, range, done, database, query]);
  // Only the answer to the latest filter is shown (typing in the search
  // sends several).
  const recordsTurn = useRef(0);
  const loadRecords = useCallback(async () => {
    if (!ready || !wantRecords) return;
    const turn = ++recordsTurn.current;
    try {
      const url = myRecordsUrl(workspaceId, { person, range, done }, today(), { databases: database ? [database] : [], query, zone: deviceZone() });
      const ask = () => api<RecordsResult>(url);
      const first = !recordsAsked.current;
      recordsAsked.current = true;
      const result = await (first ? prefetchedOr(url, ask) : ask());
      if (turn === recordsTurn.current && !everywhereNow.current) setRecords(result);
    } catch (e) {
      if (turn === recordsTurn.current) loadFailed(e);
    }
    // recordFilter stands for person, range, done, database and query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, workspaceId, wantRecords, recordFilter, loadFailed]);
  // "Alle Arbeitsbereiche" (#564): tasks and records of every chosen
  // workspace in one request; the records' filter without the database and
  // the search (those belong to one workspace).
  const chosenShown = useMemo(() => chosen.filter((id) => workspaces.some((w) => w.id === id)), [chosen, workspaces]);
  // As text: a new bootstrap (after every change) does not load the list again.
  const chosenKey = chosenShown.join(",");
  const allTurn = useRef(0);
  const loadAll = useCallback(async () => {
    if (!ready) return;
    const turn = ++allTurn.current,
      target = targetTurn.current;
    try {
      // Without the database and the search (they belong to one workspace).
      const { databases: _databases, query: _query, ...filter } = recordsFilter({ person, range, done }, today(), { zone: deviceZone() });
      const result = await api<AllResult>(
        `/api/tasks/all?workspace=${workspaceId}${done ? "&done=1" : ""}&records=${wantRecords ? 1 : 0}` +
          `&workspaces=${chosenKey}&filter=${encodeURIComponent(JSON.stringify(filter))}`,
      );
      if (turn !== allTurn.current || !everywhereNow.current) return;
      setTasks(result.tasks);
      setOthers([]);
      setRecords({ records: result.records, databases: [], limited: result.limited, views: [], properties: result.properties, statuses: result.statuses });
      setAllWorkspaces(result.workspaces);
      setAllLimits({ tasks: !!result.tasksLimited, workspaces: !!result.workspacesLimited });
      takePersonal(result.personal, target);
      setUnassigned(result.unassigned === true);
      const now = result.tasks.filter((task) => task.fresh).map(taskKey);
      if (now.length) setFresh((current) => new Set([...current, ...now]));
      if (!seen.current) {
        seen.current = true;
        void api("/api/command", { action: "tasks.seen" })
          .then(() => onSeen?.())
          .catch(() => {});
      }
    } catch (e) {
      if (turn === allTurn.current) loadFailed(e);
    }
  }, [ready, workspaceId, done, wantRecords, chosenKey, person, range, loadFailed, onSeen, takePersonal]);
  const reloadTasks = everywhere ? loadAll : loadTasks;
  const reloadRecords = everywhere ? loadAll : loadRecords;
  useEffect(() => {
    if (everywhere) void loadAll();
    else void loadTasks();
  }, [everywhere, loadAll, loadTasks]);
  useEffect(() => {
    if (everywhere) return;
    // Typing in the search waits for a pause.
    const timer = setTimeout(() => void loadRecords(), query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [everywhere, loadRecords, query]);
  // #1029: the start page reloaded its widgets (back on it, a change
  // elsewhere, every few minutes) – the widget's list loads again.
  const refresh = widget?.refresh ?? 0;
  const lastRefresh = useRef(refresh);
  useEffect(() => {
    if (refresh === lastRefresh.current) return;
    lastRefresh.current = refresh;
    void loadTasks();
    void loadRecords();
  }, [refresh, loadTasks, loadRecords]);
  const currentTarget = () => personal.target;
  const journalName = (title: string) => title || t("Journal", "Journal");
  // The own page as it is called now (#1771); before it exists "Aufgaben".
  const pageName = personal.pageId ? personal.pageTitle || t("Ohne Titel", "Untitled") : t("Aufgaben", "Tasks");
  const targetName = (target: TaskTarget | undefined) =>
    target?.kind === "journal"
      ? t(`${journalName(target.title)} · heute`, `${journalName(target.title)} · today`)
      : target?.kind === "database"
        ? target.title || t("Ohne Titel", "Untitled")
        : pageName;
  // Why a chosen database or journal takes no tasks now.
  const fallbackText = (problem: TaskTargetProblem, target: TaskTarget | undefined) => {
    const name = target?.kind === "journal" ? journalName(target.title) : targetName(target);
    const why =
      target?.kind === "journal"
        ? problem === "locked"
          ? t(`Das Journal „${name}“ ist gesperrt – gib zuerst seine PIN ein`, `The journal “${name}” is locked – enter its PIN first`)
          : problem === "encrypted"
            ? t(`Das Journal „${name}“ liegt in einem verschlüsselten Bereich`, `The journal “${name}” is in an encrypted space`)
            : problem === "readonly"
              ? t(`In das Journal „${name}“ darfst du nicht mehr schreiben`, `You can no longer write in the journal “${name}”`)
              : t(`Das Journal „${name}“ ist im Papierkorb oder gelöscht`, `The journal “${name}” is in the trash or deleted`)
        : problem === "missing"
          ? t(`Die Datenbank „${name}“ gibt es nicht mehr`, `The database “${name}” no longer exists`)
          : problem === "readonly"
            ? t(`In „${name}“ darfst du keine Einträge mehr erstellen`, `You can no longer add records to “${name}”`)
            : t(`„${name}“ hat keinen Status und kein Erledigt-Häkchen mehr`, `“${name}” no longer has a status or a done checkbox`);
    return t(`${why} – neue Aufgaben landen auf deiner Seite „${pageName}“.`, `${why} – new tasks go to your page “${pageName}”.`);
  };
  const unassignedText = (result: AddResult) => {
    const who = result.unassigned!;
    if (result.target !== "database" && result.target !== "journal")
      return t(
        `${who} kann deine Seite „${pageName}“ nicht öffnen, der Name bleibt im Text. Aufgaben für andere schreibst du in ein Dokument, das ihr beide seht.`,
        `${who} cannot open your page “${pageName}”, so the name stays in the text. Write tasks for others in a document you both can see.`,
      );
    const name = result.title || t("Ohne Titel", "Untitled");
    return result.unassignedReason === "property"
      ? t(`„${name}“ hat keine Personen-Eigenschaft, die du ausfüllen darfst – ${who} bleibt im Text.`, `“${name}” has no person property you may fill – ${who} stays in the text.`)
      : t(`${who} kann „${name}“ nicht öffnen, der Name bleibt im Text.`, `${who} cannot open “${name}”, so the name stays in the text.`);
  };
  // The target chip opened: the databases to choose from.
  useEffect(() => {
    if (!targetOpen) return;
    let active = true;
    // The search starts empty, on the current destination.
    setTargetQuery("");
    setTargetActive(-1);
    fetchTargets()
      .then((r) => {
        if (!active) return;
        setTargetDatabases(r.databases);
        setTargetJournals(r.journals || []);
        setPersonal((p) => ({ ...p, target: r.target }));
      })
      .catch((e) => active && onError((e as Error).message));
    return () => {
      active = false;
    };
  }, [targetOpen, workspaceId, onError]);
  const fetchTargets = () => api<{ databases: TargetDatabase[]; journals?: TargetDatabase[]; target: TaskTarget }>(`/api/tasks/targets?workspace=${workspaceId}`);
  // The destinations in the panel's order: the own page, the task
  // databases, the journals (#1023: what the search and Alt+↑/↓ go through).
  const pageTargetIcon = shownPageIcon(personal.pageIcon, "document");
  type TargetChoice = { key: string; databaseId: string | null; journalId: string | null; name: string; detail: string; icon: string };
  const targetChoices = (databases: TargetDatabase[], journals: TargetDatabase[]): TargetChoice[] => [
    { key: "page", databaseId: null, journalId: null, name: pageName, detail: t("Ein Dokument in deinem privaten Bereich", "A document in your private space"), icon: pageTargetIcon },
    ...databases.map((d) => ({ key: `database:${d.id}`, databaseId: d.id, journalId: null, name: d.title || t("Ohne Titel", "Untitled"), detail: d.space, icon: shownPageIcon(d.icon, "database") })),
    ...journals.map((j) => ({
      key: `journal:${j.id}`,
      databaseId: null,
      journalId: j.id,
      name: journalChoice(j.title),
      detail: [t("Seite von heute", "Today's page"), j.space].filter(Boolean).join(" · "),
      icon: shownPageIcon(j.icon, "journal"),
    })),
  ];
  const isCurrentTarget = (choice: TargetChoice) => {
    const current = personal.target;
    if (choice.databaseId) return current?.kind === "database" && current.id === choice.databaseId;
    if (choice.journalId) return current?.kind === "journal" && current.id === choice.journalId;
    return !current || current.kind === "page";
  };
  // Alt+↓ / Alt+↑ in the field (#1023): the next or previous destination at once.
  const cycleTarget = async (step: number) => {
    if (targetBusy) return;
    let databases = targetDatabases,
      journals = targetJournals;
    if (!databases) {
      try {
        const r = await fetchTargets();
        databases = r.databases;
        journals = r.journals || [];
        setTargetDatabases(databases);
        setTargetJournals(journals);
      } catch (e) {
        onError((e as Error).message);
        return;
      }
    }
    const choices = targetChoices(databases, journals);
    const next = choices[stepCaptureTarget(Math.max(0, choices.findIndex(isCurrentTarget)), step, choices.length)];
    if (next && !isCurrentTarget(next)) await chooseTarget(next.databaseId, next.journalId);
  };
  const chooseTarget = async (databaseId: string | null, journalId: string | null = null) => {
    setTargetBusy(true);
    targetTurn.current++;
    try {
      const r = await api<{ target: TaskTarget }>("/api/command", { action: "task.target", workspaceId, databaseId, journalId });
      targetTurn.current++;
      setPersonal((p) => ({ ...p, target: r.target }));
      setNotice("");
      setTargetOpen(false);
      requestAnimationFrame(() => input.current?.focus());
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setTargetBusy(false);
    }
  };
  // #973: the reminder the text asks for, shown as a chip before saving.
  const draftReminder = useMemo(() => {
    const found = quickReminder(draft, { today: today(), locale, zone: deviceZone() });
    if (!found) return "";
    const at = reminderLocalDate(found.wall, 0);
    if (!at) return "";
    const time = at.toLocaleTimeString(tag, clockOptions({ hour: "2-digit", minute: "2-digit" }, tag));
    return found.wall.slice(0, 10) === today() ? time : `${at.toLocaleDateString(tag, { weekday: "short", day: "numeric", month: "short" })} ${time}`;
  }, [draft, locale, tag, clock]);
  // #1024: the due date the text names ("morgen", "Freitag 15:00"), or
  // the first day of a repeat, shown as a chip before saving:
  // "Morgen, Fr. 11. Dez.".
  const draftDate = useMemo(() => {
    const now = today();
    const found = draftDue(draft, { today: now, locale, zone: deviceZone() });
    if (!found) return "";
    const days = Math.round((Date.parse(`${found.date}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5);
    const date = new Date(`${found.date}T00:00:00Z`).toLocaleDateString(tag, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(found.date.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }),
      timeZone: "UTC",
    });
    const relative = days === 0 ? t("Heute", "Today") : days === 1 ? t("Morgen", "Tomorrow") : "";
    let time = "";
    if (found.time) {
      const [h, m] = found.time.split(":").map(Number);
      time = ` ${new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString(tag, clockOptions({ hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, tag))}`;
    }
    return `${relative ? `${relative}, ` : ""}${date}${time}`;
  }, [draft, locale, tag, t, clock]);
  // #978: the repeat the text names ("jeden Montag"), shown as a chip
  // before saving – a database's record counts from its date, without
  // "nach Erledigung".
  const draftRepeat = useMemo(() => {
    const { rule } = repeatInText(draft);
    if (!rule) return "";
    return taskRepeatText(personal.target?.kind === "database" ? { ...rule, done: undefined } : rule, t);
  }, [draft, personal.target?.kind, t]);
  const add = async () => {
    const text = draft.trim();
    if (!text || adding) return;
    setAdding(true);
    setNotice("");
    try {
      const result = await api<AddResult>("/api/command", {
        action: "task.add",
        workspaceId,
        text,
        today: today(),
        // Which day is today for a journal (#803).
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(locale === "de" || locale === "en" || locale === "fr" ? { locale } : {}),
      });
      const before = countTasks(tasks || []);
      setDraft("");
      const lines: string[] = [];
      // The chosen database could not take it: on the own page instead.
      if (result.fallback) lines.push(fallbackText(result.fallback, currentTarget()));
      // "@name" who cannot open the page or database: not given to them.
      if (result.unassigned) lines.push(unassignedText(result));
      // #973: the reminder "!" asked for – or why there is none.
      if (result.reminder) window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      else if (result.reminder === null) lines.push(t("Der Zeitpunkt der Erinnerung ist schon vorbei – sie wurde nicht gestellt.", "The reminder's time has already passed – it was not set."));
      setNotice(lines.join(" "));
      if (result.target === "database") {
        // A record: shown with the records, so the filters must let it through.
        if (source === "documents") setFilters({ source: "all" }, true);
        if (person === "own") setFilters({ person: "mine" }, true);
        if (!everywhere) void loadRecords();
      } else {
        if (source === "databases") setFilters({ source: "all" }, true);
        // Today's journal day is not the own page: "Eigene" would hide it.
        if (result.target === "journal" && person === "own") setFilters({ person: "mine" }, true);
      }
      await reloadTasks();
      if (result.pageId) setAdded({ pageId: result.pageId, rowId: result.rowId ?? null, before, text, where: result.title || targetName(undefined), asked: false });
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setAdding(false);
      // Ready for the next one (the list may stand at the new task).
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    }
  };
  // The switch for unassigned tasks from my pages (#511): kept on the
  // server, then the list (and the badge) loads again.
  const chooseUnassigned = async (on: boolean) => {
    setUnassignedBusy(true);
    setUnassigned(on);
    try {
      await api("/api/command", { action: "tasks.unassigned", unassigned: on });
      await reloadTasks();
      onChanged();
    } catch (e) {
      setUnassigned(!on);
      onError((e as Error).message);
    } finally {
      setUnassignedBusy(false);
    }
  };
  // "Eigenschaften" (#820): the properties a database's records show here,
  // kept per person on the server; the records load again with their values.
  const [propsOpen, setPropsOpen] = useState(false);
  const [propsBusy, setPropsBusy] = useState(false);
  const chooseProperties = async (databaseId: string, fields: string[] | null) => {
    // A ticked or cleared box shows at once; the server's answer follows
    // ("Wie im Board" waits for it: only the server knows the board's choice).
    if (fields)
      setRecords((r) =>
        r?.properties ? { ...r, properties: r.properties.map((d) => (d.databaseId === databaseId ? { ...d, shown: fields, custom: true } : d)) } : r,
      );
    setPropsBusy(true);
    try {
      await api("/api/command", { action: "tasks.properties", databaseId, fields });
      await reloadRecords();
    } catch (e) {
      onError((e as Error).message);
      void reloadRecords();
    } finally {
      setPropsBusy(false);
    }
  };
  const propertyChoices = records?.properties || [];
  // The properties shown per database, in their order.
  const shownFields = useMemo(() => {
    const out = new Map<string, TaskPropertyField[]>();
    for (const d of records?.properties || []) out.set(d.databaseId, d.fields.filter((f) => d.shown.includes(f.id)));
    return out;
  }, [records?.properties]);
  const recordProperties = (record: TaskRecord) =>
    record.properties && shownFields.get(record.pageId)?.length ? (
      <TaskPropertyChips fields={shownFields.get(record.pageId)!} values={record.properties} onOpen={(pageId, rowId) => onOpen(pageId, rowId)} />
    ) : null;
  // The tasks from documents are filtered here, records by the server.
  const day = today();
  const shown = (task: Task) => docTaskShown(task, filters, day);
  const settle = (key: string, on: boolean) =>
    setSettling((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  // #1026: the tick-offs of this visit that can still be brought back.
  const ticks = useRef<TickUndo[]>([]);
  const tickSerial = useRef(0);
  // This list, for "the widget that ticked off last" (#1029).
  const [ticker] = useState(() => ({}));
  const forgetTick = (key: string) => {
    ticks.current = ticks.current.filter((tick) => !tick.keys.includes(key));
  };
  const undoTick = async (tick: TickUndo) => {
    ticks.current = ticks.current.filter((x) => x.id !== tick.id);
    // Its offer goes too (brought back with the keys, not the button).
    if (tick.toast !== undefined) dismissToast(tick.toast);
    try {
      const r = await api<{ reason?: string }>("/api/command", { action: "tasks.batch.undo", undo: tick.steps });
      // One whose next occurrence was edited meanwhile stays completed.
      if (r.reason) onError(r.reason);
      window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
    } catch (e) {
      onError((e as Error).message);
    }
    await reloadTasks();
    if (!everywhere) await loadRecords();
    onChanged();
  };
  const rememberTick = (label: string, keys: string[], steps: unknown[], message?: string) => {
    const tick: TickUndo = { id: ++tickSerial.current, keys, steps };
    ticks.current = [...ticks.current.filter((x) => !keys.some((k) => x.keys.includes(k))), tick].slice(-UNDO_KEEP);
    const name = label.length > 60 ? `${label.slice(0, 59)}…` : label;
    lastTicker = ticker;
    tick.toast = showUndo(message ?? t(`„${name}“ erledigt`, `“${name}” completed`), () => undoTick(tick));
  };
  // ⌘Z / Ctrl+Z: the last tick-off back – unless someone types, a dialog
  // or menu is open, or the toast's own offer takes it (components/toast.tsx).
  const undoLast = useRef<() => boolean>(() => false);
  undoLast.current = () => {
    const tick = ticks.current[ticks.current.length - 1];
    if (!tick) return false;
    void undoTick(tick);
    return true;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || !eventMatches(e, UNDO_COMBO, isMacPlatform())) return;
      const el = e.target instanceof Element ? e.target : null;
      if (typingIn(el) || typingIn(document.activeElement) || el?.closest('[role="dialog"], [role="menu"]')) return;
      // A dialog, or the destination panel of "Aufgabe hinzufügen …" (#1023) open.
      if (document.querySelector('[role="dialog"][aria-modal="true"], .my-tasks-target-panel')) return;
      // The widget (#1029): with the focus in it – or nowhere (the row
      // ticked off has gone) after its own tick-off.
      if (compact) {
        const focus = document.activeElement;
        const nowhere = !focus || focus === document.body;
        if (!(list.current?.contains(focus) || (nowhere && lastTicker === ticker))) return;
      }
      if (undoLast.current()) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [compact, ticker]);
  const change = async (task: Task, patch: { checked?: boolean; due?: string | null; status?: TaskStatus }) => {
    const key = taskKey(task);
    setBusy(key);
    // A state (#882) decides whether it is closed, as in the document.
    const applied = patch.status ? { ...patch, checked: isClosedStatus(patch.status) } : patch.checked !== undefined ? { ...patch, status: patch.checked ? "done" as const : "open" as const } : patch;
    const leaving = applied.checked === true && !done && !task.checked;
    const ticking = applied.checked === true && !task.checked;
    // Opened again by hand: nothing of it to bring back any more (#1026).
    if (applied.checked === false) forgetTick(key);
    // A short chime when it becomes done (#960) – still inside the click.
    if (applied.checked === true && !task.checked) taskTicked(true);
    if (leaving) settle(key, true);
    const same = (t: Task) => t.pageId === task.pageId && t.rowId === task.rowId && t.index === task.index;
    const put = (value: Partial<Task>) => {
      setTasks((list) => list?.map((t) => (same(t) ? { ...t, ...value } : t)) || null);
      setOthers((list) => list.map((w) => ({ ...w, tasks: w.tasks.map((t) => (same(t) ? { ...t, ...value } : t)) })));
    };
    // Shown at once (lib/optimistic.ts); a refusal puts the task back as it
    // was and the toast shows the server's message.
    const sent = await optimistic({
      key: `task:${key}`,
      apply: () => put(applied),
      commit: () =>
        api("/api/command", {
          action: "task.update",
          pageId: task.pageId,
          rowId: task.rowId,
          index: task.index,
          text: task.text,
          ...patch,
          // A task repeating "nach Erledigung" counts from my today.
          ...((patch.checked || patch.status === "done") && task.repeat ? { today: today() } : {}),
        }),
      rollback: () => {
        put({ checked: task.checked, due: task.due, status: task.status });
        if (leaving) settle(key, false);
      },
      onError: (e) => onError((e as Error).message),
    });
    if (sent && ticking) {
      // #1026: back to its state from before (lib/my-tasks-batch.ts taskStep).
      const where = { pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.text };
      const back = { kind: "task.update", ...where, status: task.status ?? "open", ...(task.repeat ? { repeat: task.repeat } : {}) };
      rememberTick(task.text || t("Ohne Text", "No text"), [key], task.repeat ? [{ kind: "task.delete", ...where, index: task.index + 1 }, back] : [back]);
    }
    try {
      if (sent) {
        if (leaving) await foldAway(key);
        await reloadTasks();
        onChanged();
        // Done or open again: "Meine Erinnerungen" shows its reminder paused or not (#1025).
        if (applied.checked !== undefined && applied.checked !== task.checked) window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      }
    } finally {
      setBusy("");
      if (leaving) settle(key, false);
    }
  };
  // "Titel bearbeiten" (#962): the task's new text in its line in the
  // document, shown at once; a refusal (no edit rights, a locked page, the
  // document changed meanwhile) puts the old text back and the toast says why.
  const renameTask = async (task: Task, newText: string) => {
    const key = taskKey(task);
    setEditing(null);
    setBusy(key);
    const same = (x: Task) => x.pageId === task.pageId && x.rowId === task.rowId && x.index === task.index;
    const put = (value: Partial<Task>) => {
      setTasks((list) => list?.map((x) => (same(x) ? { ...x, ...value } : x)) || null);
      setOthers((list) => list.map((w) => ({ ...w, tasks: w.tasks.map((x) => (same(x) ? { ...x, ...value } : x)) })));
    };
    const sent = await optimistic({
      key: `task:${key}`,
      apply: () => put({ text: newText }),
      commit: () => api("/api/command", { action: "task.update", pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.text, newText }),
      rollback: () => put({ text: task.text }),
      onError: (e) => onError((e as Error).message),
    });
    try {
      if (sent) {
        await reloadTasks();
        onChanged();
      }
    } finally {
      setBusy("");
    }
  };
  // A record's new title: its title property through row.update with its
  // version, like editing the cell in its database (field rights, workflow).
  const renameRecord = async (record: TaskRecord, title: string) => {
    if (!record.titleField) return;
    const key = recordKey(record);
    setEditing(null);
    setBusy(key);
    const put = (value: Partial<TaskRecord>) =>
      setRecords((r) => r && { ...r, records: r.records.map((x) => (x.pageId === record.pageId && x.rowId === record.rowId ? { ...x, ...value } : x)) });
    const sent = await optimistic({
      key: `task:${key}`,
      apply: () => put({ title }),
      commit: () =>
        api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells: { [record.titleField!]: title } }),
      rollback: () => put({ title: record.title }),
      onError: (e) => onError((e as Error).message),
    });
    try {
      if (sent) {
        await reloadRecords();
        onChanged();
      }
    } finally {
      setBusy("");
    }
  };
  // "In Seite verschieben …" (#969): the task or record went elsewhere;
  // "Rückgängig" puts it back exactly (task.move.undo).
  const moved = (title: string, result: TaskMoveResult) => {
    setMoving(null);
    const name = result.target.title || t("Ohne Titel", "Untitled");
    const reload = async () => {
      await reloadTasks();
      if (!everywhere) await loadRecords();
      onChanged();
    };
    showUndo(t(`„${title}“ nach „${name}“ verschoben`, `“${title}” moved to “${name}”`), async () => {
      try {
        await api("/api/command", { action: "task.move.undo", ...result.undo });
      } catch (e) {
        onError((e as Error).message);
      }
      await reload();
    });
    void reload();
  };
  const moveTask = (task: Task) =>
    setMoving({
      source: { kind: "task", pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.text },
      title: task.text || t("Ohne Text", "No text"),
      where: task.title || t("Ohne Titel", "Untitled"),
      workspaceId: task.workspaceId || workspaceId,
      open: () => onOpen(task.pageId, task.rowId),
    });
  const moveRecordTo = (record: TaskRecord) =>
    setMoving({
      source: { kind: "record", pageId: record.pageId, rowId: record.rowId },
      title: record.title || t("Ohne Titel", "Untitled"),
      where: record.database || t("Ohne Titel", "Untitled"),
      workspaceId: record.workspaceId || workspaceId,
      open: () => onOpen(record.pageId, record.rowId),
    });
  // "Wiederholen …" (#978): a task's rule in its line (task.update; a task
  // without a date gets its first one), a record's through row.repeat on
  // the date property its rule moves (else its due date property), with
  // its version – the same checks as in the editor and the record view.
  const setTaskRepeat = async (task: Task, rule: TaskRepeat | null) => {
    const key = taskKey(task);
    setBusy(key);
    try {
      await api("/api/command", {
        action: "task.update",
        pageId: task.pageId,
        rowId: task.rowId,
        index: task.index,
        text: task.text,
        repeat: rule ? formatTaskRepeat(rule) : null,
        today: today(),
      });
      await reloadTasks();
      onChanged();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };
  const setRecordRepeat = async (record: TaskRecord, rule: TaskRepeat | null) => {
    const field = record.repeatField || record.dueField;
    if (!field || record.version === undefined) return false;
    const key = recordKey(record);
    setBusy(key);
    try {
      await api("/api/command", {
        action: "row.repeat",
        pageId: record.pageId,
        rowId: record.rowId,
        version: record.version,
        repeat: recordRuleOf(rule, field, Intl.DateTimeFormat().resolvedOptions().timeZone),
      });
      await reloadRecords();
      onChanged();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };
  const repeatTask = (task: Task) =>
    setRepeating({ key: taskKey(task), kind: "task", title: task.text || t("Ohne Text", "No text"), rule: parseTaskRepeat(task.repeat), due: task.due, save: (rule) => setTaskRepeat(task, rule) });
  const repeatRecord = (record: TaskRecord) =>
    setRepeating({ key: recordKey(record), kind: "record", title: record.title || t("Ohne Titel", "Untitled"), rule: parseTaskRepeat(record.repeat), due: record.due, save: (rule) => setRecordRepeat(record, rule) });
  // A record is ticked off the way the home and phone widgets do it
  // (lib/mobile-widget-actions.ts, task.complete): its checkbox, or the
  // first "done" option of its status – and back to the first open one.
  // Without the right to edit, the server refuses and it springs back.
  const tick = async (record: TaskRecord, checked: boolean) => {
    const key = recordKey(record);
    setBusy(key);
    const leaving = checked && !done && !record.done;
    if (!checked) forgetTick(key);
    // A short chime when it becomes done (#960) – still inside the click.
    if (checked && !record.done) taskTicked(true);
    if (leaving) settle(key, true);
    const put = (value: Partial<TaskRecord>) =>
      setRecords((r) => r && { ...r, records: r.records.map((x) => (x.rowId === record.rowId ? { ...x, ...value } : x)) });
    const sent = await optimistic({
      key: `task:${key}`,
      apply: () => put({ done: checked }),
      commit: () => api("/api/home/action", { action: "task.complete", source: "row", pageId: record.pageId, rowId: record.rowId, done: checked }),
      rollback: () => {
        put({ done: record.done });
        if (leaving) settle(key, false);
      },
      onError: (e) => onError((e as Error).message),
    });
    // #1026: its status or checkbox back to the value from before.
    if (sent && checked && !record.done && record.doneState)
      rememberTick(record.title || t("Ohne Titel", "Untitled"), [key], [
        { kind: "row.cells", pageId: record.pageId, rowId: record.rowId, cells: { [record.doneState.field]: record.doneState.value } },
      ]);
    try {
      if (sent) {
        if (leaving) await foldAway(key);
        await reloadRecords();
        onChanged();
        if (checked !== record.done) window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      }
    } finally {
      setBusy("");
      if (leaving) settle(key, false);
    }
  };
  // The board moved a record to another day (#564): its due date property
  // through row.update, with the record's version – the same checks as
  // editing the cell in its database (field rights, private records).
  const moveRecord = async (record: TaskRecord, due: string | null) => {
    if (!record.dueField) return;
    const key = recordKey(record);
    setBusy(key);
    const put = (value: Partial<TaskRecord>) =>
      setRecords((r) => r && { ...r, records: r.records.map((x) => (x.rowId === record.rowId ? { ...x, ...value } : x)) });
    const sent = await optimistic({
      key: `task:${key}`,
      // A date with a time of day (#1031): its day groups it, the time orders it.
      apply: () => put({ due: due ? dueDay(due, deviceZone()) : null, dueAt: due && due.includes("T") ? due : null }),
      commit: () =>
        api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells: dueCells(record.dueField!, record.dueAt ?? record.due, due, record.dueRange, deviceZone()) }),
      rollback: () => put({ due: record.due, dueAt: record.dueAt }),
      onError: (e) => onError((e as Error).message),
    });
    try {
      if (sent) {
        await reloadRecords();
        onChanged();
      }
    } finally {
      setBusy("");
    }
  };
  // "Aufgabe löschen" (#882): out of its document at once, "Rückgängig"
  // puts it back where it was (task.restore).
  const removeTask = async (task: Task) => {
    const key = taskKey(task);
    const label = task.text || t("Ohne Text", "No text");
    const same = (x: Task) => x.pageId === task.pageId && x.rowId === task.rowId && x.index === task.index;
    setBusy(key);
    setTasks((list) => list?.filter((x) => !same(x)) || null);
    setOthers((list) => list.map((w) => ({ ...w, tasks: w.tasks.filter((x) => !same(x)) })));
    try {
      const { removed } = await api<{ removed: RemovedTask | null }>("/api/command", {
        action: "task.delete",
        pageId: task.pageId,
        rowId: task.rowId,
        index: task.index,
        text: task.text,
      });
      if (removed)
        showUndo(t(`„${label}“ gelöscht`, `“${label}” deleted`), async () => {
          try {
            await api("/api/command", { action: "task.restore", pageId: task.pageId, rowId: task.rowId, removed });
          } catch (e) {
            onError((e as Error).message);
          }
          await reloadTasks();
          onChanged();
        });
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy("");
      await reloadTasks();
    }
  };
  // A record's status (#882): through row.update with its version, like
  // editing the cell in its database (workflow, field rights).
  const setRecordStatus = async (record: TaskRecord, field: string, option: { name: string; color: TaskRecord["statusColor"] }) => {
    const key = recordKey(record);
    setBusy(key);
    const put = (value: Partial<TaskRecord>) =>
      setRecords((r) => r && { ...r, records: r.records.map((x) => (x.rowId === record.rowId ? { ...x, ...value } : x)) });
    const sent = await optimistic({
      key: `task:${key}`,
      apply: () => put({ status: option.name, statusColor: option.color }),
      commit: () => api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells: { [field]: option.name } }),
      rollback: () => put({ status: record.status, statusColor: record.statusColor }),
      onError: (e) => onError((e as Error).message),
    });
    try {
      if (sent) {
        await reloadRecords();
        onChanged();
      }
    } finally {
      setBusy("");
    }
  };
  // "In den Papierkorb" (#882): row.delete, as the record menu does
  // elsewhere; "Rückgängig" takes it out of the trash again.
  const trashRecord = async (record: TaskRecord) => {
    const key = recordKey(record);
    const name = record.title.trim();
    setBusy(key);
    setRecords((r) => r && { ...r, records: r.records.filter((x) => !(x.pageId === record.pageId && x.rowId === record.rowId)) });
    try {
      const command = { action: "row.delete", pageId: record.pageId, rowId: record.rowId };
      recordsDeleted(command);
      await api("/api/command", command);
      showUndo(
        name ? t(`„${name}“ in den Papierkorb gelegt`, `“${name}” moved to the trash`) : t("Eintrag in den Papierkorb gelegt", "Record moved to the trash"),
        async () => {
          try {
            await api("/api/command", { action: "row.trash.restore", trashId: record.rowId });
          } catch (e) {
            onError((e as Error).message);
          }
          await reloadRecords();
          onChanged();
        },
      );
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy("");
      await reloadRecords();
    }
  };
  // Lets the struck-through task be seen briefly, then folds it away.
  async function foldAway(key: string) {
    const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(key)}"]`);
    if (!el || prefersReducedMotion() || typeof el.animate !== "function") return;
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (!el.isConnected) return;
    el.style.overflow = "clip";
    await el
      .animate(
        [
          { height: `${el.offsetHeight}px`, opacity: 1 },
          { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderBottomWidth: "0px", opacity: 0 },
        ],
        { duration: DURATION.slow, easing: EASE_OUT, fill: "forwards" },
      )
      .finished.catch(() => {});
  }
  const pickView = (v: RecordView | null) => {
    if (!v) {
      setView("");
      setDatabase("");
      setQuery("");
      return;
    }
    // A view is a choice of records: shown on their own, with its filters.
    setFilters(
      {
        source: "databases",
        person: v.filter.mine ? "mine" : "all",
        done: !v.filter.open,
        range: DUE_RANGES.includes(v.filter.due) ? v.filter.due : "any",
      },
      true,
    );
    setDatabase(v.filter.databases[0] || "");
    setQuery(v.filter.query);
    setView(v.id);
  };
  const saveView = async (name: string) => {
    try {
      const saved = await api<{ id: string }>("/api/command", { action: "recordView.save", workspaceId, name, filter: recordFilter });
      await loadRecords();
      setView(saved.id);
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    }
  };
  const deleteView = async (v: RecordView) => {
    await api("/api/command", { action: "recordView.delete", viewId: v.id }).catch((e) => onError((e as Error).message));
    if (view === v.id) setView("");
    void loadRecords();
  };

  const rangeNames: Record<DueRange, [string, string]> = {
    any: [t("Beliebig", "Any date"), t("Mit und ohne Datum", "With or without a date")],
    overdue: [t("Überfällig", "Overdue"), t("Fällig vor heute und noch offen", "Due before today and still open")],
    today: [t("Heute", "Today"), t("Heute fällig, dazu alles Überfällige", "Due today, plus everything overdue")],
    week: [t("Nächste 7 Tage", "Next 7 days"), t("Bis in 7 Tagen fällig, dazu alles Überfällige", "Due within 7 days, plus everything overdue")],
    dated: [t("Mit Datum", "With a date"), t("Alles mit Fälligkeit", "Everything with a due date")],
    undated: [t("Ohne Datum", "No date"), t("Alles ohne Fälligkeit", "Everything without a due date")],
  };
  const segmented = <V extends string>(
    name: string,
    label: string,
    value: V,
    options: [V, string, string][],
    onPick: (v: V) => void,
    className: string,
    describedBy?: string,
  ) => (
    <span className={`segmented my-tasks-filter ${className}`} role="radiogroup" aria-label={label} aria-describedby={describedBy}>
      {options.map(([option, text, hint]) => (
        <label key={option} data-active={value === option} title={hint}>
          <input type="radio" name={name} checked={value === option} onChange={() => onPick(option)} />
          {text}
        </label>
      ))}
    </span>
  );

  // Both sources in one list: sorted by due date (undated last), so the
  // records fall in between the tasks of their group.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const entries: Entry[] = [];
  for (const task of tasks || []) {
    if (!shown(task)) continue;
    const key = taskKey(task);
    // Tasks folding away keep their place until they are gone.
    entries.push({ kind: "task", key, due: task.due, time: null, checked: task.checked && !settling.has(key), task });
  }
  if (wantRecords)
    for (const record of records?.records || []) {
      const key = recordKey(record);
      entries.push({ kind: "record", key, due: record.due, time: record.due ? dueMinutes(record.dueAt, zone, record.due) : null, checked: record.done && !settling.has(key), record });
    }
  // #1028: within a day, those without a time first, then by their time.
  entries.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || (a.due ? compareTimes(a.time, b.time) : 0));
  // The search (#865): the title, or the name of the page or database.
  const searching = search.trim() !== "";
  // #1115: the groups folded by hand during this search (all open at its
  // start), forgotten when it is cleared.
  const [searchFolded, setSearchFolded] = useState<FoldableGroup[]>([]);
  const [foldSearching, setFoldSearching] = useState(searching);
  if (foldSearching !== searching) {
    setFoldSearching(searching);
    setSearchFolded([]);
  }
  const shownFolds = shownFolded(folded, searching ? searchFolded : null);
  const searchTexts = (entry: Entry) =>
    entry.kind === "task" ? [entry.task.text, entry.task.title, entry.task.record?.title ?? ""] : [entry.record.title, entry.record.database, entry.record.key];
  const found = searching ? entries.filter((entry) => matchesSearch(search, searchTexts(entry))) : entries;
  const otherShown = others
    .map((w) => ({ ...w, tasks: w.tasks.filter((task) => shown(task) && (!searching || matchesSearch(search, [task.text, task.title]))) }))
    .filter((w) => w.tasks.length);
  // While a new task is typed: the open ones like it (#865).
  const similar = addFocused && !targetOpen && !compact ? similarTasks(draft, entries.filter((entry) => !entry.checked), (entry) => searchTexts(entry)[0] || "") : [];
  const loading = !tasks || (wantRecords && !records);
  listed.current = !loading;
  const loadAgain = () => {
    setFailed(null);
    void reloadTasks();
    if (!everywhere) void reloadRecords();
  };
  // #971: the selection in the order shown (the due groups), for Shift+click.
  const shownKeys = groupByDue(found).flatMap(([, group]) => group.map((entry) => entry.key));
  const picked = () => found.filter((entry) => selected.has(entry.key));
  // A click on a row or card: Cmd/Ctrl toggles it, Shift adds the range,
  // in the touch screens' selection mode a tap toggles it.
  const selectClick = (key: string, e: React.MouseEvent<HTMLElement>) => {
    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest("input, textarea, select")) return;
    if (!(e.metaKey || e.ctrlKey || e.shiftKey || selecting)) return;
    e.preventDefault();
    e.stopPropagation();
    const anchor = selectAnchor.current;
    setSelected((current) => {
      const next = new Set(current);
      if (e.shiftKey && anchor && shownKeys.includes(anchor)) {
        const a = shownKeys.indexOf(anchor),
          b = shownKeys.indexOf(key);
        for (const k of shownKeys.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(k);
      } else if (next.has(key)) next.delete(key);
      else next.add(key);
      if (!next.size) setSelecting(false);
      return next;
    });
    if (!e.shiftKey || !anchor) selectAnchor.current = key;
  };
  function withSelect(key: string, row: TaskMenuRow): TaskMenuRow {
    // The widget (#1029) selects nothing.
    if (compact) return row;
    return {
      ...row,
      onClickCapture: (e) => {
        row.onClickCapture(e);
        if (!e.isPropagationStopped()) selectClick(key, e);
      },
      // Shift+click: no text selected on the way.
      onMouseDown: (e: React.MouseEvent<HTMLElement>) => {
        if (e.shiftKey && !(e.target instanceof Element && e.target.closest("input, textarea"))) e.preventDefault();
      },
    } as TaskMenuRow;
  }
  // The batch (#971): one command, one "Rückgängig".
  const batchItem = (entry: Entry, due?: string | null) =>
    entry.kind === "task"
      ? { kind: "task" as const, pageId: entry.task.pageId, rowId: entry.task.rowId, index: entry.task.index, text: entry.task.text, ...(due !== undefined ? { due } : {}) }
      : { kind: "record" as const, pageId: entry.record.pageId, rowId: entry.record.rowId, ...(due !== undefined ? { due } : {}) };
  // Records go to the trash, tasks of a page are deleted for good.
  const onlyRecords = (list: Entry[]) => list.every((entry) => entry.kind === "record");
  type BatchOp = { kind: "due"; due?: string | null; zone?: string } | { kind: "done" } | { kind: "delete" } | { kind: "move"; targetId: string; today?: string; zone?: string };
  const runBatch = async (op: BatchOp, list: { entry: Entry; due?: string | null }[], targetTitle = "") => {
    if (!list.length || batchBusy) return;
    setBatchBusy(true);
    const reload = async () => {
      await reloadTasks();
      if (!everywhere) await loadRecords();
      onChanged();
    };
    try {
      const r = await api<{ done: number; skipped: number; undo: unknown[] }>("/api/command", {
        action: "tasks.batch",
        items: list.map((x) => batchItem(x.entry, x.due)),
        op: op.kind === "done" ? { kind: "done", today: today() } : op.kind === "due" ? { ...op, zone } : op,
      });
      clearSelection();
      setBatchMove(false);
      await reload();
      const n = r.done;
      const what =
        op.kind === "due"
          ? n === 1 ? t("Fälligkeit von 1 Aufgabe geändert", "Due date of 1 task changed") : t(`Fälligkeit von ${n} Aufgaben geändert`, `Due date of ${n} tasks changed`)
          : op.kind === "done"
            ? n === 1 ? t("1 Aufgabe erledigt", "1 task completed") : t(`${n} Aufgaben erledigt`, `${n} tasks completed`)
            : op.kind === "delete"
              ? onlyRecords(list.map((x) => x.entry))
                ? n === 1 ? t("1 Eintrag in den Papierkorb gelegt", "1 record moved to the trash") : t(`${n} Einträge in den Papierkorb gelegt`, `${n} records moved to the trash`)
                : n === 1 ? t("1 Aufgabe gelöscht", "1 task deleted") : t(`${n} Aufgaben gelöscht`, `${n} tasks deleted`)
              : n === 1 ? t(`1 Aufgabe nach „${targetTitle}“ verschoben`, `1 task moved to “${targetTitle}”`) : t(`${n} Aufgaben nach „${targetTitle}“ verschoben`, `${n} tasks moved to “${targetTitle}”`);
      const skipped = r.skipped ? t(` – ${r.skipped} übersprungen`, ` – ${r.skipped} skipped`) : "";
      if (!n) onError(t(`Nichts geändert – ${r.skipped} übersprungen`, `Nothing changed – ${r.skipped} skipped`));
      // #1026: "Erledigt" of a selection is one tick-off for ⌘Z / Ctrl+Z.
      else if (op.kind === "done") rememberTick("", list.map((x) => x.entry.key), r.undo, what + skipped);
      else
        showUndo(what + skipped, async () => {
          try {
            await api("/api/command", { action: "tasks.batch.undo", undo: r.undo });
          } catch (e) {
            onError((e as Error).message);
          }
          await reload();
        });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBatchBusy(false);
    }
  };
  // "Zuweisen …" (#1089): one command for the task of a menu or the whole
  // selection (tasks.batch op `assign`), one "Rückgängig". Tasks given away
  // (no longer mine) fold away before the list reloads without them.
  const assignItem = (target: AssignTarget): AssignItem =>
    target.kind === "task"
      ? { kind: "task", pageId: target.task.pageId, rowId: target.task.rowId, index: target.task.index }
      : { kind: "record", pageId: target.record.pageId, rowId: target.record.rowId };
  const assignTo = async (targets: AssignTarget[], title: string, people: string[], names: string[], self: string) => {
    let r: { done: number; skipped: number; reason?: string; undo: unknown[] };
    try {
      r = await api("/api/command", {
        action: "tasks.batch",
        items: targets.map((x) => (x.kind === "task" ? { ...assignItem(x), text: x.task.text } : assignItem(x))),
        op: { kind: "assign", people },
      });
    } catch (e) {
      onError((e as Error).message);
      return false;
    }
    // Nothing to change (the same people): just closed.
    if (!r.done && !r.skipped) return true;
    if (!r.done) {
      onError(r.reason || t(`Nichts geändert – ${r.skipped} übersprungen`, `Nothing changed – ${r.skipped} skipped`));
      return false;
    }
    const single = targets.length === 1;
    const who = names.join(", ");
    const n = r.done;
    const what = people.length
      ? single
        ? t(`„${title}“ an ${who} zugewiesen`, `“${title}” assigned to ${who}`)
        : t(`${n} Aufgaben an ${who} zugewiesen`, `${n} tasks assigned to ${who}`)
      : single
        ? t(`Zuweisung von „${title}“ entfernt`, `Assignee of “${title}” removed`)
        : t(`Zuweisung von ${n} Aufgaben entfernt`, `Assignee of ${n} tasks removed`);
    const skipped = r.skipped ? t(` – ${r.skipped} übersprungen`, ` – ${r.skipped} skipped`) : "";
    const mine = (x: AssignTarget) => (x.kind === "task" ? x.task.assigned : x.record.people.some((p) => p.id === self));
    const leaving = people.includes(self) ? [] : targets.filter(mine).map((x) => x.key);
    const reload = async () => {
      await reloadTasks();
      if (!everywhere) await loadRecords();
      onChanged();
    };
    // After the dialog closed: the rows that leave fold away, then the list reloads.
    void (async () => {
      clearSelection();
      await Promise.all(leaving.map((key) => foldAway(key)));
      await reload();
      // Still listed (mine some other way): shown again.
      for (const key of leaving) {
        const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(key)}"]`);
        if (!el) continue;
        el.getAnimations?.().forEach((a) => a.cancel());
        el.style.overflow = "";
      }
      showUndo(what + skipped, async () => {
        try {
          await api("/api/command", { action: "tasks.batch.undo", undo: r.undo });
        } catch (e) {
          onError((e as Error).message);
        }
        await reload();
      });
    })();
    return true;
  };
  const assignTask = (task: Task) => setAssigning({ key: taskKey(task), title: task.text || t("Ohne Text", "No text"), targets: [{ kind: "task", key: taskKey(task), task }] });
  const assignRecord = (record: TaskRecord, anchor?: HTMLElement) =>
    setAssigning({ key: recordKey(record), title: record.title || t("Ohne Titel", "Untitled"), targets: [{ kind: "record", key: recordKey(record), record }], anchor });
  // #1131: a record's people chip opens "Zuweisen …" at the chip – where the
  // person may change who has it (as the menu's entry); otherwise none.
  const assignChip = (record: TaskRecord) => (assignEditable({ kind: "record", ...record }) ? (chip: HTMLElement) => assignRecord(record, chip) : undefined);
  // The selection: those that can be given to someone (the server checks again).
  const assignable = (entry: Entry) =>
    entry.kind === "task" ? assignEditable({ kind: "task", editable: entry.task.editable }) : assignEditable({ kind: "record", ...entry.record });
  const assignPicked = () => {
    const targets = picked()
      .filter(assignable)
      .map((entry): AssignTarget => (entry.kind === "task" ? { kind: "task", key: entry.key, task: entry.task } : { kind: "record", key: entry.key, record: entry.record }));
    if (!targets.length) {
      onError(t("Keine der ausgewählten Aufgaben lässt sich hier zuweisen.", "None of the selected tasks can be assigned here."));
      return;
    }
    setAssigning({ key: null, title: targets.length === 1 ? t("1 Aufgabe", "1 task") : t(`${targets.length} Aufgaben`, `${targets.length} tasks`), targets });
  };
  // The same day for all of them, each with its own time of day.
  const onDay = (entry: Entry, day: string) => {
    const m = mover(entry);
    return valueOnDay(day, { due: m.due, dueAt: m.dueAt ?? null, canTime: !!m.canTime }, zone);
  };
  const batchDay = (day: string) => void runBatch({ kind: "due" }, picked().map((entry) => ({ entry, due: onDay(entry, day) })));
  const batchAll = (op: BatchOp, targetTitle = "") => void runBatch(op, picked().map((entry) => ({ entry })), targetTitle);
  const filtered = source !== DEFAULTS.source || person !== DEFAULTS.person || range !== DEFAULTS.range || !!database || !!query;

  // The workspace a task or record is from, in "Alle Arbeitsbereiche".
  const workspaceLabel = (id: string | undefined): ReactNode => {
    if (!everywhere || !id) return null;
    const known = workspaces.find((w) => w.id === id);
    const name = allWorkspaces.find((w) => w.id === id)?.name ?? known?.name ?? "";
    return (
      <span className="my-task-workspace" title={t(`Arbeitsbereich: ${name}`, `Workspace: ${name}`)}>
        <span aria-hidden="true" className="my-task-workspace-icon">
          <WorkspaceIcon name={name || "?"} icon={known?.icon} small />
        </span>
        <span>{name}</span>
      </span>
    );
  };
  const repeatOf = (task: Task) => {
    const rule = parseTaskRepeat(task.repeat);
    return rule ? taskRepeatText(rule, t) : "";
  };
  // Moving an entry: the board's cards and the list's rows alike (#864).
  const mover = (entry: Entry): Mover => {
    const settlingNow = settling.has(entry.key);
    if (entry.kind === "task") {
      const task = entry.task;
      return {
        key: entry.key,
        due: task.due,
        checked: task.checked || settlingNow,
        busy: busy === entry.key,
        movable: task.editable !== false,
        // A task in a document has a day only (#1031).
        dueAt: null,
        canTime: false,
        onMove: (due) => void change(task, { due }),
      };
    }
    const record = entry.record;
    return {
      key: entry.key,
      due: record.due,
      checked: record.done || settlingNow,
      busy: busy === entry.key,
      // Only with a due date property to write and a version to write it with.
      movable: !!record.dueField && record.version !== undefined && record.editable !== false && record.dueEditable !== false,
      // #1031: its time of day, and whether its date property takes one
      // (older servers do not say: then only where it has one).
      dueAt: record.dueAt ?? null,
      canTime: record.dueTimes ?? !!record.dueAt,
      onMove: (due) => void moveRecord(record, due),
    };
  };
  // The menu of a task or record (#882): only what the person may do.
  const statusesOf = useMemo(() => new Map((records?.statuses || []).map((s) => [s.databaseId, s])), [records?.statuses]);
  const taskMenuTarget = (task: Task, m?: Mover): TaskMenuTarget => {
    const key = taskKey(task);
    const current: TaskStatus = task.status ?? (task.checked ? "done" : "open");
    const parts = menuSections({ kind: "task", editable: task.editable, movable: !!m?.movable, checked: task.checked || settling.has(key) });
    return {
      key,
      title: task.text || t("Ohne Text", "No text"),
      status: parts.status ? { kind: "task", current, onChoose: (status) => void change(task, { status }) } : undefined,
      move: parts.move && m ? m : undefined,
      onOpen: () => onOpen(task.pageId, task.rowId),
      // In the list only: the board's cards have no field for it.
      rename: layout === "list" && titleEditable({ kind: "task", editable: task.editable }) ? () => setEditing(key) : undefined,
      relocate: task.editable !== false ? () => moveTask(task) : undefined,
      select: m && !compact ? () => startSelecting(key) : undefined,
      remind: remindOf(bellOfTask(task)),
      repeat: repeatEditable({ kind: "task", editable: task.editable }) && !task.checked ? () => repeatTask(task) : undefined,
      assign: assignEditable({ kind: "task", editable: task.editable }) ? () => assignTask(task) : undefined,
      remove: parts.remove ? { kind: "task", run: () => void removeTask(task) } : undefined,
    };
  };
  const recordMenuTarget = (record: TaskRecord, m: Mover): TaskMenuTarget => {
    const statuses = statusesOf.get(record.pageId);
    const options = record.version !== undefined ? recordStatusChoices(statuses, record.status) : [];
    const parts = menuSections({
      kind: "record",
      editable: record.editable,
      statusEditable: record.statusEditable,
      movable: m.movable,
      checked: m.checked,
      statusChoices: options.length,
    });
    return {
      key: m.key,
      title: record.title || t("Ohne Titel", "Untitled"),
      status:
        parts.status && statuses
          ? {
              kind: "record",
              current: record.status,
              options,
              onChoose: (name) => void setRecordStatus(record, statuses.field, options.find((o) => o.name === name) ?? { name, color: null }),
            }
          : undefined,
      move: parts.move ? m : undefined,
      onOpen: () => onOpen(record.pageId, record.rowId),
      rename: layout === "list" && record.version !== undefined && titleEditable({ kind: "record", ...record }) ? () => setEditing(m.key) : undefined,
      relocate: record.editable === true ? () => moveRecordTo(record) : undefined,
      select: compact ? undefined : () => startSelecting(m.key),
      remind: remindOf(bellOfRecord(record)),
      repeat: repeatEditable({ kind: "record", ...record }) && !record.done ? () => repeatRecord(record) : undefined,
      assign: assignEditable({ kind: "record", ...record }) ? () => assignRecord(record) : undefined,
      remove: parts.remove ? { kind: "record", run: () => void trashRecord(record) } : undefined,
    };
  };
  const menuOf = (entry: Entry): TaskMenuRow =>
    withSelect(entry.key, taskMenu.row(entry.kind === "task" ? taskMenuTarget(entry.task, mover(entry)) : recordMenuTarget(entry.record, mover(entry))));
  const endDrag = () => {
    dragged.current = null;
    setDragging(null);
    setOver(null);
  };
  // A row of the list (#864): dragged with a mouse or a pen – not on phones,
  // where it would fight the scrolling (as on the board).
  const rowDrag = (m: Mover) => {
    // Not while its title is a field: dragging there selects text.
    const draggable = !compact && !phone && canDrag(m) && editing !== m.key;
    return {
      draggable: draggable || undefined,
      className: [dragging === m.key && "dragging", flash === m.key && "flash", selected.has(m.key) && "selected"].filter(Boolean).join(" ") || undefined,
      onDragStart: draggable
        ? (e: React.DragEvent<HTMLLIElement>) => {
            dragged.current = m.key;
            e.dataTransfer.setData(TASK_DRAG_TYPE, m.key);
            e.dataTransfer.effectAllowed = "move";
            // After the drag has begun: changing the page in dragstart can end it at once.
            requestAnimationFrame(() => {
              if (dragged.current !== m.key) return;
              keepAnchor(m.key);
              setDragging(m.key);
            });
          }
        : undefined,
      onDragEnd: draggable
        ? () => {
            // Let go outside a group: the row stays where it was on the screen.
            if (dragged.current) keepAnchor(dragged.current);
            endDrag();
          }
        : undefined,
    };
  };
  // The handle (hover, mouse and pen only) and "Verschieben nach …" of a row.
  // The widget (#1029): "⋯" opens the row's menu – the date, the destination,
  // the reminder, deleting – instead of the handle and the button.
  const rowTools = (m: Mover, title: string, menuTarget: () => TaskMenuTarget) =>
    compact ? (
      <button
        type="button"
        className="icon-button my-task-move my-task-more"
        aria-haspopup="menu"
        aria-expanded={taskMenu.openKey === m.key || undefined}
        aria-label={t(`Aktionen für „${title}“`, `Actions for “${title}”`)}
        title={t("Aktionen", "Actions")}
        onClick={(e) => taskMenu.openAt(menuTarget(), e.currentTarget, e.detail === 0)}
      >
        <DotsThree size={16} weight="bold" />
      </button>
    ) : (
    <>
      {!compact && !phone && canDrag(m) && (
        <span className="my-task-handle" aria-hidden="true" title={t("Ziehen, um das Datum zu ändern", "Drag to change the date")}>
          <DotsSixVertical size={14} weight="bold" />
        </span>
      )}
      {m.movable && !m.checked && (
        <MoveToButton title={title} className="my-task-move" disabled={m.busy} expanded={move.openKey === m.key} onOpen={(button) => move.open(m, button)} />
      )}
    </>
    );
  // #1027: a task in a record's document – its database, "›", the record
  // (a click opens it); the database label alone otherwise.
  const placeOf = (task: Task, label: ReactNode) => {
    if (!task.rowId || !task.record) return label;
    const name = task.record.title || t("Ohne Titel", "Untitled");
    return (
      <span className="my-task-where">
        {label}
        <span className="my-task-where-sep" aria-hidden="true">
          ›
        </span>
        <button
          type="button"
          className="my-task-record"
          title={t(`Eintrag „${name}“ öffnen`, `Open the record “${name}”`)}
          onClick={() => onOpen(task.pageId, task.rowId)}
        >
          {task.record.icon && <PageIcon name={task.record.icon} size={14} />}
          <span className="my-task-record-name">{name}</span>
        </button>
      </span>
    );
  };
  // `m`: in the list's due groups (not in "Aus anderen Arbeitsbereichen").
  const taskItem = (task: Task, m?: Mover) => {
    const key = taskKey(task);
    const checked = task.checked || settling.has(key);
    const drag = m && rowDrag(m);
    // The date chip's menu (#1118): where the person may change the task –
    // in "Aus anderen Arbeitsbereichen" (no `m`) too.
    const dueMenu: MoveItem | null =
      task.editable === false ? null : (m ?? { key, due: task.due, dueAt: null, canTime: false, onMove: (due) => void change(task, { due }) });
    return (
      <li
        key={`${key}:${task.text}`}
        data-task-key={key}
        {...(m ? withSelect(key, taskMenu.row(taskMenuTarget(task, m))) : taskMenu.row(taskMenuTarget(task, m)))}
        data-menu-open={taskMenu.openKey === key || undefined}
        className={[checked && "checked", drag?.className].filter(Boolean).join(" ")}
        draggable={drag?.draggable}
        onDragStart={drag?.onDragStart}
        onDragEnd={drag?.onDragEnd}
      >
        <input
          type="checkbox"
          aria-label={t(`${task.text} erledigt`, `${task.text} completed`)}
          checked={checked}
          disabled={busy === key}
          onChange={(e) => void change(task, { checked: e.target.checked })}
        />
        <span
          className="my-task-text"
          // #962: a double click edits it in place (mouse and pen).
          onDoubleClick={
            editing !== key && titleEditable({ kind: "task", editable: task.editable })
              ? (e) => {
                  e.preventDefault();
                  window.getSelection()?.removeAllRanges();
                  setEditing(key);
                }
              : undefined
          }
        >
          {editing === key ? (
            <TaskTitleEdit
              value={task.text}
              label={t(`Text von „${task.text || "Ohne Text"}“`, `Text of “${task.text || "No text"}”`)}
              onSave={(text) => void renameTask(task, text)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            task.text || t("Ohne Text", "No text")
          )}
          {fresh.has(key) && !checked && (
            <span className="my-task-new" title={t("Dir gegeben seit deinem letzten Besuch hier", "Given to you since your last visit here")}>
              {t("Neu", "New||task")}
            </span>
          )}
          {repeatOf(task) && (
            <span className="my-task-repeat" role="img" aria-label={repeatOf(task)} title={repeatOf(task)}>
              🔁
            </span>
          )}
          {workspaceLabel(task.workspaceId)}
        </span>
        {task.status && task.status !== "open" && task.status !== "done" && !settling.has(key) && (
          <span className="my-task-status" data-status={task.status}>
            <TaskStatusIcon status={task.status} />
            {statusName(t, task.status)}
          </span>
        )}
        {placeOf(
          task,
          <button
            type="button"
            className={`my-task-page${task.editable !== false ? " my-task-source" : ""}`}
            // #969: the source label moves the task to another page (click or
            // right click); read-only tasks keep opening their page.
            title={task.editable !== false ? t("In Seite verschieben …", "Move to page …") : undefined}
            aria-haspopup={task.editable !== false ? "dialog" : undefined}
            onClick={() => (task.editable !== false ? moveTask(task) : onOpen(task.pageId, task.rowId))}
            onContextMenu={
              task.editable !== false
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    moveTask(task);
                  }
                : undefined
            }
          >
            <PageIcon name={taskSourceIcon(task)} size={14} />
            <span className="my-task-page-name">{task.title || t("Ohne Titel", "Untitled")}</span>
          </button>,
        )}
        {task.due && dueMenu ? (
          // #1118: the date chip opens "Verschieben nach …" with "Datum
          // entfernen" – the way to remove a date, with the row's "×" gone.
          <button
            type="button"
            className={`task-due task-due-${dueState(task.due, task.checked)}`}
            data-due-chip=""
            aria-haspopup="menu"
            aria-expanded={move.openKey === key || undefined}
            aria-label={t(`Fälligkeit von ${task.text}: ${dueLabel(task.due)}`, `Due date of ${task.text}: ${dueLabel(task.due)}`)}
            title={t("Datum ändern oder entfernen", "Change or remove the date")}
            disabled={busy === key}
            onClick={(e) => move.open(dueMenu, e.currentTarget, true)}
          >
            <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
            {dueLabel(task.due)}
          </button>
        ) : (
          <DatePill
            className={`task-due ${task.due ? `task-due-${dueState(task.due, task.checked)}` : "task-due-add"}`}
            label={t(`Fälligkeit von ${task.text}`, `Due date of ${task.text}`)}
            value={task.due || ""}
            disabled={busy === key}
            onChange={(due) => void change(task, { due: due || null })}
          >
            {task.due ? (
              <>
                <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
                {dueLabel(task.due)}
              </>
            ) : (
              t("+ Datum", "+ Date")
            )}
          </DatePill>
        )}
        {m && !compact && <TaskBell target={bellOfTask(task)} onError={onError} />}
        {m && rowTools(m, task.text || t("Ohne Text", "No text"), () => taskMenuTarget(task, m))}
      </li>
    );
  };
  const item = (entry: Entry) =>
    entry.kind === "task" ? (
      taskItem(entry.task, mover(entry))
    ) : (
      <RecordRow
        key={entry.key}
        record={entry.record}
        taskKey={entry.key}
        checked={entry.record.done || settling.has(entry.key)}
        busy={busy === entry.key}
        settling={settling.has(entry.key)}
        onToggle={(checked) => void tick(entry.record, checked)}
        onOpen={() => onOpen(entry.record.pageId, entry.record.rowId)}
        workspace={workspaceLabel(entry.record.workspaceId)}
        properties={compact ? null : recordProperties(entry.record)}
        row={rowDrag(mover(entry))}
        menu={menuOf(entry)}
        menuOpen={taskMenu.openKey === entry.key}
        onSource={entry.record.editable === true ? () => moveRecordTo(entry.record) : undefined}
        bell={compact ? null : <TaskBell target={bellOfRecord(entry.record)} onError={onError} />}
        // #1118: its date chip opens "Verschieben nach …" with "Datum entfernen".
        onDue={mover(entry).movable ? (button) => move.open(mover(entry), button, true) : undefined}
        dueOpen={move.openKey === entry.key}
        onAssign={assignChip(entry.record)}
        assignOpen={assigning?.key === entry.key}
        editTitle={
          entry.record.version !== undefined && titleEditable({ kind: "record", ...entry.record })
            ? {
                editing: editing === entry.key,
                start: () => setEditing(entry.key),
                save: (title) => void renameRecord(entry.record, title),
                cancel: () => setEditing(null),
              }
            : undefined
        }
      >
        {rowTools(mover(entry), entry.record.title || t("Ohne Titel", "Untitled"), () => recordMenuTarget(entry.record, mover(entry)))}
      </RecordRow>
    );
  // The same entries as cards of the board (#564).
  // A card in the selection (#971): dropped elsewhere, it takes all selected along.
  const card = (entry: Entry): BoardCard => {
    const base = cardOf(entry);
    if (!selected.has(entry.key) || selected.size < 2) return { ...base, selected: selected.has(entry.key) };
    return {
      ...base,
      selected: true,
      onMove: (due) => void runBatch({ kind: "due", due }, picked().filter((e) => !e.checked).map((e) => ({ entry: e }))),
      // "Verschieben nach …" (#1031): each selected task with the value the
      // choice gives it – its own day and time rule.
      onMoveEach: (valueOf) =>
        void runBatch(
          { kind: "due" },
          picked()
            .filter((e) => !e.checked)
            .map((e) => {
              const m = mover(e);
              return { entry: e, due: valueOf({ due: m.due, dueAt: m.dueAt ?? null, canTime: !!m.canTime }) };
            }),
        ),
    };
  };
  const cardOf = (entry: Entry): BoardCard => {
    if (entry.kind === "task") {
      const task = entry.task;
      return {
        ...mover(entry),
        flash: flash === entry.key,
        title: task.text,
        source: { title: task.title, icon: taskSourceIcon(task), ...(task.rowId && task.record ? { record: task.record } : {}) },
        workspace: workspaceLabel(task.workspaceId),
        people: [],
        menu: menuOf(entry),
        menuOpen: taskMenu.openKey === entry.key,
        onOpen: () => onOpen(task.pageId, task.rowId),
        onToggle: (checked) => void change(task, { checked }),
      };
    }
    const record = entry.record;
    return {
      ...mover(entry),
      flash: flash === entry.key,
      title: record.title || t("Ohne Titel", "Untitled"),
      source: { title: record.database, icon: shownPageIcon(record.icon, "database") },
      workspace: workspaceLabel(record.workspaceId),
      people: record.people,
      onAssign: assignChip(record),
      assignOpen: assigning?.key === entry.key,
      properties: recordProperties(record),
      menu: menuOf(entry),
      menuOpen: taskMenu.openKey === entry.key,
      onOpen: () => onOpen(record.pageId, record.rowId),
      onToggle: (checked) => void tick(record, checked),
    };
  };

  // The dragged row (#864).
  const draggedMover = () => {
    const entry = dragged.current ? entries.find((e) => e.key === dragged.current) : undefined;
    return entry && mover(entry);
  };
  const dropOn = (name: string) => (e: React.DragEvent) => {
    e.preventDefault();
    const key = e.dataTransfer.getData(TASK_DRAG_TYPE) || dragged.current;
    const entry = entries.find((x) => x.key === key);
    // The row is drawn anew in its new group: "dragend" then fires on the
    // old, detached element and never reaches React, so the drag ends here
    // (as on the board, #822).
    anchor.current = null;
    endDrag();
    if (!entry) return;
    // A selected row takes all selected along, each with its own new date.
    if (selected.has(entry.key) && selected.size > 1) {
      const list = picked()
        .filter((e) => !e.checked)
        .map((e) => ({ entry: e, due: dropDue(name, e.due, day) }))
        .filter((x): x is { entry: Entry; due: string | null } => x.due !== undefined)
        .map((x) => ({ entry: x.entry, due: x.due && onDay(x.entry, x.due) }));
      void runBatch({ kind: "due" }, list);
      return;
    }
    const m = mover(entry);
    const due = canDrag({ ...m, busy: false }) ? dropDue(name, m.due, day) : undefined;
    if (due !== undefined) m.onMove(due && onDay(entry, due));
  };
  // The due groups of the list; while a row is dragged, the empty ones it
  // can go to as well, as places to drop it.
  const listGroups = (): [string, Entry[]][] => {
    const groups = groupByDue(found);
    const m = dragging ? draggedMover() : undefined;
    if (!m) return groups;
    const order = ["Überfällig", ...DROP_TARGETS, "Erledigt"];
    const drops = DROP_TARGETS.filter((name) => !groups.some(([g]) => g === name) && takesDrop(name, m.due, day)).map((name): [string, Entry[]] => [name, []]);
    return [...groups, ...drops].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  };

  // Empties the search (#865); `focus`: back into the field (or to the
  // phone's button, which stays when the field closes).
  const resetSearch = (focus = false) => {
    setSearch("");
    if (phone) setSearchOpen(false);
    if (focus) requestAnimationFrame(() => (phone ? searchToggle.current : searchInput.current)?.focus());
  };
  // A similar task chosen below "Aufgabe hinzufügen …" (#865): shown in the
  // list or on the board – the search no longer hides it – and highlighted.
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showEntry = (key: string, keepView = false) => {
    setSimilarActive(-1);
    if (searching && !keepView) setSearch("");
    setFlash(key);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2000);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`)
        ?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" }),
    );
  };
  useEffect(() => () => void (flashTimer.current && clearTimeout(flashTimer.current)), []);
  // The task just added: shown and highlighted once the list has it. When a
  // filter, the search or the widget's few rows leave it out, a line says
  // where it went, with "Anzeigen" – which resets them, or opens its page
  // when it is not in this list at all (given to someone else).
  const addedKey = (() => {
    if (!added) return null;
    if (added.rowId) return `record:${added.pageId}:${added.rowId}`;
    const task = addedTask(added.before, tasks || [], added.pageId);
    return task && taskKey(task);
  })();
  const addedAt = addedKey === null ? -1 : (compact ? groupByDue(found).flatMap(([, group]) => group).slice(0, widget?.max) : found).findIndex((entry) => entry.key === addedKey);
  useEffect(() => {
    if (!added) return;
    if (addedKey && addedAt >= 0) {
      setAdded(null);
      showEntry(addedKey, true);
      return;
    }
    // The records come in a request of their own.
    const timer = setTimeout(() => {
      setAdded(null);
      const open = () => onOpen(added.pageId, added.rowId);
      if (added.asked) return open();
      const name = added.text.length > 60 ? `${added.text.slice(0, 59)}…` : added.text;
      showToast({
        text: t(`„${name}“ ist in „${added.where}“ – hier gerade nicht zu sehen.`, `“${name}” is in “${added.where}” – not shown here at the moment.`),
        duration: 8000,
        action: {
          label: t("Anzeigen", "Show"),
          run: () => {
            if (compact) return open();
            if (active.length) resetFilters();
            resetSearch();
            setAdded({ ...added, asked: true });
          },
        },
      });
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [added, addedKey, addedAt]);
  // The search field: in the row of "Filter"; on phones a button opens it.
  const searchField =
    phone && !searchOpen && !searching ? (
      <button
        ref={searchToggle}
        type="button"
        className="toolbar-chip my-tasks-search-toggle"
        aria-label={t("Aufgaben durchsuchen", "Search tasks")}
        aria-expanded={false}
        onClick={() => {
          setSearchOpen(true);
          requestAnimationFrame(() => searchInput.current?.focus());
        }}
      >
        <MagnifyingGlass size={17} aria-hidden="true" />
      </button>
    ) : (
      // Not a label: WebKit passes a tap on the "×" in a label to the input.
      // A tap beside the input still goes to it.
      <div
        role="search"
        className={`my-tasks-search${searching ? " active" : ""}`}
        onMouseDown={(e) => {
          if (e.target !== searchInput.current && !(e.target as Element).closest("button")) {
            e.preventDefault();
            searchInput.current?.focus();
          }
        }}
      >
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          ref={searchInput}
          type="search"
          value={search}
          maxLength={200}
          enterKeyHint="search"
          placeholder={t("Suchen …", "Search …")}
          aria-label={t("Aufgaben durchsuchen", "Search tasks")}
          aria-keyshortcuts={keyHints.aria("/")}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            resetSearch(phone);
          }}
          onBlur={() => phone && !search.trim() && setSearchOpen(false)}
        />
        {searching && (
          <button type="button" className="icon-button my-tasks-search-clear" aria-label={t("Suche zurücksetzen", "Reset search")} onClick={() => resetSearch(true)}>
            <X size={13} />
          </button>
        )}
      </div>
    );

  // Why the list is empty, in the words of the filters that made it so.
  // The empty list (#1354): what is empty, and the next step – write a
  // task, or reset the filters that hide them.
  const empty = () => {
    if (person === "own")
      return (
        <EmptyState
          icon={<CheckSquare />}
          title={t("Keine eigenen Aufgaben offen", "No tasks of your own are open")}
          text={t(`Schreib oben eine – sie landet auf deiner Seite „${pageName}“.`, `Write one above – it goes to your page “${pageName}”.`)}
        />
      );
    if (filtered || done || (everywhere && chosenShown.length))
      return (
        <EmptyState
          icon={<FunnelSimple />}
          title={t("Nichts passt zu diesen Filtern.", "Nothing matches these filters.")}
          action={<Button onClick={resetFilters}>{t("Filter zurücksetzen", "Reset filters")}</Button>}
        />
      );
    if (everywhere) return <EmptyState icon={<CheckSquare />} title={t("Keine offenen Aufgaben in deinen Arbeitsbereichen.", "No open tasks in your workspaces.")} />;
    return (
      <EmptyState
        icon={<CheckSquare />}
        title={t("Keine offenen Aufgaben in diesem Arbeitsbereich", "No open tasks in this workspace")}
        text={
          <>
            {t("Schreib in einem Dokument eine Aufgabe mit", "Write a task in a document with")}{" "}<code>[]</code> {t("und erwähne jemanden mit", "and mention someone with")}{" "}
            <code>@</code>{t(", um sie zu vergeben; das Datum setzt du mit dem Kalender-Knopf in der Werkzeugleiste.", " to assign it; set the date with the calendar button in the toolbar.")}{" "}
            {t("Einträge aus Datenbanken mit Status erscheinen hier, wenn du in einer Personen-Eigenschaft stehst.", "Records from databases with a status show here when you are in a person property.")}
          </>
        }
      />
    );
  };

  const target = personal.target;
  const intoDatabase = target?.kind === "database" && !target.problem;
  const intoJournal = target?.kind === "journal" && !target.problem;
  // "Journal · heute" – with the journal's name when there are several (#803).
  const journalChoice = (title: string) =>
    targetJournals.length > 1 ? t(`${journalName(title)} · heute`, `${journalName(title)} · today`) : t("Journal · heute", "Journal · today");
  // Where "Aufgabe hinzufügen" writes: the own page or a task database.
  // #1023: a search above the choices, as in quick capture – it has the
  // focus when the panel opens (Tab in the field opens it); typing filters,
  // ↑/↓ move the highlight, Enter or Tab take it, Esc goes back.
  const targetChip = () => {
    const choices = targetDatabases ? targetChoices(targetDatabases, targetJournals) : [];
    const shown = filterCaptureTargets(choices, targetQuery, (c) => [c.name, c.detail]);
    const current = shown.findIndex(isCurrentTarget);
    const active = shown.length ? (targetActive >= 0 ? Math.min(targetActive, shown.length - 1) : Math.max(0, current)) : -1;
    const searching = targetQuery.trim().length > 0;
    const backToField = () => {
      setTargetOpen(false);
      requestAnimationFrame(() => input.current?.focus());
    };
    const take = (choice: TargetChoice | undefined) => {
      if (!choice) return;
      if (isCurrentTarget(choice)) backToField();
      else void chooseTarget(choice.databaseId, choice.journalId);
    };
    const withIcon = (icon: string, name: string) => (
      <span className="my-tasks-target-name">
        <PageIcon name={icon} size={14} />
        {name}
      </span>
    );
    return (
      <ChipPopover
        // The same icon as its entry in the list below.
        icon={<PageIcon name={!target || target.kind === "page" ? pageTargetIcon : shownPageIcon(target.icon, target.kind)} size={15} />}
        label={targetName(target)}
        name={t(`Ziel: ${targetName(target)}`, `Goes to: ${targetName(target)}`)}
        active={!!target && target.kind !== "page"}
        panelLabel={t("Neue Aufgaben landen in", "New tasks go to")}
        className="my-tasks-target"
        panelClassName="my-tasks-target-panel"
        open={targetOpen}
        onOpenChange={(open) => {
          // Opened or closed with the chip: Esc goes back to the chip.
          targetFromField.current = false;
          setTargetOpen(open);
        }}
      >
        <div className="chip-panel my-tasks-target-search">
          <MagnifyingGlass size={14} aria-hidden="true" />
          <input
            type="search"
            role="combobox"
            value={targetQuery}
            disabled={targetBusy}
            placeholder={t("Ziel suchen …", "Search destinations …")}
            aria-label={t("Ziel suchen", "Search destinations")}
            aria-expanded="true"
            aria-controls={uid("my-tasks-targets")}
            aria-activedescendant={active >= 0 ? `${uid("my-tasks-target")}-${shown[active].key}` : undefined}
            enterKeyHint="go"
            onChange={(e) => {
              setTargetQuery(e.target.value);
              setTargetActive(0);
            }}
            onKeyDown={(e) => {
              const key = captureSearchKey({ ...e, isComposing: e.nativeEvent.isComposing });
              if (key === "down" || key === "up") {
                e.preventDefault();
                setTargetActive(stepCaptureTarget(Math.max(0, active), key === "down" ? 1 : -1, shown.length));
              } else if (key === "choose") {
                e.preventDefault();
                take(shown[active]);
              } else if (key === "close" && targetFromField.current) {
                e.preventDefault();
                e.stopPropagation();
                backToField();
              }
            }}
          />
        </div>
        <fieldset
          id={uid("my-tasks-targets")}
          className="chip-panel chip-options my-tasks-targets"
          disabled={targetBusy}
          // Enter on a choice does not add the half-typed task (the panel sits in the form).
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        >
          <legend className="sr-only">{t("Neue Aufgaben landen in", "New tasks go to")}</legend>
          {!targetDatabases && (
            <label data-active={!target || target.kind === "page"}>
              <input type="radio" name={uid("my-tasks-target")} checked={!target || target.kind === "page"} onChange={() => void chooseTarget(null)} />
              <span>
                {withIcon(pageTargetIcon, pageName)}
                <small>{t("Ein Dokument in deinem privaten Bereich", "A document in your private space")}</small>
              </span>
            </label>
          )}
          {!searching && target && target.kind !== "page" && !(target.kind === "database" ? targetDatabases : targetDatabases && targetJournals)?.some((d) => d.id === target.id) && (
            <label data-active="true">
              <input type="radio" name={uid("my-tasks-target")} checked readOnly />
              <span>
                {withIcon(shownPageIcon(target.icon, target.kind), targetName(target))}
                <small>
                  {target.problem
                    ? t("Nimmt gerade keine Aufgaben an", "Takes no tasks right now")
                    : target.kind === "journal"
                      ? t("Seite von heute", "Today's page")
                      : t("Datenbank", "Database")}
                </small>
              </span>
            </label>
          )}
          {!targetDatabases ? (
            <p className="muted my-tasks-targets-note">{t("Wird geladen …", "Loading …")}</p>
          ) : (
            shown.map((choice, index) => (
              <label key={choice.key} data-active={isCurrentTarget(choice)} data-highlight={index === active || undefined}>
                <input
                  id={`${uid("my-tasks-target")}-${choice.key}`}
                  type="radio"
                  name={uid("my-tasks-target")}
                  tabIndex={-1}
                  checked={isCurrentTarget(choice)}
                  onChange={() => void chooseTarget(choice.databaseId, choice.journalId)}
                />
                <span>
                  {withIcon(choice.icon, choice.name)}
                  <small>{choice.detail}</small>
                </span>
              </label>
            ))
          )}
          {targetDatabases && searching && !shown.length && <p className="muted my-tasks-targets-note">{t("Kein Ziel gefunden.", "No destination found.")}</p>}
          {targetDatabases && !targetDatabases.length && !searching && (
            <p className="muted my-tasks-targets-note">
              {t(
                "Keine Datenbank mit Status oder Erledigt-Häkchen, in der du Einträge erstellen darfst.",
                "No database with a status or a done checkbox that you may add records to.",
              )}
            </p>
          )}
        </fieldset>
      </ChipPopover>
    );
  };
  const sourceOptions: [Source, string, string][] = [
    ["all", t("Alle", "All"), t("Aufgaben aus Dokumenten und Einträge aus Datenbanken", "Tasks from documents and records from databases")],
    ["documents", t("Dokumente", "Documents"), t(`Aufgaben mit Kästchen in Dokumenten, Journalen und deiner Seite „${pageName}“`, `Tasks with a checkbox in documents, journals and your page “${pageName}”`)],
    ["databases", t("Datenbanken", "Databases"), t("Einträge aus Datenbanken mit Status oder Erledigt-Häkchen", "Records from databases with a status or a done checkbox")],
  ];
  const personFilter = segmented(
    uid("my-tasks-person"),
    t("Person", "Person"),
    person,
    [
      ["mine", t("Mir zugewiesen", "Assigned to me"), t("Dir mit @ gegebene, eigene und Journal-Aufgaben; Einträge, in denen du in einer Personen-Eigenschaft stehst", "Tasks given to you with @, your own and journal tasks; records that list you in a person property")],
      ["all", t("Alle", "All"), t("Dazu alle Einträge aus Datenbanken, die du sehen kannst", "Plus every record from databases you can see")],
      ["own", t("Eigene", "My own||tasks"), t(`Nur deine Seite „${pageName}“`, `Only your page “${pageName}”`)],
    ],
    (value) => setFilters({ person: value }),
    "my-tasks-person",
  );
  const rangeFilter = segmented(
    uid("my-tasks-range"),
    t("Fälligkeit", "Due"),
    range,
    DUE_RANGES.map((option): [DueRange, string, string] => [option, rangeNames[option][0], rangeNames[option][1]]),
    (value) => setFilters({ range: value }),
    "my-tasks-range",
    uid("my-tasks-range-hint"),
  );
  const doneFilter = (
    <label className="my-tasks-done">
      <input type="checkbox" checked={done} onChange={(e) => setFilters({ done: e.target.checked })} />
      {t("Erledigte zeigen", "Show completed")}
    </label>
  );
  const unassignedFilter = (
    <label
      className="my-tasks-done my-tasks-unassigned"
      title={t(
        "Offene Aufgaben ohne @Person und ohne Datum aus Seiten, die du erstellt hast – auf allen Geräten",
        "Open tasks without an @person and without a date from pages you created – on all your devices",
      )}
    >
      <input type="checkbox" checked={unassigned} disabled={unassignedBusy} onChange={(e) => void chooseUnassigned(e.target.checked)} />
      {t("Auch Aufgaben ohne Person aus meinen Seiten", "Also unassigned tasks from my pages")}
    </label>
  );
  const linkName = target?.kind === "journal" ? journalName(target.title) : targetName(target);
  const pageLink = intoDatabase || intoJournal ? (
    <button type="button" className="text-button my-tasks-page-link" onClick={() => onOpen(target!.id, null)}>
      {t(`„${linkName}“ öffnen`, `Open “${linkName}”`)}
    </button>
  ) : (
    personal.pageId && (
      <button type="button" className="text-button my-tasks-page-link" onClick={() => onOpen(personal.pageId!, null)}>
        {t(`Seite „${pageName}“ öffnen`, `Open the page “${pageName}”`)}
      </button>
    )
  );
  const recordTools = records && (
    <RecordTools
      databases={records.databases}
      database={database}
      query={query}
      onDatabase={(id) => {
        setView("");
        setDatabase(id);
      }}
      onQuery={(value) => {
        setView("");
        setQuery(value);
      }}
      onSave={saveView}
    />
  );
  const sourceName = Object.fromEntries(sourceOptions.map(([value, text]) => [value, text])) as Record<Source, string>;
  const personName: Record<Person, string> = { mine: t("Mir zugewiesen", "Assigned to me"), all: t("Alle", "All"), own: t("Eigene", "My own||tasks") };
  const databaseName = (id: string) => {
    const known = records?.databases.find((d) => d.id === id);
    return known ? known.title || t("Ohne Titel", "Untitled") : t("Datenbank", "Database");
  };
  // The filters that differ from the default: the count on "Filter" and
  // the chips below the row, each with its text and how it goes.
  const active = activeTaskFilters({ everywhere, source, person, range, done, unassigned, database, query, records: wantRecords });
  const chipOf: Record<TaskFilterKey, () => [string, () => void]> = {
    scope: () => [t("Alle Arbeitsbereiche", "All workspaces"), () => setScope("here")],
    source: () => [t(`Quelle: ${sourceName[source]}`, `Source: ${sourceName[source]}`), () => setFilters({ source: "all" })],
    person: () => [t(`Person: ${personName[person]}`, `Person: ${personName[person]}`), () => setFilters({ person: "mine" })],
    range: () => [t(`Fällig: ${rangeNames[range][0]}`, `Due: ${rangeNames[range][0]}`), () => setFilters({ range: "any" })],
    done: () => [t("Erledigte zeigen", "Show completed"), () => setFilters({ done: false })],
    unassigned: () => [t("Ohne Person aus meinen Seiten", "Unassigned from my pages"), () => void chooseUnassigned(false)],
    database: () => [
      t(`Datenbank: ${databaseName(database)}`, `Database: ${databaseName(database)}`),
      () => {
        setView("");
        setDatabase("");
      },
    ],
    query: () => [
      t(`Suche: „${query.trim()}“`, `Search: “${query.trim()}”`),
      () => {
        setView("");
        setQuery("");
      },
    ],
  };
  // A removed chip hands the focus to the one now in its place, the last
  // one or "Filter", so the keyboard does not land on the page.
  const refocus = (index: number) =>
    requestAnimationFrame(() => {
      const row = filterRow.current;
      if (!row) return;
      const chips = row.querySelectorAll<HTMLButtonElement>(".my-tasks-active-filters button");
      (chips[Math.min(index, chips.length - 1)] || row.querySelector<HTMLButtonElement>(".my-tasks-more button, button.my-tasks-more"))?.focus();
    });
  const resetFilters = () => {
    if (everywhere) setScope("here");
    setFilters(DEFAULTS);
    setDatabase("");
    setQuery("");
    if (unassigned) void chooseUnassigned(false);
    refocus(0);
  };
  const filterName = active.length ? t(`Filter, ${active.length} gesetzt`, `Filters, ${active.length} set`) : t("Filter", "Filters");
  const filterLabel = active.length ? `${t("Filter", "Filters")} (${active.length})` : t("Filter", "Filters");
  // The content of "Filter", the same in the panel and in the sheet.
  const filterBody = (
    <div className="my-tasks-filter-body">
      {workspaces.length > 1 && (
        <div className="my-tasks-filter-field">
          <span className="my-tasks-filter-heading" aria-hidden="true">
            {t("Arbeitsbereiche", "Workspaces")}
          </span>
          {segmented(
            "my-tasks-everywhere",
            t("Arbeitsbereiche", "Workspaces"),
            everywhere ? "all" : "here",
            [
              ["here", t("Dieser Arbeitsbereich", "This workspace"), t("Nur die Aufgaben dieses Arbeitsbereichs, die der anderen darunter", "Only this workspace's tasks, the others' below")],
              ["all", t("Alle Arbeitsbereiche", "All workspaces"), t("Die Aufgaben aller deiner Arbeitsbereiche in einer Liste", "The tasks of all your workspaces in one list")],
            ],
            (value) => setScope(value as Scope),
            "my-tasks-workspace-scope",
          )}
        </div>
      )}
      <div className="my-tasks-filter-field">
        <span className="my-tasks-filter-heading" aria-hidden="true">
          {t("Quelle", "Source")}
        </span>
        {segmented(uid("my-tasks-source"), t("Quelle", "Source"), source, sourceOptions, (value) => setFilters({ source: value }), "my-tasks-source")}
      </div>
      <div className="my-tasks-filter-field">
        <span className="my-tasks-filter-heading" aria-hidden="true">
          {t("Person", "Person")}
        </span>
        {personFilter}
      </div>
      <div className="my-tasks-filter-field">
        <span className="my-tasks-filter-heading" aria-hidden="true">
          {t("Fälligkeit", "Due")}
        </span>
        {rangeFilter}
        <small id={uid("my-tasks-range-hint")} className="my-tasks-range-hint">
          {rangeNames[range][1]}
        </small>
      </div>
      <div className="my-tasks-filter-checks">
        {doneFilter}
        {unassignedFilter}
      </div>
      {wantRecords && records && !everywhere && recordTools}
      {pageLink}
    </div>
  );
  const propertiesBody = <TaskPropertiesPicker databases={propertyChoices} busy={propsBusy} onChange={(id, fields) => void chooseProperties(id, fields)} />;
  // "Aufgabe hinzufügen …" with its chips and destination, and what it says
  // afterwards – on the page and in the widget (#1029).
  const addSection = (
    <>
      {personal.canAdd && (
        <form
          className="my-tasks-add"
          // The hint shows while there is text: not on focus alone, which
          // would move the filter below away from a click that blurs the field.
          data-typing={draft.length > 0 || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Plus size={16} aria-hidden="true" />
          <input
            ref={input}
            type="text"
            value={draft}
            maxLength={500}
            disabled={adding}
            enterKeyHint="done"
            placeholder={t("Aufgabe hinzufügen …", "Add a task …")}
            aria-label={t("Aufgabe hinzufügen", "Add a task")}
            aria-describedby={uid("my-tasks-add-hint")}
            // The open tasks like it (#865): ↓ goes into the list, Enter on
            // an untouched list still adds the new task.
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={similar.length > 0}
            aria-controls="my-tasks-similar"
            aria-activedescendant={similar[similarActive] ? `my-tasks-similar-${similarActive}` : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setSimilarActive(-1);
            }}
            onFocus={() => setAddFocused(true)}
            onBlur={() => {
              setAddFocused(false);
              setSimilarActive(-1);
            }}
            onKeyDown={(e) => {
              // #1023: Tab searches the destination, Alt+↓/↑ switches it – as in quick capture.
              const capture = captureFieldKey({ ...e, isComposing: e.nativeEvent.isComposing });
              if (capture === "open") {
                e.preventDefault();
                targetFromField.current = true;
                setTargetOpen(true);
                return;
              }
              if (capture) {
                e.preventDefault();
                void cycleTarget(capture === "next" ? 1 : -1);
                return;
              }
              if (e.key === "ArrowDown" && similar.length) {
                e.preventDefault();
                setSimilarActive((i) => Math.min(i + 1, similar.length - 1));
              } else if (e.key === "ArrowUp" && similarActive >= 0) {
                e.preventDefault();
                setSimilarActive((i) => i - 1);
              } else if (e.key === "Enter" && similar[similarActive]) {
                e.preventDefault();
                showEntry(similar[similarActive].key);
              } else if (e.key === "Escape") {
                if (similarActive >= 0) setSimilarActive(-1);
                else setDraft("");
              }
            }}
          />
          {targetChip()}
          {/* What the text sets besides the task: its due date (#1024), its
              repeat (#978) and its reminder (#973), on a line of their own
              below the field – with the icons of the property chips (#1121). */}
          {(draftDate || draftRepeat || draftReminder) && (
            <span className="my-tasks-add-chips">
              {draftDate && (
                <span className="my-tasks-date-chip" title={t("Fälligkeit", "Due date")}>
                  <PropertyChipIcon type="date" />
                  {draftDate}
                </span>
              )}
              {draftRepeat && (
                <span className="my-tasks-repeat-chip" title={t("Wiederholung", "Repeat||noun")}>
                  <PropertyChipIcon icon={REPEAT_ICON} />
                  {draftRepeat}
                </span>
              )}
              {draftReminder && (
                <span className="my-tasks-reminder-chip" title={t("Erinnerung", "Reminder")}>
                  <PropertyChipIcon icon={REMINDER_ICON} />
                  {draftReminder}
                </span>
              )}
            </span>
          )}
          <small id={uid("my-tasks-add-hint")} className="my-tasks-add-hint">
            {intoJournal
              ? t(
                  `Enter erstellt sie im heutigen Tag von „${linkName}“ – „morgen“ oder „Freitag“ setzen das Datum.`,
                  `Enter adds it to today in “${linkName}” – “tomorrow” or “Friday” set the date.`,
                )
              : intoDatabase
                ? t(
                    `Enter erstellt sie als Eintrag in „${targetName(target)}“ – „morgen“ oder „Freitag“ setzen das Fälligkeitsdatum, @Name die Person.`,
                    `Enter adds it as a record to “${targetName(target)}” – “tomorrow” or “Friday” set the due date, @name the person.`,
                  )
                : t(`Enter erstellt sie auf deiner Seite „${pageName}“ – „morgen“ oder „Freitag“ setzen das Datum.`, `Enter adds it to your page “${pageName}” – “tomorrow” or “Friday” set the date.`)}
            <span className="my-tasks-add-hint-more">
              {" "}
              {t("„jeden Montag“ oder „alle 2 Wochen“ wiederholen sie.", "“every Monday” or “every 2 weeks” repeat it.")}{" "}
              {t("„!“ erinnert zur Fälligkeit, „!30m“, „!1h“, „!1d“ so lange vorher.", "“!” reminds at the due time, “!30m”, “!1h”, “!1d” that long before.")}
            </span>
          </small>
          {similar.length > 0 && (
            <div className="my-tasks-similar">
              <p className="my-tasks-similar-head" id="my-tasks-similar-head">
                {t("Schon offen – ↓ zum Auswählen", "Already open – ↓ to choose")}
              </p>
              <ul id="my-tasks-similar" role="listbox" aria-labelledby="my-tasks-similar-head">
                {similar.map((entry, index) => {
                  const [title, where] = searchTexts(entry);
                  return (
                    <li
                      key={entry.key}
                      id={`my-tasks-similar-${index}`}
                      role="option"
                      aria-selected={index === similarActive}
                      // The field keeps the focus.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => showEntry(entry.key)}
                    >
                      <span className="my-tasks-similar-title">{title || t("Ohne Text", "No text")}</span>
                      <span className="my-tasks-similar-where">
                        {entry.kind === "task" ? <PageIcon name={taskSourceIcon(entry.task)} size={13} /> : <PageIcon name={shownPageIcon(entry.record.icon, "database")} size={13} />}
                        <span>{where || t("Ohne Titel", "Untitled")}</span>
                        {entry.due && <span className={`task-due task-due-${dueState(entry.due, false)}`}>{dueLabel(entry.due)}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </form>
      )}
      {personal.canAdd && target && target.kind !== "page" && target.problem && !notice && (
        <p className="my-tasks-notice my-tasks-target-problem" role="status">
          {fallbackText(target.problem, target)}
        </p>
      )}
      {notice && (
        <p className="my-tasks-notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
  // The dialogs and menus of the rows, on the page and in the widget.
  const overlays = (
    <>
      {move.menu}
      {taskMenu.menu}
      {moving && (
        <MyTaskMoveDialog
          source={moving.source}
          title={moving.title}
          where={moving.where}
          workspaceId={moving.workspaceId}
          onClose={() => setMoving(null)}
          onDone={(result) => moved(moving.title, result)}
          onOpenSource={() => {
            setMoving(null);
            moving.open();
          }}
        />
      )}
      {assigning && (
        <MyTaskAssignDialog
          title={assigning.title}
          items={assigning.targets.map(assignItem)}
          workspaceId={everywhere ? undefined : workspaceId}
          anchor={assigning.anchor}
          onSave={(people, names, self) => assignTo(assigning.targets, assigning.title, people, names, self)}
          onClose={() => {
            const { key, anchor } = assigning;
            setAssigning(null);
            // Back to the chip it was opened from (#1131) – or the row's
            // one, the row being rendered anew – else to the row's box, as
            // after the menu.
            if (key)
              requestAnimationFrame(() => {
                const row = `[data-task-key="${CSS.escape(key)}"]`;
                const chip = anchor?.isConnected ? anchor : anchor && document.querySelector<HTMLElement>(`${row} [data-assign-chip]`);
                (chip || document.querySelector<HTMLElement>(`${row} input[type="checkbox"]`))?.focus({ preventScroll: true });
              });
          }}
        />
      )}
      {repeating && (
        <MyTaskRepeatDialog
          kind={repeating.kind}
          title={repeating.title}
          rule={repeating.rule}
          due={repeating.due}
          onSave={repeating.save}
          onClose={() => {
            const key = repeating.key;
            setRepeating(null);
            // Back to the row (its box), as after the menu.
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"] input[type="checkbox"]`)?.focus({ preventScroll: true }));
          }}
        />
      )}
    </>
  );
  if (widget) {
    // #1029: the start page's widget. The filter chip goes next to its
    // title: the due range on it, "+n" for the other filters set.
    const moreFilters = otherWidgetFilters(filters);
    const chipLabel = moreFilters ? `${rangeNames[range][0]} +${moreFilters}` : rangeNames[range][0];
    const chipName = t(`Filter: ${chipLabel}`, `Filters: ${chipLabel}`);
    const widgetFilterBody = (
      <div className="my-tasks-filter-body">
        <div className="my-tasks-filter-field">
          <span className="my-tasks-filter-heading" aria-hidden="true">
            {t("Fälligkeit", "Due")}
          </span>
          {rangeFilter}
          <small id={uid("my-tasks-range-hint")} className="my-tasks-range-hint">
            {rangeNames[range][1]}
          </small>
        </div>
        <div className="my-tasks-filter-field">
          <span className="my-tasks-filter-heading" aria-hidden="true">
            {t("Quelle", "Source")}
          </span>
          {segmented(uid("my-tasks-source"), t("Quelle", "Source"), source, sourceOptions, (value) => setFilters({ source: value }), "my-tasks-source")}
        </div>
        <div className="my-tasks-filter-field">
          <span className="my-tasks-filter-heading" aria-hidden="true">
            {t("Person", "Person")}
          </span>
          {personFilter}
        </div>
        <div className="my-tasks-filter-checks">{doneFilter}</div>
      </div>
    );
    const filterChip = phone ? (
      <>
        <button
          type="button"
          className={`toolbar-chip my-tasks-more my-tasks-widget-filter${moreFilters || range !== DEFAULTS.range ? " active" : ""}`}
          aria-haspopup="dialog"
          aria-expanded={filtersOpen}
          aria-label={chipName}
          onClick={() => setFiltersOpen(true)}
        >
          <FunnelSimple size={14} aria-hidden />
          <span className="toolbar-chip-text">{chipLabel}</span>
        </button>
        <Modal open={filtersOpen} sheet title={t("Filter", "Filters")} className="my-tasks-sheet my-tasks-filters-sheet" onClose={() => setFiltersOpen(false)}>
          {widgetFilterBody}
        </Modal>
      </>
    ) : (
      <ChipPopover
        icon={<FunnelSimple size={14} aria-hidden />}
        label={chipLabel}
        name={chipName}
        active={moreFilters > 0 || range !== DEFAULTS.range}
        panelLabel={t("Filter", "Filters")}
        className="my-tasks-more my-tasks-widget-filter"
        panelClassName="my-tasks-filters-panel"
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
      >
        {widgetFilterBody}
      </ChipPopover>
    );
    // In the order of My tasks' groups (overdue first), up to the widget's number.
    const rows = groupByDue(entries).flatMap(([, group]) => group);
    const open = rows.filter((entry) => !entry.checked).length;
    const emptyText =
      range === "today" || range === "overdue" || range === "week"
        ? t("Nichts fällig – schön!", "Nothing due – nice!")
        : moreFilters
          ? t("Nichts passt zu diesen Filtern.", "Nothing matches these filters.")
          : t("Keine offenen Aufgaben.", "No open tasks.");
    return (
      <div className="my-tasks my-tasks-compact" ref={list}>
        {widget.heading(filterChip, loading ? null : open)}
        {addSection}
        {loading ? (
          <LoadState size="sm" error={failed} onRetry={loadAgain}>
            {widget.placeholder}
          </LoadState>
        ) : !rows.length ? (
          <p className="my-tasks-compact-empty">{emptyText}</p>
        ) : (
          <section className="my-tasks-group" aria-label={t("Aufgaben", "Tasks")}>
            <ul>{rows.slice(0, widget.max).map(item)}</ul>
          </section>
        )}
        {!loading && rows.length > widget.max && (
          <p className="my-tasks-compact-more">{t(`${rows.length - widget.max} weitere`, `${rows.length - widget.max} more`)}</p>
        )}
        {overlays}
      </div>
    );
  }
  return (
    <div className={`utility-content my-tasks${layout === "board" ? " my-tasks-wide" : ""}${dragging ? " my-tasks-dragging" : ""}`} ref={list}>
      <PullToRefresh enabled={!widget} onRefresh={() => Promise.all([reloadTasks(), reloadRecords(), loadReminders()])} />
      <div className="utility-title">
        <CheckSquare size={30} />
        <h1>{t("Meine Aufgaben", "My tasks")}</h1>
        <p>
          {t(
            "Aufgaben, die dir mit @Name gegeben wurden, deine eigenen, die aus deinen Journalen und Einträge aus Datenbanken mit Status, in denen du als Person eingetragen bist.",
            "Tasks given to you with @name, your own, those from your journals and records from databases with a status that list you in a person property.",
          )}
        </p>
      </div>
      {addSection}
      <div className="my-tasks-modes" ref={filterRow}>
        <div className="my-tasks-modes-row">
          {phone ? (
            <>
              <button
                type="button"
                className={`toolbar-chip my-tasks-more${active.length ? " active" : ""}`}
                aria-haspopup="dialog"
                aria-expanded={filtersOpen}
                aria-label={filterName}
                onClick={() => setFiltersOpen(true)}
              >
                <FunnelSimple size={15} aria-hidden />
                <span className="toolbar-chip-text">{filterLabel}</span>
              </button>
              <Modal open={filtersOpen} sheet title={t("Filter", "Filters")} className="my-tasks-sheet my-tasks-filters-sheet" onClose={() => setFiltersOpen(false)}>
                {filterBody}
              </Modal>
            </>
          ) : (
            <ChipPopover
              icon={<FunnelSimple size={15} aria-hidden />}
              label={filterLabel}
              name={filterName}
              active={active.length > 0}
              panelLabel={t("Filter", "Filters")}
              className="my-tasks-more"
              panelClassName="my-tasks-filters-panel"
              open={filtersOpen}
              onOpenChange={setFiltersOpen}
            >
              {filterBody}
            </ChipPopover>
          )}
          {wantRecords &&
            propertyChoices.length > 0 &&
            (phone ? (
              <>
                <button
                  type="button"
                  className="toolbar-chip my-tasks-props"
                  aria-haspopup="dialog"
                  aria-expanded={propsOpen}
                  onClick={() => setPropsOpen(true)}
                >
                  <SlidersHorizontal size={15} aria-hidden />
                  <span className="toolbar-chip-text">{t("Eigenschaften", "Properties")}</span>
                </button>
                <Modal open={propsOpen} sheet title={t("Eigenschaften", "Properties")} className="my-tasks-sheet my-tasks-props-sheet" onClose={() => setPropsOpen(false)}>
                  {propertiesBody}
                </Modal>
              </>
            ) : (
              <ChipPopover
                icon={<SlidersHorizontal size={15} aria-hidden />}
                label={t("Eigenschaften", "Properties")}
                name={t("Eigenschaften der Einträge", "Properties of records")}
                active={propertyChoices.some((d) => d.custom)}
                panelLabel={t("Eigenschaften der Einträge", "Properties of records")}
                className="my-tasks-props"
                panelClassName="my-tasks-props-panel"
                open={propsOpen}
                onOpenChange={setPropsOpen}
              >
                {propertiesBody}
              </ChipPopover>
            ))}
          {searchField}
          {segmented(
            "my-tasks-layout",
            t("Ansicht", "View"),
            layout,
            [
              ["list", t("Liste", "List"), t("Die Aufgaben untereinander, nach Fälligkeit gruppiert", "The tasks one below the other, grouped by due date")],
              ["board", t("Board", "Board"), t("Eine Spalte je Fälligkeit; zum Verschieben ziehen oder „Verschieben nach …“", "A column per due date; drag or use “Move to …” to move a task")],
            ],
            (value) => setLayout(value as Layout),
            "my-tasks-layout",
          )}
        </div>
        {active.length > 0 && (
          <div className="my-tasks-active-filters" role="group" aria-label={t("Gesetzte Filter", "Filters set")}>
            {active.map((key, index) => {
              const [text, remove] = chipOf[key]();
              return (
                <button
                  key={key}
                  type="button"
                  className="toolbar-chip my-tasks-active-filter"
                  aria-label={t(`Filter entfernen: ${text}`, `Remove filter: ${text}`)}
                  disabled={key === "unassigned" && unassignedBusy}
                  onClick={() => {
                    remove();
                    refocus(index);
                  }}
                >
                  <span className="toolbar-chip-text">{text}</span>
                  <X size={12} aria-hidden="true" />
                </button>
              );
            })}
            {active.length > 1 && (
              <button type="button" className="text-button my-tasks-reset" onClick={resetFilters}>
                {t("Zurücksetzen", "Reset")}
              </button>
            )}
          </div>
        )}
      </div>
      {everywhere && (
        <div className="my-tasks-workspaces" role="group" aria-label={t("Arbeitsbereiche filtern", "Filter workspaces")}>
          <button type="button" className={`toolbar-chip${chosenShown.length ? "" : " active"}`} aria-pressed={!chosenShown.length} onClick={() => toggleWorkspace(null)}>
            {t("Alle", "All")}
          </button>
          {(allWorkspaces.length ? allWorkspaces : workspaces).map((w) => {
            const on = chosenShown.includes(w.id);
            return (
              <button key={w.id} type="button" className={`toolbar-chip${on ? " active" : ""}`} aria-pressed={on} onClick={() => toggleWorkspace(w.id)}>
                <WorkspaceIcon name={w.name || "?"} icon={workspaces.find((x) => x.id === w.id)?.icon} small />
                <span className="toolbar-chip-text">{w.name}</span>
              </button>
            );
          })}
        </div>
      )}
      {wantRecords && records && !everywhere && records.views.length > 0 && (
        <div className="my-tasks-records">
          <RecordViews views={records.views} active={view} onPick={pickView} onDelete={(v) => void deleteView(v)} />
        </div>
      )}
      {!everywhere && <MyReminders workspaceId={workspaceId} onOpen={onOpen} onError={onError} />}
      {batchMove && (
        <MyTaskMoveDialog
          source={null}
          title={selected.size === 1 ? t("1 Aufgabe", "1 task") : t(`${selected.size} Aufgaben`, `${selected.size} tasks`)}
          where=""
          workspaceId={workspaceId}
          onClose={() => setBatchMove(false)}
          onDone={() => setBatchMove(false)}
          onChoose={async (targetId, label, journal) => {
            const name = label || t("Ohne Titel", "Untitled");
            await runBatch({ kind: "move", targetId, ...(journal ? journalDay() : {}) }, picked().map((entry) => ({ entry })), name);
          }}
        />
      )}
      {loading ? (
        <LoadState error={failed} onRetry={loadAgain}>
          <ListSkeleton rows={4} label={t("Aufgaben werden geladen …", "Loading tasks …")} />
        </LoadState>
      ) : searching && !found.length ? (
        // Nothing found (#865) – unless only the other workspaces have some.
        !otherShown.length && (
          <EmptyState
            className="my-tasks-search-empty"
            icon={<MagnifyingGlass />}
            title={t(`Keine Aufgaben zu „${search.trim()}“`, `No tasks for “${search.trim()}”`)}
            action={<Button onClick={() => resetSearch(true)}>{t("Suche zurücksetzen", "Reset search")}</Button>}
          />
        )
      ) : !entries.length ? (
        empty()
      ) : layout === "board" ? (
        <MyTasksBoard cards={found.map(card)} touch={phone} />
      ) : (
        listGroups().map(([name, group]) => {
          const target = DROP_TARGETS.includes(name as BoardColumn);
          // #961: folded – unless a row in it is shown on request or edited.
          const foldable = isFoldableGroup(name) && group.length > 0;
          const isFolded = foldable && shownFolds.includes(name) && !group.some((entry) => entry.key === flash || entry.key === editing);
          const listId = `my-tasks-group-${FOLDABLE_GROUPS.indexOf(name as (typeof FOLDABLE_GROUPS)[number])}`;
          return (
            <section
              key={name}
              data-group={name}
              className={`my-tasks-group${name === "Überfällig" ? " overdue" : ""}${over === name ? " over" : ""}${dragging && !target ? " closed" : ""}${group.length ? "" : " drop-only"}${isFolded ? " folded" : ""}`}
              onDragOver={
                target && !phone
                  ? (e) => {
                      const m = draggedMover();
                      // Its own group: nothing to reorder (the order is by date).
                      if (!m || !takesDrop(name, m.due, day)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (over !== name) setOver(name);
                    }
                  : undefined
              }
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === name ? null : o));
              }}
              onDrop={target && !phone ? dropOn(name) : undefined}
            >
              <h2>
                {foldable ? (
                  <button
                    type="button"
                    className="my-tasks-group-toggle"
                    aria-expanded={!isFolded}
                    aria-controls={listId}
                    title={isFolded ? t("Aufklappen", "Expand") : t("Zuklappen", "Collapse")}
                    onClick={() =>
                      searching
                        ? setSearchFolded((list) => withGroupFolded(list, name, !isFolded))
                        : void foldGroup(name, !isFolded, (body) => api("/api/command", body), (e) => onError((e as Error).message))
                    }
                  >
                    <CaretRight className="my-tasks-group-caret" size={12} weight="bold" aria-hidden="true" />
                    {dueGroupName(name, t)} <small>{group.length}</small>
                  </button>
                ) : (
                  <>
                    {dueGroupName(name, t)} {group.length > 0 && <small>{group.length}</small>}
                  </>
                )}
              </h2>
              {group.length ? (
                <ul id={foldable ? listId : undefined} hidden={isFolded || undefined}>
                  {group.map(item)}
                </ul>
              ) : (
                <p className="my-tasks-drop-here">{t("Hierher ziehen", "Drop here")}</p>
              )}
            </section>
          );
        })
      )}
      {overlays}
      {wantRecords && records?.limited && (
        <p className="muted">{t("Die ersten 500 Einträge – grenze die Suche ein.", "The first 500 records – narrow the search.")}</p>
      )}
      {everywhere && (allLimits.tasks || allLimits.workspaces) && (
        <p className="muted">
          {allLimits.workspaces
            ? t("Die ersten 50 Arbeitsbereiche – wähle oben die aus, die du sehen willst.", "The first 50 workspaces – choose the ones you want to see above.")
            : t("Die ersten 1000 Aufgaben – wähle oben weniger Arbeitsbereiche.", "The first 1000 tasks – choose fewer workspaces above.")}
        </p>
      )}
      {!everywhere && otherShown.length > 0 && (
        <section className="my-tasks-others" aria-labelledby="my-tasks-others">
          <h2 id="my-tasks-others">{t("Aus anderen Arbeitsbereichen", "From other workspaces")}</h2>
          {otherShown.map((w) => (
            <section key={w.workspaceId} className="my-tasks-group" aria-label={w.name}>
              <h3>
                {w.name} <small>{w.tasks.length}</small>
              </h3>
              <ul>{w.tasks.map((task) => taskItem(task))}</ul>
            </section>
          ))}
        </section>
      )}
      {/* Last, so that it stays at the bottom edge while the list scrolls (#1772). */}
      {selected.size > 0 && (
        <div ref={toolbarKeys} className="my-tasks-bulk" role="toolbar" aria-label={t("Ausgewählte Aufgaben", "Selected tasks")}>
          <span className="my-tasks-bulk-count" role="status">
            {t(`${selected.size} ausgewählt`, `${selected.size} selected`)}
          </span>
          <button type="button" className="toolbar-chip" aria-expanded={batchDue} disabled={batchBusy} onClick={() => setBatchDue((open) => !open)}>
            <CalendarBlank size={15} aria-hidden="true" />
            <span className="toolbar-chip-text">{t("Fälligkeit …", "Due date …")}</span>
          </button>
          <button type="button" className="toolbar-chip" disabled={batchBusy} onClick={() => batchAll({ kind: "done" })}>
            <CheckSquare size={15} aria-hidden="true" />
            <span className="toolbar-chip-text">{t("Erledigt", "Done||state")}</span>
          </button>
          <button type="button" className="toolbar-chip" aria-haspopup="dialog" disabled={batchBusy} onClick={assignPicked}>
            <UserPlus size={15} aria-hidden="true" />
            <span className="toolbar-chip-text">{t("Zuweisen …", "Assign …")}</span>
          </button>
          <button type="button" className="toolbar-chip" aria-haspopup="dialog" disabled={batchBusy} onClick={() => setBatchMove(true)}>
            <span className="toolbar-chip-text">{t("In Seite verschieben …", "Move to page …")}</span>
          </button>
          <button type="button" className="toolbar-chip danger" disabled={batchBusy} onClick={() => batchAll({ kind: "delete" })}>
            <span className="toolbar-chip-text">{onlyRecords(picked()) ? t("In den Papierkorb", "Move to trash") : t("Löschen", "Delete")}</span>
          </button>
          <button type="button" className="text-button my-tasks-bulk-clear" onClick={clearSelection}>
            {t("Auswahl aufheben", "Clear selection")}
          </button>
          {batchDue && (
            <div className="my-tasks-bulk-due" role="group" aria-label={t("Neue Fälligkeit", "New due date")}>
              <button type="button" className="toolbar-chip" disabled={batchBusy} onClick={() => batchDay(day)}>
                {t("Heute", "Today")}
              </button>
              <button type="button" className="toolbar-chip" disabled={batchBusy} onClick={() => batchDay(shiftDay(day, 1))}>
                {t("Morgen", "Tomorrow")}
              </button>
              <button type="button" className="toolbar-chip" disabled={batchBusy} onClick={() => batchDay(shiftDay(day, 7))}>
                {t("Nächste Woche", "Next week")}
              </button>
              <button type="button" className="toolbar-chip" disabled={batchBusy} onClick={() => batchAll({ kind: "due", due: null })}>
                {t("Kein Datum", "No date")}
              </button>
              <DateField label={t("Datum wählen", "Choose a date")} value="" disabled={batchBusy} onChange={(due) => due && batchDay(due)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
