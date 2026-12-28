"use client";
// The screen #calendars, "Alle Kalender" (#1738), opened from the sidebar's
// Calendar tab: every calendar of the workspace in one month or week – the
// sources of the tab's agenda (modules/home/all-calendars.ts) and the scheduled
// meetings. The month and the week are the database calendar's
// (modules/screens/ui/database-calendar.tsx), read-only here: a click opens the
// record or the meeting. Entries have their calendar's colour: a device
// calendar's own (#1737), meetings theirs, the others one of the chart
// colours by their name, as in the agenda. Which calendars are hidden and
// month or week are remembered per account on this device. Only the days
// shown are loaded; loaded with the screen only (dynamic import).
import { useCallback, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useMedia } from "@/modules/ui/ui/use-media";
import { zonedMs } from "@/modules/ui/ui/meeting-format";
import DatabaseCalendar from "@/modules/screens/ui/database-calendar";
import type { MeetingListItem } from "@/modules/calls/meetings";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { addDays } from "@/modules/shared/date-grid";
import { dateInZone, displayTimeZone, subscribeDisplayTimeZone } from "@/modules/shared/date-values";
import { calendarDays, calendarWeekStart, type CalendarConfig } from "@/modules/database-model/database-calendar";
import { pageLocationHash } from "@/modules/ui/page-location";
import { MEETINGS_CALENDAR, calendarSwatch, parseAllCalendarsPrefs, type AllCalendarsPrefs } from "@/modules/shared/calendar-color";
import type { AllCalendars } from "@/modules/home/all-calendars";
import type { Field, Row, View } from "@/modules/shared/types";

// The look (Tailwind; upstream's modules/screens/ui/all-calendars.css). The
// hook `all-calendars` stays for tests/browser and scripts/gallery. The week
// shows its seven days beside the list from a main area of 62.5rem on (the
// phone's column width of app/globals.css); below, it scrolls.
const SCREEN = "utility-content all-calendars w-full max-w-[90rem]";
const WEEK =
  "[&_.calendar-hours-scroll.week_.calendar-hours]:min-w-[calc(var(--calendar-columns)*6.75rem)] [&_.calendar-hours-scroll.week_.calendar-hours]:grid-cols-[repeat(var(--calendar-columns),minmax(6.75rem,1fr))]";
const BODY =
  "display-grid gap-4 *:min-w-0 @min-[62.5rem]/main:grid-cols-[minmax(0,1fr)_13.125rem] @min-[62.5rem]/main:items-start @min-[62.5rem]/main:[&>.calendar-view]:col-start-1 @min-[62.5rem]/main:[&>.calendar-view]:row-start-1";
const LIST = "@min-[62.5rem]/main:col-start-2 @min-[62.5rem]/main:row-start-1";
const LIST_ITEMS = "m-0 flex list-none flex-wrap gap-x-4 p-0 @min-[62.5rem]/main:display-grid";
const LIST_LABEL = "m-0 flex min-h-(--control-md) cursor-pointer flex-row items-center gap-2 text-md font-normal max-phone:min-h-11";
const DOT = "size-2.5 flex-none rounded-full [background:var(--swatch)] supports-[color:color-mix(in_srgb,red,blue)]:[background:color-mix(in_srgb,var(--swatch)_80%,var(--text))]";
const NOTE = "mt-0 mb-3 text-md text-secondary-text";
const swatchStyle = (color: string): CSSProperties & { "--swatch": string } => ({ "--swatch": color });

// The day the screen was left on: back from an event it opens there again
// (until the app loads anew).
let lastDay: string | undefined;

const FIELDS: Field[] = [
  { id: "title", name: "", type: "text" },
  { id: "start", name: "", type: "date" },
  { id: "end", name: "", type: "date" },
];

