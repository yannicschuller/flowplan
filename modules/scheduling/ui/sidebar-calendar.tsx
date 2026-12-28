"use client";
// The sidebar's Calendar tab (#1082, modules/chat/sidebar-tabs.ts), "agenda first":
// a slim week strip (the full month behind its title, remembered on the
// device) and below it one agenda of the next days – the events of the
// calendars and the scheduled meetings in one list per day, with
// "Jetzt beitreten" on a running meeting. Loaded only when the tab is first
// opened (modules/app-shell/ui/workspace-app.tsx, dynamic import). Its data comes from
// what exists already: the week's events from the start page's calendar
// widget (POST /api/home/data, kind "calendar" – the calendar and timeline
// views of this workspace's databases and synced calendars,
// modules/home/home-widgets.ts), the meetings from the meetings screen's list
// (GET /api/scheduling/meetings, #953). Shown again after a while, it asks
// once more. A day of the strip scrolls the agenda to it; a day outside
// the agenda (or one without entries) shows on its own.
import { z } from "zod";
import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CalendarBlank, CalendarCheck, CalendarDots, CaretDown, CaretLeft, CaretRight, LinkSimple, PhoneCall } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { LOCALE_TAG, WEEK_START } from "@/modules/i18n/locale-tag";
import { clockOptions } from "@/modules/ui/clock";
import { addDays, endOfWeek, moveFocus, startOfWeek } from "@/modules/shared/date-grid";
import { agendaDays, dayOf, entryTime, meetingLive, monthGrid, shiftMonth, weekdayOrder, type AgendaDay, type AgendaEntry } from "@/modules/shared/sidebar-month";
import { localDay, localZone } from "@/modules/ui/ui/format";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import type { MeetingListItem } from "@/modules/calls/meetings";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { AGENDA_DAYS, agendaEvents, weekMeetings, type DayEvent, type WidgetAnswer } from "./sidebar-calendar-data";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { CALENDAR_CHANGED_EVENT } from "@/modules/calendar/ui/calendar-wizard-event";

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
  } catch {
    // No storage (private mode): the month stays open for this visit only.
  }
};
const headingId = (day: string) => `sidebar-agenda-${day}`;

// The tab's look (Tailwind; upstream's modules/scheduling/ui/sidebar-calendar.css).
// Kept as hooks: sidebar-calendar, sidebar-month-name, sidebar-month-grid
// (tests/browser, scripts/gallery).
const EMPTY = "sidebar-empty block mx-5.5 mt-0.5 mb-1.5 text-sm text-muted-foreground";
const AGENDA = "mb-1.5";
const AGENDA_DAY = "mx-5.5 mt-2.5 mb-0.5 text-xs font-semibold tracking-normal normal-case";
const AGENDA_LIST = "m-0 list-none p-0";
const EVENT = "favorite-nav flex justify-start [border:0] [background:none] font-inherit text-left no-underline items-center gap-2 py-1.25";
const EVENT_TIME = "min-w-11 flex-none text-sm leading-[1.2] tabular-nums";
const EVENT_TITLE = "flex min-w-0 flex-1 flex-col leading-[1.25] [&>small]:truncate [&>small]:text-xs [&>small]:text-muted-foreground [&>span]:truncate";
const EVENT_NOW = "flex-none text-xs font-semibold text-ok";
// The colour dot of an entry's source: meetings, or a calendar's own.
const TONE = {
  1: "bg-chart-1",
  2: "bg-chart-2",
  3: "bg-chart-3",
  4: "bg-chart-4",
  5: "bg-chart-5",
  meeting: "bg-ok",
} satisfies Record<AgendaEntry["tone"], string>;
const MONTH_GRID = [
  "sidebar-month-grid w-full table-fixed border-collapse text-center text-sm",
  "[&_th]:px-0 [&_th]:py-0.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground",
  "[&_td]:relative [&_td]:h-6 [&_td]:px-0 [&_td]:py-px [&_td]:text-secondary-text [&_td]:tabular-nums",
].join(" ");
const MARK_DOT = "after:absolute after:left-1/2 after:-ml-0.5 after:size-1 after:rounded-full after:bg-primary after:content-['']";
const MARKED = `${MARK_DOT} after:bottom-0`;
// A device calendar's own colour (#1737) instead of the tone: a little of the
// text colour in it, so white in light and black in dark stay visible.
const OWN_COLOR = "[background:color-mix(in_srgb,var(--swatch)_80%,var(--text))]";
const swatchStyle = (color: string): CSSProperties & { "--swatch": string } => ({ "--swatch": color });
// The week strip: seven days, the weekday's letter above the number.
const WEEK = "display-grid grid-cols-7 text-center text-sm";
const WEEK_DAY = "relative pt-px pb-1.5 text-secondary-text tabular-nums";
const WEEK_MARKED = `${MARK_DOT} after:bottom-px`;
const WEEK_LETTER = "text-xs font-medium text-muted-foreground";
const DAY_BUTTON = "group inline-flex h-full w-full cursor-pointer items-center justify-center [border:0] [background:none] p-0 text-inherit font-inherit focus-visible:outline-none";
const WEEK_DAY_BUTTON = `${DAY_BUTTON} flex-col gap-px`;
const DAY_NUMBER = "inline-flex items-center justify-center rounded-full group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-primary";
const dayNumber = (size: "size-5.5" | "size-6", today: boolean, picked: boolean) =>
  today
    ? `${DAY_NUMBER} ${size} bg-primary font-semibold text-primary-foreground`
    : picked
      ? `${DAY_NUMBER} ${size} bg-hover font-semibold text-foreground inset-ring-[0.09375rem] inset-ring-primary`
      : `${DAY_NUMBER} ${size} group-hover-any:bg-hover`;
