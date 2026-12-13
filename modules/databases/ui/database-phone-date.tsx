"use client";
import { useLayoutSync } from "@/modules/ui/ui/effects";
// The date sheet on phones (#992): what a date property of the full-screen
// record and of quick add opens. Quick choices as chips (Heute, Morgen,
// Nächste Woche, Kein Datum), a month to tap a day in, a switch for the
// time of day with a 24-hour clock, the
// reminder and the further date choices (recurrence, repeating task) as
// rows, and "Fertig" at the sheet's foot. Every choice is saved at once;
// the values go through modules/shared/date-values.ts like the desktop's date field
// (modules/ui/ui/date-input.tsx). The day arithmetic is in modules/database-model/database-phone.ts.
import { databaseError } from "./database-action";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useId, useRef, useState, type ReactNode } from "react";
import { Bell, CaretLeft, CaretRight, Clock } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG, WEEK_START } from "@/modules/i18n/locale-tag";
import { monthGrid, shiftMonth, weekdayOrder } from "@/modules/shared/journal-nav";
import { browserZone, dateInZone, dateToSave, draftDateValue, fieldValue, isTimed, repeatedLocalTime, InvalidDateDraft, type TimeChoice } from "@/modules/shared/date-values";
import { draftTime, hourLabel, minuteChoices, quickDates, withDay, withTime, type QuickDate } from "@/modules/database-model/database-phone";

