"use client";
// The sidebar's Calendar tab (#1082, lib/sidebar-tabs.ts): a small month,
// today's events and the next scheduled meetings with "Jetzt beitreten".
// Loaded only when the tab is first opened (components/workspace-app.tsx,
// dynamic import). Its data comes from what exists already: today's events
// from the start page's calendar widget (POST /api/home/data, kind
// "calendar" – the calendar and timeline views of this workspace's
// databases and synced calendars, lib/home-widgets.ts), the meetings from
// the meetings screen's list (GET /api/scheduling/meetings, #953). Shown
// again after a while, it asks once more.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarBlank, CalendarCheck, CaretLeft, CaretRight, PhoneCall } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api } from "./ui";
import { LOCALE_TAG, WEEK_START } from "@/lib/locale-tag";
import { clockOptions } from "@/lib/clock";
import { dayOf, meetingListed, meetingLive, monthGrid, shiftMonth, weekdayOrder } from "@/lib/sidebar-month";
import { localDay, localZone } from "./home/format";
import { meetingHash, type MeetingListItem } from "./scheduling/meeting-format";
import "@/app/sidebar-calendar.css";

type DayEvent = { title: string; day: string; start: string; end: string; timed: boolean; calendar?: string; url?: string };
type WidgetAnswer = { widgets: { id: string; ok: boolean; data?: { items?: DayEvent[]; calendars?: number } }[] };

const DAY_MS = 86_400_000;
// The meetings of the next week.
const MEETING_DAYS = 7;
const MEETINGS_SHOWN = 6;
// Shown again after this long: fresh data.
const STALE_MS = 60_000;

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
  useEffect(() => {
    if (visible && Date.now() - loaded.current > STALE_MS) void load();
  }, [visible, load]);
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

  const upcoming = useMemo(
    () => (list ?? []).filter((m) => meetingListed(m, now)).slice(0, MEETINGS_SHOWN),
    [list, now],
  );
  const meetingDays = useMemo(() => new Set((list ?? []).filter((m) => m.status === "scheduled").map((m) => dayOf(m.start))), [list]);
  const eventDays = useMemo(() => new Set((events?.items ?? []).map((e) => e.day)), [events]);
  const grid = monthGrid(shown.year, shown.month, WEEK_START);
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
    void import("./calls/call-store").then(({ joinCall }) => joinCall({ kind: "meeting", id: m.id }, me, undefined, undefined, { check: true }));

  return (
    <div className="sidebar-calendar">
      <section className="sidebar-month" aria-label={t("Monat", "Month")}>
        <div className="sidebar-month-head">
          <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} title={t("Vorheriger Monat", "Previous month")} onClick={() => setShown(shiftMonth(shown.year, shown.month, -1))}>
            <CaretLeft size={14} />
          </button>
          <button
            type="button"
            className="sidebar-month-name"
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
        <table className="sidebar-month-grid">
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
                  const marked = meetingDays.has(day) || (day === today && eventDays.size > 0);
                  return (
                    <td key={d} className={`${day === today ? "today" : ""}${marked ? " marked" : ""}`} aria-current={day === today ? "date" : undefined}>
                      <span>{Number(day.slice(8))}</span>
                      {marked && <span className="sr-only">{t(", mit Terminen", ", with events")}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="sidebar-calendar-section" aria-labelledby="sidebar-calendar-today">
        <h3 id="sidebar-calendar-today" className="collection-nav-heading">
          {t("Heute", "Today")}
        </h3>
        {!events && !failed && <p className="sidebar-empty">{t("Lädt …", "Loading…")}</p>}
        {events && !events.items.length && (
          <p className="sidebar-empty">
            {events.calendars
              ? t("Heute keine Termine.", "No events today.")
              : t("Noch kein Kalender: eine Datenbank mit Kalenderansicht oder ein verbundener Kalender erscheint hier.", "No calendar yet: a database with a calendar view or a connected calendar shows up here.")}
          </p>
        )}
        {events?.items.map((e, n) => {
          const startMs = e.timed ? Date.parse(e.start) : NaN,
            endMs = e.timed ? Date.parse(e.end) : NaN;
          const running = e.timed && startMs <= now && now < endMs;
          return (
            <button key={`${e.url}:${n}`} type="button" className={`favorite-nav sidebar-event${running ? " running" : ""}`} onClick={() => openUrl(e.url)}>
              <span className="sidebar-event-time">{e.timed ? time(startMs) : t("Ganztägig", "All day")}</span>
              <span className="sidebar-event-title">{e.title}</span>
              {running && <span className="sidebar-event-now">{t("Jetzt", "Now")}</span>}
            </button>
          );
        })}
      </section>

      {meetings && (
        <section className="sidebar-calendar-section" aria-labelledby="sidebar-calendar-meetings">
          <h3 id="sidebar-calendar-meetings" className="collection-nav-heading">
            {t("Meetings", "Meetings")}
          </h3>
          {!list && !failed && <p className="sidebar-empty">{t("Lädt …", "Loading…")}</p>}
          {list && !upcoming.length && <p className="sidebar-empty">{t("Keine Meetings in den nächsten 7 Tagen.", "No meetings in the next 7 days.")}</p>}
          {upcoming.map((m) => {
            const live = meetingLive(m, now);
            const day = dayOf(m.start);
            return (
              <div key={`${m.id}-${m.start}`} className={`sidebar-meeting${live ? " live" : ""}`} data-sidebar-meeting={m.id}>
                <a
                  href={meetingHash(m.id)}
                  className="favorite-nav"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(meetingHash(m.id).slice(1));
                  }}
                >
                  <span className="sidebar-event-time">
                    {day === today ? time(m.start) : new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short" }).format(m.start)}
                    {day !== today && <small>{time(m.start)}</small>}
                  </span>
                  <span className="sidebar-event-title">{m.title}</span>
                  {live && <span className="sidebar-event-now">{t("Läuft", "Live")}</span>}
                </a>
                {live && calls && (
                  <button type="button" className="button compact primary sidebar-meeting-join" onClick={() => join(m)}>
                    <PhoneCall size={14} aria-hidden /> {t("Jetzt beitreten", "Join now")}
                  </button>
                )}
              </div>
            );
          })}
          <a
            href="#meetings"
            className="favorite-nav sidebar-calendar-all"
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
        <p className="sidebar-empty sidebar-calendar-failed">
          <CalendarBlank size={14} aria-hidden /> {t("Der Kalender konnte nicht geladen werden.", "The calendar could not be loaded.")}{" "}
          <button type="button" className="text-button" onClick={() => void load()}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </p>
      )}
    </div>
  );
}
