"use client";
// The sidebar's Calendar tab (#1082, modules/chat/sidebar-tabs.ts): a small month,
// today's events and the next scheduled meetings with "Jetzt beitreten".
// Loaded only when the tab is first opened (modules/app-shell/ui/workspace-app.tsx,
// dynamic import). Its data comes from what exists already: today's events
// from the start page's calendar widget (POST /api/home/data, kind
// "calendar" – the calendar and timeline views of this workspace's
// databases and synced calendars, modules/home/home-widgets.ts), the meetings from
// the meetings screen's list (GET /api/scheduling/meetings, #953). Shown
// again after a while, it asks once more. A day of the month can be
// picked: its events and meetings show instead of today's.
import { z } from "zod";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CalendarBlank, CalendarCheck, CaretLeft, CaretRight, PhoneCall } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { LOCALE_TAG, WEEK_START } from "@/modules/i18n/locale-tag";
import { clockOptions } from "@/modules/ui/clock";
import { dayOf, meetingListed, meetingLive, monthGrid, shiftMonth, weekdayOrder } from "@/modules/scheduling/sidebar-month";
import { localDay, localZone } from "@/modules/ui/ui/format";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { moveFocus } from "@/modules/shared/date-grid";
import type { MeetingListItem } from "@/modules/calls/meetings";
import { meetingHash } from "@/modules/calls/meeting-rules";

type DayEvent = { title: string; day: string; start: string; end: string; timed: boolean; calendar?: string; url?: string };
type WidgetAnswer = { widgets: { id: string; ok: boolean; data?: { items?: DayEvent[]; calendars?: number } }[] };

