"use client";
import { journalError } from "./journal-error";
import { displayDate } from "@/modules/shared/display-date";
import { useT } from "@/modules/i18n/ui/i18n";
import { isAutoDayTitle } from "@/modules/journal/journal-title";
import { todayRollFailure } from "@/modules/journal/journal-offline";
import { moodFaces } from "../journal-trackers";
import { monthGrid, shiftDate, weekdayOrder } from "@/modules/shared/journal-nav";
import { LOCALE_TAG, WEEK_START, tr } from "@/modules/i18n/locale-tag";
import { isCellNumber } from "@/modules/database-model/empty-value";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useMemo, useRef, useState } from "react";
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
  type JournalSettings,
} from "./journal-parts";
import { announceLock } from "@/modules/page-locks/unlock-signal";
import { api, deviceOffline, isTransient } from "@/modules/ui/ui/ui";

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
// The user's local calendar day; a new journal day starts at local midnight.
export function localDay(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
// The user's time zone, sent with journal.roll: which day "An diesem Tag
// erledigt" covers when the day before is judged empty (modules/journal/journal.ts).
export function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const shiftDay = shiftDate;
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
const longDate = (date: Date) => displayDate(date, "UTC");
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

type RollResult = Partial<Awaited<ReturnType<typeof import("../journal").rollJournal>>>;

type JournalViewProps = {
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
  onRoll: (pageId: string, date: string, recreate?: boolean) => Promise<RollResult | null>;
  // Today's entry when the day could not be asked for (offline, #333): the
  // stored page or the entry written on this device.
  onToday?: () => void;
  onChanged: () => Promise<void> | void;
  onError: (message: string) => void;
};

export function JournalView(props: JournalViewProps) {
  return <JournalPage key={props.pageId} {...props} />;
}

function JournalPage({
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
}: JournalViewProps) {
  const t = useT();
  const today = localDay();
  const current = days.find((d) => d.journal_date === today);
  // Opening the journal makes sure today's page exists.
  const roll = useLiveRef(async () => onRoll(pageId, today));
  const rolled = useRef<{ key: string; request: ReturnType<typeof onRoll> } | null>(null);
  // Today's page was deleted: say so instead of waiting for it.
  const [trashed, setTrashed] = useState<string | null>(null);
  // "Beim ersten Schreiben": today is a draft until somebody writes.
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Today's page could not be asked for (no connection): asked again once
  // the connection is back – and, while the device is online all along,
  // after a pause –; meanwhile "Heute" opens the offline entry. A refusal
  // of the server is shown as an error, not as "offline" (#456,
  // todayRollFailure in modules/journal/journal-offline.ts).
  const [unrolled, setUnrolled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const failures = useRef(0);
  const loadToday = useCallback(async (signal: AbortSignal, attempt: number) => {
    if (!editable || current || !roll.current) return;
    const key = `${today}:${attempt}`;
    if (rolled.current?.key !== key) rolled.current = { key, request: roll.current() };
    try {
      const result = await rolled.current.request;
      if (signal.aborted) return;
      failures.current = 0;
      setUnrolled(false);
      setTrashed(result?.trashed && result.dayId ? result.dayId : null);
      setDraft(result?.draft && result.dayId ? result.dayId : null);
    } catch (error) {
      if (signal.aborted) return;
      const failure = todayRollFailure(deviceOffline(), isTransient(error), ++failures.current);
      setUnrolled(failure.offline);
      if (!failure.offline) throw error instanceof Error ? error : new Error();
      let timer: number | undefined;
      const stop = () => {
        window.removeEventListener("online", again);
        if (timer !== undefined) window.clearTimeout(timer);
      };
      const again = () => {
        stop();
        setAttempt((n) => n + 1);
      };
      signal.addEventListener("abort", stop, { once: true });
      window.addEventListener("online", again);
      if (failure.retryIn !== null) timer = window.setTimeout(again, failure.retryIn);
    }
  }, [editable, current, today, roll]);
  useAbortableTask(loadToday, { reload: attempt, onError: (error) => onError(journalError(error)) });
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
    try {
      localStorage.setItem("flowplan:journal-layout", next);
    } catch {
      // When storage is blocked or full, the open journal still uses the selected layout.
    }
  };
  const [review, setReview] = useState(false);
  const reveal = useCallback((node: HTMLDivElement | null) => {
    if (!node || !revealDays) return;
    node.scrollIntoView({ block: "start" });
    node.focus({ preventScroll: true });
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
      <div className="journal-toolbar items-center flex-wrap">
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
        <span className="journal-toolbar-gap flex-1" />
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
              try {
                await api("/api/command", { action: "journal.relock", pageId });
                // The other tabs of this browser show the lock screen too.
                announceLock(`journal:${pageId}`);
                await onChanged();
              } catch (cause) {
                onError(journalError(cause));
              }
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
        className={`journal-today display-grid items-center w-full text-left${(!current && todayId) || offlineToday ? " draft" : ""}`}
        disabled={!todayId && !offlineToday}
        // Not written yet: the way "Heute" everywhere goes (onToday) – a
        // draft online, the entry on this device offline.
        onClick={() => (current ? onOpen(current.id) : onToday ? onToday() : todayId && onOpen(todayId))}
      >
        <span className="journal-today-date display-grid place-items-center w-fixed-58 h-fixed-62 [background:var(--bg)] overflow-hidden [font-variant-numeric:tabular-nums]" aria-hidden="true">
          <small>{shortMonth.format(utc(today))}</small>
          <strong>{Number(today.slice(8))}</strong>
        </span>
        <span className="journal-today-text display-grid gap-fixed-2 min-w-[0]">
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
                  ? t("Die Seite für heute wird angelegt …", "Creating today's page …")
                  : t("Für heute gibt es noch keinen Eintrag.", "There is no entry for today yet.")}
          </span>
        </span>
        {(todayId || offlineToday) && (
          <span className="journal-today-open items-center gap-fixed-6 text-primary [font-weight:600] [font-size:var(--text-md)]">
            {current ? t("Öffnen", "Open") : t("Schreiben", "Write")}{" "}<ArrowRight size={16} />
          </span>
        )}
      </button>

      {!current && trashed && editable && (
        <div className="journal-trashed flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] -mt-fixed-12 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)] [font-size:var(--text-md)] text-secondary-text" role="status">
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
                onError(journalError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Neu anlegen", "Create again")}
          </button>
          <button
            type="button"
            className="button compact"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("/api/command", { action: "page.restore", pageId: trashed });
                setTrashed(null);
                await onChanged();
              } catch (e) {
                onError(journalError(e));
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
        <section className="journal-stats display-grid gap-fixed-10" aria-label={t("Schreibstatistik", "Writing statistics")}>
          <div className="journal-stat display-grid grid-cols-[auto_1fr] items-baseline gap-x-fixed-6 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-variant-numeric:tabular-nums]">
            <Fire size={18} weight={streak ? "fill" : "regular"} className={streak ? "hot" : ""} />
            <strong>{streak}</strong>
            <span>{streak === 1 ? t("Tag in Folge", "day in a row") : t("Tage in Folge", "days in a row")}</span>
          </div>
          <div className="journal-stat display-grid grid-cols-[auto_1fr] items-baseline gap-x-fixed-6 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-variant-numeric:tabular-nums]">
            <strong>{best}</strong>
            <span>{t("längste Serie", "longest streak")}</span>
          </div>
          <div className="journal-stat display-grid grid-cols-[auto_1fr] items-baseline gap-x-fixed-6 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-variant-numeric:tabular-nums]">
            <strong>{written.length}</strong>
            <span>{written.length === 1 ? t("Eintrag", "entry") : t("Einträge", "entries")}</span>
          </div>
          <div className="journal-stat display-grid grid-cols-[auto_1fr] items-baseline gap-x-fixed-6 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-variant-numeric:tabular-nums]">
            <strong>{totalWords.toLocaleString(LOCALE_TAG)}</strong>
            <span>{t("Wörter", "words")}</span>
          </div>
          <Heatmap days={days} today={today} onOpen={onOpen} />
        </section>
      )}

      {memories.length > 0 && (
        <section className="journal-memories" aria-label={t("An diesem Tag", "On this day")}>
          <h2>{t("An diesem Tag", "On this day")}</h2>
          <div className="journal-memory-list display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-220),_1fr))] gap-fixed-10">
            {memories.map(({ label, day }) => (
              <button key={day.id} type="button" className="journal-memory display-grid grid-cols-[auto_1fr] gap-fixed-10 [align-items:start] p-fixed-10 text-left" onClick={() => onOpen(day.id)}>
                {day.image && (
                  <img src={day.image} alt="" loading="lazy" />
                )}
                <span>
                  <small>{label}</small>
                  <strong>{longDate(utc(day.journal_date))}</strong>
                  {day.excerpt && <em>{day.excerpt}</em>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <TrackerTrends days={days} today={today} trackers={trackers} />

      <div ref={reveal} className="journal-days" tabIndex={-1} aria-label={t("Alle Tage", "All days")} role="region">
      {layout === "calendar" ? (
        <JournalCalendar days={days} today={today} mood={mood?.id} onOpen={onOpen} onCreate={editable ? onCreateDay : undefined} />
      ) : past.length ? (
        [...months].map(([key, list]) => (
          <section className="journal-month" key={key}>
            <h2>{monthName.format(utc(`${key}-01`))}</h2>
            <ul>
              {list.map((day) => {
                const value = mood && day.values?.[mood.id];
                const face = isCellNumber(value) ? moodFaces[value - 1] : null;
                return (
                  <li key={day.id}>
                    <button type="button" onClick={() => onOpen(day.id)}>
                      <span className="journal-day-number [font-size:var(--text-section-title)] [font-weight:650] text-right">
                        {Number(day.journal_date.slice(8))}
                      </span>
                      <span className="journal-day-name">
                        {weekday.format(utc(day.journal_date))}
                        {!isAutoDayTitle(day.title, day.journal_date, settings?.options?.dayTitleCustom) && (
                          <small>{day.title}</small>
                        )}
                        {day.excerpt && <span className="journal-day-excerpt block text-muted-foreground [font-size:var(--text-md)] overflow-hidden text-ellipsis whitespace-nowrap max-w-full">{day.excerpt}</span>}
                        {day.place && (
                          <span className="journal-day-place inline-flex items-center gap-fixed-3 [font-size:var(--text-sm)] text-secondary-text">
                            <MapPin size={12} /> {day.place}
                          </span>
                        )}
                      </span>
                      {day.image && (
                        <img className="journal-day-thumb w-fixed-44 h-fixed-44 object-cover rounded-[theme(--spacing-fixed-8)]" src={day.image} alt="" loading="lazy" />
                      )}
                      <span className="journal-day-when">
                        {face && <span className="journal-day-mood text-[length:theme(--spacing-fixed-16)]" title={t("Stimmung", "Mood")}>{face}</span>}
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

// A year of days as squares, one column per week (Monday on top).
function Heatmap({
  days,
  today,
  onOpen,
}: {
  days: JournalDay[];
  today: string;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const weekdayIndex = (utc(today).getUTCDay() + 6) % 7;
  const start = shiftDay(today, -(52 * 7 + weekdayIndex));
  const cells: { date: string; day?: JournalDay }[] = [];
  for (let i = 0; i <= 52 * 7 + weekdayIndex; i++) {
    const date = shiftDay(start, i);
    cells.push({ date, day: byDate.get(date) });
  }
  return (
    <div className="journal-heatmap col-span-full display-grid grid-flow-col grid-rows-[repeat(7,_auto)] auto-cols-fr gap-fixed-3 p-[theme(--spacing-fixed-2)_0_theme(--spacing-fixed-4)]" role="group" aria-label={t("Einträge im letzten Jahr", "Entries in the last year")}>
      {cells.map(({ date, day }) =>
        day ? (
          <button
            key={date}
            type="button"
            className={`level-${level(day.words || 0)}`}
            title={t(`${longDate(utc(date))} · ${(day.words || 0).toLocaleString(LOCALE_TAG)} Wörter`, `${longDate(utc(date))} · ${(day.words || 0).toLocaleString(LOCALE_TAG)} words`)}
            aria-label={t(`${longDate(utc(date))} öffnen`, `Open ${longDate(utc(date))}`)}
            onClick={() => onOpen(day.id)}
          />
        ) : (
          <span key={date} className={date > today ? "future" : ""} title={longDate(utc(date))} />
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
      const numbers = values.filter(isCellNumber);
      const checks = values.filter((v) => v === true).length;
      return { tracker, values, numbers, checks };
    })
    .filter((t) => t.numbers.length || t.checks);
  if (!shown.length) return null;
  return (
    <section className="journal-trends display-grid gap-fixed-8" aria-label={t("Tracker der letzten 30 Tage", "Trackers of the last 30 days")}>
      <h2>{t("Letzte 30 Tage", "Last 30 days")}</h2>
      {shown.map(({ tracker, values, numbers, checks }) => {
        const max =
          tracker.kind === "mood" || tracker.kind === "scale" ? 5 : Math.max(1, ...numbers);
        const average = numbers.length
          ? numbers.reduce((a, b) => a + b, 0) / numbers.length
          : 0;
        return (
          <div className="journal-trend display-grid [align-items:end]" key={tracker.id}>
            <span className="journal-trend-name display-grid [font-size:var(--text-md)] [font-weight:550]">
              {tracker.name}
              <small>
                {tracker.kind === "check"
                  ? t(`${checks} von 30 Tagen`, `${checks} of 30 days`)
                  : tracker.kind === "mood"
                    ? `Ø ${moodFaces[Math.round(average) - 1] || ""} ${average.toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}`
                    : `Ø ${average.toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}${tracker.unit ? ` ${tracker.unit}` : ""}`}
              </small>
            </span>
            <span className="journal-trend-bars display-grid grid-cols-[repeat(30,_1fr)] [align-items:end] gap-fixed-2 h-fixed-34" aria-hidden="true">
              {values.map((value, i) => (
                <i
                  key={span[i]}
                  title={`${longDate(utc(span[i]))}: ${value === undefined ? "–" : value === true ? t("ja", "yes") : value === false ? t("nein", "no") : value}`}
                  className={tracker.kind === "check" ? (value === true ? "yes" : "no") : value === undefined ? "none" : ""}
                  style={
                    tracker.kind === "check" || !isCellNumber(value)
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
// The grid is modules/shared/journal-nav.ts monthGrid(), as in the day page's month
// picker (#743): there as here a past day without an entry can be created.
function JournalCalendar({
  days,
  today,
  mood,
  onOpen,
  onCreate,
}: {
  days: JournalDay[];
  today: string;
  mood?: string;
  onOpen: (id: string) => void;
  onCreate?: (date: string) => void;
}) {
  const t = useT();
  const [month, setMonth] = useState(today.slice(0, 7));
  const byDate = new Map(days.map((d) => [d.journal_date, d]));
  const first = `${month}-01`;
  const weekdays = weekdayOrder(t("Mo Di Mi Do Fr Sa So", "Mo Tu We Th Fr Sa Su").split(" "), WEEK_START);
  const cells = monthGrid(month, WEEK_START).flat();
  const move = (n: number) => setMonth(shiftMonths(first, n).slice(0, 7));
  return (
    <section className="journal-calendar" aria-label={t("Kalender", "Calendar")}>
      <header>
        <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} onClick={() => move(-1)}>
          <CaretLeft size={16} />
        </button>
        <h2>{monthName.format(utc(first))}</h2>
        <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} onClick={() => move(1)}>
          <CaretRight size={16} />
        </button>
      </header>
      <div className="journal-calendar-grid display-grid grid-cols-7 gap-fixed-4">
        {weekdays.map((d) => (
          <span key={d} className="journal-calendar-head [font-size:var(--text-sm)] text-muted-foreground text-center pb-fixed-2">{d}</span>
        ))}
        {cells.map((date, i) => {
          if (!date) return <span key={`gap-${i}`} />;
          const day = byDate.get(date);
          const value = day && mood ? day.values?.[mood] : undefined;
          const content = (
            <>
              <b>{Number(date.slice(8))}</b>
              {isCellNumber(value) && <em>{moodFaces[value - 1]}</em>}
            </>
          );
          return day ? (
            <button
              key={date}
              type="button"
              className={`has-entry${date === today ? " today" : ""}${day.image ? " has-image" : ""}`}
              style={day.image ? { backgroundImage: `url(${day.image})` } : undefined}
              aria-label={t(`${longDate(utc(date))} öffnen`, `Open ${longDate(utc(date))}`)}
              onClick={() => onOpen(day.id)}
            >
              {content}
            </button>
          ) : onCreate && date <= today ? (
            <button
              key={date}
              type="button"
              className={`can-create${date === today ? " today" : ""}`}
              aria-label={t(`Eintrag für ${longDate(utc(date))} anlegen`, `Create an entry for ${longDate(utc(date))}`)}
              title={t("Eintrag anlegen", "Create entry")}
              onClick={() => onCreate(date)}
            >
              {content}
            </button>
          ) : (
            <span key={date} className={date === today ? "today" : ""}>
              {content}
            </span>
          );
        })}
      </div>
    </section>
  );
}
