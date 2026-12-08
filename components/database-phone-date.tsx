"use client";
// The date sheet on phones (#992): what a date property of the full-screen
// record and of quick add opens. Quick choices as chips (Heute, Morgen,
// Nächste Woche, Kein Datum), a month to tap a day in, a switch for the
// time of day with hour and minute in the person's clock (#986), the
// reminder and the further date choices (recurrence, repeating task) as
// rows, and "Fertig" at the sheet's foot. Every choice is saved at once;
// the values go through lib/date-values.ts like the desktop's date field
// (components/date-input.tsx). The day arithmetic is in lib/database-phone.ts.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Bell, CaretLeft, CaretRight, Clock } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Select } from "./select";
import { serverMessage } from "@/lib/server-message";
import { LOCALE_TAG, WEEK_START } from "@/lib/locale-tag";
import { currentClockHours } from "@/lib/clock";
import { useClockVersion } from "@/lib/use-clock";
import { monthGrid, shiftMonth, weekdayOrder } from "@/lib/journal-nav";
import { browserZone, dateInZone, dateToSave, draftDateValue, fieldValue, isTimed, repeatedLocalTime, InvalidDateDraft, type TimeChoice } from "@/lib/date-values";
import { draftTime, minuteChoices, quickDates, twelveHours, withDay, withTime, type QuickDate } from "@/lib/database-phone";

