// Tasks written in documents: a task is given to the people of its
// attribute `assignees` (#998, lib/task-assignee.ts) and to those @mentioned
// in its line (how tasks were given before), a due date can be set on it. They are collected per document on
// every save, so "Meine Aufgaben" lists them across the workspace; ticking
// one off there changes the document itself (live for open editors).
import { TASK_TEXT_MAX } from "./task-text-max";
import { createHash } from "node:crypto";
import * as Y from "yjs";
import { hiddenRowIds } from "./row-access";
import { Node as PMNode } from "@tiptap/pm/model";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { z } from "zod";
import { all, id, one, run } from "./db";
import { htmlState } from "./document-server";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { HttpError } from "./auth";
import { pageRole, requirePage, workspaceRoles } from "./permissions";
import { ensureRowDocument, requireRow } from "./row-documents";
import { journalLocked } from "./journal-extras";
import { notificationOn } from "./notification-kinds";
import { rememberTaskTarget } from "./notification-targets";
import { asRecipient, mayHear } from "./comment-recipients";
import type { Identity, Page, Row } from "./types";
import { filterAsync } from "./each-async";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { validBlockId } from "./block-ids";
import { userUnassignedTasks } from "./unassigned-tasks-pref";
import { TASK_STATUSES, isClosedStatus, isContinuedTask, isStoredStatus, taskStatusAttrs, taskStatusOf, type TaskStatus } from "./task-status";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { firstTaskDue, parseTaskRepeat, taskRepeatValue } from "./task-repeat";
import { nextRepeatTask } from "./task-repeat-node";
import { nodeAtPath, removeTaskAt, restoreTask, taskItemPath, type RemovedTask } from "./doc-task-remove";
import { CompletionKept, dropNote, hashOf, movedReminders, readNote, remindersOf, returnReminders, writeNote, type MovedReminder } from "./completion-undo";
import { cleanTaskText, editTaskLine } from "./task-line-edit";
import { parseTaskAssignees, taskAssigneesValue, TASK_ASSIGNEES_MAX, type TaskAssignee } from "./task-assignee";
import { taskRecordContexts, type TaskRecordContext } from "./task-record-context";

// The state as doc_tasks keeps it: NULL for open and done (`checked` says which).
const storedStatus = (status: TaskStatus) => (isStoredStatus(status) ? status : null);


type JsonNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
};
export type DocTask = {
  index: number;
  text: string;
  // Done or cancelled (closed); in progress, deferred and other symbols are open.
  checked: boolean;
  // The state (lib/task-status.ts), shown in My tasks.
  status: TaskStatus;
  assignees: string[];
  due: string | null;
  // Its block id (lib/block-ids.ts), when it has one: its identity across
  // edits (#249).
  blockId: string | null;
  // The repeat rule of a recurring task (#810, lib/task-repeat.ts).
  repeat?: string | null;
  // A journal original copied on to a later day (#469, lib/task-status.ts
  // isContinuedTask): it keeps its position, but is not stored in
  // doc_tasks – not in My tasks, task counts or widgets (the copy is).
  continued?: boolean;
};
// The task's own line: its first paragraph, with mentions as @Name.
function lineOf(item: JsonNode) {
  const first = item.content?.find((c) => c.type === "paragraph");
  const parts: string[] = [];
  const assignees: string[] = [];
  for (const child of first?.content || []) {
    if (child.type === "text") parts.push(child.text || "");
    else if (child.type === "mention") {
      parts.push(`@${String(child.attrs?.label || "")}`);
      const uid = String(child.attrs?.userId || "");
      if (uid && !assignees.includes(uid)) assignees.push(uid);
    } else if (child.type === "hardBreak") parts.push(" ");
  }
  return { text: parts.join("").replace(/\s+/g, " ").trim(), assignees };
}
// The longest task text that is stored (and compared): longer lines are cut.
export { TASK_TEXT_MAX };
// A task's identity for clients that only show it shortened (the widgets of
// the mobile apps): a hash of its stored text, checked together with its
// position like the text itself.
export const taskKey = (text: string) => createHash("sha256").update(text.slice(0, TASK_TEXT_MAX)).digest("base64url").slice(0, 22);
// Is this still the task the client saw? Its key, or its text: whole, or (app
// builds before the key) as the widget showed it – cut and ending in "…".
function sameTask(line: string, change: { text?: string; key?: string }) {
  const stored = line.slice(0, TASK_TEXT_MAX);
  if (change.key !== undefined) return taskKey(stored) === change.key;
  const text = change.text ?? "";
  if (text === stored) return true;
  return text.length > 1 && text.endsWith("…") && stored.length >= text.length && stored.startsWith(text.slice(0, -1));
}
// Is this task item still the task with the line `text` (as My tasks shows
// it)? For moving a task (#969, lib/my-task-move.ts).
export const sameTaskLine = (item: PMNode, text: string) => sameTask(lineOf(item.toJSON() as JsonNode).text, { text });
export function extractTasks(json: JsonNode): DocTask[] {
  const tasks: DocTask[] = [];
  const walk = (node: JsonNode) => {
    if (node.type === "taskItem") {
      const line = lineOf(node);
      const text = line.text;
      // The people of its attribute (#998), then those mentioned in its line.
      const assignees = [...new Set([...parseTaskAssignees(node.attrs?.assignees).map((p) => p.id), ...line.assignees])];
      const due = typeof node.attrs?.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(node.attrs.due) ? node.attrs.due : null;
      const status = taskStatusOf(node.attrs);
      tasks.push({
        index: tasks.length,
        text,
        checked: isClosedStatus(status),
        status,
        assignees,
        due,
        blockId: validBlockId(node.attrs?.blockId),
        repeat: taskRepeatValue(node.attrs?.repeat),
        ...(isContinuedTask(node.attrs) ? { continued: true } : {}),
      });
    }
    for (const child of node.content || []) walk(child);
  };
  walk(json);
  return tasks;
}