export type PhoneReminder = {
  // The chosen offset as the select's value ("" for none).
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

const utc = (day: string) => new Date(`${day}T12:00:00Z`);

export function PhoneDatePanel<ChangeResult>({
  name,
  value,
  allowTime = true,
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
  onChange: (value: string) => ChangeResult;
  reminder?: PhoneReminder | null;
  // Further rows below the reminder (recurrence, repeating task).
  extras?: ReactNode;
  onDone: () => void;
}) {
  const t = useT();
  const timeLabel = useId();
  const zone = browserZone();
  const today = dateInZone(zone);
  const [draft, setDraft] = useState(() => fieldValue(value, zone));
  const [choice, setChoice] = useState<TimeChoice>("reject");
  const [error, setError] = useState("");
  const [month, setMonth] = useState(() => (draft || today).slice(0, 7));
  const last = useRef(value);
  const revision = useRef(0);
  const sending = useRef<string | null>(null);
  useLayoutSync(() => {
    if (value === last.current) return;
    last.current = value;
    revision.current++;
    sending.current = null;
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
      revision.current++;
      sending.current = null;
      if (e instanceof InvalidDateDraft) setError(t("Bitte ein gültiges Datum eingeben.", "Please enter a valid date."));
      else setError(e instanceof Error ? serverMessage(e.message) : databaseError(e));
      return;
    }
    setError("");
    const changed = dateToSave(stored, value);
    if (changed !== null && sending.current === changed) return;
    const request = ++revision.current;
    sending.current = changed;
    if (changed === null) return;
    try {
      const result = await onChange(changed);
      if (request !== revision.current || (result !== null && result !== false)) return;
    } catch (error) {
      if (request !== revision.current) return;
      setDraft(before);
      setError(databaseError(error));
      return;
    } finally {
      if (request === revision.current) sending.current = null;
    }
    setDraft(before);
    setError(t("Datum konnte nicht gespeichert werden. Bitte erneut versuchen.", "The date could not be saved. Please try again."));
  }

  const monthName = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" }).format(utc(`${month}-01`));
  const dayName = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "long", "UTC");
  const weekdays = weekdayOrder(t("Mo Di Mi Do Fr Sa So", "Mo Tu We Th Fr Sa Su").split(" "), WEEK_START);
  const chips: [QuickDate | "none", string][] = [
    ["today", t("Heute", "Today")],
    ["tomorrow", t("Morgen", "Tomorrow")],
    ["nextWeek", t("Nächste Woche", "Next week")],
    ["none", t("Kein Datum", "No date")],
  ];
  return (
    <div className="phone-date flex flex-col gap-[0]">
      <div className="phone-date-chips flex flex-wrap gap-fixed-8 m-[0_0_theme(--spacing-fixed-12)]" role="group" aria-label={t("Schnellauswahl", "Quick choices")}>
        {chips.map(([id, label]) => {
          const target = id === "none" ? "" : quick[id];
          return (
            <button
              key={id}
              type="button"
              className="phone-date-chip flex-[1_1_auto] min-h-fixed-40 p-[0_theme(--spacing-fixed-12)] whitespace-nowrap"
              data-choice={id}
              aria-pressed={id === "none" ? !draft : day === target}
              onClick={() => save(id === "none" ? "" : withDay(draft, target))}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="phone-date-month m-[0_0_theme(--spacing-fixed-14)] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_theme(--spacing-fixed-8)] [background:var(--bg)]" role="group" aria-label={monthName}>
        <div className="phone-date-month-head flex items-center justify-between">
          <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} onClick={() => setMonth(shiftMonth(month, -1))}>
            <CaretLeft size={18} />
          </button>
          <strong aria-live="polite">{monthName}</strong>
          <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} onClick={() => setMonth(shiftMonth(month, 1))}>
            <CaretRight size={18} />
          </button>
        </div>
        <div className="phone-date-grid display-grid grid-cols-7 justify-items-center gap-y-fixed-2">
          {weekdays.map((d) => (
            <span key={d} className="phone-date-weekday p-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-sm)] [font-weight:600]" aria-hidden="true">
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
                  className="phone-date-day w-fixed-44 max-w-full h-fixed-44 p-[0]"
                  aria-label={dayName(utc(d))}
                  aria-pressed={d === day}
                  aria-current={d === today ? "date" : undefined}
                  onClick={() => save(withDay(draft, d))}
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
        <div className="phone-rows flex flex-col [background:var(--bg)] overflow-hidden">
          {(allowTime || timed) && (
            <div className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left">
              <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
                <Clock size={18} aria-hidden />
                <span id={timeLabel}>{t("Uhrzeit", "Time")}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={timed}
                className="sd-switch"
                aria-labelledby={timeLabel}
                checked={timed}
                // Without a time property (#327) only to take a time away.
                disabled={!allowTime && !timed}
                onChange={(e) => save(e.target.checked ? withTime(draft, today, 9, 0) : day, "reject")}
              />
            </div>
          )}
          {timed && time && (
            <div className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-date-time">
              <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0] phone-row-sub text-secondary-text [font-size:var(--text-base)]">{t("Um", "At")}</span>
              <span className="phone-date-time-fields inline-flex items-center gap-fixed-6">
                <Select aria-label={t(`${name}: Stunde`, `${name}: hour`)} value={String(time.hour)} onChange={(e) => save(withTime(draft, today, Number(e.target.value), time.minute), "reject")}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </Select>
                <span aria-hidden="true">:</span>
                <Select aria-label={t(`${name}: Minute`, `${name}: minute`)} value={String(time.minute)} onChange={(e) => save(withTime(draft, today, time.hour, Number(e.target.value)), "reject")}>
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
            <div className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left">
              <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0] phone-row-sub text-secondary-text [font-size:var(--text-base)]">{t("Zeitumstellung", "Clock change")}</span>
              <Select aria-label={t(`${name}: Zeitumstellung`, `${name}: clock change`)} value={choice} onChange={(e) => {
                const next = e.target.value;
                if (next === "earlier" || next === "later" || next === "reject") return save(draft, next);
              }}>
                <option value="reject">{t("Doppelte Uhrzeit: nachfragen", "Repeated time: ask")}</option>
                <option value="earlier">{t("Erstes Vorkommen", "First occurrence")}</option>
                <option value="later">{t("Zweites Vorkommen", "Second occurrence")}</option>
              </Select>
            </div>
          )}
          {reminder && (
            <div className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left">
              <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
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
          {reminder?.hint && <p className="phone-row-note m-[0] p-[0_theme(--spacing-fixed-14)_theme(--spacing-fixed-12)_theme(--spacing-fixed-44)] text-muted-foreground [font-size:var(--text-md)] [line-height:1.45]">{reminder.hint}</p>}
          {extras}
        </div>
      )}
      {timed && <p className="phone-date-zone text-center muted">{t(`Zeitzone: ${zone}`, `Time zone: ${zone}`)}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
        <button type="button" className="button primary" onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