export type PhoneReminder = {
  // The chosen offset as the select's value ("" for none).
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

const utc = (day: string) => new Date(`${day}T12:00:00Z`);

export function PhoneDatePanel({
  name,
  value,
  allowTime = true,
  timeFormat,
  onChange,
  reminder,
  extras,
  onDone,
}: {
  name: string;
  value: unknown;
  // false: a date property without a time of day (#327).
  allowTime?: boolean;
  // The property's own clock (#327), else the person's (#986).
  timeFormat?: "24" | "12";
  onChange: (value: string) => unknown;
  reminder?: PhoneReminder | null;
  // Further rows below the reminder (recurrence, repeating task).
  extras?: ReactNode;
  onDone: () => void;
}) {
  const t = useT();
  useClockVersion();
  const timeLabel = useId();
  const zone = browserZone();
  const today = dateInZone(zone);
  const [draft, setDraft] = useState(() => fieldValue(value, zone));
  const [choice, setChoice] = useState<TimeChoice>("reject");
  const [error, setError] = useState("");
  const [month, setMonth] = useState(() => (draft || today).slice(0, 7));
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    setDraft(fieldValue(value, zone));
    setChoice("reject");
  }, [value, zone]);
  const day = draft.slice(0, 10);
  const timed = isTimed(draft);
  const time = draftTime(draft);
  const quick = quickDates(today, WEEK_START);

  async function save(next: string, occurrence: TimeChoice = choice) {
    const before = draft;
    setDraft(next);
    setChoice(occurrence);
    if (next) setMonth(next.slice(0, 7));
    let stored: string;
    try {
      stored = draftDateValue(next, isTimed(next), occurrence, value, zone);
    } catch (e) {
      if (e instanceof InvalidDateDraft) setError(t("Bitte ein gültiges Datum eingeben.", "Please enter a valid date."));
      else setError(serverMessage((e as Error).message));
      return;
    }
    setError("");
    const changed = dateToSave(stored, value);
    if (changed === null) return;
    const result = await onChange(changed);
    if (result === null || result === false) {
      setDraft(before);
      setError(t("Datum konnte nicht gespeichert werden. Bitte erneut versuchen.", "The date could not be saved. Please try again."));
    }
  }

  const twelve = twelveHours(timeFormat, currentClockHours(), new Intl.DateTimeFormat(LOCALE_TAG, { hour: "numeric" }).resolvedOptions().hourCycle?.startsWith("h1") === true);
  const hourLabel = useMemo(() => {
    const format = new Intl.DateTimeFormat(LOCALE_TAG, { hour: "numeric", hourCycle: "h12", timeZone: "UTC" });
    return (h: number) => (twelve ? format.format(new Date(Date.UTC(2026, 0, 1, h))) : String(h).padStart(2, "0"));
  }, [twelve]);
  const monthName = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" }).format(utc(`${month}-01`));
  const dayName = new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const weekdays = weekdayOrder(t("Mo Di Mi Do Fr Sa So", "Mo Tu We Th Fr Sa Su").split(" "), WEEK_START);
  const chips: [QuickDate | "none", string][] = [
    ["today", t("Heute", "Today")],
    ["tomorrow", t("Morgen", "Tomorrow")],
    ["nextWeek", t("Nächste Woche", "Next week")],
    ["none", t("Kein Datum", "No date")],
  ];
  return (
    <div className="phone-date">
      <div className="phone-date-chips" role="group" aria-label={t("Schnellauswahl", "Quick choices")}>
        {chips.map(([id, label]) => {
          const target = id === "none" ? "" : quick[id];
          return (
            <button
              key={id}
              type="button"
              className="phone-date-chip"
              data-choice={id}
              aria-pressed={id === "none" ? !draft : day === target}
              onClick={() => void save(id === "none" ? "" : withDay(draft, target))}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="phone-date-month" role="group" aria-label={monthName}>
        <div className="phone-date-month-head">
          <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} onClick={() => setMonth(shiftMonth(month, -1))}>
            <CaretLeft size={18} />
          </button>
          <strong aria-live="polite">{monthName}</strong>
          <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} onClick={() => setMonth(shiftMonth(month, 1))}>
            <CaretRight size={18} />
          </button>
        </div>
        <div className="phone-date-grid">
          {weekdays.map((d) => (
            <span key={d} className="phone-date-weekday" aria-hidden="true">
              {d}
            </span>
          ))}
          {monthGrid(month, WEEK_START)
            .flat()
            .map((d, i) =>
              d ? (
                <button
                  key={d}
                  type="button"
                  className="phone-date-day"
                  aria-label={dayName.format(utc(d))}
                  aria-pressed={d === day}
                  aria-current={d === today ? "date" : undefined}
                  onClick={() => void save(withDay(draft, d))}
                >
                  {Number(d.slice(8))}
                </button>
              ) : (
                <span key={`gap-${i}`} aria-hidden="true" />
              ),
            )}
        </div>
      </div>
      {(allowTime || timed || reminder || extras) && (
        <div className="phone-rows">
          {(allowTime || timed) && (
            <div className="phone-row">
              <span className="phone-row-label">
                <Clock size={18} aria-hidden />
                <span id={timeLabel}>{t("Uhrzeit", "Time")}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="sd-switch"
                aria-labelledby={timeLabel}
                checked={timed}
                // Without a time property (#327) only to take a time away.
                disabled={!allowTime && !timed}
                onChange={(e) => void save(e.target.checked ? withTime(draft, today, 9, 0) : day, "reject")}
              />
            </div>
          )}
          {timed && time && (
            <div className="phone-row phone-date-time">
              <span className="phone-row-label phone-row-sub">{t("Um", "At")}</span>
              <span className="phone-date-time-fields">
                <Select aria-label={t(`${name}: Stunde`, `${name}: hour`)} value={String(time.hour)} onChange={(e) => void save(withTime(draft, today, Number(e.target.value), time.minute), "reject")}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </Select>
                <span aria-hidden="true">:</span>
                <Select aria-label={t(`${name}: Minute`, `${name}: minute`)} value={String(time.minute)} onChange={(e) => void save(withTime(draft, today, time.hour, Number(e.target.value)), "reject")}>
                  {minuteChoices(time.minute).map((m) => (
                    <option key={m} value={m}>
                      {String(m).padStart(2, "0")}
                    </option>
                  ))}
                </Select>
              </span>
            </div>
          )}
          {timed && (choice !== "reject" || repeatedLocalTime(draft, zone)) && (
            <div className="phone-row">
              <span className="phone-row-label phone-row-sub">{t("Zeitumstellung", "Clock change")}</span>
              <Select aria-label={t(`${name}: Zeitumstellung`, `${name}: clock change`)} value={choice} onChange={(e) => void save(draft, e.target.value as TimeChoice)}>
                <option value="reject">{t("Doppelte Uhrzeit: nachfragen", "Repeated time: ask")}</option>
                <option value="earlier">{t("Erstes Vorkommen", "First occurrence")}</option>
                <option value="later">{t("Zweites Vorkommen", "Second occurrence")}</option>
              </Select>
            </div>
          )}
          {reminder && (
            <div className="phone-row">
              <span className="phone-row-label">
                <Bell size={18} aria-hidden />
                <span>{t("Erinnerung", "Reminder")}</span>
              </span>
              <Select aria-label={t(`Erinnerung für ${name}`, `Reminder for ${name}`)} disabled={reminder.disabled || !draft} value={reminder.value} onChange={(e) => reminder.onChange(e.target.value)}>
                {reminder.options.map((o) => (
                  <option key={o.value} value={o.value} disabled={o.disabled}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {reminder?.hint && <p className="phone-row-note">{reminder.hint}</p>}
          {extras}
        </div>
      )}
      {timed && <p className="phone-date-zone muted">{t(`Zeitzone: ${zone}`, `Time zone: ${zone}`)}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="phone-sheet-footer">
        <button type="button" className="button primary" onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
