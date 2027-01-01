"use client";
// The sidebar's Calendar tab (#1082, lib/sidebar-tabs.ts), "agenda first":
// a slim week strip (the full month behind its title, remembered on the
// device) and below it one agenda of the next days – the events of the
// calendars and the scheduled meetings in one list per day, with
// "Jetzt beitreten" on a running meeting. Loaded only when the tab is first
// opened (components/workspace-app.tsx, dynamic import). Its data comes from
// what exists already: the week's events from the start page's calendar
// widget (POST /api/home/data, kind "calendar" – the calendar and timeline
// views of this workspace's databases and synced calendars,
// lib/home-widgets.ts), the meetings from the meetings screen's list
// (GET /api/scheduling/meetings, #953). Shown again after a while, it asks
// once more. A day of the strip scrolls the agenda to it; a day outside
// the agenda (or one without entries) shows on its own.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CalendarBlank, CalendarCheck, CalendarDots, CaretDown, CaretLeft, CaretRight, LinkSimple, PhoneCall } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { WeekNumberCell, WeekNumberHead } from "./week-number";
import { weekNumber } from "@/lib/calendar-week";
import { useWeekNumbers } from "@/lib/week-numbers-pref-client";
import { api } from "./ui";
import { LOCALE_TAG, WEEK_START } from "@/lib/locale-tag";
import { clockOptions } from "@/lib/clock";
import { prefersReducedMotion } from "@/lib/motion";
import { addDays, endOfWeek, moveFocus, startOfWeek } from "@/lib/date-grid";
import { agendaDays, dayOf, entryTime, meetingLive, monthGrid, shiftMonth, weekdayOrder, type AgendaDay, type AgendaEntry } from "@/lib/sidebar-month";
import { localDay, localZone } from "./home/format";
import { meetingHash, type MeetingListItem } from "./scheduling/meeting-format";
import { AGENDA_CONFIG, AGENDA_DAYS, agendaEvents, weekMeetings, type DayEvent, type WidgetAnswer } from "./sidebar-calendar-data";
import { TickBox, canTick, useTicks, type TickTask } from "./calendar-tick";
import { useExternalEvent } from "./external-event-open";
import { calendarSwatch } from "@/lib/calendar-color";
import { pageLocationHash } from "@/lib/page-location";
import { ListSkeleton } from "./skeleton";
import { CALENDAR_CHANGED_EVENT } from "./calendar-wizard-event";
import "@/app/sidebar-calendar.css";

const DAY_MS = 86_400_000;
// Shown again after this long: fresh data.
const STALE_MS = 60_000;
// The full month instead of the week strip, remembered on this device.
const MONTH_KEY = "flowplan.sidebar-calendar-month";
const readMonthOpen = () => {
  try {
    return localStorage.getItem(MONTH_KEY) === "1";
  } catch {
    return false;
  }
};
const storeMonthOpen = (open: boolean) => {
  try {
    if (open) localStorage.setItem(MONTH_KEY, "1");
    else localStorage.removeItem(MONTH_KEY);
  } catch {}
};
const headingId = (day: string) => `sidebar-agenda-${day}`;

