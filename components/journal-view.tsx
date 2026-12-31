"use client";
import { useT } from "./i18n";
import { isAutoDayTitle } from "@/lib/journal-title";
import { todayRollFailure } from "@/lib/journal-offline";
import { monthGrid, weekdayOrder } from "@/lib/journal-nav";
import { LOCALE_TAG, WEEK_START, tr } from "@/lib/locale-tag";
import { nextEntryDay } from "@/lib/date-grid";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  ArrowRight,
  CalendarBlank,
  CaretLeft,
  CaretRight,
  ClockCounterClockwise,
  Fire,
  GearSix,
  ListBullets,
  Lock,
  MapPin,
  Notebook,
  SquaresFour,
} from "@phosphor-icons/react";
import {
  JournalReview,
  JournalSettingsDialog,
  moodFaces,
  type JournalSettings,
} from "./journal-parts";
import { deviceOffline, isTransient } from "./ui";
import { useMedia } from "./use-media";
import { TOUCH_PHONE_MEDIA } from "@/lib/phone-media";
import { flash } from "@/lib/motion";
import { localDay } from "./journal-day";

export { localDay, localZone } from "./journal-day";

export type JournalDay = {
  id: string;
  title: string;
  journal_date: string;
  updated_at: string;
  values?: Record<string, number | boolean>;
  place?: string;
  image?: string | null;
  words?: number;
  excerpt?: string;
};
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const shiftDay = (day: string, days: number) => {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const shiftMonths = (day: string, months: number) => {
  const d = utc(day);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
};
const monthName = new Intl.DateTimeFormat(LOCALE_TAG, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat(LOCALE_TAG, {
  weekday: "long",
  timeZone: "UTC",
});
const longDate = new Intl.DateTimeFormat(LOCALE_TAG, {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const shortMonth = new Intl.DateTimeFormat(LOCALE_TAG, {
  month: "short",
  timeZone: "UTC",
});
function relative(day: string, today: string) {
  const diff = Math.round((utc(today).getTime() - utc(day).getTime()) / 864e5);
  if (diff === 0) return tr("Heute", "Today");
  if (diff === 1) return tr("Gestern", "Yesterday");
  return tr(`vor ${diff} Tagen`, `${diff} days ago`);
}
// Days in a row up to today (or yesterday, while today is still open).
export function currentStreak(dates: Set<string>, today: string) {
  let day = dates.has(today) ? today : shiftDay(today, -1);
  let streak = 0;
  while (dates.has(day)) {
    streak++;
    day = shiftDay(day, -1);
  }
  return streak;
}
export function longestStreak(dates: string[]) {
  const sorted = [...new Set(dates)].sort();
  let best = 0;
  let run = 0;
  let previous = "";
  for (const day of sorted) {
    run = previous && shiftDay(previous, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}
// Earlier days worth a look today: a month, half a year and whole years ago.
export function onThisDay(days: JournalDay[], today: string) {
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const found: { label: string; day: JournalDay }[] = [];
  const add = (label: string, date: string) => {
    const day = byDate.get(date);
    if (day) found.push({ label, day });
  };
  add(tr("Vor einer Woche", "A week ago"), shiftDay(today, -7));
  add(tr("Vor einem Monat", "A month ago"), shiftMonths(today, -1));
  add(tr("Vor einem halben Jahr", "Half a year ago"), shiftMonths(today, -6));
  for (let years = 1; years <= 20; years++)
    add(
      years === 1 ? tr("Vor einem Jahr", "A year ago") : tr(`Vor ${years} Jahren`, `${years} years ago`),
      shiftMonths(today, -12 * years),
    );
  return found;
}
function level(words: number) {
  if (words <= 0) return 1;
  if (words < 60) return 1;
  if (words < 200) return 2;
  if (words < 500) return 3;
  return 4;
}

export function JournalView({
  pageId,
  workspaceId,
  spaceId,
  days,
  settings,
  editable,
  onOpen,
  onCreateDay,
  onRoll,
  onToday,
  onChanged,
  onError,
  revealDays,
  onRevealed,
}: {
  pageId: string;
  // The journal's workspace and space: saved templates for the day (#316).
  workspaceId?: string;
  spaceId?: string;
  days: JournalDay[];
  settings?: JournalSettings;
  editable: boolean;
  // "Alle Tage …" in the page tree: scroll to the days and focus them.
  revealDays?: boolean;
  onRevealed?: () => void;
  onOpen: (id: string) => void;
  // A past day without an entry, from the calendar (#743); as the day
  // page's month picker does (journal.roll with that day).
  onCreateDay?: (date: string) => void;
  onRoll: (pageId: string, date: string, recreate?: boolean) => Promise<unknown>;
  // Today's entry when the day could not be asked for (offline, #333): the
  // stored page or the entry written on this device.
  onToday?: () => void;
  onChanged: () => Promise<unknown> | void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const today = localDay();
  const current = days.find((d) => d.journal_date === today);
  // Opening the journal makes sure today's page exists.
  const rolled = useRef("");
  // Today's page was deleted: say so instead of waiting for it.
  const [trashed, setTrashed] = useState<string | null>(null);
  // "Beim ersten Schreiben": today is a draft until somebody writes.
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Today's page could not be asked for (no connection): asked again once
  // the connection is back – and, while the device is online all along,
  // after a pause –; meanwhile "Heute" opens the offline entry. A refusal
  // of the server is shown as an error, not as "offline" (#456,
  // todayRollFailure in lib/journal-offline.ts).
  const [unrolled, setUnrolled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const failures = useRef(0);
  // Stops the pending retry (its timer and "online" listener).
  const stopRetry = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRetry.current?.(), []);
  useEffect(() => {
    if (!editable || current || rolled.current === `${pageId}:${today}:${attempt}`)
      return;
    rolled.current = `${pageId}:${today}:${attempt}`;
    void onRoll(pageId, today).then(
      (result) => {
        const r = result as { trashed?: boolean; dayId?: string; draft?: boolean } | null;
        failures.current = 0;
        setUnrolled(false);
        setTrashed(r?.trashed && r.dayId ? r.dayId : null);
        setDraft(r?.draft && r.dayId ? r.dayId : null);
      },
      (error) => {
        const failure = todayRollFailure(deviceOffline(), isTransient(error), ++failures.current);
        setUnrolled(failure.offline);
        if (!failure.offline) {
          onError((error as Error)?.message || String(error));
          return;
        }
        stopRetry.current?.();
        let timer: number | undefined;
        const stop = () => {
          window.removeEventListener("online", again);
          if (timer !== undefined) window.clearTimeout(timer);
          if (stopRetry.current === stop) stopRetry.current = null;
        };
        const again = () => {
          stop();
          setAttempt((n) => n + 1);
        };
        window.addEventListener("online", again);
        if (failure.retryIn !== null) timer = window.setTimeout(again, failure.retryIn);
        stopRetry.current = stop;
      },
    );
  }, [editable, current, pageId, today, onRoll, onError, attempt]);
  const todayId = current?.id || (!trashed && draft) || null;
  const offlineToday = !todayId && unrolled && !!onToday;
  const [layout, setLayout] = useState<"list" | "calendar">(() => {
    try {
      return localStorage.getItem("flowplan:journal-layout") === "calendar" ? "calendar" : "list";
    } catch {
      return "list";
    }
  });
  const chooseLayout = (next: "list" | "calendar") => {
    setLayout(next);
    if (next === "list") setShownDay(null);
    try {
      localStorage.setItem("flowplan:journal-layout", next);
    } catch {}
  };
  // The day whose month the heatmap shows on phones; `at` tells one tap from
  // the next. For this visit only: the layout chosen above stays the choice.
  const [shownDay, setShownDay] = useState<{ date: string; at: number } | null>(null);
  const showMonth = (date: string) => {
    setLayout("calendar");
    setShownDay((was) => ({ date, at: (was?.at ?? 0) + 1 }));
  };
  const [review, setReview] = useState(false);
  const daysRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!revealDays) return;
    daysRef.current?.scrollIntoView({ block: "start" });
    daysRef.current?.focus({ preventScroll: true });
    onRevealed?.();
  }, [revealDays, onRevealed]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const trackers = settings?.trackers || [];
  const mood = trackers.find((t) => t.kind === "mood");
  const past = days.filter((d) => d.journal_date !== today);
  const months = new Map<string, JournalDay[]>();
  for (const day of past) {
    const key = day.journal_date.slice(0, 7);
    months.set(key, [...(months.get(key) || []), day]);
  }
  // Days that count for the streak: something written or tracked.
  const written = useMemo(
    () =>
      days.filter(
        (d) => (d.words || 0) > 0 || Object.keys(d.values || {}).length > 0 || d.image,
      ),
    [days],
  );
  const writtenDates = useMemo(() => new Set(written.map((d) => d.journal_date)), [written]);
  const streak = currentStreak(writtenDates, today);
  const best = longestStreak([...writtenDates]);
  const totalWords = days.reduce((sum, d) => sum + (d.words || 0), 0);
  const memories = onThisDay(past, today);

  return (
    <div className="journal">
      <div className="journal-toolbar">
        <div className="journal-layout" role="group" aria-label={t("Darstellung", "Display")}>
          <button
            type="button"
            className={layout === "list" ? "active" : ""}
            aria-pressed={layout === "list"}
            onClick={() => chooseLayout("list")}
          >
            <ListBullets size={16} /> {t("Liste", "List")}
          </button>
          <button
            type="button"
            className={layout === "calendar" ? "active" : ""}
            aria-pressed={layout === "calendar"}
            onClick={() => chooseLayout("calendar")}
          >
            <SquaresFour size={16} /> {t("Kalender", "Calendar")}
          </button>
        </div>
        <span className="journal-toolbar-gap" />
        <button type="button" className="button" onClick={() => setReview(true)}>
          <ClockCounterClockwise size={16} /> {t("Rückblick", "Review")}
        </button>
        {settings?.locked && (
          <button
            type="button"
            className="icon-button"
            aria-label={t("Journal jetzt sperren", "Lock journal now")}
            title={t("Journal jetzt sperren", "Lock journal now")}
            onClick={async () => {
              const { api } = await import("./ui");
              await api("/api/command", { action: "journal.relock", pageId });
              // The other tabs of this browser show the lock screen too.
              const { announceLock } = await import("@/lib/unlock-signal");
              announceLock(`journal:${pageId}`);
              await onChanged();
            }}
          >
            <Lock size={18} />
          </button>
        )}
        {editable && settings && (
          <button
            type="button"
            className="icon-button"
            aria-label={t("Journal einrichten", "Set up journal")}
            title={t("Journal einrichten", "Set up journal")}
            onClick={() => setSettingsOpen(true)}
          >
            <GearSix size={18} />
          </button>
        )}
      </div>
      <button
        type="button"
        className={`journal-today${(!current && todayId) || offlineToday ? " draft" : ""}`}
        disabled={!todayId && !offlineToday}
        // Not written yet: the way "Heute" everywhere goes (onToday) – a
        // draft online, the entry on this device offline.
        onClick={() => (current ? onOpen(current.id) : onToday ? onToday() : todayId && onOpen(todayId))}
      >
        <span className="journal-today-date" aria-hidden="true">
          <small>{shortMonth.format(utc(today))}</small>
          <strong>{Number(today.slice(8))}</strong>
        </span>
        <span className="journal-today-text">
          <small>{t("Heute", "Today")}</small>
          <strong>{weekday.format(utc(today))}</strong>
          <span>
            {current
              ? current.excerpt || t("Schreib auf, was ansteht und was passiert ist.", "Write down what is coming up and what happened.")
              : todayId
                ? t("Noch nichts geschrieben – die Seite entsteht mit deinem ersten Eintrag.", "Nothing written yet – the page is created with your first entry.")
              : offlineToday
                ? t("Du bist offline – schreib trotzdem: Die Seite entsteht, sobald die Verbindung zurück ist.", "You're offline – write anyway: the page is created once the connection is back.")
              : trashed
                ? t("Die Seite für heute liegt im Papierkorb.", "Today's page is in the trash.")
                : editable
                  ? t("Die Seite für heute wird erstellt …", "Creating today's page …")
                  : t("Für heute gibt es noch keinen Eintrag.", "There is no entry for today yet.")}
          </span>
        </span>
        {(todayId || offlineToday) && (
          <span className="journal-today-open">
            {current ? t("Öffnen", "Open") : t("Schreiben", "Write")}{" "}<ArrowRight size={16} />
          </span>
        )}
      </button>

      {!current && trashed && editable && (
        <div className="journal-trashed" role="status">
          <span>{t("Du hast die heutige Seite gelöscht.", "You deleted today's page.")}</span>
          <button
            type="button"
            className="button primary compact"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onRoll(pageId, today, true);
                setTrashed(null);
              } catch (e) {
                onError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Neu erstellen", "Create again")}
          </button>
          <button
            type="button"
            className="button compact"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const { api } = await import("./ui");
                await api("/api/command", { action: "page.restore", pageId: trashed });
                setTrashed(null);
                await onChanged();
              } catch (e) {
                onError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Aus dem Papierkorb holen", "Restore from trash")}
          </button>
        </div>
      )}
      {days.length > 0 && (
        <section className="journal-stats" aria-label={t("Schreibstatistik", "Writing statistics")}>
          <div className="journal-stat">
            <Fire size={18} weight={streak ? "fill" : "regular"} className={streak ? "hot" : ""} />
            <strong>{streak}</strong>
            <span>{streak === 1 ? t("Tag in Folge", "day in a row") : t("Tage in Folge", "days in a row")}</span>
          </div>
          <div className="journal-stat">
            <strong>{best}</strong>
            <span>{t("längste Serie", "longest streak")}</span>
          </div>
          <div className="journal-stat">
            <strong>{written.length}</strong>
            <span>{written.length === 1 ? t("Eintrag", "entry") : t("Einträge", "entries")}</span>
          </div>
          <div className="journal-stat">
            <strong>{totalWords.toLocaleString(LOCALE_TAG)}</strong>
            <span>{t("Wörter", "words")}</span>
          </div>
          <Heatmap days={days} today={today} onOpen={onOpen} onMonth={showMonth} />
        </section>
      )}

      {memories.length > 0 && (
        <section className="journal-memories" aria-label={t("An diesem Tag", "On this day")}>
          <h2>{t("An diesem Tag", "On this day")}</h2>
          <div className="journal-memory-list">
            {memories.map(({ label, day }) => (
              <button key={day.id} type="button" className="journal-memory" onClick={() => onOpen(day.id)}>
                {day.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={day.image} alt="" loading="lazy" />
                )}
                <span>
                  <small>{label}</small>
                  <strong>{longDate.format(utc(day.journal_date))}</strong>
                  {day.excerpt && <em>{day.excerpt}</em>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <TrackerTrends days={days} today={today} trackers={trackers} />

      <div ref={daysRef} className="journal-days" tabIndex={-1} aria-label={t("Alle Tage", "All days")} role="region">
      {layout === "calendar" ? (
        <JournalCalendar key={shownDay?.at ?? 0} show={shownDay?.date} days={days} today={today} mood={mood?.id} onOpen={onOpen} onCreate={editable ? onCreateDay : undefined} />
      ) : past.length ? (
        [...months].map(([key, list]) => (
          <section className="journal-month" key={key}>
            <h2>{monthName.format(utc(`${key}-01`))}</h2>
            <ul>
              {list.map((day) => {
                const face = mood && typeof day.values?.[mood.id] === "number"
                  ? moodFaces[(day.values[mood.id] as number) - 1]
                  : null;
                return (
                  <li key={day.id}>
                    <button type="button" onClick={() => onOpen(day.id)}>
                      <span className="journal-day-number">
                        {Number(day.journal_date.slice(8))}
                      </span>
                      <span className="journal-day-name">
                        {weekday.format(utc(day.journal_date))}
                        {!isAutoDayTitle(day.title, day.journal_date, settings?.options?.dayTitleCustom) && (
                          <small>{day.title}</small>
                        )}
                        {day.excerpt && <span className="journal-day-excerpt">{day.excerpt}</span>}
                        {day.place && (
                          <span className="journal-day-place">
                            <MapPin size={12} /> {day.place}
                          </span>
                        )}
                      </span>
                      {day.image && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img className="journal-day-thumb" src={day.image} alt="" loading="lazy" />
                      )}
                      <span className="journal-day-when">
                        {face && <span className="journal-day-mood" title={t("Stimmung", "Mood")}>{face}</span>}
                        {relative(day.journal_date, today)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      ) : (
        <p className="journal-empty">
          <CalendarBlank size={18} />
          {t("Frühere Tage erscheinen hier, sobald du an ihnen etwas eingetragen hast.", "Earlier days appear here once you have written something on them.")}
        </p>
      )}
      </div>
      <p className="journal-hint">
        <Notebook size={16} />
        {t("Jeden Tag entsteht hier eine neue Seite. Offene Aufgaben wandern automatisch in den nächsten Tag; Tage ohne eigenen Eintrag verschwinden wieder.", "A new page is created here every day. Open tasks move to the next day automatically; days without an entry of their own disappear again.")}
      </p>
      {review && (
        <JournalReview
          pageId={pageId}
          today={today}
          editable={editable}
          onChanged={onChanged}
          onClose={() => setReview(false)}
          onOpen={(id) => {
            setReview(false);
            onOpen(id);
          }}
          onError={onError}
        />
      )}
      {settingsOpen && settings && (
        <JournalSettingsDialog
          pageId={pageId}
          workspaceId={workspaceId}
          spaceId={spaceId}
          settings={settings}
          todayId={current?.id}
          onClose={() => setSettingsOpen(false)}
          onChanged={onChanged}
          onError={onError}
        />
      )}
    </div>
  );
}

// A year of days as squares, one column per week (Monday on top). Under a
// finger they are too small to hit one day: a tap anywhere shows the month
// as the calendar below, whose days are large enough (#2026).
function Heatmap({
  days,
  today,
  onOpen,
  onMonth,
}: {
  days: JournalDay[];
  today: string;
  onOpen: (id: string) => void;
  onMonth: (date: string) => void;
}) {
  const t = useT();
  const phone = useMedia(TOUCH_PHONE_MEDIA);
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const weekdayIndex = (utc(today).getUTCDay() + 6) % 7;
  const start = shiftDay(today, -(52 * 7 + weekdayIndex));
  const cells: { date: string; day?: JournalDay }[] = [];
  for (let i = 0; i <= 52 * 7 + weekdayIndex; i++) {
    const date = shiftDay(start, i);
    cells.push({ date, day: byDate.get(date) });
  }
  // One stop for Tab, the latest entry first; the arrow keys move from there.
  const [picked, setPicked] = useState<string | null>(null);
  const stop = cells.some((c) => c.day && c.date === picked) ? picked : cells.findLast((c) => c.day)?.date;
  const move = (e: ReactKeyboardEvent<HTMLElement>) => {
    const from = (e.target as HTMLElement).dataset.date;
    if (!from || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Phones leave out the first half of the year.
    const shown = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-date]")].filter((el) => el.offsetParent);
    const next = nextEntryDay(e.key, from, shown.map((el) => el.dataset.date!));
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    shown.find((el) => el.dataset.date === next)?.focus();
  };
  return (
    <div className="journal-heatmap" role="group" aria-label={t("Einträge im letzten Jahr", "Entries in the last year")} onKeyDown={move}>
      {cells.map(({ date, day }) =>
        day ? (
          <button
            key={date}
            type="button"
            className={`level-${level(day.words || 0)}`}
            data-date={date}
            tabIndex={date === stop ? 0 : -1}
            onFocus={() => setPicked(date)}
            title={t(`${longDate.format(utc(date))} · ${(day.words || 0).toLocaleString(LOCALE_TAG)} Wörter`, `${longDate.format(utc(date))} · ${(day.words || 0).toLocaleString(LOCALE_TAG)} words`)}
            aria-label={`${phone ? t(`${longDate.format(utc(date))} im Kalender zeigen`, `Show ${longDate.format(utc(date))} in the calendar`) : t(`${longDate.format(utc(date))} öffnen`, `Open ${longDate.format(utc(date))}`)}, ${day.words === 1 ? t("1 Wort", "1 word") : t(`${(day.words || 0).toLocaleString(LOCALE_TAG)} Wörter`, `${(day.words || 0).toLocaleString(LOCALE_TAG)} words`)}`}
            onClick={() => (phone ? onMonth(date) : onOpen(day.id))}
          />
        ) : (
          <span key={date} className={date > today ? "future" : ""} title={longDate.format(utc(date))} onClick={phone ? () => onMonth(date) : undefined} />
        ),
      )}
    </div>
  );
}

// The last 30 days of every tracker: bars for numbers, dots for yes/no.
function TrackerTrends({
  days,
  today,
  trackers,
}: {
  days: JournalDay[];
  today: string;
  trackers: JournalSettings["trackers"];
}) {
  const t = useT();
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const span = Array.from({ length: 30 }, (_, i) => shiftDay(today, i - 29));
  const shown = trackers
    .map((tracker) => {
      const values = span.map((date) => byDate.get(date)?.values?.[tracker.id]);
      const numbers = values.filter((v): v is number => typeof v === "number");
      const checks = values.filter((v) => v === true).length;
      return { tracker, values, numbers, checks };
    })
    .filter((t) => t.numbers.length || t.checks);
  if (!shown.length) return null;
  return (
    <section className="journal-trends" aria-label={t("Tracker der letzten 30 Tage", "Trackers of the last 30 days")}>
      <h2>{t("Letzte 30 Tage", "Last 30 days")}</h2>
      {shown.map(({ tracker, values, numbers, checks }) => {
        const max =
          tracker.kind === "mood" || tracker.kind === "scale" ? 5 : Math.max(1, ...numbers);
        const average = numbers.length
          ? numbers.reduce((a, b) => a + b, 0) / numbers.length
          : 0;
        return (
          <div className="journal-trend" key={tracker.id}>
            <span className="journal-trend-name">
              {tracker.name}
              <small>
                {tracker.kind === "check"
                  ? t(`${checks} von 30 Tagen`, `${checks} of 30 days`)
                  : tracker.kind === "mood"
                    ? `Ø ${moodFaces[Math.round(average) - 1] || ""} ${average.toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}`
                    : `Ø ${average.toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}${tracker.unit ? ` ${tracker.unit}` : ""}`}
              </small>
            </span>
            <span className="journal-trend-bars" aria-hidden="true">
              {values.map((value, i) => (
                <i
                  key={span[i]}
                  title={`${longDate.format(utc(span[i]))}: ${value === undefined ? "–" : value === true ? t("ja", "yes") : value === false ? t("nein", "no") : value}`}
                  className={tracker.kind === "check" ? (value === true ? "yes" : "no") : value === undefined ? "none" : ""}
                  style={
                    tracker.kind === "check" || typeof value !== "number"
                      ? undefined
                      : { height: `${Math.max(8, (value / max) * 100)}%` }
                  }
                />
              ))}
            </span>
          </div>
        );
      })}
    </section>
  );
}

// A month as a calendar with the first photo of each day.
// The grid is lib/journal-nav.ts monthGrid(), as in the day page's month
// picker (#743): there as here a past day without an entry can be created.
// `show`: the day to start at, in view and with the focus.
function JournalCalendar({
  show,
  days,
  today,
  mood,
  onOpen,
  onCreate,
}: {
  show?: string;
  days: JournalDay[];
  today: string;
  mood?: string;
  onOpen: (id: string) => void;
  onCreate?: (date: string) => void;
}) {
  const t = useT();
  const [month, setMonth] = useState((show ?? today).slice(0, 7));
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!show || !root.current) return;
    root.current.scrollIntoView({ block: "center" });
    const day = root.current.querySelector<HTMLElement>(`[data-day="${show}"]`);
    (day?.matches("button") ? day : root.current).focus({ preventScroll: true });
    flash(day);
  }, [show]);
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const first = `${month}-01`;
  const weekdays = weekdayOrder(t("Mo Di Mi Do Fr Sa So", "Mo Tu We Th Fr Sa Su").split(" "), WEEK_START);
  const cells = monthGrid(month, WEEK_START).flat();
  const move = (n: number) => setMonth(shiftMonths(first, n).slice(0, 7));
  return (
    <section ref={root} className="journal-calendar" tabIndex={-1} aria-label={t("Kalender", "Calendar")}>
      <header>
        <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} onClick={() => move(-1)}>
          <CaretLeft size={16} />
        </button>
        <h2>{monthName.format(utc(first))}</h2>
        <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} onClick={() => move(1)}>
          <CaretRight size={16} />
        </button>
      </header>
      <div className="journal-calendar-grid">
        {weekdays.map((d) => (
          <span key={d} className="journal-calendar-head">{d}</span>
        ))}
        {cells.map((date, i) => {
          if (!date) return <span key={`gap-${i}`} />;
          const day = byDate.get(date);
          const value = day && mood ? day.values?.[mood] : undefined;
          const content = (
            <>
              <b>{Number(date.slice(8))}</b>
              {typeof value === "number" && <em>{moodFaces[value - 1]}</em>}
            </>
          );
          return day ? (
            <button
              key={date}
              type="button"
              data-day={date}
              className={`has-entry${date === today ? " today" : ""}${day.image ? " has-image" : ""}`}
              style={day.image ? { backgroundImage: `url(${day.image})` } : undefined}
              aria-label={t(`${longDate.format(utc(date))} öffnen`, `Open ${longDate.format(utc(date))}`)}
              onClick={() => onOpen(day.id)}
            >
              {content}
            </button>
          ) : onCreate && date <= today ? (
            <button
              key={date}
              type="button"
              data-day={date}
              className={`can-create${date === today ? " today" : ""}`}
              aria-label={t(`Eintrag für ${longDate.format(utc(date))} erstellen`, `Create an entry for ${longDate.format(utc(date))}`)}
              title={t("Eintrag erstellen", "Create entry")}
              onClick={() => onCreate(date)}
            >
              {content}
            </button>
          ) : (
            <span key={date} data-day={date} className={date === today ? "today" : ""}>
              {content}
            </span>
          );
        })}
      </div>
    </section>
  );
}
