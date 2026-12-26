"use client";
// What a row of My tasks changes: a task in its document (task.update,
// task.delete), a record in its database (row.update, row.repeat, row.delete,
// task.complete as the widgets do it). Shown at once (modules/tasks/optimistic.ts);
// a refusal puts the row back as it was and the toast shows the server's message.
import { util } from "zod";
import { errorText } from "@/modules/platform/error-message";
import { useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api } from "@/modules/ui/ui/ui";
import { showUndo } from "@/modules/ui/ui/toast";
import { DURATION, EASE_OUT, prefersReducedMotion } from "@/modules/ui/motion";
import { isClosedStatus, type TaskStatus } from "@/modules/document-model/task-status";
import { formatTaskRepeat, type TaskRepeat } from "@/modules/document-model/task-repeat";
import { dueCells } from "@/modules/tasks/due-move";
import { targetOfValue } from "@/modules/shared/postpone-options";
import { optimistic } from "@/modules/tasks/optimistic";
import { recordRuleOf } from "@/modules/tasks/my-task-repeat";
import type { RemovedTask } from "@/modules/tasks/doc-task-remove";
import { taskTicked } from "@/modules/notifications/task-done-sound-client";
import { PAGE_REMINDERS_CHANGED } from "@/modules/notifications/ui/page-reminder-open";
import { useT } from "@/modules/i18n/ui/i18n";
import { recordKey, sameRecord, sameTask, taskKey, today, type Others, type Task } from "./my-tasks-data";
import type { RecordsResult, TaskRecord } from "./my-records";

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function useTaskActions({
  done,
  list,
  setTasks,
  setOthers,
  setRecords,
  reloadTasks,
  reloadRecords,
  undo,
  onChanged,
  onError,
}: {
  // "Erledigte zeigen": a task ticked off stays in the list.
  done: boolean;
  list: RefObject<HTMLElement | null>;
  setTasks: Dispatch<SetStateAction<Task[] | null>>;
  setOthers: Dispatch<SetStateAction<Others>>;
  setRecords: Dispatch<SetStateAction<RecordsResult | null>>;
  reloadTasks: () => Promise<void>;
  reloadRecords: () => Promise<void>;
  // #1026: the tick-offs "Rückgängig" and ⌘Z bring back (my-tasks-undo.ts).
  undo: { remember: (label: string, keys: string[], steps: unknown[]) => void; forget: (key: string) => void };
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState("");
  // Tasks just ticked off stay in their group, struck through, until they
  // have folded away (height and opacity) – then the reload drops them.
  const [settling, setSettling] = useState<Set<string>>(new Set());
  const settle = (key: string, on: boolean) =>
    setSettling((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });
  // Lets the struck-through task be seen briefly, then folds it away.
  async function foldAway(key: string) {
    const el = list.current?.querySelector<HTMLElement>(`li[data-task-key="${CSS.escape(key)}"]`);
    if (!el || prefersReducedMotion() || util.getParsedType(el.animate) !== "function") return;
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
      // Cancelled (the row was drawn anew): the reload follows anyway.
      .finished.catch((error) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) console.warn("Task fold animation failed", errorText(error));
      });
  }
  const putTask = (task: Task, value: Partial<Task>) => {
    setTasks((all) => all?.map((x) => (sameTask(x, task) ? { ...x, ...value } : x)) || null);
    setOthers((all) => all.map((w) => ({ ...w, tasks: w.tasks.map((x) => (sameTask(x, task) ? { ...x, ...value } : x)) })));
  };
  const putRecord = (record: TaskRecord, value: Partial<TaskRecord>) =>
    setRecords((r) => r && { ...r, records: r.records.map((x) => (sameRecord(x, record) ? { ...x, ...value } : x)) });
  // One change of a row: shown at once, sent, then the list loads again.
  // `leaving`: ticked off while completed ones are hidden – it folds away first.
  // `sent`: once the server has taken it; `reminders`: the bells and "Meine
  // Erinnerungen" show a done task's reminder paused (#1025), after the reload.
  const send = async <Result>(
    key: string,
    step: { apply: () => void; undo: () => void; commit: () => Promise<Result>; reload: () => Promise<void>; leaving?: boolean; sent?: (result: Result) => void; reminders?: boolean },
  ) => {
    const leaving = !!step.leaving;
    setBusy(key);
    if (leaving) settle(key, true);
    const sent = await optimistic({
      key: `task:${key}`,
      apply: step.apply,
      commit: step.commit,
      rollback: () => {
        step.undo();
        if (leaving) settle(key, false);
      },
      onError: (e) => onError(errorText(e)),
    });
    if (sent) step.sent?.(sent);
    try {
      if (sent) {
        if (leaving) await foldAway(key);
        await step.reload();
        onChanged();
        if (step.reminders) window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      }
    } finally {
      setBusy("");
      if (leaving) settle(key, false);
    }
  };
  const taskTarget = (task: Task) => ({ pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.text });

  const complete = async (item: { kind: "record"; pageId: string; rowId: string } | ({ kind: "task" } & ReturnType<typeof taskTarget>)) => {
    const result = await api<{ skipped: number; reason?: string; undo: unknown[] }>("/api/command", {
      action: "tasks.batch",
      items: [item],
      op: { kind: "done", today: today() },
    });
    if (result.skipped) throw new Error(result.reason || t("Aufgabe konnte nicht geändert werden.", "Could not change the task."));
    return result;
  };

  const change = async (task: Task, patch: { checked?: boolean; due?: string | null; status?: TaskStatus }) => {
    // A state (#882) decides whether it is closed, as in the document.
    const applied = patch.status ? { ...patch, checked: isClosedStatus(patch.status) } : patch.checked !== undefined ? { ...patch, status: patch.checked ? "done" as const : "open" as const } : patch;
    const key = taskKey(task);
    const ticking = applied.checked === true && !task.checked;
    // Opened again by hand: nothing of it to bring back any more (#1026).
    if (applied.checked === false) undo.forget(key);
    // A short chime when it becomes done (#960) – still inside the click.
    if (ticking) taskTicked(true);
    await send(key, {
      leaving: applied.checked === true && !done && !task.checked,
      // Done or open again: "Meine Erinnerungen" shows its reminder paused or not (#1025).
      reminders: applied.checked !== undefined && applied.checked !== task.checked,
      sent: (result) => {
        if (!ticking) return;
        const steps = result.undo ?? [{ kind: "task.update", ...taskTarget(task), status: task.status ?? "open" }];
        if (steps.length) undo.remember(task.text || t("Ohne Text", "No text"), [key], steps);
      },
      apply: () => putTask(task, applied),
      undo: () => putTask(task, { checked: task.checked, due: task.due, status: task.status }),
      commit: () =>
        ticking && applied.status === "done" && patch.due === undefined
          ? complete({ kind: "task", ...taskTarget(task) })
          : api<{ undo?: unknown[] }>("/api/command", { action: "task.update", ...taskTarget(task), ...patch }),
      reload: reloadTasks,
    });
  };
  // "Titel bearbeiten" (#962): the task's new text in its line in the
  // document; a refusal (no edit rights, a locked page, the document changed
  // meanwhile) puts the old text back.
  const renameTask = (task: Task, newText: string) =>
    send(taskKey(task), {
      reminders: true,
      apply: () => putTask(task, { text: newText }),
      undo: () => putTask(task, { text: task.text }),
      commit: () => api("/api/command", { action: "task.update", ...taskTarget(task), newText }),
      reload: reloadTasks,
    });
  // A record's new title: its title property through row.update with its
  // version, like editing the cell in its database (field rights, workflow).
  const renameRecord = async (record: TaskRecord, title: string) => {
    if (!record.titleField) return;
    await send(recordKey(record), {
      apply: () => putRecord(record, { title }),
      undo: () => putRecord(record, { title: record.title }),
      commit: () =>
        api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells: { [record.titleField!]: title } }),
      reload: reloadRecords,
    });
  };
  // A record is ticked off the way the home and phone widgets do it
  // (modules/mobile/mobile-widget-actions.ts, task.complete): its checkbox, or the
  // first "done" option of its status – and back to the first open one.
  // Without the right to edit, the server refuses and it springs back.
  const tick = async (record: TaskRecord, checked: boolean) => {
    const key = recordKey(record);
    if (!checked) undo.forget(key);
    // A short chime when it becomes done (#960) – still inside the click.
    if (checked && !record.done) taskTicked(true);
    await send(key, {
      leaving: checked && !done && !record.done,
      reminders: checked !== record.done,
      sent: (result) => {
        if (result.undo?.length) undo.remember(record.title || t("Ohne Titel", "Untitled"), [key], result.undo);
      },
      apply: () => putRecord(record, { done: checked }),
      undo: () => putRecord(record, { done: record.done }),
      commit: () => checked
        ? complete({ kind: "record", pageId: record.pageId, rowId: record.rowId })
        : api<{ undo?: unknown[] }>("/api/home/action", { action: "task.complete", source: "row", pageId: record.pageId, rowId: record.rowId, done: false }),
      reload: reloadRecords,
    });
  };
  // The board moved a record to another day (#564): its due date property
  // through row.update, with the record's version – the same checks as
  // editing the cell in its database (field rights, private records).
  const moveRecord = async (record: TaskRecord, due: string | null) => {
    const { dueField } = record;
    if (!dueField) return;
    const cells = dueCells(dueField, record.dueAt ?? record.due, due, record.dueRange, zone());
    const value = cells[dueField];
    await send(recordKey(record), {
      // A date with a time of day (#1031): its day groups it, the time orders it.
      apply: () => putRecord(record, { due: targetOfValue(value, zone())?.day ?? null, dueAt: value.includes("T") ? value : null }),
      undo: () => putRecord(record, { due: record.due, dueAt: record.dueAt }),
      commit: () =>
        api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells }),
      reload: reloadRecords,
    });
  };
  // A record's status (#882): through row.update with its version, like
  // editing the cell in its database (workflow, field rights).
  const setRecordStatus = (record: TaskRecord, field: string, option: { name: string; color: TaskRecord["statusColor"] }) =>
    send(recordKey(record), {
      apply: () => putRecord(record, { status: option.name, statusColor: option.color }),
      undo: () => putRecord(record, { status: record.status, statusColor: record.statusColor }),
      commit: () => api("/api/command", { action: "row.update", pageId: record.pageId, rowId: record.rowId, version: record.version, cells: { [field]: option.name } }),
      reload: reloadRecords,
    });
  // "Aufgabe löschen" (#882): out of its document at once, "Rückgängig"
  // puts it back where it was (task.restore).
  const removeTask = async (task: Task) => {
    const label = task.text || t("Ohne Text", "No text");
    setBusy(taskKey(task));
    setTasks((all) => all?.filter((x) => !sameTask(x, task)) || null);
    setOthers((all) => all.map((w) => ({ ...w, tasks: w.tasks.filter((x) => !sameTask(x, task)) })));
    try {
      const { removed } = await api<{ removed: RemovedTask | null }>("/api/command", { action: "task.delete", ...taskTarget(task) });
      if (removed)
        showUndo(t(`„${label}“ gelöscht`, `“${label}” deleted`), async () => {
          try {
            await api("/api/command", { action: "task.restore", pageId: task.pageId, rowId: task.rowId, removed });
          } catch (e) {
            onError(errorText(e));
          }
          await reloadTasks();
          onChanged();
        });
      onChanged();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy("");
      await reloadTasks();
    }
  };
  // "In den Papierkorb" (#882): row.delete, as the record menu does
  // elsewhere; "Rückgängig" takes it out of the trash again.
  const trashRecord = async (record: TaskRecord) => {
    const name = record.title.trim();
    setBusy(recordKey(record));
    setRecords((r) => r && { ...r, records: r.records.filter((x) => !sameRecord(x, record)) });
    try {
      await api("/api/command", { action: "row.delete", pageId: record.pageId, rowId: record.rowId });
      showUndo(
        name ? t(`„${name}“ in den Papierkorb gelegt`, `“${name}” moved to the trash`) : t("Eintrag in den Papierkorb gelegt", "Record moved to the trash"),
        async () => {
          try {
            await api("/api/command", { action: "row.trash.restore", trashId: record.rowId });
          } catch (e) {
            onError(errorText(e));
          }
          await reloadRecords();
          onChanged();
        },
      );
      onChanged();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy("");
      await reloadRecords();
    }
  };
  // "Wiederholen …" (#978): a task's rule in its line (task.update; a task
  // without a date gets its first one), a record's through row.repeat on
  // the date property its rule moves (else its due date property), with
  // its version – the same checks as in the editor and the record view.
  // Resolves whether it was saved (the dialog stays open otherwise).
  const saved = async <Result>(key: string, commit: () => Promise<Result>, reload: () => Promise<void>) => {
    setBusy(key);
    try {
      await commit();
      await reload();
      onChanged();
      return true;
    } catch (e) {
      onError(errorText(e));
      return false;
    } finally {
      setBusy("");
    }
  };
  const setTaskRepeat = (task: Task, rule: TaskRepeat | null) =>
    saved(
      taskKey(task),
      () => api("/api/command", { action: "task.update", ...taskTarget(task), repeat: rule ? formatTaskRepeat(rule) : null, today: today() }),
      reloadTasks,
    );
  const setRecordRepeat = async (record: TaskRecord, rule: TaskRepeat | null) => {
    const field = record.repeatField || record.dueField;
    if (!field || record.version === undefined) return false;
    return saved(
      recordKey(record),
      () => api("/api/command", { action: "row.repeat", pageId: record.pageId, rowId: record.rowId, version: record.version, repeat: recordRuleOf(rule, field, zone()) }),
      reloadRecords,
    );
  };
  return { busy, settling, foldAway, change, renameTask, renameRecord, tick, moveRecord, setRecordStatus, removeTask, trashRecord, setTaskRepeat, setRecordRepeat };
}
