"use client";
// "Meine Aufgaben": one list of everything I have to do, grouped by due
// date – tasks from documents given to me (@me in the task), my own dated
// to-dos, the tasks in my journals and those of my own task page, and
// records from databases that can be done (a status or checkbox) with me in
// a person property. Tasks of my other workspaces follow in their own
// section. Ticking one off changes the document or the record it lives in.
//
// #208: "Aufgabe hinzufügen …" at the top writes a task into my own page
// "Aufgaben" (modules/tasks/personal-tasks.ts, made on first use in my private
// space); tasks others gave me since I last looked are marked "Neu" until I
// open My tasks again.
//
// #457: the chip at the end of the field chooses where it writes – the own
// page (default) or a task database the person may add records to
// (modules/tasks/my-task-target.ts, command `task.target`). Then the task becomes a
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
// always there). Stored per person on the server (modules/tasks/unassigned-tasks-
// pref.ts, command `tasks.unassigned`), so the widgets and the apps follow.
//
// Phones (design review): "Filter (n)" opens a bottom sheet, so the tasks
// start on the first screen; since #612 (below) every screen size works
// that way, with a panel instead of the sheet on larger screens.
//
// #564: "Dieser Arbeitsbereich / Alle Arbeitsbereiche" shows the tasks and
// records of all the person's workspaces in one list (GET /api/tasks/all,
// modules/tasks/all-workspace-tasks.ts), each with its workspace's label, narrowed
// with the workspace chips; then the section "Aus anderen Arbeitsbereichen"
// is not shown, nor the records' database tools and saved views (they
// belong to one workspace). "Liste / Board" shows the due groups as
// columns (modules/tasks/ui/my-tasks-board.tsx, loaded when chosen): a card moved
// to another column gets that column's date (modules/tasks/board-due.ts). Both
// choices, and the chosen workspaces, are kept on this device like the
// filters.
//
// #612: the top holds only "Aufgabe hinzufügen", "Filter (n)" and "Liste /
// Board". Everything else – the workspaces, Quelle, Person, the date range,
// "Erledigte zeigen", the unassigned tasks, the tools for records and the
// link to the own page – is behind "Filter": a panel below the chip on
// larger screens, the bottom sheet on phones, with the same content. The
// filters that differ from the default show as chips below the row
// (modules/tasks/task-filter-count.ts), each removing its filter, with "Zurücksetzen"
// when there are several.
//
// #810: a recurring task shows 🔁 (its rule as the title); ticking it off
// adds the next one to its document (modules/tasks/doc-tasks.ts changeDocTask), which
// the list shows after reloading. "Meine Erinnerungen" above the list are
// the person's reminders of pages and records (modules/tasks/ui/my-reminders.tsx).
//
// #864: the list moves its rows like the board its cards – dragged with the
// mouse or a pen to another due group (a handle shows on hover; while a row
// is dragged, the groups it can go to and are still empty show as places to
// drop it), or with "Verschieben nach …" at the end of the row from the
// keyboard and on phones, where nothing is dragged. Same dates, same rules
// (modules/tasks/board-due.ts, modules/tasks/ui/move-to-menu.tsx); within its own group a
// row is not reordered (the order is by date), and neither "Überfällig" nor
// "Erledigt" takes one.
//
// #865: "Suchen …" next to "Filter" narrows the list and the board to the
// tasks whose title, or the name of whose page or database, has every word
// typed – without case or accents (modules/tasks/task-search.ts); "/" goes to it, Esc
// empties it, and on phones it is a button that opens the field. Kept only
// while My tasks is open. While a new task is typed into "Aufgabe
// hinzufügen …", up to five open tasks like it show below the field (a
// listbox; ↓ goes into it, Enter on a chosen one shows that task in the
// list, Enter otherwise still adds the new one).
//
// #882: a right click on a row or card – the context-menu key or Shift+F10
// on a focused one, a long press on touch screens – opens the task's menu
// (modules/tasks/ui/my-task-menu.tsx): a task in a document gets the editor's
// five states (task.update with `status`), a record its status options
// (row.update); then "Verschieben nach …", "Öffnen", and "Aufgabe löschen"
// (task.delete, "Rückgängig" puts it back with task.restore) or "In den
// Papierkorb" (row.delete, "Rückgängig" restores it). Only what the person
// may do shows: the server marks tasks and records `editable`.
//
// #961: a click on a due group's header (a button with its chevron and
// count, Enter or Space from the keyboard) folds the group's rows away and
// unfolds them again. Which groups are folded is kept per person on the
// server (modules/shared/my-tasks-folded.ts, command `tasks.folded`, delivered with the
// bootstrap), so every device shows the same; the board's columns do not
// fold. #1115: while the search has text, every group with hits shows
// unfolded; a group folded by hand then stays folded only for this search.
// The stored folds are not touched – clearing the search brings them back.
//
// #962: a double click on a title (mouse and pen) makes it a field in its
// place (modules/tasks/ui/task-title-edit.tsx) – Enter or leaving it saves,
// Escape cancels; on phones "Titel bearbeiten" in the row's menu does the
// same. A task's new text is written into its line in the document
// (task.update with `newText`, modules/tasks/task-line-edit.ts: mentions, formatting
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
// One command for the batch (tasks.batch, modules/api/my-tasks-batch.ts) with each
// task's own checks: what the person may not change is skipped and
// counted; one "Rückgängig" puts the whole batch back.
//
// #973: a bell at the end of each row (in the row's menu on touch screens)
// turns a reminder of the task on or off and chooses when – at the due
// time, 10 minutes, 1 hour or 1 day before, or "Eigene …"
// (modules/tasks/ui/task-bell.tsx). "!" on its own in "Aufgabe hinzufügen …"
// reminds at the due time, "!30m", "!1h", "!1d" that long before
// (modules/tasks/task-reminder-parse.ts); a chip below the field shows when.
//
// #978: "Wiederholen …" in a row's menu sets, changes or removes the repeat
// rule of a task (task.update `repeat`, #810) or a record (row.repeat on its
// due date property) – modules/tasks/ui/my-task-repeat-dialog.tsx. A record that
// repeats shows 🔁 as a task does. A repeat in "Aufgabe hinzufügen …"
// ("jeden Montag", "every 2 weeks", modules/tasks/task-repeat-parse.ts) shows as a
// repeat chip below the field before saving.
//
// #1023: Tab in "Aufgabe hinzufügen …" searches the destination as quick
// capture does (modules/capture/capture-target-keys.ts): the target chip's panel opens
// with a search field; Alt+↓/↑ switch the destination directly
// (modules/tasks/ui/my-tasks-add.tsx).
//
// #1024: the due date the text names ("morgen", "Freitag 15:00", or the
// first day of a repeat) shows as a date chip before the repeat and
// reminder ones (modules/tasks/task-draft-due.ts).
//
// #1121: every chip – these three, a record's state, people and due date,
// its properties (modules/tasks/ui/task-properties.tsx) – starts with the icon of
// its property's type, as in the table's column headers
// (modules/databases/ui/field-type-icon.tsx); the reminder with a bell, the repeat
// with the repeat icon.
//
// #1026: ticking a task or record off shows "… erledigt · Rückgängig";
// ⌘Z / Ctrl+Z brings back the last one ticked off here
// (modules/tasks/ui/my-tasks-undo.ts). "Erledigt" of a selection counts as one.
//
// #1027: a task in a record's document shows its database and, after "›",
// the record (its icon and title; a click opens it) – where the person may
// see the record's title (modules/tasks/task-record-context.ts).
//
// #1028: within a day, the records whose due date has a time come after
// those without one, by their time in this device's time zone
// (modules/database-model/task-order.ts dueMinutes) – the tasks from documents have a day only.
//
// #1029: with `widget`, this is the start page's "Meine Aufgaben" widget
// (modules/home/ui/widgets.tsx, loaded when the widget shows) – the same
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
// options (modules/shared/postpone-options.ts, Settings → Darstellung & Sprache →
// Editor → "Aufgaben verschieben") with where each moves the task, then
// "Datum wählen …" and "Kein Datum". A record keeps or gets a time of day
// by the options' rule (row.update with a date and time); a task in a
// document changes its day only. On a selected card every selected task
// moves, each by the same rule (tasks.batch with each item's own `due`).
// Dragging to a group keeps the group's dates (modules/tasks/board-due.ts).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { CaretRight, CheckSquare, FunnelSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { WorkspaceIcon } from "@/modules/workspaces/ui/workspace-icon";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { api, reportError, SHEET_MEDIA } from "@/modules/ui/ui/ui";
import { showToast, showUndo } from "@/modules/ui/ui/toast";
import { addedTask, countTasks } from "@/modules/tasks/my-task-added";
import { activeTaskFilters } from "@/modules/tasks/task-filter-count";
import { Button, EmptyState } from "@/modules/ui/ui/ui-kit";
import { PullToRefresh } from "@/modules/ui/ui/pull-to-refresh-lazy";
import { PAGE_REMINDERS_CHANGED } from "@/modules/notifications/ui/page-reminder-open";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import type { TaskStatus } from "@/modules/document-model/task-status";
import { parseTaskRepeat, type TaskRepeat } from "@/modules/document-model/task-repeat";
import { FOLDABLE_GROUPS, isFoldableGroup, shownFolded, withGroupFolded, type FoldableGroup } from "@/modules/shared/my-tasks-folded";
import { matchesSearch } from "@/modules/tasks/task-search";
import { assignEditable, menuSections, recordStatusChoices, titleEditable } from "@/modules/tasks/my-task-menu";
import { foldGroup, useFoldedGroups } from "@/modules/tasks/my-tasks-folded-client";
import { DROP_TARGETS, TASK_DRAG_TYPE, canDrag, dropDue, takesDrop } from "@/modules/tasks/board-due";
import { compareTimes, dueMinutes } from "@/modules/database-model/task-order";
import { valueOnDay } from "@/modules/shared/postpone-options";
import type { TaskPropertyField } from "@/modules/tasks/my-task-properties";
import { dueGroupName, groupByDue } from "@/modules/tasks/due-groups";
import { otherWidgetFilters } from "@/modules/tasks/home-task-filters";
import { DUE_RANGES } from "@/modules/shared/due-range";
import { docTaskShown, MY_TASKS_DEFAULTS, recordsFilter, wantsRecords, type MyTasksFilters } from "@/modules/tasks/my-tasks-filter";
import type { TaskTarget } from "@/modules/tasks/my-task-target";
import { repeatEditable } from "@/modules/tasks/my-task-repeat";
import { isTaskReminder, recordReminder } from "@/modules/tasks/task-reminder-parse";
import type { BoardCard } from "./my-tasks-board";
import { useMoveMenu, type MoveItem } from "./move-to-menu";
import { useTaskMenu, type TaskMenuRow, type TaskMenuTarget } from "./my-task-menu";
import { GROUP_HEADING, ROW_DRAGGABLE, ROW_DRAGGING, ROW_FLASH, ROW_SELECTED, WORKSPACE_IN, WORKSPACE_LETTER } from "./task-classes";
import { journalDay, MyTaskMoveDialog, type TaskMoveResult, type TaskMoveSource } from "./my-task-move-dialog";
import { TaskPropertyChips } from "./task-properties";
import { RecordRow, RecordTools, RecordViews, type RecordView, type TaskRecord } from "./my-records";
import { MyTaskRepeatDialog } from "./my-task-repeat-dialog";
import { MyTaskAssignDialog, type AssignItem } from "./my-task-assign-dialog";
import { MyReminders, usePageReminders } from "./my-reminders";
import { TaskBell, useBellChoices, type BellTarget } from "./task-bell";
import { deviceZone, personalPageName, recordKey, searchTexts, taskKey, taskSourceIcon, today, useMyTasksData, type Entry, type Mover, type Task, type WorkspaceChoice } from "./my-tasks-data";
import { useDeviceChoices, type Scope } from "./my-tasks-prefs";
import { useTaskActions } from "./my-tasks-actions";
import { MyTasksAdd, intoTarget, targetLinkName, targetName, type AddResult } from "./my-tasks-add";
import { useTaskSearch } from "./my-tasks-search";
import { MyTasksFilterRow, MyTasksWidgetFilter } from "./my-tasks-filters";
import { useTickUndo } from "./my-tasks-undo";
import { MyTasksBulk, type BatchOp } from "./my-tasks-bulk";
import { RowTools, TaskRow } from "./my-tasks-row";

