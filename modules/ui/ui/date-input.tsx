"use client";
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { useLayoutSync } from "./effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "./select";
import { DatePart } from "./date-part";
import { useEffectEvent, useRef, useState } from "react";
import { CalendarBlank, Plus } from "@phosphor-icons/react";
import { DatePickerPanel } from "./date-picker";
import { serverMessage } from "@/modules/i18n/server-message";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import {
  browserZone,
  dateInZone,
  nowInZone,
  isTimed,
  fieldValue,
  dateToSave,
  draftDateValue,
  repeatedLocalTime,
  InvalidDateDraft,
  type TimeChoice,
} from "@/modules/shared/date-values";

export default function DateInput({
  name,
  value,
  disabled,
  onChange,
  commit = "blur",
  timeZone,
  allowTime = true,
  now: offerNow = true,
  calendar = "closed",
}: {
  name: string;
  value: unknown;
  disabled?: boolean;
  timeZone?: string;
  // false: a date property without time ("Mit Uhrzeit" off, #327). A value
  // that has a time keeps it and can lose it; "+ Uhrzeit" is not offered.
  allowTime?: boolean;
  // false: no "Jetzt" button (a property's fixed default value, which has
  // its own dynamic "Jetzt" choice, modules/databases/ui/field-default-editor.tsx).
  now?: boolean;
  onChange: (value: string) => void | Promise<CommandAnswer>;
  commit?: "blur" | "change";
  // The shared month grid (modules/ui/ui/date-picker.tsx, #1137) below the
  // field: shown at first in dialogs that are only about the date,
  // behind "Kalender" elsewhere (a table cell's popover, the record).
  calendar?: "open" | "closed";
}) {
  const t = useT();
  const zone = timeZone || browserZone();
  const [draft, setDraft] = useState(() => fieldValue(value, zone)),
    [timed, setTimed] = useState(isTimed(value)),
    [choice, setChoice] = useState<TimeChoice>("reject"),
    [error, setError] = useState(""),
    [showCalendar, setShowCalendar] = useState(calendar === "open");
  const calendarButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null),
    timeInput = useRef<HTMLInputElement>(null),
    changed = useRef(false),
    last = useRef(value);
  useLayoutSync(() => {
    // Keep unsaved/invalid drafts during the regular background refresh.
    if (value !== last.current) {
      last.current = value;
      setDraft(fieldValue(value, zone));
      setTimed(isTimed(value));
      setChoice("reject");
      setError("");
      changed.current = false;
    }
  }, [value, zone]);
  useLayoutSync(() => {
    input.current?.setCustomValidity(error);
  }, [error]);
  // The draft in two parts: the day ("2026-10-25") and, with a time, the
  // time of day ("09:15"). The stored value stays one ISO text.
  const day = draft.slice(0, 10),
    time = timed ? draft.slice(11) : "";
  function resolve(text: string, mode: boolean, occurrence: TimeChoice) {
    try {
      return draftDateValue(text, mode, occurrence, value, zone);
    } catch (e) {
      if (e instanceof InvalidDateDraft)
        throw new Error(t("Bitte ein gültiges Datum eingeben.", "Please enter a valid date."));
      // modules/shared/date-values.ts words its errors in German, like the server.
      if (e instanceof Error) throw new Error(serverMessage(e.message));
      throw e;
    }
  }
  function update(text: string, mode = timed, occurrence = choice) {
    setDraft(text);
    setTimed(mode);
    setChoice(occurrence);
    changed.current = true;
    try {
      const next = resolve(text, mode, occurrence);
      setError("");
      if (commit === "change")
        Promise.resolve(onChange(next)).catch((error) => {
          throw error;
        });
    } catch (e) {
      setError(serverMessage(errorMessage(e) ?? ""));
    }
  }
  const failed = () =>
    new Error(t("Datum konnte nicht gespeichert werden. Bitte erneut versuchen.", "The date could not be saved. Please try again."));
  async function save(text = draft, mode = timed, occurrence = choice) {
    if (commit !== "blur" || !changed.current) return;
    // Taken before the request: the unmount below must not send it again.
    changed.current = false;
    try {
      const next = dateToSave(resolve(text, mode, occurrence), value);
      if (next !== null) {
        const result = await onChange(next);
        if (result === null || result === false) throw failed();
      }
      setError("");
    } catch (e) {
      changed.current = true;
      setError(serverMessage(errorMessage(e) ?? ""));
    }
  }
  // A change still pending when the editor goes away is saved then, as in
  // the plain cell fields (modules/databases/ui/cell-input.tsx): a table cell's
  // popover (modules/databases/ui/cell-popover.tsx) closes on a press elsewhere right
  // after blurring the field, and where that blur dispatches no event (the
  // phone runs of the browser specs in CI's Chromium) the edit was dropped,
  // with no request at all. A draft that
  // cannot be read is not saved; a dropped edit (Escape) is ignored by the
  // popover.
  const savePending = useEffectEvent(() => {
    if (commit !== "blur" || !changed.current) return;
    changed.current = false;
    try {
      const next = dateToSave(draftDateValue(draft, timed, choice, value, zone), value);
      if (next !== null) Promise.resolve(onChange(next)).catch(() => console.warn("Date save failed on close"));
    } catch {
      // Unreadable: nothing to save.
    }
  });
  const [saveOnUnmount] = useState(() => (element: HTMLDivElement | null) => {
    if (!element) return;
    return () => savePending();
  });
  // "Datum entfernen": saves "" at once. A pending draft is dropped, so the
  // blur that follows cannot bring the old date back. The time goes with
  // the date: the field is all-day again (#314).
  async function clear(keyboard: boolean) {
    const before = draft,
      wasTimed = timed;
    setDraft("");
    setTimed(false);
    setChoice("reject");
    setError("");
    changed.current = false;
    // Keyboard users keep their place; a tap must not focus the date input,
    // that would open the picker again (iOS, Android).
    if (keyboard) input.current?.focus({ preventScroll: true });
    if (dateToSave("", value) === null) return;
    const result = await onChange("");
    if (result === null || result === false) {
      setDraft(before);
      setTimed(wasTimed);
      setError(failed().message);
    }
  }
  // A day picked in the calendar: the time stays; saved at once, as the
  // phone's date sheet does (a pick is a choice, not a draft being typed).
  function pickDay(next: string) {
    const text = timed ? `${next}T${time || "09:00"}` : next;
    update(text);
    if (commit === "blur") save(text, timed, choice).catch((e: Error) => setError(serverMessage(e.message)));
  }
  // "+ Uhrzeit" / "Uhrzeit entfernen": one button in the same place, so
  // removing keeps the focus on it; adding moves it to the new time field.
  // A new time starts at 09:00 (on today without a date).
  function toggleTime() {
    if (timed) update(day, false, "reject");
    else {
      update(`${day || dateInZone(zone)}T09:00`, true, "reject");
      requestAnimationFrame(() => timeInput.current?.focus({ preventScroll: true }));
    }
  }
  // "Jetzt" (#904): today and the current time in the field's zone, filled
  // in once and editable like any other value – no automatic timestamp.
  // The native time field takes no letters, so there is no typed "jetzt".
  // Keyboard users go on in the time field (Enter saves in a table cell); a
  // tap keeps the focus on the button, so no picker opens.
  function setNow(keyboard: boolean) {
    const { local, occurrence } = nowInZone(zone);
    update(local, true, occurrence);
    if (keyboard) requestAnimationFrame(() => timeInput.current?.focus({ preventScroll: true }));
  }
  return (
    <div
      ref={saveOnUnmount}
      className="date-input"
      // iOS shows an empty date field as a blank box; the stylesheet puts
      // this hint in it on touch screens (app/globals.css, .date-input).
      data-placeholder={draft || disabled ? undefined : t("Datum wählen", "Pick a date")}
      onBlur={async (e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          await save();
      }}
      onKeyDown={(e) => {
        // Alt+↓ in the field opens the calendar, as in a select.
        if (e.altKey && e.key === "ArrowDown" && e.target === input.current && !disabled) {
          e.preventDefault();
          setShowCalendar(true);
        }
      }}
    >
      <DatePart
        ref={input}
        aria-label={name}
        type="date"
        min="0001-01-01"
        max="9999-12-31"
        disabled={disabled}
        value={day}
        aria-invalid={!!error}
        // Emptied by hand, the field is all-day again (like "Datum entfernen").
        onChange={(e) => {
          const next = e.target.value;
          if (!timed) update(next);
          else if (next) update(`${next}T${time}`);
          else update("", false, "reject");
        }}
      />
      {timed && (
        <DatePart
          ref={timeInput}
          className="date-time"
          aria-label={t(`${name}: Uhrzeit`, `${name}: Time`)}
          type="time"
          // Seconds and milliseconds only for a time that has them ("08:30",
          // not "08:30:00.000"); they are kept as they are.
          step={time.length > 5 ? "0.001" : undefined}
          disabled={disabled}
          value={time}
          aria-invalid={!!error}
          onChange={(e) => update(`${day || dateInZone(zone)}T${e.target.value}`)}
        />
      )}
      {!disabled && (
        <span className="date-actions flex flex-wrap gap-fixed-6">
          <button
            ref={calendarButton}
            type="button"
            className="date-clear self-start w-fit date-calendar-toggle"
            aria-label={t(`Kalender für ${name}`, `Calendar for ${name}`)}
            aria-expanded={showCalendar}
            title={showCalendar ? t("Kalender ausblenden", "Hide the calendar") : t("Im Kalender wählen", "Pick in the calendar")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowCalendar((v) => !v);
            }}
          >
            <CalendarBlank size={12} aria-hidden="true" />
            {t("Kalender", "Calendar")}
          </button>
          {offerNow && allowTime && (
            <button
              type="button"
              className="date-clear self-start w-fit date-now"
              aria-label={t(`Jetzt: ${name}`, `Now: ${name}`)}
              title={t("Heutiges Datum und aktuelle Uhrzeit einsetzen", "Fill in today's date and the current time")}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setNow(e.detail === 0);
              }}
            >
              {t("Jetzt", "Now")}
            </button>
          )}
          {draft && (
            <button
              type="button"
              className="date-clear self-start w-fit"
              // The accessible name starts with the visible text (WCAG 2.5.3).
              aria-label={t(`Datum entfernen: ${name}`, `Remove date: ${name}`)}
              title={t("Datum entfernen", "Remove date")}
              // A tap must not reach the date input: inside a <label> WebKit
              // hands the click on to it, which opens the picker and keeps the date.
              onClick={async (e) => {
                e.preventDefault();
                e.stopPropagation();
                await clear(e.detail === 0);
              }}
            >
              {t("Datum entfernen", "Remove date")}
            </button>
          )}
          {/* Without time (#327) only while the stored value has one: the
              button stays in place after "Uhrzeit entfernen" (keeping the
              focus, and undoing it until saved). */}
          {(allowTime || timed || isTimed(value)) && (
            <button
              type="button"
              className={`date-clear self-start w-fit date-time-toggle gap-fixed-3${timed ? "" : " date-time-add"}`}
              aria-label={
                timed
                  ? t(`Uhrzeit entfernen: ${name}`, `Remove time: ${name}`)
                  : t(`Uhrzeit hinzufügen: ${name}`, `Add time: ${name}`)
              }
              title={
                timed
                  ? t("Nur das Datum behalten", "Keep only the date")
                  : t("Eine Uhrzeit zum Datum hinzufügen", "Add a time to the date")
              }
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleTime();
              }}
            >
              {timed ? (
                t("Uhrzeit entfernen", "Remove time")
              ) : (
                <>
                  <Plus size={11} weight="bold" aria-hidden="true" />
                  {t("Uhrzeit", "Time")}
                </>
              )}
            </button>
          )}
        </span>
      )}
      {showCalendar && !disabled && (
        <DatePickerPanel
          className="date-input-calendar"
          value={day || null}
          today={dateInZone(zone)}
          showToday={calendar === "open" && !(offerNow && allowTime)}
          onPick={pickDay}
          onEscape={
            calendar === "open"
              ? undefined
              : () => {
                  setShowCalendar(false);
                  calendarButton.current?.focus({ preventScroll: true });
                }
          }
        />
      )}
      {timed && <small>{t("Zeitzone:", "Time zone:")}{" "}{zone}</small>}
      {/* Only for a time the clock change repeats (or one already chosen). */}
      {timed && (choice !== "reject" || repeatedLocalTime(draft, zone)) && (
        <Select
          aria-label={t(`${name}: Zeitumstellung`, `${name}: clock change`)}
          disabled={disabled}
          value={choice}
          onChange={(e) => update(draft, timed, z.enum(["reject", "earlier", "later"]).parse(e.target.value))}
        >
          <option value="reject">{t("Doppelte Uhrzeit: nachfragen", "Repeated time: ask")}</option>
          <option value="earlier">{t("Erstes Vorkommen", "First occurrence")}</option>
          <option value="later">{t("Zweites Vorkommen", "Second occurrence")}</option>
        </Select>
      )}
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
