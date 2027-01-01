"use client";
// The days of a journal as squares, one column per week (Monday on top): on
// the journal's own page and, folded, above each day (#2015). It starts at
// the first entry and grows to a year; older years are a step away. One Tab
// stop, arrow keys move between the days. The range is worked out in
// lib/journal-overview.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { heatmapCells, heatmapPeriods, periodOf } from "@/lib/journal-overview";

const longDate = new Intl.DateTimeFormat(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const nameOf = (day: string) => longDate.format(new Date(`${day}T00:00:00Z`));
function level(words: number) {
  if (words < 60) return 1;
  if (words < 200) return 2;
  if (words < 500) return 3;
  return 4;
}
const STEPS: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

export function JournalHeatmap({
  days,
  today,
  current,
  onOpen,
  onCreate,
}: {
  // `words` is unknown above a day page: every entry has the same shade.
  days: readonly { id: string; journal_date?: string | null; words?: number }[];
  today: string;
  // The day that is open.
  current?: string;
  onOpen: (id: string) => void;
  // A past day without an entry, as in the calendar (#743).
  onCreate?: (date: string) => void;
}) {
  const t = useT();
  const byDate = useMemo(() => new Map(days.flatMap((d) => (d.journal_date ? [[d.journal_date, d] as const] : []))), [days]);
  const periods = useMemo(() => heatmapPeriods([...byDate.keys()], today), [byDate, today]);
  const [index, setIndex] = useState(() => periodOf(periods, current));
  const shown = Math.min(index, periods.length - 1);
  const period = periods[shown];
  const [focus, setFocus] = useState(current);
  // Another day was opened: its year.
  const seen = useRef(current);
  useEffect(() => {
    if (seen.current === current) return;
    seen.current = current;
    setFocus(current);
    setIndex(periodOf(periods, current));
  }, [current, periods]);
  const cells = useMemo(() => heatmapCells(period), [period]);
  const grid = useRef<HTMLDivElement>(null);
  // Where it does not fit (phones) it scrolls: the open day, else the end.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const open = el.querySelector<HTMLElement>("[aria-current]");
    el.scrollLeft = open ? open.offsetLeft - el.clientWidth / 2 : el.scrollWidth;
  }, [period.key, current]);
  const active = (date: string, state: string) => state === "in" && (byDate.has(date) || (!!onCreate && date <= today));
  const reachable = cells.filter((c) => active(c.date, c.state));
  const stop = reachable.some((c) => c.date === focus) ? focus : reachable.at(-1)?.date;
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[e.key];
    const at = cells.findIndex((c) => c.date === (e.target as HTMLElement).dataset.date);
    if (!step || at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    for (let i = at + step; cells[i]; i += step)
      if (active(cells[i].date, cells[i].state)) return grid.current?.querySelector<HTMLElement>(`[data-date="${cells[i].date}"]`)?.focus();
  };
  const label = period.key === "recent" ? t("Letzte 12 Monate", "Last 12 months") : period.key;
  return (
    <div className="journal-heatmap-box">
      {periods.length > 1 && (
        <div className="journal-heatmap-years">
          <button type="button" className="icon-button" disabled={shown === periods.length - 1} aria-label={t("Früheres Jahr", "Earlier year")} title={t("Früheres Jahr", "Earlier year")} onClick={() => setIndex(shown + 1)}>
            <CaretLeft size={15} />
          </button>
          <strong aria-live="polite">{label}</strong>
          <button type="button" className="icon-button" disabled={shown === 0} aria-label={t("Späteres Jahr", "Later year")} title={t("Späteres Jahr", "Later year")} onClick={() => setIndex(shown - 1)}>
            <CaretRight size={15} />
          </button>
        </div>
      )}
      <div ref={grid} className="journal-heatmap" role="group" aria-label={`${t("Heatmap", "Heatmap")}: ${label}`} onKeyDown={move}>
        {cells.map(({ date, state }) => {
          const day = state === "in" ? byDate.get(date) : undefined;
          const name = nameOf(date);
          if (!active(date, state)) return <span key={date} className={state === "in" ? undefined : state} title={state === "in" ? name : undefined} />;
          const words = day?.words;
          const count = (words ?? 0).toLocaleString(LOCALE_TAG);
          return (
            <button
              key={date}
              type="button"
              data-date={date}
              tabIndex={date === stop ? 0 : -1}
              className={day ? `level-${words === undefined ? 3 : level(words)}` : "can-create"}
              aria-current={date === current ? "date" : undefined}
              title={!day ? t(`${name} · Eintrag erstellen`, `${name} · Create entry`) : words === undefined ? name : t(`${name} · ${count} Wörter`, `${name} · ${count} words`)}
              aria-label={day ? t(`${name} öffnen`, `Open ${name}`) : t(`Eintrag für ${name} erstellen`, `Create an entry for ${name}`)}
              onFocus={() => setFocus(date)}
              onClick={() => (day ? onOpen(day.id) : onCreate!(date))}
            />
          );
        })}
      </div>
    </div>
  );
}