// Stores the tasks of a document; people newly assigned are told.
// Returns everyone a task is given to: their mention in the task is not
// reported again as a plain mention.
export async function syncDocTasks(
  user: Identity,
  page: Page,
  rowId: string | null,
  ydoc: Y.Doc,
  notify = true,
) {
  const tasks = extractTasks(yDocToProsemirrorJSON(ydoc, "default") as JsonNode);
  const previous = await all<{ idx: number; text: string; assignee: string | null; checked: number; status: string | null; assigned_at: number | null; block_id: string | null }>(
    "SELECT idx,text,assignee,checked,status,assigned_at,block_id FROM doc_tasks WHERE page_id=? AND row_id=?",
    page.id,
    rowId || "",
  );
  // When each task was given to its person (kept while it stays, #208).
  const known = new Map(previous.map((t) => [`${t.assignee}\u0000${t.text}`, t.assigned_at === null || t.assigned_at === undefined ? null : Number(t.assigned_at)]));
  // Tasks that were there and not done: ticked off now when they are done.
  const wasOpen = new Set(previous.filter((t) => !(Number(t.checked) && !t.status)).map((t) => t.text));
  const wasDone = new Set(previous.filter((t) => Number(t.checked) && !t.status).map((t) => t.text));
  const previousOf = taskBefore(previous, tasks);
  await followDoneLog(page, rowId, previousOf, tasks, wasDone);
  if (notify) await moveRecurringReminders(page.id, rowId, previous, tasks);
  await run("DELETE FROM doc_tasks WHERE page_id=? AND row_id=?", page.id, rowId || "");
  const notified = new Set<string>();
  const logged = new Set<string>();
  const assignees = new Set(tasks.flatMap((task) => task.assignees));
  const now = Date.now();
  for (const task of tasks.slice(0, 2000)) {
    if (task.continued) continue;
    const people = task.assignees.length ? task.assignees : [null];
    const text = task.text.slice(0, TASK_TEXT_MAX);
    // Ticked off in this change (not a task moved or written already done):
    // "An diesem Tag erledigt" below a journal day (lib/journal-completed.ts).
    // Open before: by its text, or as the same task (block id, position)
    // whose last letters came with the tick in one save (#249).
    const before = previousOf(task);
    const wasOpenTask = wasOpen.has(text) || (!!before && !(Number(before.checked) && !before.status));
    if (notify && task.status === "done" && text && wasOpenTask && !wasDone.has(text) && !logged.has(text)) {
      logged.add(text);
      await run(
        "INSERT INTO task_done_log(id,page_id,row_id,text,user_id,workspace_id,at) VALUES(?,?,?,?,?,?,?)",
        id(),
        page.id,
        rowId || "",
        text,
        user.id,
        page.workspace_id,
        now,
      );
    }
    for (const assignee of people) {
      const key = `${assignee}\u0000${task.text}`;
      // New for its person when someone else gave it to them now (as the
      // notice below); "Neu" in My tasks until they open it.
      const assignedAt = known.has(key) ? known.get(key)! : notify && assignee && assignee !== user.id && !task.checked ? now : null;
      await run(
        "INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,status,assignee,due,workspace_id,updated_by,updated_at,assigned_at,block_id,repeat) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        page.id,
        rowId || "",
        task.index,
        text,
        task.checked ? 1 : 0,
        storedStatus(task.status),
        assignee,
        task.due,
        page.workspace_id,
        user.id,
        now,
        assignedAt,
        task.blockId,
        task.repeat ?? null,
      );
      if (
        notify &&
        assignee &&
        assignee !== user.id &&
        !task.checked &&
        !known.has(key) &&
        !notified.has(assignee)
      ) {
        // Only who may read the page and, in a record, the record (a
        // private record stays private): like My tasks and mentions.
        if (!(await mayHear(assignee, page, rowId))) continue;
        notified.add(assignee);
        const notificationId = id();
        await run(
          `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'mention',${NOTIFICATION_FIELD_VALUES})`,
          notificationId,
          assignee,
          `${user.name} hat dir eine Aufgabe in „${page.title || "Ohne Titel"}“ gegeben: ${task.text.slice(0, 120)}`,
          page.id,
          rowId,
          ...notificationFields({ actorId: user.id, subtype: "assignment", params: { actor: user.name, page: page.title, task: task.text.slice(0, 120) } }),
        );
        // "Done" and "Tomorrow" on the notification in the apps and the
        // desktop app (lib/notification-actions.ts), like a due task's.
        await rememberTaskTarget(notificationId, { type: "doc", pageId: page.id, rowId: rowId || null, key: taskKey(text) });
      }
    }
  }
  return assignees;
}

// A recurring task ticked off in this change (#1025, #810 – from My tasks,
// a widget or the editor): one more closed task with its text, as many
// open ones as before (the next one took its place). The reminders with
// that text as their note (lib/page-reminders.ts) move on by as many days
// as the due date did, so the next one reminds as the ticked one would
// have – the ticked one is done and would not remind any more.
async function moveRecurringReminders(pageId: string, rowId: string | null, previous: { idx: number; text: string; checked: number }[], tasks: DocTask[]) {
  type Count = { open: number; closed: number };
  const counts = (list: { text: string; closed: boolean }[]) => {
    const map = new Map<string, Count>();
    for (const t of list) {
      const c = map.get(t.text) || { open: 0, closed: 0 };
      if (t.closed) c.closed++;
      else c.open++;
      map.set(t.text, c);
    }
    return map;
  };
  // One stored row per assignee: each task once, by its position.
  const before = counts([...new Map(previous.map((t) => [Number(t.idx), t])).values()].map((t) => ({ text: t.text, closed: Number(t.checked) === 1 })));
  const current = tasks.filter((t) => !t.continued).map((t) => ({ ...t, text: t.text.slice(0, TASK_TEXT_MAX), closed: t.checked }));
  const after = counts(current);
  const day = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86_400_000;
  for (const [text, now] of after) {
    const was = before.get(text) || { open: 0, closed: 0 };
    if (!text || now.closed !== was.closed + 1 || now.open !== was.open || !now.open) continue;
    const next = current.filter((t) => t.text === text && !t.closed && t.repeat && t.due).sort((a, b) => b.due!.localeCompare(a.due!))[0];
    const ticked = next && current.filter((t) => t.text === text && t.closed && t.due && t.due < next.due!).sort((a, b) => b.due!.localeCompare(a.due!))[0];
    if (!next || !ticked) continue;
    await (await import("./page-reminders")).shiftTaskReminders(pageId, rowId, text, day(next.due!) - day(ticked.due!));
  }
}

