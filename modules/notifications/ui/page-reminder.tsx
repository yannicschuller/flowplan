"use client";
// "Erinnern …" / "Remind me …" (#810, modules/notifications/page-reminders.ts): a reminder of
// this page or record at a date and time – in an hour, tomorrow at 9,
// next Monday at 9, or a time of one's own – counted in this device's time
// zone. Below, the person's own reminders of it, to delete. Loaded when
// opened (modules/notifications/ui/page-reminder-open.ts).
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { formatClockTime } from "@/modules/ui/clock";
import { useRef, useState } from "react";
import { BellRinging, Trash } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Modal, api, ApiError, friendlyError } from "@/modules/ui/ui/ui";
import { DateField } from "@/modules/ui/ui/date-picker";
import { PAGE_REMINDERS_CHANGED, type PageReminderTarget } from "./page-reminder-open";
import type { PageReminder } from "@/modules/notifications/page-reminders";

type Choice = "hour" | "tomorrow" | "monday" | "custom";
// The dialog's parts (Tailwind, unit U4+): a chosen time as the app's blue chip, the fields.
const CHIP = "chip aria-checked:border-primary aria-checked:[background:var(--blue-light)] aria-checked:text-accent-strong";
const FIELD = "flex flex-col gap-1 mb-3 text-sm font-[550]";
const INPUT = "px-2.25 py-1.75 border border-border rounded-control bg-background text-foreground font-field";
const pad = (n: number) => String(n).padStart(2, "0");
// "YYYY-MM-DDTHH:MM" of a moment in this device's zone (datetime-local).
const localInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
// The quick choices, from `now` in this device's zone.
export function reminderChoice(choice: Exclude<Choice, "custom">, now = new Date()) {
  if (choice === "hour") {
    const at = new Date(now.getTime() + 60 * 60_000);
    at.setSeconds(0, 0);
    return at;
  }
  const days = choice === "tomorrow" ? 1 : (8 - now.getDay()) % 7 || 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0, 0, 0);
}
export const reminderWhen = (at: string | Date, tag: string) => {
  const date = new Date(at);
  return `${displayWeekdayDate(date, tag, "short")} ${displayTime(date)}`;
};

type ReminderProps = { target: PageReminderTarget; onClose: () => void };

export default function PageReminderDialog(props: ReminderProps) {
  const { pageId, rowId, edit, note } = props.target;
  return <ReminderForm key={JSON.stringify([pageId, rowId, edit, note])} {...props} />;
}

