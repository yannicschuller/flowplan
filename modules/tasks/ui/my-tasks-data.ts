"use client";
// What My tasks lists and how it loads: the tasks from documents
// (/api/tasks), the records from databases (/api/records), or both of every
// chosen workspace at once in "Alle Arbeitsbereiche" (#564, /api/tasks/all).
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorText } from "@/modules/platform/error-message";
import { useCallback, useRef, useState } from "react";
import { api, reportError } from "@/modules/ui/ui/ui";
import type { TaskStatus } from "@/modules/document-model/task-status";
import { localToday } from "@/modules/document-model/task-due";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { myTasksUrl, recordsFilter, type MyTasksFilters } from "@/modules/tasks/my-tasks-filter";
import { prefetchedOr } from "@/modules/ui/tab-prefetch";
import type { TaskTarget } from "@/modules/tasks/my-task-target";
import type { TaskPropertiesOfDatabase } from "@/modules/tasks/my-task-properties";
import type { RecordStatuses } from "@/modules/tasks/cross-records";
import type { BoardCard } from "./my-tasks-board";
import type { RecordsResult, TaskRecord } from "./my-records";

export type Task = {
  pageId: string;
  rowId: string | null;
  index: number;
  text: string;
  checked: boolean;
  // In progress, deferred, cancelled (#201); older servers send none.
  status?: TaskStatus;
  due: string | null;
  // A recurring task's rule (#810, modules/document-model/task-repeat.ts).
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
export const taskSourceIcon = (task: Task) => (task.rowId ? shownPageIcon(task.icon, "database") : task.icon);
export type Others = { workspaceId: string; name: string; tasks: Task[] }[];
export type Personal = { pageId: string | null; pageTitle?: string; pageIcon?: string; canAdd: boolean; target?: TaskTarget };
// The own page as it is called now (#1771); before it exists "Aufgaben".
export const personalPageName = (t: (de: string, en: string) => string, personal: Personal) =>
  personal.pageId ? personal.pageTitle || t("Ohne Titel", "Untitled") : t("Aufgaben", "Tasks");
// One line of the list: a task in a document or a record of a database.
// `time` (#1028): when on its day it starts, in minutes (records only).
export type Entry =
  | { kind: "task"; key: string; due: string | null; time: null; checked: boolean; task: Task }
  | { kind: "record"; key: string; due: string | null; time: number | null; checked: boolean; record: TaskRecord };
// What moving an entry needs – a card of the board and a row of the list (#864).
export type Mover = Pick<BoardCard, "key" | "due" | "dueAt" | "canTime" | "checked" | "busy" | "movable" | "onMove">;
export type WorkspaceChoice = { id: string; name: string; icon?: string | null };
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

export const taskKey = (task: Task) => `${task.pageId}:${task.rowId}:${task.index}`;
export const recordKey = (r: TaskRecord) => `record:${r.pageId}:${r.rowId}`;
export const sameTask = (a: Task, b: Task) => a.pageId === b.pageId && a.rowId === b.rowId && a.index === b.index;
export const sameRecord = (a: TaskRecord, b: TaskRecord) => a.pageId === b.pageId && a.rowId === b.rowId;
// The device's today, for "morgen", "Freitag" … in a new task and the date ranges.
export const today = () => localToday();
// This device's zone: "in 2 Stunden" (#1266) counts from now there, as task.add reads it.
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
// What the search (#865) and the similar tasks look at: the title, then the
// name of the page or database.
export const searchTexts = (entry: Entry) =>
  entry.kind === "task" ? [entry.task.text, entry.task.title, entry.task.record?.title ?? ""] : [entry.record.title, entry.record.database, entry.record.key];

export function useMyTasksData({
  ready,
  workspaceId,
  everywhere,
  filters,
  wantRecords,
  recordFilter,
  query,
  chosenKey,
  compact = false,
  onError,
  onSeen,
}: {
  ready: boolean;
  workspaceId: string;
  everywhere: boolean;
  filters: MyTasksFilters;
  wantRecords: boolean;
  // The records' filter of one workspace, without the day (#314).
  recordFilter: object;
  query: string;
  chosenKey: string;
  // The start page's widget (#1029): it does not count as opening My tasks.
  compact?: boolean;
  onError: (message: string) => void;
  onSeen?: () => void;
}) {
  const { person, range, done } = filters;
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [others, setOthers] = useState<Others>([]);
  const [personal, setPersonal] = useState<Personal>({ pageId: null, canAdd: false });
  // "Auch Aufgaben ohne Person aus meinen Seiten" (#511), as the server keeps it.
  const [unassigned, setUnassigned] = useState(false);
  const [records, setRecords] = useState<RecordsResult | null>(null);
  // All the person's workspaces as the server knows them (names), with the
  // bootstrap's icons.
  const [allWorkspaces, setAllWorkspaces] = useState<{ id: string; name: string }[]>([]);
  const [allLimits, setAllLimits] = useState({ tasks: false, workspaces: false });
  // "Neu" stays on the tasks that were new when the list opened, while it is open.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef(false);
  // An answer for the other choice of workspaces, arriving late, is dropped.
  const everywhereNowRef = useLiveRef(everywhere);
  const received = useCallback((shown: Task[], personalNow: Personal | undefined, unassignedNow: boolean | undefined) => {
      if (personalNow) setPersonal(personalNow);
      setUnassigned(unassignedNow === true);
      const now = shown.filter((task) => task.fresh).map(taskKey);
      if (now.length) setFresh((current) => new Set([...current, ...now]));
      // Opened: what was new counts as seen from now on (once per opening) –
      // not by the start page's widget, which shows "Neu" as well (#1029).
      if (!seen.current && !compact) {
        seen.current = true;
        api("/api/command", { action: "tasks.seen" })
          .then(() => onSeen?.())
          .catch((e) => console.warn("tasks.seen failed", errorText(e)));
      }
    }, [onSeen, compact]);
  const tasksAsked = useRef(false);
  const recordsAsked = useRef(false);
  const loadTasks = useCallback(async (signal?: AbortSignal) => {
    if (!ready) return;
    try {
      // The first list may have been asked for ahead (the sidebar's tab
      // hovered, modules/ui/tab-prefetch.ts); every later one asks the server.
      const url = myTasksUrl(workspaceId, done);
      const ask = () => api<{ tasks: Task[]; others?: Others; personal?: Personal; unassigned?: boolean }>(url, undefined, {}, signal);
      const first = !tasksAsked.current;
      tasksAsked.current = true;
      const result = await (first ? prefetchedOr(url, ask) : ask());
      if (signal?.aborted || everywhereNowRef.current !== false) return;
      setTasks(result.tasks);
      setOthers(result.others || []);
      received([...result.tasks, ...(result.others || []).flatMap((w) => w.tasks)], result.personal, result.unassigned);
    } catch (e) {
      if (!signal?.aborted) onError(errorText(e));
    }
  }, [ready, workspaceId, done, onError, received, everywhereNowRef]);
  // Only the answer to the latest filter is shown (typing in the search
  // sends several).
  const recordsTurn = useRef(0);
  const loadRecords = useCallback(async (signal?: AbortSignal) => {
    if (!ready || !wantRecords) return;
    const turn = ++recordsTurn.current;
    try {
      // The same address as myRecordsUrl builds (recordsFilter puts the day
      // and the zone last), so the sidebar's request asked for ahead is found.
      const filter = { ...recordFilter, today: today(), zone: deviceZone() };
      const url = `/api/records?workspace=${workspaceId}&filter=${encodeURIComponent(JSON.stringify(filter))}`;
      const ask = () => api<RecordsResult>(url, undefined, {}, signal);
      const first = !recordsAsked.current;
      recordsAsked.current = true;
      const result = await (first ? prefetchedOr(url, ask) : ask());
      if (!signal?.aborted && turn === recordsTurn.current && everywhereNowRef.current === false) setRecords(result);
    } catch (e) {
      if (!signal?.aborted && turn === recordsTurn.current) onError(errorText(e));
    }
  }, [ready, workspaceId, wantRecords, recordFilter, onError, everywhereNowRef]);
  // "Alle Arbeitsbereiche" (#564): tasks and records of every chosen
  // workspace in one request; the records' filter without the database and
  // the search (those belong to one workspace).
  const allTurn = useRef(0);
  const loadAll = useCallback(async (signal?: AbortSignal) => {
    if (!ready) return;
    const turn = ++allTurn.current;
    try {
      const { databases: _databases, query: _query, ...filter } = recordsFilter({ person, range, done }, today(), { zone: deviceZone() });
      const result = await api<AllResult>(
        `/api/tasks/all?workspace=${workspaceId}${done ? "&done=1" : ""}&records=${wantRecords ? 1 : 0}` +
          `&workspaces=${chosenKey}&filter=${encodeURIComponent(JSON.stringify(filter))}`,
        undefined, {}, signal,
      );
      if (signal?.aborted || turn !== allTurn.current || !everywhereNowRef.current) return;
      setTasks(result.tasks);
      setOthers([]);
      setRecords({ records: result.records, databases: [], limited: result.limited, views: [], properties: result.properties, statuses: result.statuses });
      setAllWorkspaces(result.workspaces);
      setAllLimits({ tasks: !!result.tasksLimited, workspaces: !!result.workspacesLimited });
      received(result.tasks, result.personal, result.unassigned);
    } catch (e) {
      if (!signal?.aborted && turn === allTurn.current) onError(errorText(e));
    }
  }, [ready, workspaceId, done, wantRecords, chosenKey, person, range, onError, received, everywhereNowRef]);
  const loadScope = useCallback((signal: AbortSignal) => (everywhere ? loadAll(signal) : loadTasks(signal)), [everywhere, loadAll, loadTasks]);
  useAbortableTask(loadScope, { onError: reportError });
  // Typing in the search waits for a pause.
  const loadFiltered = useCallback(async (signal: AbortSignal) => {
      if (!everywhere) await loadRecords(signal);
    }, [everywhere, loadRecords]);
  useAbortableTask(loadFiltered, { delay: everywhere ? undefined : query ? 250 : 0, onError: reportError });
  // Another choice of workspaces: nothing of the old list stays meanwhile.
  const clear = useCallback(() => {
    setTasks(null);
    setRecords(null);
    setOthers([]);
  }, []);
  return {
    tasks,
    setTasks,
    others,
    setOthers,
    personal,
    setPersonal,
    unassigned,
    setUnassigned,
    records,
    setRecords,
    allWorkspaces,
    allLimits,
    fresh,
    clear,
    loadRecords,
    reloadTasks: everywhere ? loadAll : loadTasks,
    reloadRecords: everywhere ? loadAll : loadRecords,
  };
}
