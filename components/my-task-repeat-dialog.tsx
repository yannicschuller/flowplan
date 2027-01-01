"use client";
// "Wiederholen …" / "Repeat …" in My tasks (#978, lib/my-task-repeat.ts):
// sets, changes or removes the repeat rule of a task or record – the
// choices of the editor's date picker (lib/task-due-picker.ts, #810) and
// of a record's "Wiederkehrende Aufgabe" (components/record-repeat.tsx):
// daily, every weekday, weekly on chosen days, monthly on the due date's
// day or the last day, yearly, every N …, for a task in a document also
// counted from when it is ticked off. Opened from the row's menu, only
// where the person may change it. Nothing is saved before "Speichern".
import { useId, useState } from "react";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { Select } from "./select";
import { SettingsGroup, SettingsRow, SettingsToggle } from "./settings-dialog";
import { REPEAT_WEEKDAYS, formatTaskRepeat, repeatUnit, taskRepeatText, type TaskRepeat } from "@/lib/task-repeat";
import { clampInterval, firstDueOf, nextFollows, repeatChoice, ruleForChoice, toggleWeekday, type RepeatChoice } from "@/lib/my-task-repeat";
import { dueLabel, localToday } from "@/lib/task-due";
import { isoWeekdayOrder } from "@/lib/date-grid";
import { WEEK_START } from "@/lib/locale-tag";

// i18n-table: 2 – [value, German, English]
const CHOICES: [RepeatChoice, string, string][] = [
  ["", "Nicht wiederholen", "Does not repeat"],
  ["daily", "Täglich", "Daily"],
  ["weekdays", "Werktags (Mo–Fr)", "Every weekday (Mon–Fri)"],
  ["weekly", "Wöchentlich", "Weekly"],
  ["monthly", "Monatlich", "Monthly"],
  ["yearly", "Jährlich", "Yearly"],
];

