"use client";
// "Meine Erinnerungen" in My tasks (#810): the person's open reminders of
// pages and records (lib/page-reminders.ts), soonest first – to open the
// page, change the time or note (components/page-reminder.tsx) or delete
// one. Only shown when there are some. One whose task is done (#1025) is
// muted and its time struck through: it waits and does not go out.
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useState } from "react";
import { BellRinging, PencilSimple, Trash } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { localeTag } from "@/lib/i18n";
import { PageIcon, api } from "./ui";
import { PAGE_REMINDERS_CHANGED, openPageReminder } from "./page-reminder-open";
import { pausedText } from "./task-bell";
import type { PageReminder } from "@/lib/page-reminders";

const when = (at: string, tag: string) =>
  new Date(at).toLocaleString(tag, clockOptions({ weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));

export function MyReminders({ workspaceId, onOpen, onError }: { workspaceId: string; onOpen: (pageId: string, rowId: string | null) => void; onError: (message: string) => void }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const [reminders, setReminders] = useState<PageReminder[]>([]);
  const load = useCallback(
    () =>
      void api<{ reminders: PageReminder[] }>("/api/command", { action: "pageReminder.list", workspaceId })
        .then((r) => setReminders(r.reminders))
        .catch(() => {}),
    [workspaceId],
  );
  useEffect(() => {
    load();
    window.addEventListener(PAGE_REMINDERS_CHANGED, load);
    return () => window.removeEventListener(PAGE_REMINDERS_CHANGED, load);
  }, [load]);
  if (!reminders.length) return null;
  const remove = async (id: string) => {
    setReminders((list) => list.filter((r) => r.id !== id));
    try {
      await api("/api/command", { action: "pageReminder.delete", id });
    } catch (e) {
      onError((e as Error).message);
      load();
    }
  };
  return (
    <section className="my-reminders" aria-labelledby="my-reminders-title">
      <h2 id="my-reminders-title">
        <BellRinging size={15} aria-hidden />
        {t("Meine Erinnerungen", "My reminders")}
        <span className="muted"> {reminders.length}</span>
      </h2>
      <ul>
        {reminders.map((r) => (
          <li key={r.id} className={r.paused ? "my-reminder-paused" : undefined}>
            <time dateTime={r.at} className="my-reminder-when" title={r.paused ? pausedText(t) : undefined}>
              {when(r.at, tag)}
            </time>
            {r.paused && <span className="sr-only">{pausedText(t)}</span>}
            <button type="button" className="my-task-page" onClick={() => onOpen(r.pageId, r.rowId)}>
              <PageIcon name={r.icon} size={14} />
              {r.title || t("Ohne Titel", "Untitled")}
            </button>
            {r.note && <span className="my-reminder-note">{r.note}</span>}
            <span className="my-reminder-actions">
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
                onClick={() => void remove(r.id)}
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