type StoredTask = { idx: number; text: string; checked: number; status: string | null; block_id: string | null };
// The stored row of a task before this save (#249): the one with the same
// block id; without ids on either side, the one at the same position – and
// only when its text is gone from the document (else that task is still
// there and this one is another). Null when there is none.
function taskBefore(previous: StoredTask[], tasks: DocTask[]) {
  const texts = new Set(tasks.map((t) => t.text.slice(0, TASK_TEXT_MAX)));
  return (task: DocTask): StoredTask | null =>
    (task.blockId && previous.find((t) => t.block_id === task.blockId)) ||
    previous.find((t) => Number(t.idx) === task.index && !(task.blockId && t.block_id) && !texts.has(t.text)) ||
    null;
}
// A done task reworded (#249): its entries in task_done_log take the new
// text, so it stays in "An diesem Tag erledigt" (matched by text, lib/
// journal-completed.ts).
async function followDoneLog(
  page: Page,
  rowId: string | null,
  previousOf: (task: DocTask) => StoredTask | null,
  tasks: DocTask[],
  wasDone: Set<string>,
) {
  const renamed = new Map<string, string>();
  for (const task of tasks.slice(0, 2000)) {
    const text = task.text.slice(0, TASK_TEXT_MAX);
    if (task.status !== "done" || !text || wasDone.has(text)) continue;
    const old = previousOf(task);
    if (!old || !(Number(old.checked) && !old.status) || old.text === text || renamed.has(old.text)) continue;
    renamed.set(old.text, text);
  }
  for (const [from, to] of renamed)
    await run("UPDATE task_done_log SET text=? WHERE page_id=? AND row_id=? AND text=?", to, page.id, rowId || "", from);
}

// Tasks for "Meine Aufgaben": assigned to the person, unassigned ones with
// a date in pages they created (their own to-dos), and every unassigned
// task in the days of their journals – in pages they may still read.
// With "Auch Aufgaben ohne Person aus meinen Seiten" (#511, lib/
// unassigned-tasks-pref.ts) also the unassigned ones without a date in
// pages they created.
// `workspaceId` null: all workspaces the person belongs to.
type TaskRow = {
  page_id: string;
  row_id: string;
  idx: number;
  text: string;
  checked: number;
  status: string | null;
  assignee: string | null;
  due: string | null;
  updated_at: number;
  title: string;
  icon: string;
  workspace_id: string;
  journal: number;
  own: number;
  assigned_at: number | null;
  repeat: string | null;
};
// A list of ids: those of the person's workspaces among them (My tasks →
// "Alle Arbeitsbereiche", #564), still in one query.
// What the lists carry besides the tasks themselves. `records` (#1027, My
// tasks): each task in a record's document with that record's title and
// icon (lib/task-record-context.ts) – null where the person may not see
// the title; left out (undefined) without it.
// `doneSince` (ms, with includeDone): done tasks only when changed since
// then, each with `doneAt` (when it was last changed) – the app's
// "progress" widget (#1158) reads the recent days only.
export type TaskListOptions = { records?: boolean; doneSince?: number };
async function taskRows(user: Identity, workspaceId: string | readonly string[] | null, includeDone: boolean, options: TaskListOptions = {}) {
  const some = Array.isArray(workspaceId) ? (workspaceId as readonly string[]) : null;
  if (some && !some.length) return [];
  const where =
    typeof workspaceId === "string"
      ? "t.workspace_id=?"
      : `t.workspace_id IN (SELECT workspace_id FROM members WHERE user_id=?)${some ? ` AND t.workspace_id IN (${some.map(() => "?").join(",")})` : ""}`;
  const undated = await userUnassignedTasks(user.id);
  const rows = await all<TaskRow>(
    `SELECT t.page_id,t.row_id,t.idx,t.text,t.checked,t.status,t.assignee,t.due,t.updated_at,t.assigned_at,t.repeat,p.title,p.icon,t.workspace_id,
       (j.id IS NOT NULL) AS journal,(o.page_id IS NOT NULL) AS own
     FROM doc_tasks t JOIN pages p ON p.id=t.page_id
     LEFT JOIN pages j ON j.id=p.parent_id AND j.kind='journal' AND p.journal_date IS NOT NULL
       AND t.row_id='' AND (j.created_by=? OR p.created_by=?)
     LEFT JOIN personal_task_pages o ON o.page_id=t.page_id AND o.user_id=? AND t.row_id=''
     WHERE ${where}
       AND p.deleted_at IS NULL AND p.archived_at IS NULL
       AND (t.row_id='' OR EXISTS (SELECT 1 FROM rows r WHERE r.id=t.row_id AND r.page_id=t.page_id))
       AND (t.assignee=?
         OR (t.assignee IS NULL AND p.created_by=?${undated ? "" : " AND t.due IS NOT NULL"})
         OR (t.assignee IS NULL AND j.id IS NOT NULL)
         OR (t.assignee IS NULL AND o.page_id IS NOT NULL))
     ${includeDone ? (options.doneSince !== undefined ? "AND (t.checked=0 OR t.updated_at>=?)" : "") : "AND t.checked=0"}
     ORDER BY CASE WHEN t.due IS NULL THEN 1 ELSE 0 END, t.due, t.updated_at DESC LIMIT 1000`,
    user.id,
    user.id,
    user.id,
    typeof workspaceId === "string" ? workspaceId : user.id,
    ...(some || []),
    user.id,
    user.id,
    ...(includeDone && options.doneSince !== undefined ? [options.doneSince] : []),
  );
  // Given to the person by someone else since they last opened My tasks (#208).
  const seen = Number((await one<{ tasks_seen_at: number | null }>("SELECT tasks_seen_at FROM users WHERE id=?", user.id))?.tasks_seen_at || 0);
  const pages = new Map<string, Page | null>();
  const allowed = new Map<string, boolean>(),
    hidden = new Map<string, Set<string>>(),
    // May change the page's tasks (#882: what My tasks' menu offers).
    writable = new Map<string, boolean>();
  // The roles of all pages of the workspaces with tasks at once (#383):
  // pageRole() below answers from them.
  if (rows.length) for (const w of new Set(rows.map((r) => r.workspace_id))) await workspaceRoles(user, w);
  const listed = (await filterAsync(rows, async (row) => {
      if (!allowed.has(row.page_id)) {
        const page = await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id);
        pages.set(row.page_id, page ?? null);
        const role = page ? await pageRole(user, page) : null;
        allowed.set(row.page_id, !!page && !!role && !(await journalLocked(user, page)));
        writable.set(row.page_id, !!page && (role === "editor" || role === "owner") && !page.locked && user.apiScope !== "read");
        // Tasks in records hidden from the person (private records) stay hidden.
        hidden.set(row.page_id, page?.kind === "database" && allowed.get(row.page_id) ? (await hiddenRowIds(user, page)) : new Set());
      }
      return allowed.get(row.page_id) && !(row.row_id && hidden.get(row.page_id)!.has(row.row_id));
    }))
    .map((row) => ({
      pageId: row.page_id,
      rowId: row.row_id || null,
      index: row.idx,
      text: row.text,
      checked: !!row.checked,
      status: taskStatusOf({ checked: !!row.checked, status: row.status }),
      due: row.due,
      // A recurring task (#810): its rule, for the 🔁 in My tasks.
      ...(row.repeat ? { repeat: row.repeat } : {}),
      assigned: row.assignee === user.id,
      journal: !!row.journal,
      // In the person's own task page (#208): "Eigene" in My tasks.
      own: !!Number(row.own),
      // Listed only through "Auch Aufgaben ohne Person aus meinen Seiten"
      // (#511): unassigned, undated, in a page the person created – not in
      // their journal or own task page.
      fromMyPages: row.assignee === null && !row.due && !Number(row.journal) && !Number(row.own),
      // Given by someone else since My tasks was last opened: "Neu".
      fresh: row.assignee === user.id && !row.checked && !!row.assigned_at && Number(row.assigned_at) > seen,
      title: row.title,
      icon: row.icon,
      workspaceId: row.workspace_id,
      // The person may change it (state, date, delete) – the page's role;
      // a read-only record's tasks are refused by the server (#882).
      editable: writable.get(row.page_id) === true,
      ...(options.doneSince !== undefined ? { doneAt: Number(row.updated_at) } : {}),
    }));
  type Listed = (typeof listed)[number] & { record?: TaskRecordContext | null };
  if (!options.records) return listed as Listed[];
  const records = await taskRecordContexts(user, listed, pages);
  return listed.map((task): Listed => ({ ...task, record: task.rowId ? (records.get(`${task.pageId}:${task.rowId}`) ?? null) : null }));
}
export async function myTasks(user: Identity, workspaceId: string, includeDone = false, options: TaskListOptions = {}) {
  return (await taskRows(user, workspaceId, includeDone, options)).slice(0, 500);
}
// Open tasks across all of the person's workspaces (widgets of the mobile app).
export async function openTasksEverywhere(user: Identity) {
  return await taskRows(user, null, false);
}
// Tasks in the given workspaces of the person (one query, at most 1000),
// for My tasks → "Alle Arbeitsbereiche" (lib/all-workspace-tasks.ts, #564).
export async function tasksInWorkspaces(user: Identity, workspaceIds: readonly string[], includeDone = false, options: TaskListOptions = {}) {
  return await taskRows(user, workspaceIds, includeDone, options);
}
// The person's tasks in their other workspaces, per workspace.
export async function otherWorkspaceTasks(user: Identity, workspaceId: string, includeDone = false, options: TaskListOptions = {}) {
  const names = new Map(
    (await all<{ id: string; name: string }>(
      "SELECT w.id,w.name FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? AND w.id<>? ORDER BY lower(w.name)",
      user.id,
      workspaceId,
    )).map((w) => [w.id, w.name]),
  );
  if (!names.size) return [];
  const tasks = (await taskRows(user, null, includeDone, options)).filter((t) => names.has(t.workspaceId));
  return [...names]
    .map(([id, name]) => ({ workspaceId: id, name, tasks: tasks.filter((t) => t.workspaceId === id).slice(0, 200) }))
    .filter((w) => w.tasks.length);
}