const FOOT_LINK = "inline-flex items-center gap-1.25 text-sm text-muted-foreground no-underline hover-any:text-foreground";

export default function SidebarCalendar({
  workspaceId,
  me,
  meetings,
  calls,
  visible,
  onNavigate,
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
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  const today = localDay(new Date(now));
  const [events, setEvents] = useState<{ items: DayEvent[]; calendars: number; total: number } | null>(null);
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
  useLayoutSync(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    dates.current?.querySelector<HTMLElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [focusDay]);
  // A day picked in the strip or the month (YYYY-MM-DD); null: today.
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedData, setPickedData] = useState<{ day: string; items: DayEvent[]; meetings: MeetingListItem[] } | null>(null);
  const loaded = useRef(0);
  const load = useCallback(async () => {
    // The first load may take what was asked for ahead (the tab hovered).
    const ahead = !loaded.current;
    loaded.current = Date.now();
    setNow(Date.now());
    const asks: Promise<unknown>[] = [
      agendaEvents(workspaceId, ahead).then((answer) => {
        const data = answer.widgets[0]?.ok ? answer.widgets[0].data : undefined;
        const items = data?.items ?? [];
        setEvents({ items, calendars: data?.calendars ?? 0, total: data?.total ?? items.length });
      }),
    ];
    if (meetings) asks.push(weekMeetings(workspaceId, ahead).then((answer) => setList(answer.meetings)));
    const results = await Promise.allSettled(asks);
    setFailed(results.some((r) => r.status === "rejected"));
  }, [workspaceId, meetings]);
  // First shown, and shown again after a while.
  const loadWhenStale = useCallback(async () => {
    if (visible && Date.now() - loaded.current > STALE_MS) await load();
  }, [visible, load]);
  useAbortableTask(loadWhenStale, { onError: reportError });
  // A calendar connected, or its colour changed (#1737) in the settings.
  useWindowListener(CALENDAR_CHANGED_EVENT, () => {
    if (visible) load().catch(reportError);
    else loaded.current = 0;
  });
  // A meeting's call started or ended (#1126): asked again while the tab
  // shows – a meeting whose call runs past its end stays with "Beitreten".
  useSubscription(() => {
    if (!visible || !meetings) return () => {};
    let soon = 0;
    const changed = (e: Event) => {
      const keys = e instanceof CustomEvent ? z.array(z.string()).safeParse(e.detail).data : undefined;
      if (keys && !keys.some((k) => k.startsWith("meeting:"))) return;
      window.clearTimeout(soon);
      soon = window.setTimeout(() => load().catch(reportError), 1000);
    };
    window.addEventListener("flowplan:calls-changed", changed);
    return () => {
      window.clearTimeout(soon);
      window.removeEventListener("flowplan:calls-changed", changed);
    };
  }, [visible, meetings, load]);
  // "Now" moves on while the tab shows: live meetings and the day.
  useSubscription(() => {
    if (!visible) return () => {};
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [visible]);

  // The agenda: today and the next days. The widget answers at most ten
  // events; when it left some out, the agenda ends with the last day it
  // reached, and a later day is asked for on its own when picked.
  const loadedAll = !!events && (!meetings || !!list);
  const lastDay = useMemo(() => {
    const full = addDays(today, AGENDA_DAYS - 1);
    const last = events?.items.at(-1);
    if (!events || events.total <= events.items.length || !last) return full;
    const reached = last.day;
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
  const loadPicked = useCallback(async () => {
    if (!fetchDay) return null;
    const from = new Date(`${fetchDay}T00:00:00`).getTime();
    const asks: [Promise<DayEvent[]>, Promise<MeetingListItem[]>] = [
      api<WidgetAnswer>("/api/home/data", {
        workspaceId,
        today: fetchDay,
        zone: localZone(),
        widgets: [{ id: "sidebar-day", kind: "calendar", config: { range: "today", tasks: false, max: 10 } }],
      }).then((answer) => (answer.widgets[0]?.ok ? (answer.widgets[0].data?.items ?? []) : [])),
      meetings
        ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + DAY_MS) })}`).then((a) =>
            a.meetings.filter((m) => m.status === "scheduled" && dayOf(m.start) === fetchDay),
          )
        : Promise.resolve([]),
    ];
    const [items, found] = await Promise.allSettled(asks);
    return {
      shown: { day: fetchDay, items: items.status === "fulfilled" ? items.value : [], meetings: found.status === "fulfilled" ? found.value : [] },
      failed: items.status === "rejected" || found.status === "rejected",
    };
  }, [fetchDay, workspaceId, meetings]);
  useAbortableTask(loadPicked, {
    onSuccess: (result) => {
      if (!result) return;
      setPickedData(result.shown);
      setFailed(result.failed);
    },
    onError: reportError,
  });
  const ownEntries: AgendaEntry[] | null = !ownDay
    ? null
    : inAgenda(ownDay)
      ? loadedAll
        ? (agenda.find((d) => d.day === ownDay)?.entries ?? [])
        : null
      : pickedData?.day === ownDay
        ? // A past day lists its meetings too (not only those still to come).
          (agendaDays({ days: [ownDay], events: pickedData.items, meetings: pickedData.meetings, now: 0 })[0]?.entries ?? [])
        : null;

  // Days with something on them: the dots of the strip and the month.
  const marked = useMemo(() => {
    const days = new Set(agenda.filter((d) => d.entries.length).map((d) => d.day));
    for (const m of list ?? []) if (m.status === "scheduled") days.add(dayOf(m.start));
    if (pickedData && (pickedData.items.length || pickedData.meetings.length)) days.add(pickedData.day);
    return days;
  }, [agenda, list, pickedData]);

  // A day chosen in the strip or the month: the agenda scrolls to it, or
  // it shows on its own.
  const pick = (day: string) => {
    setPicked(day === today ? null : day);
    setWeek(startOfWeek(day, WEEK_START));
    if (day === today || (inAgenda(day) && agendaHas(day)))
      requestAnimationFrame(() => document.getElementById(headingId(day))?.scrollIntoView({ block: "start", behavior: "smooth" }));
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
  // The keyboard of the shared date pickers (modules/shared/date-grid.ts, #1137): one
  // day takes the focus – the picked one, today or the first shown – the
  // arrows move it by a day (and a week in the month), into the next week
  // or month as well; Page Up/Down by a month, Home/End to the week's ends.
  const keyDay = (e: KeyboardEvent<HTMLElement>) => {
    const from = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-date]")?.dataset.date : undefined;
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
  const dayLabel = (day: string) => displayWeekdayDate(new Date(`${day}T12:00:00Z`), LOCALE_TAG, "long", "UTC");
  const dayShort = (day: string) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short", day: "numeric" }).format(new Date(`${day}T12:00:00`));
  const dayHeading = (day: string) =>
    day === today ? `${t("Heute", "Today")} · ${dayShort(day)}` : day === addDays(today, 1) ? `${t("Morgen", "Tomorrow")} · ${dayShort(day)}` : dayShort(day);
  const time = (ms: number) => new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ timeStyle: "short" })).format(ms);
  const current = monthOpen ? shownDays.includes(today) : weekDays.includes(today);
  const openUrl = (url: string | undefined) => {
    if (url) onNavigate(url.replace(/^\/?#?/, ""));
  };
  const join = (m: { id: string }) =>
    import("@/modules/calls/ui/call-store")
      .then(({ joinCall }) => joinCall({ kind: "meeting", id: m.id }, me, undefined, undefined, { check: true }))
      .catch(reportError);
  const connect = () => onNavigate("settings/connections/calendar");
  const dayButton = (day: string, className: string, inner: ReactNode) => (
    <button
      type="button"
      className={className}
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
    const running = !m && e.start !== null && e.end !== null && e.start <= now && now < e.end;
    const inner = (
      <>
        <span className={`sidebar-agenda-bar size-2 flex-none rounded-full ${e.color ? OWN_COLOR : TONE[e.tone]}`} style={e.color ? swatchStyle(e.color) : undefined} aria-hidden />
        <span className={`${EVENT_TIME} ${live || running ? "font-semibold text-ok" : "text-muted-foreground"}`}>
          {!e.timed ? t("Ganztägig", "All day") : !at ? "…" : at.at === "end" ? t(`bis ${clock}`, `until ${clock}||time`) : clock}
        </span>
        <span className={EVENT_TITLE}>
          <span>{e.title}</span>
          {(e.source || m) && <small>{m ? t("Meeting", "Meeting") : e.source}</small>}
        </span>
        {(live || running) && <span className={EVENT_NOW}>{live ? t("Läuft", "Live||meeting") : t("Jetzt", "Now")}</span>}
      </>
    );
    return (
      <li key={e.key} data-sidebar-meeting={m?.id}>
        {m ? (
          <a
            href={meetingHash(m.id)}
            className={EVENT}
            onClick={(ev) => {
              ev.preventDefault();
              onNavigate(meetingHash(m.id).slice(1));
            }}
          >
            {inner}
          </a>
        ) : (
          <button type="button" className={EVENT} onClick={() => openUrl(e.url)}>
            {inner}
          </button>
        )}
        {m && live && calls && (
          <button type="button" className="button compact primary mt-0.5 mr-3 mb-1.5 ml-5.5 flex w-[calc(100%-2.125rem)] justify-center" onClick={() => join(m)}>
            <PhoneCall size={14} aria-hidden /> {t("Jetzt beitreten", "Join now")}
          </button>
        )}
      </li>
    );
  };

  const nothing = loadedAll && agenda.every((d) => !d.entries.length);
  const noCalendar = !!events && !events.calendars;

  return (
    <div className="sidebar-calendar pb-2">
      <section className="mx-2.5 mb-2.5 rounded-[0.5rem] border border-border px-1.5 pt-1.5 pb-1" aria-label={t("Kalender", "Calendar")}>
        <div className="mb-0.5 flex items-center gap-0.5">
          <button
            type="button"
            className="sidebar-month-name inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-[0.3125rem] [border:0] [background:none] px-1 py-0.75 text-left font-inherit text-md font-semibold whitespace-nowrap text-foreground capitalize hover-any:bg-hover"
            aria-expanded={monthOpen}
            aria-controls="sidebar-calendar-dates"
            onClick={toggleMonth}
          >
            <span className="truncate" aria-live="polite">
              {monthName}
            </span>
            <CaretDown
              size={12}
              aria-hidden
              className={`flex-none text-muted-foreground [transition:transform_var(--motion-fast)_var(--ease-standard)] ${monthOpen ? "rotate-180" : ""}`}
            />
            <span className="sr-only">{monthOpen ? t(", ganzen Monat zuklappen", ", collapse the month") : t(", ganzen Monat zeigen", ", show the whole month")}</span>
          </button>
          {!current && (
            <button type="button" className="text-button flex-none text-xs" onClick={toToday}>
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
            <table className={MONTH_GRID} onKeyDown={keyDay}>
              <thead>
                <tr>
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
                    {row.map((day, d) => {
                      if (!day) return <td key={d} />;
                      return (
                        <td key={d} className={marked.has(day) ? MARKED : undefined}>
                          {dayButton(day, DAY_BUTTON, <span className={dayNumber("size-5.5", day === today, day === selected && day !== today)}>{Number(day.slice(8))}</span>)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className={WEEK} role="group" aria-label={t("Woche", "Week")} onKeyDown={keyDay}>
              {weekDays.map((day) => (
                <div key={day} className={marked.has(day) ? `${WEEK_DAY} ${WEEK_MARKED}` : WEEK_DAY}>
                  {dayButton(
                    day,
                    WEEK_DAY_BUTTON,
                    <>
                      <span className={WEEK_LETTER} aria-hidden>
                        {weekday(new Date(`${day}T12:00:00`).getDay())}
                      </span>
                      <span className={dayNumber("size-6", day === today, day === selected && day !== today)}>{Number(day.slice(8))}</span>
                    </>,
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {ownDay ? (
        <section className={AGENDA} aria-labelledby="sidebar-calendar-day">
          <h3 id="sidebar-calendar-day" className={`${AGENDA_DAY} flex items-baseline justify-between gap-2 text-muted-foreground`}>
            <span>{dayLabel(ownDay)}</span>
            <button type="button" className="text-button text-xs tracking-normal normal-case" onClick={toToday}>
              {t("Zurück zu heute", "Back to today")}
            </button>
          </h3>
          {!ownEntries && !failed && <ListSkeleton rows={2} />}
          {ownEntries && !ownEntries.length && <p className={EMPTY}>{t("An diesem Tag keine Termine.", "No events on this day.")}</p>}
          {ownEntries && !!ownEntries.length && <ul className={AGENDA_LIST}>{ownEntries.map((e) => entryRow(e, ownDay))}</ul>}
        </section>
      ) : (
        <section className={AGENDA} aria-label={t("Agenda", "Agenda||calendar")}>
          {!loadedAll && !failed && <ListSkeleton rows={2} />}
          {nothing && noCalendar && !meetings && (
            <p className={EMPTY}>
              {t("Noch kein Kalender.", "No calendar yet.")}{" "}
              <button type="button" className="text-button text-sm" onClick={connect}>
                {t("Kalender verbinden", "Connect a calendar")}
              </button>
            </p>
          )}
          {nothing && !(noCalendar && !meetings) && <p className={EMPTY}>{t("Nichts geplant in den nächsten 7 Tagen.", "Nothing planned in the next 7 days.")}</p>}
          {loadedAll &&
            !nothing &&
            agenda
              .filter((d) => d.day === today || d.entries.length)
              .map((d) => (
                <div key={d.day}>
                  <h3 id={headingId(d.day)} className={`${AGENDA_DAY} ${d.day === today ? "text-foreground" : "text-muted-foreground"}`}>
                    {dayHeading(d.day)}
                  </h3>
                  {d.entries.length ? (
                    <ul className={AGENDA_LIST} aria-labelledby={headingId(d.day)}>
                      {d.entries.map((e) => entryRow(e, d.day))}
                    </ul>
                  ) : (
                    <p className={EMPTY}>{t("Heute keine Termine mehr.", "Nothing more today.")}</p>
                  )}
                </div>
              ))}
        </section>
      )}

      {failed && (
        <p className="sidebar-empty mx-5.5 mt-0.5 mb-1.5 flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
          <CalendarBlank size={14} aria-hidden /> {t("Der Kalender konnte nicht geladen werden.", "The calendar could not be loaded.")}{" "}
          <button type="button" className="text-button" onClick={() => load().catch(reportError)}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </p>
      )}

      <div className="mx-5.5 mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 border-t border-border pt-2">
        <a
          href="#calendars"
          className={FOOT_LINK}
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
            className={FOOT_LINK}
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
          className={FOOT_LINK}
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