function ReminderForm({ target, onClose }: ReminderProps) {
  const t = useT();
  const tag = localeTag(useLocale());
  const editing = target.edit;
  const [choice, setChoice] = useState<Choice>(editing ? "custom" : "tomorrow");
  const [custom, setCustom] = useState(() => localInput(editing ? new Date(editing.at) : reminderChoice("tomorrow")));
  const [note, setNote] = useState(editing?.note || target.note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mine, setMine] = useState<PageReminder[] | null>(null);
  const active = useRef(false);
  const fail = (cause: unknown) => {
    setError(friendlyError(cause instanceof ApiError && cause.status >= 400 && cause.status < 500 ? cause : null));
  };
  useSubscription(() => {
    active.current = true;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      api<{ reminders: PageReminder[] }>("/api/command", { action: "pageReminder.list", pageId: target.pageId, rowId: target.rowId }, {}, controller.signal)
        .then((r) => {
          if (!controller.signal.aborted) setMine(r.reminders);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) fail(cause);
        });
    };
    load();
    window.addEventListener(PAGE_REMINDERS_CHANGED, load);
    return () => {
      active.current = false;
      window.removeEventListener(PAGE_REMINDERS_CHANGED, load);
      request?.abort();
    };
  }, [target.pageId, target.rowId]);
  const quick = [
    ["hour", t("In 1 Stunde", "In 1 hour")],
    ["tomorrow", t(`Morgen, ${formatClockTime("09:00")}`, `Tomorrow, ${formatClockTime("09:00")}`)],
    ["monday", t(`Nächsten Montag, ${formatClockTime("09:00")}`, `Next Monday, ${formatClockTime("09:00")}`)],
  ] as const;
  const at = choice === "custom" ? (custom ? new Date(custom) : null) : reminderChoice(choice);
  const save = async () => {
    if (!at || Number.isNaN(at.getTime())) return setError(t("Bitte wähle Datum und Uhrzeit.", "Please choose a date and time."));
    setBusy(true);
    setError("");
    const work = async () => {
      await api("/api/command", {
        action: "pageReminder.set",
        ...(!!editing && { id: editing.id }),
        pageId: target.pageId,
        rowId: target.rowId,
        at: at.toISOString(),
        timeZone: zone(),
        note: note.trim(),
      });
      window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      if (active.current) onClose();
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const remove = async (id: string) => {
    setBusy(true);
    setError("");
    const work = async () => {
      await api("/api/command", { action: "pageReminder.delete", id });
      window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      setMine((current) => current?.filter((item) => item.id !== id) ?? null);
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const others = (mine || []).filter((r) => r.id !== editing?.id);
  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={editing ? t("Erinnerung ändern", "Change reminder") : t("Erinnern …", "Remind me …")}
      subtitle={target.title || t("Ohne Titel", "Untitled")}
    >
      <div className="flex flex-wrap gap-1.5 mb-3" role="radiogroup" aria-label={t("Wann?", "When?")}>
        {quick.map(([key, label]) => (
          <button key={key} type="button" disabled={busy} role="radio" aria-checked={choice === key} className={CHIP} onClick={() => setChoice(key)}>
            {label}
          </button>
        ))}
        <button type="button" disabled={busy} role="radio" aria-checked={choice === "custom"} className={CHIP} onClick={() => setChoice("custom")}>
          {t("Eigene Zeit …", "Custom …")}
        </button>
      </div>
      {choice === "custom" && (
        <label className={FIELD}>
          {t("Datum und Uhrzeit", "Date and time")}
          <DateField
            disabled={busy}
            type="datetime-local"
            label={t("Datum und Uhrzeit", "Date and time")}
            inputClassName={INPUT}
            value={custom}
            min={localInput(new Date())}
            onChange={setCustom}
          />
        </label>
      )}
      {at && !Number.isNaN(at.getTime()) && (
        <p className="mx-0 mt-0 mb-3 font-semibold" aria-live="polite">
          {t(`Erinnerung am ${reminderWhen(at, tag)}`, `Reminder on ${reminderWhen(at, tag)}`)}
          <small className="muted"> · {zone()}</small>
        </p>
      )}
      <label className={FIELD}>
        {t("Notiz (optional)", "Note (optional)")}
        <input disabled={busy} type="text" className={INPUT} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Woran erinnern?", "What about?")} />
      </label>
      <p className="muted mx-0 mt-0 mb-2">
        {t(
          "Nur für dich – über Posteingang, Push und E-Mail, wie in deinen Benachrichtigungen eingestellt.",
          "Only for you – through the inbox, push and e-mail, as set in your notifications.",
        )}
      </p>
      {error && (
        <p className="form-error text-danger text-md wrap-anywhere" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || !at} onClick={() => save().catch(fail)}>
          <BellRinging size={15} aria-hidden />
          {editing ? t("Speichern", "Save") : t("Erinnern", "Remind me")}
        </button>
      </div>
      {others.length > 0 && (
        <section aria-label={t("Deine Erinnerungen hier", "Your reminders here")}>
          <h3 className="mx-0 mt-3.5 mb-1 text-sm font-demibold">{t("Deine Erinnerungen hier", "Your reminders here")}</h3>
          <ul className="m-0 p-0 list-none">
            {others.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 min-h-8 text-sm">
                <span>
                  {reminderWhen(r.at, tag)}
                  {r.note && <span className="muted"> · {r.note}</span>}
                </span>
                <button type="button" className="icon-button" aria-label={t(`Erinnerung am ${reminderWhen(r.at, tag)} löschen`, `Delete reminder on ${reminderWhen(r.at, tag)}`)} disabled={busy} onClick={() => remove(r.id).catch(fail)}>
                  <Trash size={14} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