// Changes one task (checked, due date) in the stored document and sends the
// change to open editors. The task is found by its position and checked by
// its text (or key): a document changed meanwhile gives 409, never the
// wrong task.
export const taskChangeSchema = z
  .object({
    pageId: z.uuid(),
    rowId: z.uuid().nullable().optional(),
    index: z.number().int().min(0).max(5000),
    text: z.string().max(TASK_TEXT_MAX).optional(),
    key: z.string().min(1).max(64).optional(),
    checked: z.boolean().optional(),
    // One of the five states (#201); wins over `checked`.
    status: z.enum(TASK_STATUSES).optional(),
    due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    // The person the task is given to (a member of the workspace), its
    // attribute `assignees` (#998); null takes the person and every mention
    // out of the line.
    assignee: z.uuid().nullable().optional(),
    // "Zuweisen …" in My tasks (#1089): everyone the task is given to, in
    // order (an empty list: nobody); wins over `assignee`. A mention in its
    // line of someone who stays stays; the others go.
    assignees: z.array(z.uuid()).max(TASK_ASSIGNEES_MAX).optional(),
    // The repeat rule (#810, lib/task-repeat.ts: "weekly/1/d=1" or
    // { freq, interval, weekdays, day, done }); null makes it a one-off.
    repeat: z.union([z.string().max(60), z.object({}).passthrough()]).nullable().optional(),
    // The person's today (YYYY-MM-DD) for the next occurrence of a task
    // repeating "nach Erledigung"; without it the server's.
    today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    // "Titel bearbeiten" in My tasks (#962, lib/task-line-edit.ts): the new
    // text of the task's own line; only what changed is replaced – its
    // mentions, marks, subtasks and the rest of the document stay.
    newText: z
      .string()
      .max(TASK_TEXT_MAX)
      .transform(cleanTaskText)
      .refine((text) => text.length > 0, { message: "empty" })
      .optional(),
  })
  .refine((change) => change.text !== undefined || change.key !== undefined, { message: "text or key" });
