"use client";
// Choosing a free time (#1655): a month of days, the times of the chosen
// one, and the visitor's time zone. The page only learns which times are
// free (`load`), so a day without any is simply not to be chosen. Used to
// book and to move an appointment.
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { GlobeSimple } from "@phosphor-icons/react";
import { addMonths } from "@/modules/shared/date-grid";
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { errorText } from "@/modules/platform/error-message";
import { CalendarGrid } from "@/modules/ui/ui/calendar-grid";
import { useT } from "@/modules/i18n/ui/i18n";
import { localOf, timeZones } from "@/modules/ui/ui/meeting-format";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { BOOKING_HEADING, BOOKING_QUIET, PROBLEM } from "./styles";

const DAY = 86_400_000;
const dayIn = (ms: number, zone: string) => localOf(ms, zone).slice(0, 10);
// Days a phone's width holds; free ones are tinted, with a gap between them.
const CALENDAR = "[--calendar-cell:var(--control-touch)] max-[43.8125rem]:justify-self-center max-[43.8125rem]:[--calendar-cell:min(var(--control-touch),calc((100vw-3.75rem)/7))]";
const FREE_DAY = { className: "booking-day border-2 bg-hover bg-clip-padding font-semibold focus-visible:relative focus-visible:z-1" };
const NO_DAY = { disabled: true };
const TIME = "button booking-time min-h-11 w-full aria-pressed:border-primary aria-pressed:bg-blue-light aria-pressed:text-accent-strong hover-hover:hover:border-primary";
// A month with a day around it, whatever the zone.
const spanOf = (month: string) => ({ from: Math.max(0, Date.parse(`${month}-01T00:00:00Z`) - DAY), to: Date.parse(`${addMonths(`${month}-01`, 1)}T00:00:00Z`) + DAY });

export function SlotPicker({ load, zone, onZone, lastDay, start, onPick }: { load: (from: number, to: number, signal?: AbortSignal) => Promise<number[]>; zone: string; onZone: (zone: string) => void; lastDay: number; start: number | null; onPick: (start: number) => void }) {
  const t = useT();
  const id = useId();
  const [now] = useState(() => Date.now());
  const [months, setMonths] = useState<Record<string, number[]>>({});
  const asked = useRef(new Set<string>());
  const [first, setFirst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const today = dayIn(now, zone),
    last = dayIn(lastDay, zone);
  const fetchMonth = useCallback(
    async (month: string, signal?: AbortSignal) => {
      asked.current.add(month);
      try {
        const { from, to } = spanOf(month);
        const starts = await load(from, to, signal);
        setMonths((m) => ({ ...m, [month]: starts }));
        setError(null);
        return starts;
      } catch (e) {
        asked.current.delete(month);
        if (!signal?.aborted) setError(errorText(e));
        return null;
      }
    },
    [load],
  );
  // Opens on the first month with a free time; the months after come as they
  // are shown.
  const findFirst = useCallback(
    async (signal: AbortSignal) => {
      const from = dayIn(now, "UTC").slice(0, 7);
      const until = dayIn(lastDay, "UTC").slice(0, 7);
      for (let month = from; month <= until && !signal.aborted; month = addMonths(`${month}-01`, 1).slice(0, 7)) {
        const starts = await fetchMonth(month, signal);
        if (starts === null) break;
        if (starts.length) return new Date(starts[0]).toISOString();
      }
      return `${from}-01`;
    },
    [fetchMonth, lastDay, now],
  );
  useAbortableTask(findFirst, { onSuccess: setFirst, onError: (e) => setError(e.message) });
  const days = useMemo(() => {
    const out = new Map<string, number[]>();
    for (const ms of [...new Set(Object.values(months).flat())].sort((a, b) => a - b)) {
      const key = dayIn(ms, zone);
      out.set(key, [...(out.get(key) ?? []), ms]);
    }
    return out;
  }, [months, zone]);
  // Another zone may put the times on another day.
  const shown = day && days.has(day) ? day : ([...days.keys()][0] ?? null);
  const times = shown ? (days.get(shown) ?? []) : [];
  const zones = useMemo(() => [...new Set([zone, ...timeZones()])], [zone]);
  const dayName = shown && displayWeekdayDate(Date.parse(`${shown}T00:00:00Z`), LOCALE_TAG, "long", "UTC");
  if (!first)
    return (
      <p role={error ? "alert" : "status"} className={error ? PROBLEM : BOOKING_QUIET}>
        {error ?? t("Freie Zeiten werden geladen …", "Loading free times …")}
      </p>
    );
  return (
    <div className="display-grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[43.875rem]:grid-cols-[auto_minmax(0,1fr)]">
      <div className="display-grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <CalendarGrid
          className={CALENDAR}
          label={t("Tag wählen", "Choose a day")}
          selected={shown}
          focusDay={shown ?? dayIn(Date.parse(first), zone)}
          today={today}
          min={today}
          max={last}
          outsideDays="hide"
          onSelect={setDay}
          onMonthChange={(month) => {
            if (!asked.current.has(month)) fetchMonth(month).catch(console.error);
          }}
          dayState={(d) => (days.has(d) ? FREE_DAY : NO_DAY)}
        />
        <div className="display-grid min-w-0 gap-1">
          <label htmlFor={`${id}-zone`} className="m-0 flex flex-row items-center gap-1 text-sm font-normal text-muted-foreground">
            <GlobeSimple size={16} aria-hidden /> {t("Zeitzone", "Time zone")}
          </label>
          <select id={`${id}-zone`} className="w-full min-w-0 hover-none:min-h-11 pointer-coarse:text-lg" value={zone} onChange={(e) => onZone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </div>
      </div>
      <section className="booking-times flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-day`}>
        <h2 id={`${id}-day`} aria-live="polite" className={BOOKING_HEADING}>
          {dayName ?? t("Keine freien Zeiten", "No free times")}
        </h2>
        {!shown && <p className={BOOKING_QUIET}>{t("Hier ist gerade nichts frei. Schau später noch einmal vorbei.", "Nothing is free here right now. Please look again later.")}</p>}
        <ul className="-m-1 display-grid list-none grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-2 p-1 min-[43.875rem]:max-h-100 min-[43.875rem]:overflow-y-auto">
          {times.map((ms) => (
            <li key={ms}>
              <button type="button" className={TIME} aria-pressed={ms === start} onClick={() => onPick(ms)}>
                {displayTime(ms, zone)}
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className={PROBLEM}>
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