type Entry = { calendar: string; hash: string; title: string; start: string; end: string };
// An entry as the calendar's row: only its id and its cells are shown.
const entryRow = (id: string, { title, start, end }: Entry): Row => ({
  id,
  page_id: "",
  cells: { title, start, end },
  position: 0,
  created_at: "",
  updated_at: "",
  created_by: "",
  updated_by: "",
  version: 0,
});
// Per day: whole days first, then by time (a day sorts before its times).
const entryOrder = (entry: Entry) => `${entry.start} ${entry.title}`;

function storedPrefs(key: string) {
  try {
    return parseAllCalendarsPrefs(localStorage.getItem(key));
  } catch {
    return parseAllCalendarsPrefs(null);
  }
}

export default function AllCalendarsScreen({ workspaceId, userId, meetings, navigate }: { workspaceId: string; userId: string; meetings: boolean; navigate: (hash: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const phone = useMedia(PHONE_MEDIA);
  // The zone the calendar shows: the instance's when it sets one.
  const zone = useSyncExternalStore(subscribeDisplayTimeZone, displayTimeZone, displayTimeZone);
  const key = `flowplan.all-calendars.${userId}.${workspaceId}`;
  const [prefs, setPrefs] = useState<AllCalendarsPrefs>(() => storedPrefs(key));
  const change = (next: AllCalendarsPrefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // No storage (private mode): the choice holds for this visit only.
    }
  };
  // The chosen day, today until one is picked, and the days its month or week shows.
  const [picked, setPicked] = useState(lastDay);
  const day = picked ?? dateInZone(zone);
  const calendar: CalendarConfig = useMemo(() => ({ mode: prefs.mode, timeZone: zone }), [prefs.mode, zone]);
  const days = calendarDays(day, prefs.mode, zone, calendarWeekStart(calendar, locale));
  const from = days[0].date,
    to = days[days.length - 1].date;
  const [data, setData] = useState<AllCalendars | null>(null);
  const [planned, setPlanned] = useState<MeetingListItem[]>([]);
  const [failed, setFailed] = useState(false);
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const [reload, setReload] = useState(0);
  const hiddenPages = prefs.hidden.filter((id) => id !== MEETINGS_CALENDAR).join(",");
  // A later range or choice drops the answer still on its way.
  const load = useCallback(
    async (signal: AbortSignal) => {
      const at = (date: string) => String(zonedMs(`${date}T00:00`, zone));
      return await Promise.allSettled([
        api<AllCalendars>("/api/home/calendars", { workspaceId, from, to, zone, hidden: hiddenPages ? hiddenPages.split(",") : [] }, undefined, signal),
        meetings
          ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: at(from), to: at(addDays(to, 1)) })}`, undefined, undefined, signal)
          : { meetings: [] },
      ]);
    },
    [workspaceId, meetings, from, to, hiddenPages, zone],
  );
  useAbortableTask(load, {
    reload,
    onSuccess: ([found, list]) => {
      if (found.status === "fulfilled") setData(found.value);
      if (list.status === "fulfilled") setPlanned(list.value.meetings);
      setFailed(found.status === "rejected" || list.status === "rejected");
    },
    onError: () => setFailed(true),
  });

  const calendars = useMemo(
    () => [
      ...(data?.calendars ?? []).map((c) => ({ id: c.id, name: c.name, swatch: calendarSwatch(c) })),
      ...(meetings ? [{ id: MEETINGS_CALENDAR, name: t("Meetings", "Meetings"), swatch: "var(--ok)" }] : []),
    ],
    [data, meetings, t],
  );
  const hidden = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  // The entries of the calendars shown, by id: what each one is and opens.
  const entries = useMemo(() => {
    const found: [string, Entry][] = [
      ...(data?.events ?? []).map((e): [string, Entry] => [
        e.id,
        { calendar: e.pageId, hash: pageLocationHash({ pageId: e.pageId, rowId: e.rowId }), title: e.title, start: e.start, end: e.end },
      ]),
      ...planned
        .filter((m) => m.status === "scheduled")
        .map((m): [string, Entry] => [
          `${m.id}:${m.start}`,
          { calendar: MEETINGS_CALENDAR, hash: meetingHash(m.id), title: m.title, start: new Date(m.start).toISOString(), end: new Date(m.end).toISOString() },
        ]),
    ];
    return new Map(found.filter(([, entry]) => !hidden.has(entry.calendar)).sort(([, a], [, b]) => (entryOrder(a) < entryOrder(b) ? -1 : 1)));
  }, [data, planned, hidden]);
  const rows = useMemo(() => [...entries].map(([id, entry]) => entryRow(id, entry)), [entries]);
  const swatches = useMemo(() => new Map(calendars.map((c) => [c.id, c.swatch])), [calendars]);
  const view: View = useMemo(
    () => ({ id: "all", name: "", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", calendar }),
    [calendar],
  );
  const show = (id: string, on: boolean) => change({ ...prefs, hidden: on ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden, id] });
  const shown = calendars.filter((c) => !hidden.has(c.id)).length;
  return (
    <div className={`${SCREEN} ${WEEK}`}>
      <header className="utility-title mb-5">
        <h1 className="m-0 text-[1.75rem] leading-[1.2] phone-sheet:text-[1.5rem]">{t("Alle Kalender", "All calendars")}</h1>
      </header>
      {failed && (
        <p className={NOTE} role="alert">
          {t("Der Kalender konnte nicht geladen werden.", "The calendar could not be loaded.")}{" "}
          <button type="button" className="text-button" onClick={() => setReload((n) => n + 1)}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </p>
      )}
      {data?.capped && (
        <p className={NOTE} role="status">
          {t("Es gibt mehr Termine, als hier Platz haben. Blende Kalender aus oder wechsle zur Woche, um alle zu sehen.", "There are more events than fit here. Hide calendars or switch to the week to see them all.")}
        </p>
      )}
      <div className={BODY} aria-busy={!data && !failed}>
        {calendars.length > 0 && (
          <details className={LIST} open={listOpen ?? !phone} onToggle={(e) => setListOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer py-1 text-md font-semibold">
              {t("Kalender", "Calendars")} <small className="ms-1 text-sm font-normal text-muted-foreground">{t(`${shown} von ${calendars.length}`, `${shown} of ${calendars.length}`)}</small>
            </summary>
            <ul className={LIST_ITEMS}>
              {calendars.map((c) => (
                <li key={c.id} className="max-w-full min-w-0">
                  <label className={LIST_LABEL}>
                    <input type="checkbox" className="m-0 w-auto flex-none" checked={!hidden.has(c.id)} onChange={(e) => show(c.id, e.target.checked)} />
                    <span className={DOT} style={swatchStyle(c.swatch)} aria-hidden />
                    <span className="min-w-0 truncate">{c.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        )}
        {data && !calendars.length && (
          <p className={NOTE}>
            {t("Noch kein Kalender.", "No calendar yet.")}{" "}
            <button type="button" className="text-button" onClick={() => navigate("#settings/connections/calendar")}>
              {t("Kalender verbinden", "Connect a calendar")}
            </button>
          </p>
        )}
        <DatabaseCalendar
          rows={rows}
          fields={FIELDS}
          view={view}
          version={0}
          pageId=""
          editable={false}
          viewEditable
          overview={{
            day,
            onDay: (next) => {
              lastDay = next;
              setPicked(next);
            },
          }}
          colorOf={(row) => swatches.get(entries.get(row.id)?.calendar ?? "")}
          onOpen={(id) => {
            const entry = entries.get(id);
            if (entry) navigate(entry.hash);
          }}
          onView={async (patch) => change({ ...prefs, mode: patch.calendar?.mode === "week" ? "week" : "month" })}
          onCreate={async () => {}}
          onSchedule={async () => {}}
        />
      </div>
    </div>
  );
}