// The task's first paragraph with its mentions (its assignees) replaced by
// `mention`, or without any when null; `keep`: the people whose mention
// stays (#1089).
function withAssignee(paragraph: PMNode, mention: PMNode | null, keep: ReadonlySet<string> = new Set()) {
  const schema = paragraph.type.schema;
  // Text as [text, marks] so a space can be taken off without empty nodes.
  type Part = PMNode | { text: string; marks: PMNode["marks"] };
  const parts: Part[] = [];
  paragraph.forEach((child) => parts.push(child.isText ? { text: child.text!, marks: child.marks } : child));
  const isText = (part: Part | undefined): part is { text: string; marks: PMNode["marks"] } => !!part && !(part instanceof PMNode);
  const kept: Part[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (isText(part) || part.type.name !== "mention" || keep.has(String(part.attrs.userId || "").toLowerCase())) {
      kept.push(part);
      continue;
    }
    // One space next to the mention goes with it.
    const next = parts[i + 1];
    const previous = kept[kept.length - 1];
    if (isText(next) && next.text.startsWith(" ")) parts[i + 1] = { ...next, text: next.text.slice(1) };
    else if (isText(previous) && previous.text.endsWith(" ")) kept[kept.length - 1] = { ...previous, text: previous.text.slice(0, -1) };
  }
  const content = kept
    .filter((part) => !isText(part) || part.text)
    .map((part) => (isText(part) ? schema.text(part.text, part.marks) : part));
  if (mention) {
    const last = content[content.length - 1];
    if (last && !(last.isText && last.text!.endsWith(" "))) content.push(schema.text(" "));
    content.push(mention);
  }
  return paragraph.type.create(paragraph.attrs, content, paragraph.marks);
}
// What completing a task in a document did (lib/completion-undo.ts): the
// states of the task and of the subtasks closed with it (`at`: which task
// below it), and of a recurring one its rule, the task put after it (as a
// hash) and the reminders moved on.
type StateAttrs = Record<string, unknown>;
type DocNote = {
  before: StateAttrs;
  after: StateAttrs;
  subtasks: { at: number; key: string; before: StateAttrs; after: StateAttrs }[];
  next?: { mark: string; repeat: unknown; reminders: MovedReminder[] };
};
const docKey = (pageId: string, rowId: string | null, index: number, text: string) => `task:${pageId}:${rowId || ""}:${index}:${taskKey(text)}`;
// The attributes a state consists of (lib/task-status.ts taskStatusAttrs).
const stateOf = (attrs: StateAttrs): StateAttrs => ({ checked: !!attrs.checked, status: attrs.status ?? null, symbol: attrs.symbol ?? null, journalWas: attrs.journalWas ?? null });
const sameState = (a: StateAttrs, b: StateAttrs) => JSON.stringify(stateOf(a)) === JSON.stringify(stateOf(b));
const lineText = (item: PMNode) => lineOf(item.toJSON() as JsonNode).text;
// A task with all it holds; block ids come later, from an editor.
const taskMark = (item: PMNode) => hashOf(JSON.stringify(item.toJSON(), (key, value) => (key === "blockId" ? undefined : value)));
// The node right after the `index`-th task item in its list.
function afterTask(doc: PMNode, index: number) {
  const path = taskItemPath(doc, index);
  return path ? nodeAtPath(doc, [...path.slice(0, -1), path[path.length - 1] + 1]) : null;
}

// "Rückgängig" after completing the task at `index`: its state and those of
// the subtasks closed with it as they were – one done before stays done –,
// the next occurrence out again, rule and reminders back. Null when it is
// not completed the way it was noted.
export async function undoDocTaskCompletion(user: Identity, input: { pageId: string; rowId?: string | null; index: number; text: string }) {
  const rowId = input.rowId || null;
  const page = await writableTaskDocument(user, input.pageId, rowId);
  const key = docKey(page.id, rowId, input.index, input.text);
  const note = await readNote<DocNote>(key);
  if (!note) return null;
  const result = await rewriteDocument(page.id, rowId, user.id, (doc) => {
    const path = taskItemPath(doc, input.index);
    const item = path && nodeAtPath(doc, path);
    if (!item || !sameTask(lineText(item), { text: input.text }) || !sameState(item.attrs, note.after)) return null;
    const sibling = note.next ? afterTask(doc, input.index) : null;
    const drop = sibling && taskMark(sibling) === note.next!.mark ? sibling : null;
    if (note.next && !drop) {
      // Changed or moved: it carries the rule on, so this one stays done.
      doc.descendants((node) => {
        if (node.type.name === "taskItem" && node !== item && !node.attrs.checked && node.attrs.repeat === note.next!.repeat && (node === sibling || lineText(node) === lineText(item))) throw new CompletionKept();
      });
    }
    let below = -1;
    item.descendants((node) => void (node.type.name === "taskItem" && below++));
    const last = input.index + below + 1;
    let index = -1;
    const edit = (node: PMNode): PMNode => {
      if (node.isText || node.isLeaf) return node;
      let attrs = node.attrs;
      if (node.type.name === "taskItem" && ++index >= input.index && index <= last) {
        if (index === input.index) attrs = { ...attrs, ...note.before, ...(note.next ? { repeat: note.next.repeat } : {}) };
        else {
          const closed = note.subtasks.find((s) => s.at === index - input.index);
          if (closed && sameState(attrs, closed.after) && taskKey(lineText(node)) === closed.key) attrs = { ...attrs, ...closed.before };
        }
      }
      const children: PMNode[] = [];
      node.forEach((child) => void (child !== drop && children.push(edit(child))));
      return node.type.create(attrs, children, node.marks);
    };
    return edit(doc);
  });
  if (!result) return null;
  await syncDocTasks(user, page, rowId, result.ydoc);
  if (note.next) await returnReminders(note.next.reminders);
  await dropNote(key);
  return result.publish;
}

