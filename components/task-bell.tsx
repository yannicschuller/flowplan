"use client";
// The bell of a row in My tasks (#973): a reminder of this task on or off,
// and when – at the due time, 10 minutes, 1 hour or 1 day before, or a time
// of one's own ("Eigene …" opens the reminder dialog, components/page-
// reminder.tsx). The reminder is an ordinary one of the task's page or
// record (lib/page-reminders.ts, listed under "Meine Erinnerungen"), with
// the task's text as its note (lib/task-reminder-parse.ts). Filled while
// one is set, its time in the tooltip. On phones the same choices are in
// the row's menu (bellChoices). #1025: while the task is done the bell is
// muted and crossed out – "Erledigt – Erinnerung pausiert" – and the
// reminder does not go out; ticking the task open again brings it back.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { Bell, BellRinging, BellSlash, CalendarPlus, Check } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { localeTag } from "@/lib/i18n";
import { api } from "./ui";
import { safeCollisionPadding } from "./safe-area";
import { PAGE_REMINDERS_CHANGED, openPageReminder } from "./page-reminder-open";
import { reminderWhen } from "./page-reminder";
import { BELL_OFFSETS, reminderLocalDate } from "@/lib/task-reminder-parse";
import type { PageReminder } from "@/lib/page-reminders";

export type BellTarget = {
  pageId: string;
  rowId: string | null;
  // The task's text (the reminder's note) or the record's title.
  note: string;
  title: string;
  due: string | null;
  reminder: PageReminder | undefined;
  // The task is done (#1025): its reminder waits and does not go out.
  done?: boolean;
};
// The reminder of a done task (#1025), for the bells, "Meine Erinnerungen"
// and a record's date reminder.
export const pausedText = (t: (de: string, en: string) => string) => t("Erledigt – Erinnerung pausiert", "Done – reminder paused");

export type BellChoice ={ key: string; label: string; checked?: boolean; run: () => void };

const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

// The choices, for the bell's menu and the row's menu alike.
export function useBellChoices(onError: (message: string) => void) {
  const t = useT();
  const labels: Record<(typeof BELL_OFFSETS)[number], string> = {
    0: t("Zur Fälligkeit", "At the due time"),
    10: t("10 Min. vorher", "10 min before"),
    60: t("1 Std. vorher", "1 hour before"),
    1440: t("1 Tag vorher", "1 day before"),
  };
  const changed = () => window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
  return (target: BellTarget): BellChoice[] => {
    const set = async (at: Date) => {
      try {
        await api("/api/command", {
          action: "pageReminder.set",
          ...(target.reminder ? { id: target.reminder.id } : {}),
          pageId: target.pageId,
          rowId: target.rowId,
          at: at.toISOString(),
          timeZone: zone(),
          note: target.note,
        });
      } catch (e) {
        onError((e as Error).message);
      }
      changed();
    };
    const current = target.reminder ? new Date(target.reminder.at).getTime() : null;
    const choices: BellChoice[] = [];
    for (const offset of BELL_OFFSETS) {
      const at = reminderLocalDate(target.due, offset);
      if (!at) continue;
      choices.push({ key: `offset-${offset}`, label: labels[offset], checked: current === at.getTime(), run: () => void set(at) });
    }
    choices.push({
      key: "custom",
      label: t("Eigene …", "Custom …"),
      run: () =>
        openPageReminder({
          pageId: target.pageId,
          rowId: target.rowId,
          title: target.title,
          note: target.note,
          ...(target.reminder ? { edit: { id: target.reminder.id, at: target.reminder.at, note: target.reminder.note } } : {}),
        }),
    });
    if (target.reminder) {
      const id = target.reminder.id;
      choices.push({
        key: "off",
        label: t("Erinnerung aus", "Reminder off"),
        run: () =>
          void api("/api/command", { action: "pageReminder.delete", id })
            .catch((e) => onError((e as Error).message))
            .then(changed),
      });
    }
    return choices;
  };
}

export function TaskBell({ target, onError, disabled }: { target: BellTarget; onError: (message: string) => void; disabled?: boolean }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const choicesOf = useBellChoices(onError);
  const on = !!target.reminder;
  const paused = on && !!target.done;
  const when = on ? t(`Erinnerung: ${reminderWhen(target.reminder!.at, tag)}`, `Reminder: ${reminderWhen(target.reminder!.at, tag)}`) : "";
  const label = paused ? `${pausedText(t)} · ${when}` : on ? when : t("Erinnerung …", "Reminder …");
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild disabled={disabled}>
        <button type="button" className={`icon-button my-task-bell${on ? " on" : ""}${paused ? " paused" : ""}`} aria-label={label} title={label}>
          {paused ? <BellSlash size={14} aria-hidden="true" /> : on ? <BellRinging size={14} weight="fill" aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown my-task-bell-menu" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()} aria-label={t("Erinnerung", "Reminder")}>
          {paused && <p className="dropdown-hint muted">{pausedText(t)}</p>}
          {!target.due && <p className="dropdown-hint muted">{t("Ohne Fälligkeit nur zu einer eigenen Zeit.", "Without a due date only at a time of your own.")}</p>}
          {choicesOf(target).map((choice) => (
            <Dropdown.Item key={choice.key} className={`dropdown-item${choice.key === "off" ? " danger" : ""}`} onSelect={choice.run}>
              {choice.key === "off" ? <BellSlash aria-hidden="true" /> : choice.key === "custom" ? <CalendarPlus aria-hidden="true" /> : choice.checked ? <Check aria-hidden="true" /> : <Bell aria-hidden="true" />}
              {choice.label}
            </Dropdown.Item>
          ))}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
