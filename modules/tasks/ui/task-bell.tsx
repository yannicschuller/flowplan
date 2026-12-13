"use client";
// The bell of a row in My tasks (#973): a reminder of this task on or off,
// and when – at the due time, 10 minutes, 1 hour or 1 day before, or a time
// of one's own ("Eigene …" opens the reminder dialog, modules/notifications/ui/page-
// reminder.tsx). The reminder is an ordinary one of the task's page or
// record (modules/notifications/page-reminders.ts, listed under "Meine Erinnerungen"), with
// the task's text as its note (modules/tasks/task-reminder-parse.ts). Filled while
// one is set, its time in the tooltip. On phones the same choices are in
// the row's menu (bellChoices). #1025: while the task is done the bell is
// muted and crossed out – "Erledigt – Erinnerung pausiert" – and the
// reminder does not go out; ticking the task open again brings it back.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { Bell, BellRinging, BellSlash, CalendarPlus, Check } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { PAGE_REMINDERS_CHANGED, openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { reminderWhen } from "@/modules/notifications/ui/page-reminder";
import { BELL_OFFSETS, reminderLocalDate } from "@/modules/tasks/task-reminder-parse";
import type { PageReminder } from "@/modules/notifications/page-reminders";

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
  const labels = {
    0: t("Zur Fälligkeit", "At the due time"),
    10: t("10 Min. vorher", "10 min before"),
    60: t("1 Std. vorher", "1 hour before"),
    1440: t("1 Tag vorher", "1 day before"),
  } satisfies Record<(typeof BELL_OFFSETS)[number], string>;
  const changed = () => window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
  return (target: BellTarget): BellChoice[] => {
    const set = async (at: Date | null) => {
      try {
        if (at) {
          await api("/api/command", {
            action: "pageReminder.set",
            id: target.reminder?.id,
            pageId: target.pageId,
            rowId: target.rowId,
            at: at.toISOString(),
            timeZone: zone(),
            note: target.note,
          });
        } else if (target.reminder) {
          await api("/api/command", { action: "pageReminder.delete", id: target.reminder.id });
        }
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
      changed();
    };
    const current = target.reminder ? new Date(target.reminder.at).getTime() : null;
    const choices: BellChoice[] = [];
    for (const offset of BELL_OFFSETS) {
      const at = reminderLocalDate(target.due, offset);
      if (!at) continue;
      choices.push({ key: `offset-${offset}`, label: labels[offset], checked: current === at.getTime(), run: () => set(at).catch(reportError) });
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
          ...(!!target.reminder && { edit: { id: target.reminder.id, at: target.reminder.at, note: target.reminder.note } }),
        }),
    });
    if (target.reminder) {
      choices.push({
        key: "off",
        label: t("Erinnerung aus", "Reminder off"),
        run: () => set(null).catch(reportError),
      });
    }
    return choices;
  };
}

// The bell: blue when set; on touch screens 40px and only when set.
// A done task's reminder waits (#1025): muted.
function bellClass(on: boolean, place: "row" | "record", paused: boolean) {
  const base = `icon-button my-task-bell tasks-touch:-my-2.5 ${on ? `on ${paused ? "paused text-muted-foreground" : "text-primary"}` : "text-muted-foreground tasks-touch:invisible"}`;
  if (place === "record") return `${base} size-6`;
  const hide = on ? "" : " hover-hover:[li:not(:hover,:focus-within)>&:not([aria-expanded=true])]:opacity-0";
  return `${base} col-[-3] tasks-narrow:row-2 tasks-touch:size-10 ${hide}`;
}

// `place`: in a task's row (its own column, hidden until the row is hovered
// on a mouse) or in a record's meta.
export function TaskBell({
  target,
  onError,
  disabled,
  place,
}: {
  target: BellTarget;
  onError: (message: string) => void;
  disabled?: boolean;
  place: "row" | "record";
}) {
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
        <button type="button" className={bellClass(on, place, paused)} aria-label={label} title={label}>
          {paused ? <BellSlash size={14} aria-hidden="true" /> : on ? <BellRinging size={14} weight="fill" aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content className="dropdown my-task-bell-menu" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()} aria-label={t("Erinnerung", "Reminder")}>
          {paused && <p className="dropdown-hint muted max-w-60 mt-1 mx-2.5 mb-1.5 text-sm">{pausedText(t)}</p>}
          {!target.due && <p className="dropdown-hint muted max-w-60 mt-1 mx-2.5 mb-1.5 text-sm">{t("Ohne Fälligkeit nur zu einer eigenen Zeit.", "Without a due date only at a time of your own.")}</p>}
          {choicesOf(target).map((choice) => (
            <Dropdown.Item key={choice.key} className={choice.key === "off" ? "dropdown-item danger" : "dropdown-item"} onSelect={choice.run}>
              {choice.key === "off" ? <BellSlash aria-hidden="true" /> : choice.key === "custom" ? <CalendarPlus aria-hidden="true" /> : choice.checked ? <Check aria-hidden="true" /> : <Bell aria-hidden="true" />}
              {choice.label}
            </Dropdown.Item>
          ))}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