// The page (and record) whose document a task of My tasks changes: edit
// rights, not locked, a journal's PIN entered.
export async function writableTaskDocument(user: Identity, pageId: string, rowId: string | null) {
  const page = await requirePage(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (await journalLocked(user, page)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  if (rowId) await requireRow(user, page.id, rowId, true);
  else if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  return page;
}
export async function changeDocTask(user: Identity, input: unknown) {
  const change = taskChangeSchema.parse(input);
  const rowId = change.rowId || null;
  const page = await writableTaskDocument(user, change.pageId, rowId);
  // Only to a member of the page's workspace.
  const assignee = change.assignee && change.assignees === undefined
    ? await one<{ id: string; name: string }>(
        "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=?",
        change.assignee,
        page.workspace_id,
      )
    : null;
  if (change.assignee && change.assignees === undefined && !assignee) throw new HttpError(400, "Die Person ist kein Mitglied dieses Arbeitsbereichs.");
  // #1089: the whole list – members who may read the page (and record).
  const assignees = change.assignees === undefined ? undefined : await taskPeople(page, rowId, change.index, change.assignees);
  const repeat = change.repeat === undefined || change.repeat === null ? change.repeat : taskRepeatValue(change.repeat);
  if (change.repeat && !repeat) throw new HttpError(400, "Ungültige Wiederholung.");
  const today = change.today || localToday();
  let found = false;
  // Ticked off with a repeat rule (#810): the task itself, and the next
  // one to put right after it.
  let ticked: PMNode | null = null,
    following: PMNode | null = null;
  // The task's line as it was found (for a new text, #962).
  let targetLine = "";
  // Completed or opened again by this change, and the subtasks closed with it.
  let turned: { before: StateAttrs; after: StateAttrs } | null = null;
  const subtasks: DocNote["subtasks"] = [];
  const result = (await rewriteDocument(page.id, rowId, user.id, (doc) => {
    let index = -1;
    // Ticking a task off ticks off its subtasks too.
    const edit = (node: PMNode, tickAll: boolean | "cancelled" = false): PMNode => {
      if (node.isText || node.isLeaf) return node;
      let attrs = node.attrs;
      let tick: boolean | "cancelled" = tickAll;
      let target = false;
      if (node.type.name === "taskItem") {
        index++;
        if (tickAll && !node.attrs.checked) {
          attrs = { ...node.attrs, ...taskStatusAttrs(node.attrs, tickAll === "cancelled" ? "cancelled" : "done") };
          subtasks.push({ at: index - change.index, key: taskKey(lineText(node)), before: stateOf(node.attrs), after: stateOf(attrs) });
        }
        if (index === change.index) {
          const json = node.toJSON() as JsonNode;
          const line = lineOf(json).text;
          if (!sameTask(line, change))
            throw new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");
          // A line longer than My tasks shows is edited in its document.
          if (change.newText !== undefined && line.length > TASK_TEXT_MAX)
            throw new HttpError(409, "Diese Aufgabe ist zu lang, um sie hier zu bearbeiten – öffne ihr Dokument.");
          targetLine = line;
          found = true;
          target = true;
          // Ticked off from My tasks or a widget: done (also a task in
          // progress); unticked: open. A state given wins.
          const status = change.status ?? (change.checked === undefined ? undefined : change.checked ? "done" : "open");
          const before = taskStatusOf(node.attrs);
          attrs = {
            ...node.attrs,
            ...(status !== undefined && status !== before ? taskStatusAttrs(node.attrs, status) : {}),
            ...(change.due !== undefined ? { due: change.due } : {}),
            ...(repeat !== undefined ? { repeat } : {}),
          };
          // A rule set on a task without a date (#978, from My tasks): its
          // first due date, as the editor's picker gives it.
          if (repeat && !attrs.due) attrs = { ...attrs, due: firstTaskDue(parseTaskRepeat(repeat)!, today) };
          if (status !== undefined && status !== before) turned = { before: stateOf(node.attrs), after: stateOf(attrs) };
          if (status !== undefined && isClosedStatus(status)) tick = status === "cancelled" ? "cancelled" : true;
        }
      }
      const children: PMNode[] = [];
      node.forEach((child) => {
        const edited = edit(child, tick);
        children.push(edited);
        if (edited === ticked && following) children.push(following);
      });
      // Its new text (#962): only in its own line (its first paragraph).
      if (target && change.newText !== undefined) {
        const first = children.findIndex((child) => child.type.name === "paragraph");
        if (first < 0) children.unshift(node.type.schema.nodes.paragraph.create(null, node.type.schema.text(change.newText)));
        else {
          const edited = editTaskLine(children[first], targetLine, change.newText);
          if (!edited) throw new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");
          children[first] = edited;
        }
      }
      // The assignee is the task's attribute (#998, lib/task-assignee.ts); a
      // mention in its own line (its first paragraph – how tasks were given
      // before) goes, so the new person is the only one.
      if (target && assignees !== undefined) {
        const first = children.findIndex((child) => child.type.name === "paragraph");
        if (first >= 0) children[first] = withAssignee(children[first], null, new Set(assignees.map((p) => p.id)));
        attrs = { ...attrs, assignees: taskAssigneesValue(assignees) };
      } else if (target && change.assignee !== undefined) {
        const first = children.findIndex((child) => child.type.name === "paragraph");
        if (first >= 0) children[first] = withAssignee(children[first], null);
        attrs = { ...attrs, assignees: assignee ? taskAssigneesValue([assignee]) : null };
      }
      if (target && attrs.repeat && taskStatusOf(attrs) === "done" && taskStatusOf(node.attrs) !== "done") {
        following = nextRepeatTask(node.type.create(attrs, children, node.marks), today);
        // The rule moves on to the next one.
        if (following) {
          ticked = node.type.create({ ...attrs, repeat: null }, children, node.marks);
          return ticked;
        }
      }
      return node.type.create(attrs, children, node.marks);
    };
    const next = edit(doc);
    if (!found) throw new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");
    return next;
  }))!;
  const reminders = following ? await remindersOf(page.id, rowId) : [];
  await syncDocTasks(user, page, rowId, result.ydoc);
  if (turned) await noteDocCompletion(docKey(page.id, rowId, change.index, targetLine), turned, subtasks, async (): Promise<DocNote["next"]> => {
    const next = following && afterTask(PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(result.ydoc, "default")), change.index);
    return next ? { mark: taskMark(next), repeat: next.attrs.repeat, reminders: movedReminders(reminders, await remindersOf(page.id, rowId)) } : undefined;
  });
  return result.publish;
}
// Only a completion that did more than set the task's own state is noted;
// any other change of its state ends an earlier note.
async function noteDocCompletion(key: string, turned: Pick<DocNote, "before" | "after">, subtasks: DocNote["subtasks"], nextOf: () => Promise<DocNote["next"]>) {
  const next = turned.after.checked ? await nextOf() : undefined;
  if (!turned.after.checked || (!subtasks.length && !next)) return void (await dropNote(key));
  await writeNote(key, { ...turned, subtasks, ...(next ? { next } : {}) } satisfies DocNote);
}

// The people a task is given to from My tasks (#1089, `assignees`): each a
// member of the page's workspace who may read the page and, in a record's
// document, the record – else the change is refused, naming them. Who has
// the task already (an undo putting them back) is not asked again.
export const NOT_READABLE_MESSAGE = (name: string) => `„${name}“ kann diese Aufgabe nicht sehen. Gib zuerst Zugriff auf die Seite.`;
async function taskPeople(page: Page, rowId: string | null, index: number, ids: readonly string[]): Promise<TaskAssignee[]> {
  const wanted = [...new Set(ids.map((x) => x.toLowerCase()))];
  if (!wanted.length) return [];
  const had = new Set(
    (await all<{ assignee: string | null }>("SELECT assignee FROM doc_tasks WHERE page_id=? AND row_id=? AND idx=?", page.id, rowId || "", index))
      .map((t) => t.assignee)
      .filter((x): x is string => !!x),
  );
  const out: TaskAssignee[] = [];
  for (const uid of wanted) {
    const member = await one<{ id: string; name: string }>(
      "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=?",
      uid,
      page.workspace_id,
    );
    if (!member) throw new HttpError(400, "Die Person ist kein Mitglied dieses Arbeitsbereichs.");
    if (!had.has(uid) && !(await mayHear(uid, page, rowId))) throw new HttpError(400, NOT_READABLE_MESSAGE(member.name));
    out.push(member);
  }
  return out;
}

// "Aufgabe löschen" in My tasks (#882): the task item – with its subtasks –
// leaves its document (lib/doc-task-remove.ts); found and checked like a
// change above. The answer's `removed` puts it back (task.restore).
export const taskDeleteSchema = z
  .object({
    pageId: z.uuid(),
    rowId: z.uuid().nullable().optional(),
    index: z.number().int().min(0).max(5000),
    text: z.string().max(TASK_TEXT_MAX).optional(),
    key: z.string().min(1).max(64).optional(),
  })
  .refine((change) => change.text !== undefined || change.key !== undefined, { message: "text or key" });
export async function deleteDocTask(user: Identity, input: unknown) {
  const change = taskDeleteSchema.parse(input);
  const rowId = change.rowId || null;
  const page = await writableTaskDocument(user, change.pageId, rowId);
  let removed: RemovedTask | null = null;
  const result = (await rewriteDocument(page.id, rowId, user.id, (doc) => {
    const out = removeTaskAt(doc, change.index, (item) => sameTask(lineOf(item.toJSON() as JsonNode).text, change));
    if (!out) throw new HttpError(409, "Die Aufgabe wurde inzwischen geändert. Bitte neu laden.");
    removed = out.removed;
    return out.doc;
  }))!;
  await syncDocTasks(user, page, rowId, result.ydoc);
  return { publish: result.publish, removed: removed as RemovedTask | null };
}
// "Rückgängig" after task.delete: the removed node back at its place.
const RESTORE_MAX = 200_000;
export const taskRestoreSchema = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().nullable().optional(),
  removed: z.object({
    path: z.array(z.number().int().min(0).max(100_000)).min(1).max(64),
    node: z.record(z.string(), z.unknown()).refine((node) => JSON.stringify(node).length <= RESTORE_MAX, { message: "too large" }),
    placeholder: z.boolean().optional(),
  }),
});
export async function restoreDocTask(user: Identity, input: unknown) {
  const change = taskRestoreSchema.parse(input);
  const rowId = change.rowId || null;
  const page = await writableTaskDocument(user, change.pageId, rowId);
  const result = (await rewriteDocument(page.id, rowId, user.id, (doc) => {
    const next = restoreTask(doc, change.removed);
    if (!next) throw new HttpError(409, "Die Aufgabe lässt sich nicht mehr zurückholen – das Dokument wurde inzwischen geändert.");
    return next;
  }))!;
  await syncDocTasks(user, page, rowId, result.ydoc);
  return result.publish;
}