export function MyTaskRepeatDialog({
  kind,
  title,
  rule: initial,
  due,
  onClose,
  onSave,
}: {
  kind: "task" | "record";
  // The task's text or the record's title (the dialog's subtitle).
  title: string;
  rule: TaskRepeat | null;
  due: string | null;
  onClose: () => void;
  // The new rule (null: none); true once saved.
  onSave: (rule: TaskRepeat | null) => Promise<boolean>;
}) {
  const t = useT();
  const id = useId();
  const today = localToday();
  const [rule, setRule] = useState<TaskRepeat | null>(initial);
  const [every, setEvery] = useState(String(initial?.interval ?? 1));
  const [busy, setBusy] = useState(false);
  const choice = repeatChoice(rule);
  // The interval as typed so far.
  const current = rule && choice !== "weekdays" ? { ...rule, interval: clampInterval(every) } : rule;
  const changed = (current ? formatTaskRepeat(current) : "") !== (initial ? formatTaskRepeat(initial) : "");
  const pick = (next: TaskRepeat | null) => {
    setRule(next);
    setEvery(String(next?.interval ?? 1));
  };
  const save = async (value: TaskRepeat | null) => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onSave(value)) onClose();
    } finally {
      setBusy(false);
    }
  };
  // A task without a date gets its first one with the rule (the server
  // gives it the same); a record keeps its date, its next counts from today.
  const first = current && kind === "task" ? firstDueOf(current, due, today) : due;
  const next = current ? nextFollows(current, first, today) : null;
  const day = Number((due || today).slice(8, 10));
  return (
    <Modal
      sheet
      open
      onClose={() => !busy && onClose()}
      title={t("Wiederholen", "Repeat")}
      subtitle={title}
      className="my-task-repeat-dialog"
    >
      <form
        className="my-task-repeat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) void save(current);
        }}
      >
        <SettingsGroup>
          <SettingsRow label={t("Wiederholen", "Repeat")}>
            <Select aria-label={t("Wiederholen", "Repeat")} value={choice} disabled={busy} onChange={(e) => pick(ruleForChoice(e.target.value as RepeatChoice, current, due, today))}>
              {CHOICES.map(([key, de, en]) => (
                <option key={key} value={key}>
                  {t(de, en)}
                </option>
              ))}
            </Select>
          </SettingsRow>
          {rule && choice !== "weekdays" && (
            <SettingsRow label={t("Intervall", "Interval")} htmlFor={`${id}-every`}>
              <span className="my-task-repeat-every">
                {t("alle", "every")}
                <input
                  id={`${id}-every`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={99}
                  aria-label={t("Intervall der Wiederholung", "Repeat interval")}
                  value={every}
                  disabled={busy}
                  onChange={(e) => setEvery(e.target.value)}
                  onBlur={() => setEvery(String(clampInterval(every)))}
                />
                {repeatUnit(rule.freq, clampInterval(every), t)}
              </span>
            </SettingsRow>
          )}
          {rule && choice === "weekly" && (
            <SettingsRow label={t("Wochentage", "Weekdays")} hint={rule.weekdays?.length ? undefined : t("Ohne Auswahl: am Wochentag des Datums.", "None chosen: on the weekday of the date.")}>
              <span className="record-repeat-days" role="group" aria-label={t("Wochentage", "Weekdays")}>
                {isoWeekdayOrder(WEEK_START).map((day) => (
                  <button
                    key={day}
                    type="button"
                    className="chip"
                    aria-pressed={rule.weekdays?.includes(day) || false}
                    disabled={busy}
                    onClick={() => setRule(toggleWeekday({ ...rule, interval: clampInterval(every) }, day))}
                  >
                    {t(...REPEAT_WEEKDAYS[day - 1])}
                  </button>
                ))}
              </span>
            </SettingsRow>
          )}
          {rule && choice === "monthly" && (
            <SettingsRow label={t("Tag im Monat", "Day of the month")}>
              <Select
                aria-label={t("Tag im Monat", "Day of the month")}
                value={String(rule.day ?? day)}
                disabled={busy}
                onChange={(e) => setRule({ ...rule, interval: clampInterval(every), day: Number(e.target.value) })}
              >
                {[...new Set([rule.day && rule.day !== 31 ? rule.day : day, 31])].map((n) => (
                  <option key={n} value={String(n)}>
                    {n === 31 ? t("am letzten Tag", "on the last day") : t(`am ${n}.`, `on day ${n}`)}
                  </option>
                ))}
              </Select>
            </SettingsRow>
          )}
          {rule && kind === "task" && (
            <SettingsToggle
              label={t("Ab Erledigung rechnen", "Count from completion")}
              hint={t("Die nächste Aufgabe rechnet ab dem Tag des Abhakens statt ab dem Fälligkeitsdatum.", "The next task counts from the day it is ticked off instead of from the due date.")}
              checked={!!rule.done}
              disabled={busy}
              onChange={(on) => setRule({ ...rule, interval: clampInterval(every), done: on || undefined })}
            />
          )}
        </SettingsGroup>
        {current && (
          <p className="my-task-repeat-summary" role="status">
            <span aria-hidden="true">🔁 </span>
            <strong>{taskRepeatText(current, t)}</strong>
            {!due && first && <> · {t(`Zuerst fällig: ${dueLabel(first)}`, `First due: ${dueLabel(first)}`)}</>}
            <br />
            <span className="muted">
              {kind === "record"
                ? t(`Wenn erledigt, folgt der nächste Eintrag am ${dueLabel(next!)}.`, `Once done, the next record follows on ${dueLabel(next!)}.`)
                : next
                  ? t(`Wenn erledigt, folgt die nächste Aufgabe am ${dueLabel(next)}.`, `Once done, the next task follows on ${dueLabel(next)}.`)
                  : t("Wenn erledigt, folgt die nächste Aufgabe ab dem Tag des Abhakens.", "Once done, the next task follows, counted from the day it was ticked off.")}
            </span>
          </p>
        )}
        {/* Cancel beside Save, "Wiederholung entfernen" apart on the left
            (as "Besitzer und Prüfung", components/page-review.tsx). */}
        <div className="modal-actions">
          {initial && (
            <button type="button" className="button my-task-repeat-remove" disabled={busy} onClick={() => void save(null)}>
              {t("Wiederholung entfernen", "Remove repeat")}
            </button>
          )}
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !changed}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
