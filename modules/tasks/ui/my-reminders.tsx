"use client";
// "Meine Erinnerungen" in My tasks (#810): the person's open reminders of
// pages and records (modules/notifications/page-reminders.ts), soonest first – to open the
// page, change the time or note (modules/notifications/ui/page-reminder.tsx) or delete
// one. Only shown when there are some. One whose task is done (#1025) is
// muted and its time struck through: it waits and does not go out.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { useCallback, useState } from "react";
import { BellRinging, PencilSimple, Trash } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { PageIcon, api, reportError } from "@/modules/ui/ui/ui";
import { PAGE_REMINDERS_CHANGED, openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { pausedText } from "./task-bell";
import type { PageReminder } from "@/modules/notifications/page-reminders";
import { TASK_PAGE } from "./task-classes";

function when(at: string, tag: string) {
  const date = new Date(at);
  return `${displayWeekdayDate(date, tag, "short")} ${displayTime(date)}`;
}

// The person's open reminders – of one workspace, or of all (`null`) –
// loaded again whenever one is set or changed anywhere.
export function usePageReminders(workspaceId: string | null) {
  const [reminders, setReminders] = useState<PageReminder[]>([]);
  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await api<{ reminders: PageReminder[] }>("/api/command", { action: "pageReminder.list", ...(workspaceId !== null && { workspaceId }) }, {}, signal);
      if (!signal?.aborted) setReminders(r.reminders);
    } catch (e) {
      // Without them the section and the bells show none; the rest of My tasks works.
      if (!signal?.aborted) console.warn("pageReminder.list failed", e instanceof Error ? e.message : String(e));
    }
  }, [workspaceId]);
  useAbortableTask(read, { onError: reportError });
  const load = useCallback(() => {
    read().catch(reportError);
  }, [read]);
  useWindowListener(PAGE_REMINDERS_CHANGED, load);
  return { reminders, setReminders, load };
}

export function MyReminders({ workspaceId, onOpen, onError }: { workspaceId: string; onOpen: (pageId: string, rowId: string | null) => void; onError: (message: string) => void }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const { reminders, setReminders, load } = usePageReminders(workspaceId);
  if (!reminders.length) return null;
  const remove = async (id: string) => {
    setReminders((list) => list.filter((r) => r.id !== id));
    try {
      await api("/api/command", { action: "pageReminder.delete", id });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      load();
    }
  };
  return (
    <section className="my-reminders mt-1 mx-0 mb-4.5 py-2.5 px-3 border border-border rounded-[0.75rem] bg-surface" aria-labelledby="my-reminders-title">
      <h2 id="my-reminders-title" className="flex items-center gap-1.5 mt-0 mx-0 mb-1.5 text-base font-demibold">
        <BellRinging size={15} aria-hidden />
        {t("Meine Erinnerungen", "My reminders")}
        <span className="muted"> {reminders.length}</span>
      </h2>
      <ul className="m-0 p-0 list-none">
        {reminders.map((r) => (
          <li
            key={r.id}
            className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 min-h-8.5 py-0.5 px-0 [li+&]:border-t [li+&]:border-t-border${r.paused ? " my-reminder-paused [&_:is(time,.my-task-page,.my-reminder-note)]:text-muted-foreground [&_:is(time,.my-task-page,.my-reminder-note)]:line-through" : ""}`}
          >
            <time dateTime={r.at} className="text-sm font-semibold tabular-nums whitespace-nowrap" title={r.paused ? pausedText(t) : undefined}>
              {when(r.at, tag)}
            </time>
            {r.paused && <span className="sr-only">{pausedText(t)}</span>}
            <button type="button" className={TASK_PAGE} onClick={() => onOpen(r.pageId, r.rowId)}>
              <PageIcon name={r.icon} size={14} />
              {r.title || t("Ohne Titel", "Untitled")}
            </button>
            {r.note && <span className="my-reminder-note flex-[1_1_8.75rem] min-w-0 text-secondary-text text-sm wrap-anywhere">{r.note}</span>}
            <span className="no-select inline-flex gap-0.5 ml-auto">
              <button
                type="button"
                className="icon-button"
                aria-label={t(`Erinnerung an ${r.title || "Ohne Titel"} ändern`, `Change reminder of ${r.title || "Untitled"}`)}
                title={t("Ändern", "Change")}
                onClick={() => openPageReminder({ pageId: r.pageId, rowId: r.rowId, title: r.title, edit: { id: r.id, at: r.at, note: r.note } })}
              >
                <PencilSimple size={14} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t(`Erinnerung an ${r.title || "Ohne Titel"} löschen`, `Delete reminder of ${r.title || "Untitled"}`)}
                title={t("Löschen", "Delete")}
                onClick={() => remove(r.id).catch(reportError)}
              >
                <Trash size={14} />
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
