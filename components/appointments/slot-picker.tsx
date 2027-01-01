"use client";
// Choosing a free time (#1655): a month of days, the times of the chosen
// one, and the visitor's time zone. The page only learns which times are
// free (`load`), so a day without any is simply not to be chosen. Used to
// book and to move an appointment.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { GlobeSimple } from "@phosphor-icons/react";
import { clockOptions } from "@/lib/clock";
import { addMonths } from "@/lib/date-grid";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { CalendarGrid } from "../calendar-grid";
import { useT } from "../i18n";
import { Select } from "../select";
import { LoadState } from "../load-state";
import { localOf, timeZones } from "../scheduling/meeting-format";

const DAY = 86_400_000;
const dayIn = (ms: number, zone: string) => localOf(ms, zone).slice(0, 10);
// A month with a day around it, whatever the zone.
const spanOf = (month: string) => ({ from: Math.max(0, Date.parse(`${month}-01T00:00:00Z`) - DAY), to: Date.parse(`${addMonths(`${month}-01`, 1)}T00:00:00Z`) + DAY });

// `back`: the time chosen before, when one returns to choose another one. The
// picker opens on its day and the focus goes there.
export function SlotPicker({ load, zone, onZone, lastDay, start, back = null, onPick }: { load: (from: number, to: number) => Promise<number[]>; zone: string; onZone: (zone: string) => void; lastDay: number; start: number | null; back?: number | null; onPick: (start: number) => void }) {
  const t = useT();
  const id = useId();
  const [now] = useState(() => Date.now());
  const [months, setMonths] = useState<Record<string, number[]>>({});
  const asked = useRef(new Set<string>());
  // Months whose times could not be loaded: not "nothing free".
  const [failed, setFailed] = useState<Record<string, unknown>>({});
  const [month, setMonth] = useState<string | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [day, setDay] = useState(() => (back === null ? null : dayIn(back, zone)));
  const heading = useRef<HTMLHeadingElement>(null);
  const today = dayIn(now, zone),
    last = dayIn(lastDay, zone);
  const fetchMonth = useCallback(
    async (month: string) => {
      asked.current.add(month);
      setFailed(({ [month]: _, ...others }) => others);
      try {
        const { from, to } = spanOf(month);
        const starts = await load(from, to);
        setMonths((m) => ({ ...m, [month]: starts }));
        return starts;
      } catch (e) {
        asked.current.delete(month);
        setFailed((f) => ({ ...f, [month]: e }));
        return null;
      }
    },
    [load],
  );
  // Opens on the month of the day chosen before, else on the first one with a
  // free time; a month that could not be loaded is asked again from there.
  const search = useRef(0);
  const findFirst = async (from?: string) => {
    const run = ++search.current;
    const until = dayIn(lastDay, "UTC").slice(0, 7);
    const order = back === null || from ? [] : [dayIn(back, zone).slice(0, 7)];
    for (let month = from ?? dayIn(now, "UTC").slice(0, 7); month <= until; month = addMonths(`${month}-01`, 1).slice(0, 7)) order.push(month);
    for (const month of order) {
      const starts = await fetchMonth(month);
      if (starts === null || run !== search.current) return;
      if (starts.length) return setFirst(new Date(starts[0]).toISOString());
    }
    setFirst(`${dayIn(now, "UTC").slice(0, 7)}-01`);
  };
  useEffect(() => {
    void findFirst();
    return () => void search.current++;
    // Once: the months after come as they are shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (first && back !== null) heading.current?.focus();
    // Once, when the times are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
  const days = useMemo(() => {
    const out = new Map<string, number[]>();
    for (const ms of [...new Set(Object.values(months).flat())].sort((a, b) => a - b)) {
      const key = dayIn(ms, zone);
      out.set(key, [...(out.get(key) ?? []), ms]);
    }
    return out;
  }, [months, zone]);
  // Another zone may put the times on another day, and the last time of a day
  // may be taken meanwhile: then the next day with a free one.
  const free = [...days.keys()];
  const shown = free.find((d) => !day || d >= day) ?? free.at(-1) ?? null;
  const times = shown ? (days.get(shown) ?? []) : [];
  const zones = useMemo(() => [...new Set([zone, ...timeZones()])], [zone]);
  const dayName = shown && new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${shown}T00:00:00Z`));
  const clock = useMemo(() => new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ timeStyle: "short", timeZone: zone })), [zone]);
  const loading = <p role="status">{t("Freie Zeiten werden geladen …", "Loading free times …")}</p>;
  if (!first) {
    const [stuck] = Object.keys(failed);
    return (
      <LoadState size="sm" error={stuck ? failed[stuck] : null} onRetry={() => void findFirst(stuck)}>
        {loading}
      </LoadState>
    );
  }
  const open = month !== null && !months[month];
  return (
    <div className="booking-picker">
      <div className="booking-calendar">
        <CalendarGrid
          label={t("Tag wählen", "Choose a day")}
          selected={shown}
          focusDay={shown ?? dayIn(Date.parse(first), zone)}
          today={today}
          min={today}
          max={last}
          outsideDays="hide"
          onSelect={setDay}
          onMonthChange={(month) => {
            setMonth(month);
            if (!asked.current.has(month)) void fetchMonth(month);
          }}
          dayState={(d) => (days.has(d) ? { className: "booking-day" } : { disabled: true })}
        />
        <div className="booking-zone">
          <label htmlFor={`${id}-zone`}>
            <GlobeSimple size={16} aria-hidden /> {t("Zeitzone", "Time zone")}
          </label>
          <Select id={`${id}-zone`} value={zone} onChange={(e) => onZone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <section className="booking-times" aria-labelledby={`${id}-day`}>
        <h2 ref={heading} tabIndex={-1} id={`${id}-day`} aria-live="polite">
          {dayName ?? (open ? t("Freie Zeiten", "Free times") : t("Keine freien Zeiten", "No free times"))}
        </h2>
        {open && (
          <LoadState size="sm" error={failed[month] ?? null} onRetry={() => void fetchMonth(month)}>
            {loading}
          </LoadState>
        )}
        {!shown && !open && <p className="muted">{t("Hier ist gerade nichts frei. Schau später noch einmal vorbei.", "Nothing is free here right now. Please look again later.")}</p>}
        <ul>
          {times.map((ms) => (
            <li key={ms}>
              <button type="button" className="button booking-time" aria-pressed={ms === start} onClick={() => onPick(ms)}>
                {clock.format(ms)}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