// "Heute fällig" (subtype task_due): every open task in a document that is
// given to a person and due today is announced to them once, from 8
// o'clock (server time) – also when nobody set a reminder on it. It is not
// a reminder (lib/page-reminders.ts, lib/date-reminders.ts) but a kind of
// its own, "task_due" ("Fällige Aufgaben"), only in the inbox by default
// (lib/notification-kinds.ts notificationDefaults); the inbox says why it
// came and where to switch it off (#1040). Records of a database get no
// such notice themselves – only tasks in documents, a record's document
// included (then with the record's title). Once per person, document (a
// record's own counts by itself: task_reminders.row_id), text and day.
export async function processDueTasks(today = localToday()) {
  const due = await all<{ id: string; page_id: string; row_id: string; text: string; assignee: string; title: string }>(
    `SELECT t.id,t.page_id,t.row_id,t.text,t.assignee,p.title FROM doc_tasks t JOIN pages p ON p.id=t.page_id
     WHERE t.due=? AND t.checked=0 AND t.assignee IS NOT NULL AND p.deleted_at IS NULL
     AND (t.row_id='' OR EXISTS (SELECT 1 FROM rows r WHERE r.id=t.row_id AND r.page_id=t.page_id))
     AND NOT EXISTS(SELECT 1 FROM task_reminders r WHERE r.user_id=t.assignee AND r.page_id=t.page_id AND r.row_id=t.row_id AND r.text=t.text AND r.due=t.due)
     AND ${notificationOn("inbox", "t.assignee", "'task_due'")}
     LIMIT 500`,
    today,
  );
  let sent = 0;
  for (const task of due) {
    await run(
      "INSERT INTO task_reminders(user_id,page_id,row_id,text,due) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING",
      task.assignee,
      task.page_id,
      task.row_id,
      task.text,
      today,
    );
    // Nobody hears of a task they may not read (a page they cannot open, a
    // private record): the same check as My tasks and the assignment notice.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", task.page_id);
    if (!page || !(await mayHear(task.assignee, page, task.row_id || null))) continue;
    sent++;
    // In a record's document: the record's title as well – the database's
    // title alone does not say where the task is –, when its reader may see it.
    const recipient = task.row_id ? await asRecipient(task.assignee) : null;
    const record = recipient
      ? (await taskRecordContexts(recipient, [{ pageId: page.id, rowId: task.row_id }], new Map([[page.id, page]]))).get(`${page.id}:${task.row_id}`)?.title
      : undefined;
    const notificationId = id();
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'task_due',${NOTIFICATION_FIELD_VALUES})`,
      notificationId,
      task.assignee,
      `Heute fällig: ${task.text.slice(0, 120)} („${task.title || "Ohne Titel"}“)`,
      task.page_id,
      task.row_id || null,
      ...notificationFields({ subtype: "task_due", params: { page: task.title, task: task.text.slice(0, 120), ...(record ? { record } : {}) } }),
    );
    // "Done" and "Tomorrow" on the app's notification (lib/notification-actions.ts).
    await rememberTaskTarget(notificationId, { type: "doc", pageId: task.page_id, rowId: task.row_id || null, key: taskKey(task.text) });
  }
  return sent;
}
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Tasks of a document written directly (seeded content, imports, journal
// days). `notify` false: only the list is updated (tasks moved between
// journal days are not new).
export async function indexPageTasks(pageId: string, notify = true) {
  const page = await one<Page & { state: Uint8Array | null; html: string }>(
    "SELECT p.*,d.state,d.html FROM pages p JOIN documents d ON d.page_id=p.id WHERE p.id=?",
    pageId,
  );
  if (!page) return;
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, page.state || htmlState(page.html));
    const system = { id: page.created_by, name: "", groups: [], isAdmin: false } as unknown as Identity;
    await syncDocTasks(system, page, null, ydoc, notify);
  } finally {
    ydoc.destroy();
  }
}
// The tasks of a record's document written without the editor (quick
// capture of the desktop app, share and clipper as a record): collected at
// once, so they show under "My tasks" before anyone opens the record.
export async function indexRowTasks(user: Identity, page: Page, rowId: string) {
  const doc = await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM row_documents WHERE row_id=?", rowId);
  if (!doc) return;
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, doc.state || htmlState(doc.html));
    await syncDocTasks(user, page, rowId, ydoc);
  } finally {
    ydoc.destroy();
  }
}
// Records that come back (from the trash, an older version of the
// database): their tasks were removed with them and are indexed again.
export async function reindexRowTasks(user: Identity, page: Page, rowIds: Iterable<string>) {
  for (const rowId of rowIds) {
    const row = await one<Row>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
    if (!row) continue;
    const stored = await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId);
    if (!(stored?.html ?? row.content ?? "").includes('data-type="taskItem"')) continue;
    if (!stored) await ensureRowDocument(row);
    await indexRowTasks(user, page, rowId);
  }
}
// Documents written before tasks were collected: indexed once.
export async function backfillDocTasks() {
  if (await one("SELECT 1 FROM instance_state WHERE key='doc_tasks_indexed'")) return;
  const index = async (page: Page, rowId: string | null, state: Uint8Array | null, html: string) => {
    const ydoc = new Y.Doc();
    try {
      Y.applyUpdate(ydoc, state || htmlState(html));
      const tasks = extractTasks(yDocToProsemirrorJSON(ydoc, "default") as JsonNode);
      for (const task of tasks.slice(0, 2000).filter((t) => !t.continued))
        for (const assignee of task.assignees.length ? task.assignees : [null])
          await run(
            "INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,status,assignee,due,workspace_id,updated_by,updated_at,block_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            id(),
            page.id,
            rowId || "",
            task.index,
            task.text.slice(0, TASK_TEXT_MAX),
            task.checked ? 1 : 0,
            storedStatus(task.status),
            assignee,
            task.due,
            page.workspace_id,
            null,
            Date.now(),
            task.blockId,
          );
    } finally {
      ydoc.destroy();
    }
  };
  for (const doc of await all<Page & { state: Uint8Array | null; html: string }>(
    `SELECT p.*,d.state,d.html FROM documents d JOIN pages p ON p.id=d.page_id
     WHERE d.html LIKE '%data-type="taskItem"%' AND NOT EXISTS(SELECT 1 FROM doc_tasks t WHERE t.page_id=p.id AND t.row_id='')`,
  ))
    await index(doc, null, doc.state, doc.html);
  for (const doc of await all<Page & { row_id: string; state: Uint8Array | null; html: string }>(
    `SELECT p.*,r.id row_id,d.state,d.html FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
     WHERE d.html LIKE '%data-type="taskItem"%' AND NOT EXISTS(SELECT 1 FROM doc_tasks t WHERE t.page_id=p.id AND t.row_id=r.id)`,
  ))
    await index(doc, doc.row_id, doc.state, doc.html);
  await run("INSERT INTO instance_state(key,value) VALUES('doc_tasks_indexed','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
}
const runtime = globalThis as typeof globalThis & { flowplanTaskTimer?: ReturnType<typeof setInterval> };
export async function startTaskWorker(onFired: () => void) {
  if (runtime.flowplanTaskTimer) return;
  try {
    await backfillDocTasks();
  } catch (error) {
    console.error("Aufgaben konnten nicht erfasst werden", error);
  }
  const tick = () => leaderDuty("task-reminders", async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (await workersPaused()) return;
    try {
      // From 8 o'clock on (server time), so reminders do not come at night.
      if (new Date().getHours() >= 8 && await processDueTasks()) onFired();
    } catch (error) {
      console.error("Aufgaben-Erinnerungen fehlgeschlagen", error);
    }
  });
  runtime.flowplanTaskTimer = setInterval(tick, 5 * 60_000);
  runtime.flowplanTaskTimer.unref();
  await tick();
}

// The sidebar's badges: lib/task-badges.ts (#976).
// Opening My tasks: what was new is seen now (the badge and "Neu" go).
export async function markTasksSeen(user: Identity, at = Date.now()) {
  await run("UPDATE users SET tasks_seen_at=? WHERE id=?", at, user.id);
  return { seenAt: at };
}