// "Zuweisen …" (#1089): one task or record to give to other people.
// The task just written with "Aufgabe hinzufügen", until the list shows it.
type JustAdded = { pageId: string; rowId: string | null; before: Map<string, number>; text: string; where: string; asked: boolean };
type AssignTarget = { kind: "task"; key: string; task: Task } | { kind: "record"; key: string; record: TaskRecord };

// A workspace's chip above the list in "Alle Arbeitsbereiche".
const WORKSPACE_CHIP = "inline-flex items-center max-w-55 phone-sheet:flex-none phone-sheet:h-8";
const GROUP_LIST = "list-none m-0 p-0 border-t border-t-border";
// A due group of the list (and of "Aus anderen Arbeitsbereichen").
const GROUP = "my-tasks-group rounded-md [transition:background-color_var(--motion-fast)_var(--ease-out),opacity_var(--motion-fast)_var(--ease-out)] motion-reduce:[transition:none]";
const MyTasksBoard = dynamic(() => loadView(() => import("./my-tasks-board").then((m) => ({ default: m.MyTasksBoard }))), {
  ssr: false,
  loading: () => <ListSkeleton rows={4} />,
});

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

// #1029: the start page's widget – its filters (kept in its settings), its
// number of rows, its heading (given the filter chip and the count), what
// shows while the lists load, and a number the start page counts up when
// its widgets reload (the list loads again).
export type MyTasksWidget = {
  filters: MyTasksFilters;
  onFilters: (next: MyTasksFilters) => void;
  max: number;
  heading: (tools: ReactNode, count: number | null) => ReactNode;
  placeholder: ReactNode;
  refresh: number;
};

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
  const phone = usePhoneLayout();
  const compact = !!widget;
  const choices = useDeviceChoices(compact);
  const { ready, scope, layout, chosen } = choices;
  // #1029: the widget's filters come from its settings.
  const filters = widget ? widget.filters : choices.filters;
  const widgetFiltersRef = useLiveRef({ ...filters });
  // Ids and radio groups of their own: a start page may hold two widgets.
  const rid = useId();
  const uid = (name: string) => (compact ? `${name}${rid}` : name);
  const { source, person, range, done } = filters;
  // Records only: which database, a search, the saved view shown. Not kept
  // on the device – a saved view is the way to keep them.
  const [database, setDatabase] = useState("");
  const [query, setQuery] = useState("");
  const [view, setView] = useState("");
  // Only with more than one workspace; a stored "all" waits for a second one.
  const everywhere = scope === "all" && workspaces.length > 1;
  // Records take part unless only documents or only my own page are asked for.
  const wantRecords = wantsRecords(filters);
  // The records' filter: the shared choices plus the record-only ones;
  // `tasks` leaves out databases without a status or checkbox (#314). The
  // day is added when asking (a saved view keeps neither).
  const recordFilter = (() => {
    const { today: _today, ...filter } = recordsFilter({ person, range, done }, "", { databases: database ? [database] : [], query });
    return filter;
  })();
  // The workspace chips of "Alle Arbeitsbereiche" that still exist.
  const chosenShown = useMemo(() => chosen.filter((id) => workspaces.some((w) => w.id === id)), [chosen, workspaces]);
  // As text: a new bootstrap (after every change) does not load the list again.
  const chosenKey = chosenShown.join(",");
  const data = useMyTasksData({ ready, workspaceId, everywhere, filters, wantRecords, recordFilter, query, chosenKey, compact, onError, onSeen });
  const { tasks, setTasks, others, setOthers, personal, setPersonal, unassigned, setUnassigned, records, setRecords, allWorkspaces, allLimits, fresh, loadRecords, reloadTasks, reloadRecords } = data;
  const [unassignedBusy, setUnassignedBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // After a move, a batch or a tick-off brought back: both sources again.
  const reloadBoth = async () => {
    await reloadTasks();
    if (!everywhere) await loadRecords();
    onChanged();
  };
  // #1029: the start page reloaded its widgets (back on it, a change
  // elsewhere, every few minutes) – the widget's list loads again.
  const refresh = widget?.refresh ?? 0;
  const lastRefresh = useRef(refresh);
  const refreshWidget = useCallback(async () => {
    if (refresh === lastRefresh.current) return;
    lastRefresh.current = refresh;
    await Promise.all([reloadTasks(), loadRecords()]);
  }, [refresh, reloadTasks, loadRecords]);
  useAbortableTask(refreshWidget, { onError: reportError });
  const undo = useTickUndo({
    list,
    compact,
    reload: async () => {
      await reloadTasks();
      if (!everywhere) await loadRecords();
    },
    onChanged,
    onError,
  });
  const actions = useTaskActions({ done, list, setTasks, setOthers, setRecords, reloadTasks, reloadRecords, undo, onChanged, onError });
  const { busy, settling } = actions;
  const search = useTaskSearch(phone, compact);
  // A row shown on request (a similar task chosen): highlighted briefly.
  const [flash, setFlash] = useState<string | null>(null);
  // The task just added, until the list shows it (below, `addedKey`).
  const [justAdded, setJustAdded] = useState<JustAdded | null>(null);
  const setScope = (next: Scope) => {
    if (next === scope) return;
    data.clear();
    // The database, search and saved view belong to one workspace.
    setDatabase("");
    setQuery("");
    setView("");
    choices.setScope(next);
  };
  const setFilters = (patch: Partial<MyTasksFilters>, keepView = false) => {
    if (!keepView) setView("");
    if (widget) {
      // Into the widget's settings; several changes in a row add up.
      const next = { ...(widgetFiltersRef.current ?? filters), ...patch };
      widgetFiltersRef.current = next;
      widget.onFilters(next);
      return;
    }
    choices.setFilters(patch);
  };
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
  const { reminders } = usePageReminders(scope === "all" ? null : workspaceId);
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
  const [batchMove, setBatchMove] = useState(false);
  const clearSelection = () => {
    setSelected(new Set());
    setSelecting(false);
    selectAnchor.current = null;
  };
  const startSelecting = (key: string) => {
    setSelecting(true);
    setSelected((current) => new Set(current).add(key));
    selectAnchor.current = key;
  };
  // Esc empties the selection (not while typing or in a dialog).
  const anySelected = selected.size > 0;
  useDocumentListener("keydown", (e) => {
    if (!anySelected || e.key !== "Escape" || e.defaultPrevented) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="dialog"], [role="menu"]'))) return;
    clearSelection();
  });
  // #961: the due groups folded (the person's, from the server).
  const folded = useFoldedGroups();
  // #1115: the groups folded by hand during this search (all open at its
  // start), forgotten when it is cleared.
  const [searchFolded, setSearchFolded] = useState<FoldableGroup[]>([]);
  const [foldSearching, setFoldSearching] = useState(search.searching);
  if (foldSearching !== search.searching) {
    setFoldSearching(search.searching);
    setSearchFolded([]);
  }
  const shownFolds = shownFolded(folded, search.searching ? searchFolded : null);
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
  useLayoutSync(() => {
    const was = anchor.current;
    anchor.current = null;
    if (!was || (dragging && dragging !== was.key)) return;
    const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(was.key)}"]`);
    if (!el) return;
    const shift = el.getBoundingClientRect().top - was.top;
    if (Math.abs(shift) >= 1) scrollerOf(el).scrollBy({ top: shift, behavior: "instant" });
  }, [dragging]);
  const pageName = personalPageName(t, personal);
  const onTarget = (target: TaskTarget) => setPersonal((p) => ({ ...p, target }));
  // A new task: the filters must let it through, then the list loads again.
  const added = async (result: AddResult, text: string) => {
    const before = countTasks(tasks || []);
    if (result.target === "database") {
      // A record: shown with the records.
      if (source === "documents") setFilters({ source: "all" }, true);
      if (person === "own") setFilters({ person: "mine" }, true);
      if (!everywhere) loadRecords().catch(reportError);
    } else {
      if (source === "databases") setFilters({ source: "all" }, true);
      // Today's journal day is not the own page: "Eigene" would hide it.
      if (result.target === "journal" && person === "own") setFilters({ person: "mine" }, true);
    }
    await reloadTasks();
    if (result.pageId) setJustAdded({ pageId: result.pageId, rowId: result.rowId ?? null, before, text, where: result.title || targetName(t, undefined, pageName), asked: false });
    onChanged();
  };
  // The switch for unassigned tasks from my pages (#511): kept on the
  // server, then the list (and the badge) loads again.
  const chooseUnassigned = async (on: boolean) => {
    setUnassignedBusy(true);
    setUnassigned(on);
    const work = async () => {
      try {
        await api("/api/command", { action: "tasks.unassigned", unassigned: on });
        await reloadTasks();
        onChanged();
      } catch (e) {
        setUnassigned(!on);
        onError(e instanceof Error ? e.message : String(e));
      }
    };
    await work().finally(() => {
      setUnassignedBusy(false);
    });
  };
  // "Eigenschaften" (#820): the properties a database's records show here,
  // kept per person on the server; the records load again with their values.
  const [propsBusy, setPropsBusy] = useState(false);
  const chooseProperties = async (databaseId: string, fields: string[] | null) => {
    // A ticked or cleared box shows at once; the server's answer follows
    // ("Wie im Board" waits for it: only the server knows the board's choice).
    if (fields)
      setRecords((r) =>
        r?.properties ? { ...r, properties: r.properties.map((d) => (d.databaseId === databaseId ? { ...d, shown: fields, custom: true } : d)) } : r,
      );
    setPropsBusy(true);
    const work = async () => {
      try {
        await api("/api/command", { action: "tasks.properties", databaseId, fields });
        await reloadRecords();
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
        await reloadRecords();
      }
    };
    await work().finally(() => {
      setPropsBusy(false);
    });
  };
  const propertyChoices = records?.properties || [];
  // The properties shown per database, in their order.
  const shownFields = useMemo(() => {
    const out = new Map<string, TaskPropertyField[]>();
    for (const d of records?.properties || []) out.set(d.databaseId, d.fields.filter((f) => d.shown.includes(f.id)));
    return out;
  }, [records?.properties]);
  const recordProperties = (record: TaskRecord, card = false) =>
    record.properties && shownFields.get(record.pageId)?.length ? (
      <TaskPropertyChips fields={shownFields.get(record.pageId)!} values={record.properties} onOpen={(pageId, rowId) => onOpen(pageId, rowId)} card={card} />
    ) : null;
  // The tasks from documents are filtered here, records by the server.
  const day = today();
  const shown = (task: Task) => docTaskShown(task, filters, day);
  // "In Seite verschieben …" (#969): the task or record went elsewhere;
  // "Rückgängig" puts it back exactly (task.move.undo).
  const moved = (title: string, result: TaskMoveResult) => {
    setMoving(null);
    const name = result.target.title || t("Ohne Titel", "Untitled");
    showUndo(t(`„${title}“ nach „${name}“ verschoben`, `“${title}” moved to “${name}”`), async () => {
      try {
        await api("/api/command", { action: "task.move.undo", ...result.undo });
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
      await reloadBoth().catch(reportError);
    });
    reloadBoth().catch(reportError);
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
  const repeatTask = (task: Task) =>
    setRepeating({ key: taskKey(task), kind: "task", title: task.text || t("Ohne Text", "No text"), rule: parseTaskRepeat(task.repeat), due: task.due, save: (rule) => actions.setTaskRepeat(task, rule) });
  const repeatRecord = (record: TaskRecord) =>
    setRepeating({ key: recordKey(record), kind: "record", title: record.title || t("Ohne Titel", "Untitled"), rule: parseTaskRepeat(record.repeat), due: record.due, save: (rule) => actions.setRecordRepeat(record, rule) });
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
      onError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  const deleteView = async (v: RecordView) => {
    try {
      await api("/api/command", { action: "recordView.delete", viewId: v.id });
      setView((current) => (current === v.id ? "" : current));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
    await loadRecords();
  };
  // The record tools change the records' choice: the saved view no longer applies.
  const chooseDatabase = (id: string) => {
    setView("");
    setDatabase(id);
  };
  const chooseQuery = (value: string) => {
    setView("");
    setQuery(value);
  };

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
  const found = search.searching ? entries.filter((entry) => matchesSearch(search.search, searchTexts(entry))) : entries;
  const otherShown = others
    .map((w) => ({ ...w, tasks: w.tasks.filter((task) => shown(task) && (!search.searching || matchesSearch(search.search, [task.text, task.title]))) }))
    .filter((w) => w.tasks.length);
  const loading = !tasks || (wantRecords && !records);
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
    };
  }
  // The batch (#971): one command, one "Rückgängig".
  const batchItem = (entry: Entry, due?: string | null) =>
    entry.kind === "task"
      ? { kind: "task" as const, pageId: entry.task.pageId, rowId: entry.task.rowId, index: entry.task.index, text: entry.task.text, ...(due !== undefined && { due }) }
      : { kind: "record" as const, pageId: entry.record.pageId, rowId: entry.record.rowId, ...(due !== undefined && { due }) };
  const runBatch = async (op: BatchOp, items: { entry: Entry; due?: string | null }[], targetTitle = "") => {
    if (!items.length || batchBusy) return false;
    setBatchBusy(true);
    const work = async () => {
      try {
        const r = await api<{ done: number; skipped: number; undo: unknown[] }>("/api/command", {
          action: "tasks.batch",
          items: items.map((x) => batchItem(x.entry, x.due)),
          op: op.kind === "done" ? { kind: "done", today: today() } : op.kind === "due" ? { ...op, zone: deviceZone() } : op,
        });
        clearSelection();
        setBatchMove(false);
        await reloadBoth().catch(reportError);
        const n = r.done;
        const what =
          op.kind === "due"
            ? t(`Fälligkeit von ${n} Aufgaben geändert`, `Due date of ${n} tasks changed`)
            : op.kind === "done"
              ? t(`${n} Aufgaben erledigt`, `${n} tasks completed`)
              : op.kind === "delete"
                ? t(`${n} Aufgaben gelöscht`, `${n} tasks deleted`)
                : t(`${n} Aufgaben nach „${targetTitle}“ verschoben`, `${n} tasks moved to “${targetTitle}”`);
        const skipped = r.skipped ? t(` – ${r.skipped} übersprungen`, ` – ${r.skipped} skipped`) : "";
        if (!n) onError(t(`Nichts geändert – ${r.skipped} übersprungen`, `Nothing changed – ${r.skipped} skipped`));
        // #1026: "Erledigt" of a selection is one tick-off for ⌘Z / Ctrl+Z.
        else if (op.kind === "done") undo.remember("", items.map((x) => x.entry.key), r.undo, what + skipped);
        else
          showUndo(what + skipped, async () => {
            try {
              await api("/api/command", { action: "tasks.batch.undo", undo: r.undo });
            } catch (e) {
              onError(e instanceof Error ? e.message : String(e));
            }
            await reloadBoth().catch(reportError);
          });
        return n > 0;
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
        return false;
      }
    };
    return await work().finally(() => {
      setBatchBusy(false);
    });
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
      onError(e instanceof Error ? e.message : String(e));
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
    // After the dialog closed: the rows that leave fold away, then the list reloads.
    const finishAssignment = async () => {
      clearSelection();
      await Promise.all(leaving.map((key) => actions.foldAway(key).catch(reportError)));
      await reloadBoth().catch(reportError);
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
          onError(e instanceof Error ? e.message : String(e));
        }
        await reloadBoth().catch(reportError);
      });
    };
    finishAssignment().catch(reportError);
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
    setAssigning({ key: null, title: t(`${targets.length} Aufgaben`, `${targets.length} tasks`), targets });
  };
  // The same day for all of them, each with its own time of day.
  const onDay = (entry: Entry, date: string) => {
    const m = mover(entry);
    return valueOnDay(date, { due: m.due, dueAt: m.dueAt ?? null, canTime: !!m.canTime }, deviceZone());
  };
  const batchDay = (date: string) => runBatch({ kind: "due" }, picked().map((entry) => ({ entry, due: onDay(entry, date) }))).catch(reportError);
  const batchAll = (op: BatchOp, targetTitle = "") => runBatch(op, picked().map((entry) => ({ entry })), targetTitle).catch(reportError);
  const filtered = source !== MY_TASKS_DEFAULTS.source || person !== MY_TASKS_DEFAULTS.person || range !== MY_TASKS_DEFAULTS.range || !!database || !!query;

  // The workspace a task or record is from, in "Alle Arbeitsbereiche".
  // `where`: after a task's text, in a record's main part or in a card's meta.
  const workspaceLabel = (id: string | undefined, where: keyof typeof WORKSPACE_IN = "text"): ReactNode => {
    if (!everywhere || !id) return null;
    const known = workspaces.find((w) => w.id === id);
    const name = allWorkspaces.find((w) => w.id === id)?.name ?? known?.name ?? "";
    return (
      <span className={`${WORKSPACE_IN[where]} ${WORKSPACE_LETTER}`} title={t(`Arbeitsbereich: ${name}`, `Workspace: ${name}`)}>
        <span aria-hidden="true" className="inline-flex flex-none">
          <WorkspaceIcon name={name || "?"} icon={known?.icon} small />
        </span>
        <span>{name}</span>
      </span>
    );
  };
  // Moving an entry: the board's cards and the list's rows alike (#864).
  const mover = (entry: Entry): Mover => {
    const settlingNow = settling.has(entry.key);
    if (entry.kind === "task") {
      const task = entry.task;
      return {
        key: entry.key,
        due: task.due,
        // A task in a document has a day only (#1031).
        dueAt: null,
        canTime: false,
        checked: task.checked || settlingNow,
        busy: busy === entry.key,
        movable: task.editable !== false,
        onMove: (due) => actions.change(task, { due }).catch(reportError),
      };
    }
    const record = entry.record;
    return {
      key: entry.key,
      due: record.due,
      // Its time of day, and whether its date property takes one (older
      // servers do not say: then only where it has one) (#1031).
      dueAt: record.dueAt ?? null,
      canTime: record.dueTimes ?? !!record.dueAt,
      checked: record.done || settlingNow,
      busy: busy === entry.key,
      // Only with a due date property to write and a version to write it with.
      movable: !!record.dueField && record.version !== undefined && record.editable !== false && record.dueEditable !== false,
      onMove: (due) => actions.moveRecord(record, due).catch(reportError),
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
      status: parts.status ? { kind: "task", current, onChoose: (status) => actions.change(task, { status }).catch(reportError) } : undefined,
      move: parts.move && m ? m : undefined,
      onOpen: () => onOpen(task.pageId, task.rowId),
      // In the list only: the board's cards have no field for it.
      rename: layout === "list" && titleEditable({ kind: "task", editable: task.editable }) ? () => setEditing(key) : undefined,
      relocate: task.editable !== false ? () => moveTask(task) : undefined,
      select: m && !compact ? () => startSelecting(key) : undefined,
      remind: remindOf(bellOfTask(task)),
      repeat: repeatEditable({ kind: "task", editable: task.editable }) && !task.checked ? () => repeatTask(task) : undefined,
      assign: assignEditable({ kind: "task", editable: task.editable }) ? () => assignTask(task) : undefined,
      remove: parts.remove ? { kind: "task", run: () => actions.removeTask(task).catch(reportError) } : undefined,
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
              onChoose: (name) => actions.setRecordStatus(record, statuses.field, options.find((o) => o.name === name) ?? { name, color: null }).catch(reportError),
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
      remove: parts.remove ? { kind: "record", run: () => actions.trashRecord(record).catch(reportError) } : undefined,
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
      className:
        [dragging === m.key && ROW_DRAGGING, flash === m.key && ROW_FLASH, selected.has(m.key) && ROW_SELECTED, draggable && ROW_DRAGGABLE].filter(Boolean).join(" ") ||
        undefined,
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
  // The widget (#1029): "⋯" opens the row's menu – the date, the destination,
  // the reminder, deleting – instead of the handle and the button.
  const rowTools = (m: Mover, title: string, menuTarget: () => TaskMenuTarget) => (
    <RowTools
      m={m}
      title={title}
      phone={phone}
      expanded={move.openKey === m.key}
      onMoveMenu={(button) => move.open(m, button)}
      actions={compact ? { open: taskMenu.openKey === m.key, onOpen: (button, keyboard) => taskMenu.openAt(menuTarget(), button, keyboard) } : undefined}
    />
  );
  // "Titel bearbeiten" (#962) of a row: in place of its title.
  const editTitle = (key: string, save: (title: string) => Promise<void>) => ({
    editing: editing === key,
    start: () => setEditing(key),
    save: (title: string) => {
      setEditing(null);
      save(title).catch(reportError);
    },
    cancel: () => setEditing(null),
  });
  // `m`: in the list's due groups (not in "Aus anderen Arbeitsbereichen").
  const taskItem = (task: Task, m?: Mover) => {
    const key = taskKey(task);
    const menu = taskMenu.row(taskMenuTarget(task, m));
    // The date chip's menu (#1118): where the person may change the task –
    // in "Aus anderen Arbeitsbereichen" (no `m`) too.
    const dueMenu: MoveItem | null =
      task.editable === false
        ? null
        : (m ?? { key, due: task.due, dueAt: null, canTime: false, onMove: (due) => actions.change(task, { due }).catch(reportError) });
    return (
      <TaskRow
        key={`${key}:${task.text}`}
        task={task}
        taskKey={key}
        checked={task.checked || settling.has(key)}
        busy={busy === key}
        settling={settling.has(key)}
        fresh={fresh.has(key)}
        onChange={(patch) => actions.change(task, patch).catch(reportError)}
        onOpen={() => onOpen(task.pageId, task.rowId)}
        onSource={task.editable !== false ? () => moveTask(task) : undefined}
        workspace={workspaceLabel(task.workspaceId)}
        row={m && rowDrag(m)}
        menu={m ? withSelect(key, menu) : menu}
        menuOpen={taskMenu.openKey === key}
        editTitle={titleEditable({ kind: "task", editable: task.editable }) ? editTitle(key, (text) => actions.renameTask(task, text)) : undefined}
        bell={m && !compact && <TaskBell target={bellOfTask(task)} onError={onError} />}
        onDue={dueMenu ? (button) => move.open(dueMenu, button, true) : undefined}
        dueOpen={move.openKey === key}
        compact={compact}
      >
        {m && rowTools(m, task.text || t("Ohne Text", "No text"), () => taskMenuTarget(task, m))}
      </TaskRow>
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
        onToggle={(checked) => actions.tick(entry.record, checked).catch(reportError)}
        onOpen={() => onOpen(entry.record.pageId, entry.record.rowId)}
        workspace={workspaceLabel(entry.record.workspaceId, "record")}
        properties={compact ? null : recordProperties(entry.record)}
        row={rowDrag(mover(entry))}
        menu={menuOf(entry)}
        menuOpen={taskMenu.openKey === entry.key}
        onSource={entry.record.editable === true ? () => moveRecordTo(entry.record) : undefined}
        bell={compact ? null : <TaskBell target={bellOfRecord(entry.record)} onError={onError} />}
        // #1118: its date chip opens "Verschieben nach …" with "Datum entfernen".
        onDue={mover(entry).movable ? (button) => move.open(mover(entry), button, true) : undefined}
        dueOpen={move.openKey === entry.key}
        compact={compact}
        onAssign={assignChip(entry.record)}
        assignOpen={assigning?.key === entry.key}
        editTitle={
          entry.record.version !== undefined && titleEditable({ kind: "record", ...entry.record })
            ? editTitle(entry.key, (title) => actions.renameRecord(entry.record, title))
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
      onMove: (due) => runBatch({ kind: "due", due }, picked().filter((e) => !e.checked).map((e) => ({ entry: e }))).catch(reportError),
      // "Verschieben nach …" (#1031): each selected task with the value the
      // choice gives it – its own day and time rule.
      onMoveEach: (valueOf) =>
        runBatch(
          { kind: "due" },
          picked()
            .filter((e) => !e.checked)
            .map((e) => {
              const m = mover(e);
              return { entry: e, due: valueOf({ due: m.due, dueAt: m.dueAt ?? null, canTime: !!m.canTime }) };
            }),
        ).catch(reportError),
    };
  };
  const cardOf = (entry: Entry): BoardCard => {
    if (entry.kind === "task") {
      const task = entry.task;
      return {
        ...mover(entry),
        flash: flash === entry.key,
        title: task.text,
        source: { title: task.title, icon: taskSourceIcon(task), ...(!!task.rowId && !!task.record && { record: task.record }) },
        workspace: workspaceLabel(task.workspaceId, "card"),
        people: [],
        menu: menuOf(entry),
        menuOpen: taskMenu.openKey === entry.key,
        onOpen: () => onOpen(task.pageId, task.rowId),
        onToggle: (checked) => actions.change(task, { checked }).catch(reportError),
      };
    }
    const record = entry.record;
    return {
      ...mover(entry),
      flash: flash === entry.key,
      title: record.title || t("Ohne Titel", "Untitled"),
      source: { title: record.database, icon: shownPageIcon(record.icon, "database") },
      workspace: workspaceLabel(record.workspaceId, "card"),
      people: record.people,
      onAssign: assignChip(record),
      assignOpen: assigning?.key === entry.key,
      properties: recordProperties(record, true),
      menu: menuOf(entry),
      menuOpen: taskMenu.openKey === entry.key,
      onOpen: () => onOpen(record.pageId, record.rowId),
      onToggle: (checked) => actions.tick(record, checked).catch(reportError),
    };
  };

  // The dragged row (#864).
  const draggedMover = (key: string | null) => {
    const entry = key ? entries.find((e) => e.key === key) : undefined;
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
      const items = picked()
        .filter((e) => !e.checked)
        .map((e) => ({ entry: e, due: dropDue(name, e.due, day) }))
        .filter((x): x is { entry: Entry; due: string | null } => x.due !== undefined)
        .map((x) => ({ entry: x.entry, due: x.due && onDay(x.entry, x.due) }));
      runBatch({ kind: "due" }, items).catch(reportError);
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
    const m = draggedMover(dragging);
    if (!m) return groups;
    const order = ["Überfällig", ...DROP_TARGETS, "Erledigt"];
    const drops = DROP_TARGETS.filter((name) => !groups.some(([g]) => g === name) && takesDrop(name, m.due, day)).map((name): [string, Entry[]] => [name, []]);
    return [...groups, ...drops].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  };

  // A similar task chosen below "Aufgabe hinzufügen …" (#865): shown in the
  // list or on the board – the search no longer hides it – and highlighted.
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelFlash = useCallback(() => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);
  useSubscription(() => cancelFlash, [cancelFlash]);
  const showEntry = (key: string, keepView = false) => {
    if (search.searching && !keepView) search.clear();
    setFlash(key);
    cancelFlash();
    flashTimer.current = setTimeout(() => setFlash(null), 2000);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`)
        ?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" }),
    );
  };

  // Why the list is empty, in the words of the filters that made it so.
  // The empty list (#1354): what is empty, and the next step – write a
  // task, or reset the filters that hide them.
  const resetFilters = () => {
    if (everywhere) setScope("here");
    setFilters(MY_TASKS_DEFAULTS);
    chooseDatabase("");
    chooseQuery("");
    if (unassigned) chooseUnassigned(false).catch(reportError);
  };
  // The task just added: shown and highlighted once the list has it. When a
  // filter, the search or the widget's few rows leave it out, a line says
  // where it went, with "Anzeigen" – which resets them, or opens its page
  // when it is not in this list at all (given to someone else).
  const addedKey = (() => {
    if (!justAdded) return null;
    if (justAdded.rowId) return `record:${justAdded.pageId}:${justAdded.rowId}`;
    const task = addedTask(justAdded.before, tasks || [], justAdded.pageId);
    return task && taskKey(task);
  })();
  const addedAt = addedKey === null ? -1 : (compact ? groupByDue(found).flatMap(([, group]) => group).slice(0, widget?.max) : found).findIndex((entry) => entry.key === addedKey);
  const showAdded = useEffectEvent((key: string) => {
    setJustAdded(null);
    showEntry(key, true);
  });
  // The records come in a request of their own: told only after a moment.
  const missAdded = useEffectEvent((item: JustAdded) => {
    setJustAdded(null);
    const open = () => onOpen(item.pageId, item.rowId);
    if (item.asked) return open();
    const name = item.text.length > 60 ? `${item.text.slice(0, 59)}…` : item.text;
    showToast({
      text: t(`„${name}“ ist in „${item.where}“ – hier gerade nicht zu sehen.`, `“${name}” is in “${item.where}” – not shown here at the moment.`),
      duration: 8000,
      action: {
        label: t("Anzeigen", "Show"),
        run: () => {
          if (compact) return open();
          if (activeTaskFilters({ everywhere, source, person, range, done, unassigned, database, query, records: wantRecords }).length) resetFilters();
          search.reset();
          setJustAdded({ ...item, asked: true });
        },
      },
    });
  });
  useSubscription(() => {
    if (!justAdded) return () => {};
    if (addedKey && addedAt >= 0) {
      showAdded(addedKey);
      return () => {};
    }
    const timer = setTimeout(() => missAdded(justAdded), 1500);
    return () => clearTimeout(timer);
  }, [justAdded, addedKey, addedAt]);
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
    return <EmptyState icon={<CheckSquare />} title={t("Keine offenen Aufgaben.", "No open tasks.")} />;
  };

  const target = personal.target;
  const linkName = targetLinkName(t, target, pageName);
  const pageLinkClass = `text-button [justify-self:start] m-0 text-sm-plus ${phone ? " min-h-11" : ""}`;
  const into = intoTarget(target);
  const pageLink = into ? (
    <button type="button" className={pageLinkClass} onClick={() => onOpen(into.id, null)}>
      {t(`„${linkName}“ öffnen`, `Open “${linkName}”`)}
    </button>
  ) : (
    personal.pageId && (
      <button type="button" className={pageLinkClass} onClick={() => onOpen(personal.pageId!, null)}>
        {t(`Seite „${pageName}“ öffnen`, `Open the page “${pageName}”`)}
      </button>
    )
  );
  // "Aufgabe hinzufügen …" with its chips and destination – on the page and in the widget (#1029).
  const add = (
    <MyTasksAdd workspaceId={workspaceId} personal={personal} entries={entries} compact={compact} uid={uid} onTarget={onTarget} onShow={showEntry} onAdded={added} onError={onError} />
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
      <div className="my-tasks my-tasks-compact min-w-0" ref={list}>
        {widget.heading(<MyTasksWidgetFilter phone={phone} pageName={pageName} filters={filters} onFilters={(patch) => setFilters(patch)} uid={uid} />, loading ? null : open)}
        {add}
        {loading ? (
          widget.placeholder
        ) : !rows.length ? (
          <p className="my-tasks-compact-empty mt-0.5 mx-0 mb-2 text-md text-muted-foreground">{emptyText}</p>
        ) : (
          <section className="my-tasks-group" aria-label={t("Aufgaben", "Tasks")}>
            <ul className="list-none m-0 p-0">{rows.slice(0, widget.max).map(item)}</ul>
          </section>
        )}
        {!loading && rows.length > widget.max && (
          <p className="my-tasks-compact-more mt-1.5 mx-0 mb-0 text-sm text-muted-foreground">{t(`${rows.length - widget.max} weitere`, `${rows.length - widget.max} more`)}</p>
        )}
        {overlays}
      </div>
    );
  }
  return (
    <div className={`utility-content my-tasks ${layout === "board" ? " max-w-[90rem]" : ""}${dragging ? " pb-[calc(5rem+100vh)]" : ""}`} ref={list}>
      <PullToRefresh
        onRefresh={async () => {
          window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
          await Promise.all([reloadTasks(), reloadRecords()]);
        }}
      />
      <div className="utility-title mb-5">
        <h1 className="m-0 text-[1.75rem] leading-[1.2] phone-sheet:text-[1.5rem]">{t("Meine Aufgaben", "My tasks")}</h1>
      </div>
      {add}
      <MyTasksFilterRow
        phone={phone}
        everywhere={everywhere}
        workspaceCount={workspaces.length}
        pageName={pageName}
        filters={filters}
        onFilters={(patch) => setFilters(patch)}
        onScope={setScope}
        unassigned={unassigned}
        unassignedBusy={unassignedBusy}
        onUnassigned={(on) => chooseUnassigned(on).catch(reportError)}
        wantRecords={wantRecords}
        databases={records?.databases ?? []}
        database={database}
        query={query}
        onDatabase={chooseDatabase}
        onQuery={chooseQuery}
        recordTools={
          wantRecords &&
          records &&
          !everywhere && <RecordTools databases={records.databases} database={database} query={query} onDatabase={chooseDatabase} onQuery={chooseQuery} onSave={saveView} />
        }
        pageLink={pageLink}
        properties={wantRecords && propertyChoices.length > 0 ? { choices: propertyChoices, busy: propsBusy, onChange: (id, fields) => chooseProperties(id, fields).catch(reportError) } : null}
        search={search.field}
        layout={layout}
        onLayout={choices.setLayout}
      />
      {everywhere && (
        <div
          className="my-tasks-workspaces flex flex-wrap gap-1.5 mt-2.5 mx-0 mb-0.5 phone-sheet:flex-nowrap phone-sheet:mx-[-1.3125rem] phone-sheet:pt-0 phone-sheet:px-[1.3125rem] phone-sheet:pb-0.5 phone-sheet:overflow-x-auto phone-sheet:[scrollbar-width:none]"
          role="group"
          aria-label={t("Arbeitsbereiche filtern", "Filter workspaces")}
        >
          <button type="button" className={`toolbar-chip ${WORKSPACE_CHIP} pl-2.5 ${chosenShown.length ? "" : " active"}`} aria-pressed={!chosenShown.length} onClick={() => choices.toggleWorkspace(null)}>
            {t("Alle", "All")}
          </button>
          {(allWorkspaces.length ? allWorkspaces : workspaces).map((w) => {
            const on = chosenShown.includes(w.id);
            return (
              <button key={w.id} type="button" className={`toolbar-chip ${WORKSPACE_CHIP} pl-1 ${WORKSPACE_LETTER}${on ? " active" : ""}`} aria-pressed={on} onClick={() => choices.toggleWorkspace(w.id)}>
                <WorkspaceIcon name={w.name || "?"} icon={workspaces.find((x) => x.id === w.id)?.icon} small />
                <span className="toolbar-chip-text">{w.name}</span>
              </button>
            );
          })}
        </div>
      )}
      {wantRecords && records && !everywhere && records.views.length > 0 && (
        <div className="my-tasks-records mt-2.5 mx-0 mb-0.5 pt-2.5 border-t border-t-border [--tw-border-style:dashed]">
          <RecordViews views={records.views} active={view} onPick={pickView} onDelete={(v) => deleteView(v).catch(reportError)} />
        </div>
      )}
      {!everywhere && <MyReminders workspaceId={workspaceId} onOpen={onOpen} onError={onError} />}
      {batchMove && (
        <MyTaskMoveDialog
          source={null}
          title={t(`${selected.size} Aufgaben`, `${selected.size} tasks`)}
          where=""
          workspaceId={workspaceId}
          onClose={() => setBatchMove(false)}
          onDone={() => setBatchMove(false)}
          onChoose={(targetId, label, journal) => {
            const name = label || t("Ohne Titel", "Untitled");
            return runBatch({ kind: "move", targetId, ...(journal && journalDay()) }, picked().map((entry) => ({ entry })), name);
          }}
        />
      )}
      {loading ? (
        <ListSkeleton rows={4} label={t("Aufgaben werden geladen …", "Loading tasks …")} />
      ) : search.searching && !found.length ? (
        // Nothing found (#865) – unless only the other workspaces have some.
        !otherShown.length && (
          <EmptyState
            className="my-tasks-search-empty"
            icon={<MagnifyingGlass />}
            title={t(`Keine Aufgaben zu „${search.search.trim()}“`, `No tasks for “${search.search.trim()}”`)}
            action={<Button onClick={() => search.reset(true)}>{t("Suche zurücksetzen", "Reset search")}</Button>}
          />
        )
      ) : !entries.length ? (
        empty()
      ) : layout === "board" ? (
        <MyTasksBoard cards={found.map(card)} touch={phone} />
      ) : (
        listGroups().map(([name, group]) => {
          const target = DROP_TARGETS.some((column) => column === name);
          // #961: folded – unless a row in it is shown on request or edited.
          const foldable = isFoldableGroup(name) && group.length > 0;
          const isFolded = foldable && shownFolds.includes(name) && !group.some((entry) => entry.key === flash || entry.key === editing);
          const listId = `my-tasks-group-${FOLDABLE_GROUPS.findIndex((groupName) => groupName === name)}`;
          return (
            <section
              key={name}
              data-group={name}
              className={`${GROUP} ${name === "Überfällig" ? "overdue" : ""} ${over === name ? "over bg-blue-light outline-2 outline-dashed outline-primary outline-offset-4" : ""} ${dragging && !target ? "closed opacity-55" : ""} ${group.length ? "" : "drop-only pb-0.5"} ${isFolded ? "folded" : ""}`}
              onDragOver={
                target && !phone
                  ? (e) => {
                      const m = draggedMover(dragged.current);
                      // Its own group: nothing to reorder (the order is by date).
                      if (!m || !takesDrop(name, m.due, day)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (over !== name) setOver(name);
                    }
                  : undefined
              }
              onDragLeave={(e) => {
                if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver((o) => (o === name ? null : o));
              }}
              onDrop={target && !phone ? dropOn(name) : undefined}
            >
              <h2 className={`${GROUP_HEADING} mt-4.5 mx-0 mb-1.5 ${name === "Überfällig" ? "text-danger" : "text-muted-foreground"}`}>
                {foldable ? (
                  <button
                    type="button"
                    className="my-tasks-group-toggle inline-flex items-baseline gap-2 my-0 mr-0 ml-[-0.375rem] py-0.5 px-1.5 [border:0] rounded-control [background:none] text-inherit font-inherit tracking-[inherit] [text-transform:inherit] cursor-pointer hover-hover:hover-any:[background:var(--hover)] tasks-touch:min-h-10 tasks-touch:items-center"
                    aria-expanded={!isFolded}
                    aria-controls={listId}
                    title={isFolded ? t("Aufklappen", "Expand") : t("Zuklappen", "Collapse")}
                    onClick={() =>
                      search.searching
                        ? setSearchFolded((list) => withGroupFolded(list, name, !isFolded))
                        : foldGroup(name, !isFolded, (body) => api("/api/command", body), (e) => onError(e instanceof Error ? e.message : String(e))).catch(reportError)
                    }
                  >
                    <CaretRight
                      className="shrink-0 self-center [transform:rotate(90deg)] [transition:transform_var(--motion-base)_var(--ease-out)] motion-reduce:[transition:none] [[aria-expanded=false]>&]:[transform:none]"
                      size={12}
                      weight="bold"
                      aria-hidden="true"
                    />
                    {dueGroupName(name, t)} <small>{group.length}</small>
                  </button>
                ) : (
                  <>
                    {dueGroupName(name, t)} {group.length > 0 && <small>{group.length}</small>}
                  </>
                )}
              </h2>
              {group.length ? (
                <ul id={foldable ? listId : undefined} hidden={isFolded || undefined} className={GROUP_LIST}>
                  {group.map(item)}
                </ul>
              ) : (
                <p
                  className={`m-0 py-2 px-2.5 border border-dashed rounded-[0.5rem] text-muted-foreground text-sm-plus ${over === name ? "border-transparent" : "border-border"}`}
                >
                  {t("Hierher ziehen", "Drop here")}
                </p>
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
        <section className="my-tasks-others mt-9 pt-4.5 border-t border-t-border" aria-labelledby="my-tasks-others">
          <h2 id="my-tasks-others" className="m-0 text-lg font-demibold text-foreground">
            {t("Aus anderen Arbeitsbereichen", "From other workspaces")}
          </h2>
          {otherShown.map((w) => (
            <section key={w.workspaceId} className={GROUP} aria-label={w.name}>
              <h3 className={`${GROUP_HEADING} mt-4.5 mx-0 mb-1.5 text-muted-foreground`}>
                {w.name} <small>{w.tasks.length}</small>
              </h3>
              <ul className={GROUP_LIST}>{w.tasks.map((task) => taskItem(task))}</ul>
            </section>
          ))}
        </section>
      )}
      {/* Last, so that it stays at the bottom edge while the list scrolls (#1772). */}
      {selected.size > 0 && <MyTasksBulk count={selected.size} busy={batchBusy} day={day} onBatch={(op) => batchAll(op)} onDay={batchDay} onAssign={assignPicked} onMove={() => setBatchMove(true)} onClear={clearSelection} />}
    </div>
  );
}
