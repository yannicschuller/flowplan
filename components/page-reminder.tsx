"use client";
// "Erinnern …" / "Remind me …" (#810, lib/page-reminders.ts): a reminder of
// this page or record at a date and time – in an hour, tomorrow at 9,
// next Monday at 9, or a time of one's own – counted in this device's time
// zone. Below, the person's own reminders of it, to delete. Loaded when
// opened (components/page-reminder-open.ts).
import { clockOptions, formatClockTime } from "@/lib/clock";
import { useEffect, useMemo, useState } from "react";
import { BellRinging, Trash } from "@phosphor-icons/react";
import { choiceKeys } from "./choice-keys";
import { useLocale, useT } from "./i18n";
import { localeTag } from "@/lib/i18n";
import { Modal, api } from "./ui";
import { DateField } from "./date-picker";
import { PAGE_REMINDERS_CHANGED, type PageReminderTarget } from "./page-reminder-open";
import type { PageReminder } from "@/lib/page-reminders";

type Choice = "hour" | "tomorrow" | "monday" | "custom";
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
export const reminderWhen = (at: string | Date, tag: string) =>
  new Date(at).toLocaleString(tag, clockOptions({ weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));

export default function PageReminderDialog({ target, onClose }: { target: PageReminderTarget; onClose: () => void }) {
  const t = useT();
  const tag = localeTag(useLocale());
  const editing = target.edit;
  const [choice, setChoice] = useState<Choice>(editing ? "custom" : "tomorrow");
  const [custom, setCustom] = useState(() => localInput(editing ? new Date(editing.at) : reminderChoice("tomorrow")));
  const [note, setNote] = useState(editing?.note || target.note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mine, setMine] = useState<PageReminder[] | null>(null);
  const load = () =>
    void api<{ reminders: PageReminder[] }>("/api/command", { action: "pageReminder.list", pageId: target.pageId, rowId: target.rowId })
      .then((r) => setMine(r.reminders))
      .catch(() => setMine([]));
  useEffect(load, [target.pageId, target.rowId]);
  const quick = useMemo(
    () =>
      [
        ["hour", t("In 1 Stunde", "In 1 hour")],
        ["tomorrow", t(`Morgen, ${formatClockTime("09:00")}`, `Tomorrow, ${formatClockTime("09:00")}`)],
        ["monday", t(`Nächsten Montag, ${formatClockTime("09:00")}`, `Next Monday, ${formatClockTime("09:00")}`)],
      ] as const,
    [t],
  );
  const at = choice === "custom" ? (custom ? new Date(custom) : null) : reminderChoice(choice);
  const save = async () => {
    if (!at || Number.isNaN(at.getTime())) return setError(t("Bitte wähle Datum und Uhrzeit.", "Please choose a date and time."));
    setBusy(true);
    setError("");
    try {
      await api("/api/command", {
        action: "pageReminder.set",
        ...(editing ? { id: editing.id } : {}),
        pageId: target.pageId,
        rowId: target.rowId,
        at: at.toISOString(),
        timeZone: zone(),
        note: note.trim(),
      });
      window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    try {
      await api("/api/command", { action: "pageReminder.delete", id });
      window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const others = (mine || []).filter((r) => r.id !== editing?.id);
  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={editing ? t("Erinnerung ändern", "Change reminder") : t("Erinnern …", "Remind me …")}
      subtitle={target.title || t("Ohne Titel", "Untitled")}
      className="page-reminder-dialog"
    >
      <div className="page-reminder-choices" role="radiogroup" aria-label={t("Wann?", "When?")} onKeyDown={choiceKeys}>
        {quick.map(([key, label]) => (
          <button key={key} type="button" role="radio" aria-checked={choice === key} tabIndex={choice === key ? 0 : -1} className="chip" onClick={() => setChoice(key)}>
            {label}
          </button>
        ))}
        <button type="button" role="radio" aria-checked={choice === "custom"} tabIndex={choice === "custom" ? 0 : -1} className="chip" onClick={() => setChoice("custom")}>
          {t("Eigene Zeit …", "Custom …")}
        </button>
      </div>
      {choice === "custom" && (
        <label className="page-reminder-field">
          {t("Datum und Uhrzeit", "Date and time")}
          <DateField type="datetime-local" label={t("Datum und Uhrzeit", "Date and time")} value={custom} min={localInput(new Date())} onChange={setCustom} />
        </label>
      )}
      {at && !Number.isNaN(at.getTime()) && (
        <p className="page-reminder-when" aria-live="polite">
          {t(`Erinnerung am ${reminderWhen(at, tag)}`, `Reminder on ${reminderWhen(at, tag)}`)}
          <small className="muted"> · {zone()}</small>
        </p>
      )}
      <label className="page-reminder-field">
        {t("Notiz (optional)", "Note (optional)")}
        <input type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Woran erinnern?", "What about?")} />
      </label>
      <p className="muted page-reminder-hint">
        {t(
          "Nur für dich – über Posteingang, Push und E-Mail, wie in deinen Benachrichtigungen eingestellt.",
          "Only for you – through the inbox, push and e-mail, as set in your notifications.",
        )}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || !at} onClick={() => void save()}>
          <BellRinging size={15} aria-hidden />
          {editing ? t("Speichern", "Save") : t("Erinnern", "Remind me")}
        </button>
      </div>
      {others.length > 0 && (
        <section className="page-reminder-list" aria-label={t("Deine Erinnerungen hier", "Your reminders here")}>
          <h3>{t("Deine Erinnerungen hier", "Your reminders here")}</h3>
          <ul>
            {others.map((r) => (
              <li key={r.id}>
                <span>
                  {reminderWhen(r.at, tag)}
                  {r.note && <span className="muted"> · {r.note}</span>}
                </span>
                <button type="button" className="icon-button" aria-label={t(`Erinnerung am ${reminderWhen(r.at, tag)} löschen`, `Delete reminder on ${reminderWhen(r.at, tag)}`)} onClick={() => void remove(r.id)}>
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
