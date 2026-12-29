"use client";
// Ticking off a task of "Meine Aufgaben" where a calendar shows it (#1924):
// "Alle Kalender", the start page's agenda and the sidebar's Calendar tab.
// The command is My tasks' (task.update), and so is what "Undo" does
// (components/my-tasks.tsx, lib/my-tasks-batch.ts); a record the agenda lists
// as a task is completed as in the start page's task widget. Every calendar
// shown reads its entries again afterwards.
import { useState } from "react";
import { useT } from "./i18n";
import { showUndo } from "./toast";
import { api } from "./ui";
import { CALENDAR_CHANGED_EVENT } from "./calendar-wizard-event";
import { localDay } from "./home/format";
import { PAGE_REMINDERS_CHANGED } from "./page-reminder-open";
import { taskTicked } from "@/lib/task-done-sound-client";
import type { CalendarTick } from "@/lib/calendar-tick";

// `tick`: a task from a document; `tickRecord`: a record that can be done.
export type TickTask = { pageId: string; rowId?: string | null; title: string; tick?: CalendarTick; tickRecord?: boolean };
export const canTick = (task: TickTask) => (task.tick ? task.tick.canEdit : !!task.tickRecord);
const tickKey = (task: TickTask) => `${task.pageId}:${task.rowId ?? ""}:${task.tick?.index ?? ""}:${task.title}`;

export function useTicks(onError: (message: string) => void) {
  const t = useT();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const mark = (key: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const changed = () => {
    window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
    window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
  };
  const tick = async (task: TickTask) => {
    const key = tickKey(task);
    if (ticked.has(key) || !canTick(task)) return;
    // A short chime (#960) – still inside the click.
    taskTicked(true);
    mark(key, true);
    const done = task.tick;
    const row = (value: boolean) => api("/api/home/action", { action: "task.complete", source: "row", pageId: task.pageId, rowId: task.rowId, done: value });
    const where = done && { pageId: task.pageId, rowId: task.rowId ?? null, index: done.index, text: done.text };
    try {
      if (where) await api("/api/command", { action: "task.update", ...where, checked: true, ...(done.repeat ? { today: localDay() } : {}) });
      else await row(true);
    } catch (error) {
      mark(key, false);
      onError((error as Error).message);
      return;
    }
    changed();
    showUndo(t(`„${task.title}“ erledigt`, `“${task.title}” completed`), async () => {
      try {
        if (where) {
          const back = { kind: "task.update", ...where, status: done.status ?? "open", ...(done.repeat ? { repeat: done.repeat } : {}) };
          await api("/api/command", { action: "tasks.batch.undo", undo: done.repeat ? [{ kind: "task.delete", ...where, index: done.index + 1 }, back] : [back] });
        } else await row(false);
        mark(key, false);
        changed();
      } catch (error) {
        onError((error as Error).message);
      }
    });
  };
  return { isTicked: (task: TickTask) => ticked.has(tickKey(task)), tick };
}

// The box in front of such a task.
export function TickBox({ title, checked, disabled, onTick, className = "calendar-tick" }: { title: string; checked: boolean; disabled: boolean; onTick: () => void; className?: string }) {
  const t = useT();
  return (
    <label className={className}>
      <input type="checkbox" checked={checked} disabled={disabled || checked} aria-label={t(`${title} erledigt`, `${title} done||task`)} onChange={onTick} />
    </label>
  );
}