export default function SidebarCalendar({
  workspaceId,
  me,
  meetings,
  calls,
  visible,
  onNavigate,
  onError,
}: {
  workspaceId: string;
  me: { id: string; name: string };
  // Scheduled meetings on (#953), calls on (their "Beitreten").
  meetings: boolean;
  calls: boolean;
  // The tab is the one shown.
  visible: boolean;
  // Opens a place of the app (a hash: a record, a meeting, #meetings).
  onNavigate: (hash: string) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  // "Kalenderwochen" (#1904, lib/week-numbers-pref.ts): before each row of the
  // month, in the strip as a first column like it.
  const numbered = useWeekNumbers();
  const [now, setNow] = useState(() => Date.now());
  const today = localDay(new Date(now));
  const [events, setEvents] = useState<{ items: DayEvent[]; calendars: number; total: number; stale: string[]; pending: boolean } | null>(null);
  const [list, setList] = useState<MeetingListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [monthOpen, setMonthOpen] = useState(readMonthOpen);
  // The strip's week (its first day) and the month of the full grid.
  const [week, setWeek] = useState(() => startOfWeek(localDay(), WEEK_START));
  const [shown, setShown] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
  // The day the keyboard is on, and whether it moved into another week or month.
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focusAfter = useRef(false);
  const dates = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    dates.current?.querySelector<HTMLElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [shown, week, focusDay, monthOpen]);
  // A day picked in the strip or the month (YYYY-MM-DD); null: today.
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedData, setPickedData] = useState<{ day: string; items: DayEvent[]; meetings: MeetingListItem[] } | null>(null);
  const loaded = useRef(0);
  const ticks = useTicks(onError);
  const external = useExternalEvent(workspaceId);
  const load = useCallback(async () => {
    // The first load may take what was asked for ahead (the tab hovered).
    const ahead = !loaded.current;
    loaded.current = Date.now();
    setNow(Date.now());
    const asks: Promise<unknown>[] = [
      agendaEvents(workspaceId, ahead).then((answer) => {
        const data = answer.widgets[0]?.ok ? answer.widgets[0].data : undefined;
        const items = data?.items ?? [];
        setEvents({ items, calendars: data?.calendars ?? 0, total: data?.total ?? items.length, stale: data?.stale ?? [], pending: !!data?.pending });
      }),
    ];
    if (meetings) asks.push(weekMeetings(workspaceId, ahead).then((answer) => setList(answer.meetings)));
    const results = await Promise.allSettled(asks);
    setFailed(results.some((r) => r.status === "rejected"));
  }, [workspaceId, meetings]);
  // First shown, and shown again after a while.
  useEffect(() => {
    if (visible && Date.now() - loaded.current > STALE_MS) void load();
  }, [visible, load]);
  // A calendar connected, or its colour changed (#1737) in the settings.
  useEffect(() => {
    const again = () => {
      if (visible) void load();
      else loaded.current = 0;
    };
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
  }, [visible, load]);
  // iCal links that were never read load in the background (#1924): asked
  // again a few times.
  const tries = useRef(0);
  useEffect(() => {
    if (!events?.pending) {
      tries.current = 0;
      return;
    }
    if (!visible || tries.current >= 4) return;
    const timer = window.setTimeout(() => {
      tries.current++;
      void load();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [events, visible, load]);
  // A meeting's call started or ended (#1126): asked again while the tab
  // shows – a meeting whose call runs past its end stays with "Beitreten".
  useEffect(() => {
    if (!visible || !meetings) return;
    let soon = 0;
    const changed = (e: Event) => {
      const keys = (e as CustomEvent<string[] | null>).detail;
      if (keys && !keys.some((k) => k.startsWith("meeting:"))) return;
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void load(), 1000);
    };
    window.addEventListener("flowplan:calls-changed", changed);
    return () => {
      window.clearTimeout(soon);
      window.removeEventListener("flowplan:calls-changed", changed);
    };
  }, [visible, meetings, load]);
  // "Now" moves on while the tab shows: live meetings and the day.
  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [visible]);

  // The agenda: today and the next days. The widget answers at most forty
  // events; when it left some out, the agenda ends with the last day it
  // reached, and a later day is asked for on its own when picked.
  const loadedAll = !!events && (!meetings || !!list);
  const lastDay = useMemo(() => {
    const full = addDays(today, AGENDA_DAYS - 1);
    if (!events || events.total <= events.items.length || !events.items.length) return full;
    const reached = events.items[events.items.length - 1].day;
    return reached < today ? today : reached < full ? reached : full;
  }, [events, today]);
  const agenda: AgendaDay[] = useMemo(() => {
    const days: string[] = [];
    for (let d = today; d <= lastDay; d = addDays(d, 1)) days.push(d);
    return agendaDays({ days, events: events?.items ?? [], meetings: list ?? [], now });
  }, [today, lastDay, events, list, now]);
  const inAgenda = (day: string) => day >= today && day <= lastDay;
  const agendaHas = (day: string) => !!agenda.find((d) => d.day === day)?.entries.length;

  // A picked day the agenda does not show: asked for on its own.
  const selected = picked && picked !== today ? picked : today;
  const ownDay = selected !== today && !(inAgenda(selected) && agendaHas(selected)) ? selected : null;
  const fetchDay = ownDay && !inAgenda(ownDay) ? ownDay : null;
  useEffect(() => {
    if (!fetchDay) return;
    let cancelled = false;
    const from = new Date(`${fetchDay}T00:00:00`).getTime();
    const asks: [Promise<DayEvent[]>, Promise<MeetingListItem[]>] = [
      api<WidgetAnswer>("/api/home/data", {
        workspaceId,
        today: fetchDay,
        zone: localZone(),
        widgets: [{ id: "sidebar-day", kind: "calendar", config: { range: "today", ...AGENDA_CONFIG } }],
      }).then((answer) => (answer.widgets[0]?.ok ? (answer.widgets[0].data?.items ?? []) : [])),
      meetings
        ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + DAY_MS) })}`).then((a) =>
            a.meetings.filter((m) => m.status === "scheduled" && (m.day ?? dayOf(m.start)) === fetchDay),
          )
        : Promise.resolve([]),
    ];
    void Promise.allSettled(asks).then(([items, found]) => {
      if (cancelled) return;
      setPickedData({ day: fetchDay, items: items.status === "fulfilled" ? items.value : [], meetings: found.status === "fulfilled" ? found.value : [] });
      setFailed(items.status === "rejected" || found.status === "rejected");
    });
    return () => {
      cancelled = true;
    };
    // `events`: the tab was read again (a task ticked off, #1924).
  }, [fetchDay, workspaceId, meetings, events]);
  const ownEntries: AgendaEntry[] | null = !ownDay
    ? null
    : inAgenda(ownDay)
      ? loadedAll
        ? (agenda.find((d) => d.day === ownDay)?.entries ?? [])
        : null
      : pickedData?.day === ownDay
        ? // A past day lists its meetings too (not only those still to come).
          agendaDays({ days: [ownDay], events: pickedData.items, meetings: pickedData.meetings, now: 0 })[0].entries
        : null;

  // Days with something on them: the dots of the strip and the month.
  const marked = useMemo(() => {
    const days = new Set(agenda.filter((d) => d.entries.length).map((d) => d.day));
    for (const m of list ?? []) if (m.status === "scheduled") days.add(m.day ?? dayOf(m.start));
    if (pickedData && (pickedData.items.length || pickedData.meetings.length)) days.add(pickedData.day);
    return days;
  }, [agenda, list, pickedData]);

  // A day chosen in the strip or the month: the agenda scrolls to it, or
  // it shows on its own.
  const pick = (day: string) => {
    setPicked(day === today ? null : day);
    setWeek(startOfWeek(day, WEEK_START));
    if (day === today || (inAgenda(day) && agendaHas(day)))
      requestAnimationFrame(() => document.getElementById(headingId(day))?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }));
  };
  const toToday = () => {
    setPicked(null);
    setWeek(startOfWeek(today, WEEK_START));
    const d = new Date(now);
    setShown({ year: d.getFullYear(), month: d.getMonth() + 1 });
  };
  const toggleMonth = () => {
    const open = !monthOpen;
    setMonthOpen(open);
    storeMonthOpen(open);
    // The month opens where the strip was (its picked day, else its week).
    const at = selected >= week && selected <= endOfWeek(week, WEEK_START) ? selected : week;
    if (open) setShown({ year: Number(at.slice(0, 4)), month: Number(at.slice(5, 7)) });
  };
  const step = (by: -1 | 1) => {
    if (monthOpen) setShown(shiftMonth(shown.year, shown.month, by));
    else setWeek(addDays(week, 7 * by));
  };

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const grid = monthGrid(shown.year, shown.month, WEEK_START);
  const shownDays = monthOpen ? grid.weeks.flat().filter((d): d is string => !!d) : weekDays;
  const stop = [selected, today].find((d) => shownDays.includes(d)) ?? shownDays[0];
  const tabStop = focusDay && shownDays.includes(focusDay) ? focusDay : stop;
  // The keyboard of the shared date pickers (lib/date-grid.ts, #1137): one
  // day takes the focus – the picked one, today or the first shown – the
  // arrows move it by a day (and a week in the month), into the next week
  // or month as well; Page Up/Down by a month, Home/End to the week's ends.
  const keyDay = (e: KeyboardEvent<HTMLElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-date]")?.dataset.date;
    if (!from || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!monthOpen && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
    const next = moveFocus(from, e.key, { weekStart: WEEK_START, shift: e.shiftKey });
    if (!next) return;
    e.preventDefault();
    setFocusDay(next);
    const same = e.currentTarget.querySelector<HTMLElement>(`[data-date="${next}"]`);
    if (same) same.focus();
    else {
      focusAfter.current = true;
      if (monthOpen) setShown({ year: Number(next.slice(0, 4)), month: Number(next.slice(5, 7)) });
      else setWeek(startOfWeek(next, WEEK_START));
    }
  };

  const titleDay = monthOpen ? `${shown.year}-${String(shown.month).padStart(2, "0")}-01` : (weekDays.find((d) => d === selected) ?? weekDays[3]);
  const monthName = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric" }).format(new Date(`${titleDay}T12:00:00`));
  const weekday = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "narrow" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const weekdayLong = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const dayLabel = (day: string) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T12:00:00`));
  const dayShort = (day: string) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short", day: "numeric" }).format(new Date(`${day}T12:00:00`));
  const dayHeading = (day: string) =>
    day === today ? `${t("Heute", "Today")} · ${dayShort(day)}` : day === addDays(today, 1) ? `${t("Morgen", "Tomorrow")} · ${dayShort(day)}` : dayShort(day);
  const twelveHour = clockOptions({ timeStyle: "short" }).hourCycle === "h12";
  const time = (ms: number) => new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ timeStyle: "short" })).format(ms);
  const current = monthOpen ? shownDays.includes(today) : weekDays.includes(today);
  const openUrl = (url: string | undefined) => {
    if (url) onNavigate(url.replace(/^\/?#?/, ""));
  };
  const join = (m: { id: string }) =>
    void import("./calls/call-store").then(({ joinCall }) => joinCall({ kind: "meeting", id: m.id }, me, undefined, undefined, { check: true }));
  const connect = () => onNavigate("settings/connections/calendar");
  const dayButton = (day: string, inner: ReactNode) => (
    <button
      type="button"
      className="sidebar-month-day"
      data-date={day}
      tabIndex={day === tabStop ? 0 : -1}
      onFocus={() => setFocusDay(day)}
      aria-label={`${dayLabel(day)}${marked.has(day) ? t(", mit Terminen", ", with events") : ""}`}
      aria-current={day === today ? "date" : undefined}
      aria-pressed={day === selected}
      onClick={() => pick(day)}
    >
      {inner}
    </button>
  );

  const entryRow = (e: AgendaEntry, day: string) => {
    const at = e.timed ? entryTime(e, day) : null;
    const clock = at && time(at.ms);
    const m = e.meeting;
    const live = m ? meetingLive(m, now) : false;
    const task: TickTask | null = e.event?.type === "task" && e.event.pageId ? { pageId: e.event.pageId, rowId: e.event.rowId, title: e.title || t("Ohne Text", "No text"), tick: e.event.tick } : null;
    const done = !!task && ticks.isTicked(task);
    const openEntry = () => {
      const from = e.event;
      if (from?.external)
        external.open({ ...from.external, day: from.day, title: from.title, start: from.start, end: from.end, timed: from.timed, name: from.calendar ?? "", swatch: calendarSwatch({ name: from.calendar ?? "", color: from.color }) });
      else if (task) onNavigate(pageLocationHash({ pageId: task.pageId, ...(task.rowId ? { rowId: task.rowId } : {}) }).replace(/^#/, ""));
      else openUrl(e.url);
    };
    const running = !m && e.timed && e.start! <= now && now < e.end!;
    const inner = (
      <>
        {!task && <span className={`sidebar-agenda-bar ${e.color ? "own" : `tone-${e.tone}`}`} style={e.color ? ({ "--swatch": e.color } as CSSProperties) : undefined} aria-hidden />}
        {!task && <span className={`sidebar-event-time${twelveHour ? " twelve-hour" : ""}`}>{!e.timed ? t("Ganztägig", "All day") : !at ? "…" : at.at === "end" ? t(`bis ${clock}`, `until ${clock}||time`) : clock}</span>}
        <span className="sidebar-event-title">
          <span>{task ? task.title : e.title}</span>
          {(e.source || m) && <small>{m ? t("Meeting", "Meeting") : e.source}</small>}
        </span>
        {(live || running) && <span className="sidebar-event-now">{live ? t("Läuft", "Live||meeting") : t("Jetzt", "Now")}</span>}
      </>
    );
    return (
      <li key={e.key} className={`sidebar-agenda-entry${live || running ? " running" : ""}${task ? ` sidebar-task${done ? " checked" : ""}` : ""}`} data-sidebar-meeting={m?.id}>
        {m ? (
          <a
            href={meetingHash(m.id)}
            className="favorite-nav sidebar-event"
            onClick={(ev) => {
              ev.preventDefault();
              onNavigate(meetingHash(m.id).slice(1));
            }}
          >
            {inner}
          </a>
        ) : (
          <>
            {task && <TickBox title={task.title} checked={done} disabled={!canTick(task)} onTick={() => void ticks.tick(task)} />}
            <button type="button" className="favorite-nav sidebar-event" onClick={openEntry}>
              {inner}
            </button>
          </>
        )}
        {m && live && calls && (
          <button type="button" className="button compact primary sidebar-meeting-join" onClick={() => join(m)}>
            <PhoneCall size={14} aria-hidden /> {t("Jetzt beitreten", "Join now")}
          </button>
        )}
      </li>
    );
  };

  const nothing = loadedAll && agenda.every((d) => !d.entries.length);
  const noCalendar = !!events && !events.calendars;

  return (
    <div className="sidebar-calendar">
      <section className="sidebar-month" aria-label={t("Kalender in der Seitenleiste", "Calendar in the sidebar")}>
        <div className="sidebar-month-head">
          <button type="button" className="sidebar-month-name" aria-expanded={monthOpen} aria-controls="sidebar-calendar-dates" onClick={toggleMonth}>
            <span aria-live="polite">{monthName}</span>
            <CaretDown size={12} aria-hidden className="sidebar-month-caret" />
            <span className="sr-only">{monthOpen ? t(", ganzen Monat zuklappen", ", collapse the month") : t(", ganzen Monat zeigen", ", show the whole month")}</span>
          </button>
          {!current && (
            <button type="button" className="text-button sidebar-month-today" onClick={toToday}>
              {t("Heute", "Today")}
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={monthOpen ? t("Vorheriger Monat", "Previous month") : t("Vorherige Woche", "Previous week")}
            title={monthOpen ? t("Vorheriger Monat", "Previous month") : t("Vorherige Woche", "Previous week")}
            onClick={() => step(-1)}
          >
            <CaretLeft size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={monthOpen ? t("Nächster Monat", "Next month") : t("Nächste Woche", "Next week")}
            title={monthOpen ? t("Nächster Monat", "Next month") : t("Nächste Woche", "Next week")}
            onClick={() => step(1)}
          >
            <CaretRight size={14} />
          </button>
        </div>
        <div id="sidebar-calendar-dates" ref={dates}>
          {monthOpen ? (
            <table className="sidebar-month-grid" onKeyDown={keyDay}>
              <thead>
                <tr>
                  {numbered && <WeekNumberHead className="sidebar-month-week" />}
                  {weekdayOrder(WEEK_START).map((n) => (
                    <th key={n} scope="col" abbr={weekdayLong(n)}>
                      {weekday(n)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.weeks.map((row, w) => (
                  <tr key={w}>
                    {numbered && <WeekNumberCell day={row.find((d) => !!d)!} first={WEEK_START} className="sidebar-month-week" />}
                    {row.map((day, d) => {
                      if (!day) return <td key={d} />;
                      return (
                        <td key={d} className={`${day === today ? "today" : ""}${marked.has(day) ? " marked" : ""}${day === selected && day !== today ? " picked" : ""}`}>
                          {dayButton(day, <span>{Number(day.slice(8))}</span>)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className={`sidebar-week${numbered ? " with-weeks" : ""}`} role="group" aria-label={t("Woche", "Week")} onKeyDown={keyDay}>
              {numbered && (
                <div className="sidebar-week-number" title={t("Kalenderwoche", "Calendar week")}>
                  <span className="sidebar-week-letter" data-letter={t("KW", "W||calendar week")} aria-hidden />
                  <span>
                    <span className="sr-only">{t("Kalenderwoche", "Calendar week")} </span>
                    {weekNumber(week, WEEK_START).week}
                  </span>
                </div>
              )}
              {weekDays.map((day) => (
                <div key={day} className={`sidebar-week-day${day === today ? " today" : ""}${marked.has(day) ? " marked" : ""}${day === selected && day !== today ? " picked" : ""}`}>
                  {dayButton(
                    day,
                    <>
                      <span className="sidebar-week-letter" data-letter={weekday(new Date(`${day}T12:00:00`).getDay())} aria-hidden />
                      <span>{Number(day.slice(8))}</span>
                    </>,
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {ownDay ? (
        <section className="sidebar-agenda" aria-labelledby="sidebar-calendar-day">
          <h3 id="sidebar-calendar-day" className="sidebar-agenda-day sidebar-day-heading">
            <span>{dayLabel(ownDay)}</span>
            <button type="button" className="text-button" onClick={toToday}>
              {t("Zurück zu heute", "Back to today")}
            </button>
          </h3>
          {!ownEntries && !failed && <ListSkeleton rows={2} />}
          {ownEntries && !ownEntries.length && <p className="sidebar-empty">{t("An diesem Tag keine Termine.", "No events on this day.")}</p>}
          {ownEntries && !!ownEntries.length && <ul className="sidebar-agenda-list">{ownEntries.map((e) => entryRow(e, ownDay))}</ul>}
        </section>
      ) : (
        <section className="sidebar-agenda" aria-label={t("Agenda", "Agenda||calendar")}>
          {!loadedAll && !failed && <ListSkeleton rows={2} />}
          {nothing && noCalendar && !meetings && (
            <p className="sidebar-empty">
              {t("Noch kein Kalender.", "No calendar yet.")}{" "}
              <button type="button" className="text-button" onClick={connect}>
                {t("Kalender verbinden", "Connect a calendar")}
              </button>
            </p>
          )}
          {nothing && !(noCalendar && !meetings) && <p className="sidebar-empty">{t("Nichts geplant in den nächsten 7 Tagen.", "Nothing planned in the next 7 days.")}</p>}
          {loadedAll &&
            !nothing &&
            agenda
              .filter((d) => d.day === today || d.entries.length)
              .map((d) => (
                <div key={d.day} className="sidebar-agenda-group">
                  <h3 id={headingId(d.day)} className={`sidebar-agenda-day${d.day === today ? " today" : ""}`}>
                    {dayHeading(d.day)}
                  </h3>
                  {d.entries.length ? (
                    <ul className="sidebar-agenda-list" aria-labelledby={headingId(d.day)}>
                      {d.entries.map((e) => entryRow(e, d.day))}
                    </ul>
                  ) : (
                    <p className="sidebar-empty">{t("Heute keine Termine mehr.", "Nothing more today.")}</p>
                  )}
                </div>
              ))}
        </section>
      )}

      {failed && (
        <p className="sidebar-empty sidebar-calendar-failed">
          <CalendarBlank size={14} aria-hidden /> {t("Der Kalender konnte nicht geladen werden.", "The calendar could not be loaded.")}{" "}
          <button type="button" className="text-button" onClick={() => void load()}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </p>
      )}

      {!!events?.stale.length && (
        <p className="sidebar-empty sidebar-calendar-stale">{t(`Antwortet gerade nicht: ${events.stale.join(", ")}`, `Not answering right now: ${events.stale.join(", ")}`)}</p>
      )}
      {external.dialog}

      <div className="sidebar-calendar-foot">
        <a
          href="#calendars"
          className="sidebar-calendar-link"
          onClick={(e) => {
            e.preventDefault();
            onNavigate("calendars");
          }}
        >
          <CalendarDots size={14} aria-hidden />
          {t("Alle Kalender", "All calendars")}
        </a>
        {meetings && (
          <a
            href="#meetings"
            className="sidebar-calendar-link"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("meetings");
            }}
          >
            <CalendarCheck size={14} aria-hidden />
            {t("Alle Meetings", "All meetings")}
          </a>
        )}
        <a
          href="#settings/connections/calendar"
          className="sidebar-calendar-link"
          onClick={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          <LinkSimple size={14} aria-hidden />
          {t("Kalender verbinden", "Connect a calendar")}
        </a>
      </div>
    </div>
  );
}