const DAY_MS = 86_400_000;
// The meetings of the next week.
const MEETING_DAYS = 7;
const MEETINGS_SHOWN = 6;
// Shown again after this long: fresh data.
const STALE_MS = 60_000;
// The tab's look (Tailwind; upstream's app/sidebar-calendar.css). Kept as
// hooks: sidebar-calendar, sidebar-month-grid (tests/browser, scripts/gallery).
const EMPTY = "sidebar-empty block mx-5.5 mt-0.5 mb-1.5 text-sm text-muted-foreground";
const SECTION = "mb-2";
const EVENT = "favorite-nav [border:0] [background:none] font-inherit text-left no-underline items-center";
const EVENT_TIME = "inline-flex min-w-10.5 flex-none flex-col text-sm leading-[1.2] tabular-nums [&_small]:text-xs";
const EVENT_TITLE = "min-w-0 flex-1";
const EVENT_NOW = "flex-none text-xs font-semibold text-ok";
const MONTH_GRID = [
  "sidebar-month-grid w-full table-fixed border-collapse text-center text-sm",
  "[&_th]:px-0 [&_th]:py-0.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground",
  "[&_td]:relative [&_td]:h-6 [&_td]:px-0 [&_td]:py-px [&_td]:text-secondary-text [&_td]:tabular-nums",
].join(" ");
const MARKED = "after:absolute after:bottom-0 after:left-1/2 after:-ml-0.5 after:size-1 after:rounded-full after:bg-primary after:content-['']";
const DAY_BUTTON = "group inline-flex h-full w-full cursor-pointer items-center justify-center [border:0] [background:none] p-0 text-inherit font-inherit focus-visible:outline-none";
const DAY_NUMBER = "inline-flex size-5.5 items-center justify-center rounded-full group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-primary";
const dayNumber = (today: boolean, picked: boolean) =>
  today
    ? `${DAY_NUMBER} bg-primary font-semibold text-primary-foreground`
    : picked
      ? `${DAY_NUMBER} bg-hover font-semibold text-foreground inset-ring-[0.09375rem] inset-ring-primary`
      : `${DAY_NUMBER} group-hover-any:bg-hover`;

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
  const [events, setEvents] = useState<{ items: DayEvent[]; calendars: number } | null>(null);
  const [list, setList] = useState<MeetingListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
  // The day the keyboard is on, and whether it moved into another month.
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focusAfter = useRef(false);
  const monthTable = useRef<HTMLTableElement>(null);
  useLayoutSync(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    monthTable.current?.querySelector<HTMLElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [focusDay]);
  // A day picked in the month (YYYY-MM-DD); null: today.
  const [picked, setPicked] = useState<string | null>(null);
  const [pickedData, setPickedData] = useState<{ day: string; items: DayEvent[]; meetings: MeetingListItem[] } | null>(null);
  const loaded = useRef(0);
  const load = useCallback(async () => {
    loaded.current = Date.now();
    setNow(Date.now());
    const day = localDay();
    const asks: Promise<unknown>[] = [
      api<WidgetAnswer>("/api/home/data", {
        workspaceId,
        today: day,
        zone: localZone(),
        widgets: [{ id: "sidebar-today", kind: "calendar", config: { range: "today", tasks: false, max: 10 } }],
      }).then((answer) => {
        const data = answer.widgets[0]?.ok ? answer.widgets[0].data : undefined;
        setEvents({ items: data?.items ?? [], calendars: data?.calendars ?? 0 });
      }),
    ];
    if (meetings) {
      const from = new Date().setHours(0, 0, 0, 0);
      const q = new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + MEETING_DAYS * DAY_MS) });
      asks.push(api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${q}`).then((answer) => setList(answer.meetings)));
    }
    const results = await Promise.allSettled(asks);
    setFailed(results.some((r) => r.status === "rejected"));
  }, [workspaceId, meetings]);
  // First shown, and shown again after a while.
  const loadWhenStale = useCallback(async () => {
    if (visible && Date.now() - loaded.current > STALE_MS) await load();
  }, [visible, load]);
  useAbortableTask(loadWhenStale, { onError: reportError });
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

  // The picked day's events and meetings (not today: today's are above).
  const loadPicked = useCallback(async () => {
    if (!picked || picked === today) return null;
    const from = new Date(`${picked}T00:00:00`).getTime();
    const asks: [Promise<DayEvent[]>, Promise<MeetingListItem[]>] = [
      api<WidgetAnswer>("/api/home/data", {
        workspaceId,
        today: picked,
        zone: localZone(),
        widgets: [{ id: "sidebar-day", kind: "calendar", config: { range: "today", tasks: false, max: 10 } }],
      }).then((answer) => (answer.widgets[0]?.ok ? (answer.widgets[0].data?.items ?? []) : [])),
      meetings
        ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + DAY_MS) })}`).then((a) =>
            a.meetings.filter((m) => m.status === "scheduled" && dayOf(m.start) === picked),
          )
        : Promise.resolve([]),
    ];
    const [items, found] = await Promise.allSettled(asks);
    return {
      shown: { day: picked, items: items.status === "fulfilled" ? items.value : [], meetings: found.status === "fulfilled" ? found.value : [] },
      failed: items.status === "rejected" || found.status === "rejected",
    };
  }, [picked, today, workspaceId, meetings]);
  useAbortableTask(loadPicked, {
    onSuccess: (result) => {
      if (!result) return;
      setPickedData(result.shown);
      setFailed(result.failed);
    },
    onError: reportError,
  });
  const selected = picked && picked !== today ? picked : today;
  const pickedShown = selected !== today && pickedData?.day === selected ? pickedData : null;
  const dayTitle =
    selected === today
      ? t("Heute", "Today")
      : displayWeekdayDate(new Date(`${selected}T12:00:00Z`), LOCALE_TAG, "long", "UTC");

  const upcoming = useMemo(
    () => (list ?? []).filter((m) => meetingListed(m, now)).slice(0, MEETINGS_SHOWN),
    [list, now],
  );
  const meetingDays = useMemo(() => new Set((list ?? []).filter((m) => m.status === "scheduled").map((m) => dayOf(m.start))), [list]);
  const eventDays = useMemo(() => new Set((events?.items ?? []).map((e) => e.day)), [events]);
  const grid = monthGrid(shown.year, shown.month, WEEK_START);
  // The keyboard of the shared date pickers (modules/shared/date-grid.ts, #1137): one
  // day of the month takes the focus – the picked one, today or the 1st –
  // the arrows move it by a day or a week (into the next month as well),
  // Page Up/Down by a month, Home/End to the start and end of the week.
  const shownDays = grid.weeks.flat().filter((d): d is string => !!d);
  const stop = [selected, today].find((d) => shownDays.includes(d)) ?? shownDays[0];
  const keyDay = (e: KeyboardEvent<HTMLTableElement>) => {
    const from = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-date]")?.dataset.date : undefined;
    if (!from || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = moveFocus(from, e.key, { weekStart: WEEK_START, shift: e.shiftKey });
    if (!next) return;
    e.preventDefault();
    setFocusDay(next);
    const same = e.currentTarget.querySelector<HTMLElement>(`[data-date="${next}"]`);
    if (same) same.focus();
    else {
      focusAfter.current = true;
      setShown({ year: Number(next.slice(0, 4)), month: Number(next.slice(5, 7)) });
    }
  };
  const monthName = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric" }).format(new Date(shown.year, shown.month - 1, 1));
  const weekday = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "narrow" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const weekdayLong = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const time = (ms: number) => new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ timeStyle: "short" })).format(ms);
  const thisMonth = (() => {
    const d = new Date(now);
    return shown.year === d.getFullYear() && shown.month === d.getMonth() + 1;
  })();
  const openUrl = (url: string | undefined) => {
    if (url) onNavigate(url.replace(/^\/?#?/, ""));
  };
  const join = (m: MeetingListItem) =>
    import("@/modules/calls/ui/call-store")
      .then(({ joinCall }) => joinCall({ kind: "meeting", id: m.id }, me, undefined, undefined, { check: true }))
      .catch(reportError);

  return (
    <div className="sidebar-calendar pb-2">
      <section className="mx-2.5 mb-2.5 rounded-[0.5rem] border border-border px-1.5 pt-1.5 pb-1" aria-label={t("Monat", "Month")}>
        <div className="mb-0.5 flex items-center gap-0.5">
          <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} title={t("Vorheriger Monat", "Previous month")} onClick={() => setShown(shiftMonth(shown.year, shown.month, -1))}>
            <CaretLeft size={14} />
          </button>
          <button
            type="button"
            className="min-w-0 flex-1 cursor-pointer truncate rounded-[0.3125rem] [border:0] [background:none] px-1 py-0.75 font-inherit text-md font-semibold text-foreground capitalize hover-any:bg-hover"
            aria-live="polite"
            title={thisMonth ? undefined : t("Zum aktuellen Monat", "To the current month")}
            onClick={() => {
              const d = new Date();
              setShown({ year: d.getFullYear(), month: d.getMonth() + 1 });
            }}
          >
            {monthName}
          </button>
          <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} title={t("Nächster Monat", "Next month")} onClick={() => setShown(shiftMonth(shown.year, shown.month, 1))}>
            <CaretRight size={14} />
          </button>
        </div>
        <table ref={monthTable} className={MONTH_GRID} onKeyDown={keyDay}>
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
            {grid.weeks.map((week, w) => (
              <tr key={w}>
                {week.map((day, d) => {
                  if (!day) return <td key={d} />;
                  const marked =
                    meetingDays.has(day) || (day === today && eventDays.size > 0) || (pickedShown?.day === day && pickedShown.items.length + pickedShown.meetings.length > 0);
                  return (
                    <td key={d} className={marked ? MARKED : undefined}>
                      <button
                        type="button"
                        className={DAY_BUTTON}
                        data-date={day}
                        tabIndex={day === (focusDay && shownDays.includes(focusDay) ? focusDay : stop) ? 0 : -1}
                        onFocus={() => setFocusDay(day)}
                        aria-current={day === today ? "date" : undefined}
                        aria-pressed={day === selected}
                        onClick={() => setPicked(day === today || day === picked ? null : day)}
                      >
                        <span className={dayNumber(day === today, day === selected && day !== today)}>{Number(day.slice(8))}</span>
                        {marked && <span className="sr-only">{t(", mit Terminen", ", with events")}</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={SECTION} aria-labelledby="sidebar-calendar-today">
        <h3 id="sidebar-calendar-today" className="collection-nav-heading mt-1 flex items-baseline justify-between gap-2">
          <span>{dayTitle}</span>
          {selected !== today && (
            <button type="button" className="text-button text-xs tracking-normal normal-case" onClick={() => setPicked(null)}>
              {t("Heute", "Today")}
            </button>
          )}
        </h3>
        {selected !== today && !pickedShown && !failed && <p className={EMPTY}>{t("Lädt …", "Loading…")}</p>}
        {pickedShown && !pickedShown.items.length && !pickedShown.meetings.length && <p className={EMPTY}>{t("An diesem Tag keine Termine.", "No events on this day.")}</p>}
        {pickedShown?.meetings.map((m) => (
          <button key={`${m.id}-${m.start}`} type="button" className={EVENT} onClick={() => onNavigate(meetingHash(m.id).slice(1))}>
            <span className={`${EVENT_TIME} text-muted-foreground`}>{time(m.start)}</span>
            <span className={EVENT_TITLE}>{m.title}</span>
          </button>
        ))}
        {pickedShown?.items.map((e, n) => (
          <button key={`${e.url}:${n}`} type="button" className={EVENT} onClick={() => openUrl(e.url)}>
            <span className={`${EVENT_TIME} text-muted-foreground`}>{e.timed ? time(Date.parse(e.start)) : t("Ganztägig", "All day")}</span>
            <span className={EVENT_TITLE}>{e.title}</span>
          </button>
        ))}
        {selected === today && !events && !failed && <p className={EMPTY}>{t("Lädt …", "Loading…")}</p>}
        {selected === today && events && !events.items.length && (
          <p className={EMPTY}>
            {events.calendars
              ? t("Heute keine Termine.", "No events today.")
              : t("Noch kein Kalender: eine Datenbank mit Kalenderansicht oder ein verbundener Kalender erscheint hier.", "No calendar yet: a database with a calendar view or a connected calendar shows up here.")}
          </p>
        )}
        {selected === today && events?.items.map((e, n) => {
          const startMs = e.timed ? Date.parse(e.start) : NaN,
            endMs = e.timed ? Date.parse(e.end) : NaN;
          const running = e.timed && startMs <= now && now < endMs;
          return (
            <button key={`${e.url}:${n}`} type="button" className={EVENT} onClick={() => openUrl(e.url)}>
              <span className={`${EVENT_TIME} ${running ? "text-ok" : "text-muted-foreground"}`}>{e.timed ? time(startMs) : t("Ganztägig", "All day")}</span>
              <span className={EVENT_TITLE}>{e.title}</span>
              {running && <span className={EVENT_NOW}>{t("Jetzt", "Now")}</span>}
            </button>
          );
        })}
      </section>

      {meetings && (
        <section className={SECTION} aria-labelledby="sidebar-calendar-meetings">
          <h3 id="sidebar-calendar-meetings" className="collection-nav-heading mt-1">
            {t("Meetings", "Meetings")}
          </h3>
          {!list && !failed && <p className={EMPTY}>{t("Lädt …", "Loading…")}</p>}
          {list && !upcoming.length && <p className={EMPTY}>{t("Keine Meetings in den nächsten 7 Tagen.", "No meetings in the next 7 days.")}</p>}
          {upcoming.map((m) => {
            const live = meetingLive(m, now);
            const day = dayOf(m.start);
            return (
              <div key={`${m.id}-${m.start}`} data-sidebar-meeting={m.id}>
                <a
                  href={meetingHash(m.id)}
                  className={EVENT}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(meetingHash(m.id).slice(1));
                  }}
                >
                  <span className={`${EVENT_TIME} ${live ? "font-semibold text-ok" : "text-muted-foreground"}`}>
                    {day === today ? time(m.start) : new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short" }).format(m.start)}
                    {day !== today && <small>{time(m.start)}</small>}
                  </span>
                  <span className={EVENT_TITLE}>{m.title}</span>
                  {live && <span className={EVENT_NOW}>{t("Läuft", "Live")}</span>}
                </a>
                {live && calls && (
                  <button type="button" className="button compact primary mt-0.5 mr-3 mb-1.5 ml-5.5 flex w-[calc(100%-2.125rem)] justify-center" onClick={() => join(m)}>
                    <PhoneCall size={14} aria-hidden /> {t("Jetzt beitreten", "Join now")}
                  </button>
                )}
              </div>
            );
          })}
          <a
            href="#meetings"
            className="favorite-nav text-muted-foreground no-underline"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("meetings");
            }}
          >
            <CalendarCheck size={16} aria-hidden />
            <span>{t("Alle Meetings", "All meetings")}</span>
          </a>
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
    </div>
  );
}
