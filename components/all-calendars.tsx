"use client";
// The screen #calendars, "Alle Kalender" (#1738), opened from the sidebar's
// Calendar tab: every calendar of the workspace in one month, week or week
// overview – the
// sources of the tab's agenda (lib/all-calendars.ts) and the scheduled
// meetings. The month and the week are the database calendar's
// (components/database-calendar.tsx); its entries are read-only here: a
// click opens the record or the meeting. Who may plans a meeting from a day
// or, by double-click, from a time (#1901, the steps of
// components/scheduling/meeting-wizard.tsx). Entries have their calendar's colour: a device
// calendar's own (#1737), meetings theirs, the others one of the chart
// colours by their name, as in the agenda. Which calendars are hidden and
// the layout and the week numbers (#1904) are remembered per account on
// this device. Only the days
// shown are loaded; loaded with the screen only (dynamic import).
//
// Calendars by iCal link are among them (#1924): their events open in a small
// read-only view. So is "Meine Aufgaben": the person's dated tasks from
// documents, ticked off right here (components/calendar-tick.tsx); a click
// opens the task's page.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CalendarDots, Warning } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { LoadFailed, SlowLoad } from "./load-state";
import { api } from "./ui";
import { useMedia } from "./use-media";
import { TickBox, canTick, useTicks, type TickTask } from "./calendar-tick";
import { CALENDAR_CHANGED_EVENT } from "./calendar-wizard-event";
import DatabaseCalendar from "./database-calendar";
import { useExternalEvent, type ExternalEventItem } from "./external-event-open";
import { localDay } from "./home/format";
import { planMeeting } from "./scheduling/schedule-button";
import { meetingHash, type MeetingListItem } from "./scheduling/meeting-format";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { addDays } from "@/lib/date-grid";
import { browserZone } from "@/lib/date-values";
import { calendarLayout, withLayout } from "@/lib/database-calendar";
import { pageLocationHash } from "@/lib/page-location";
import { TASKS_CALENDAR } from "@/lib/calendar-tick";
import { MEETINGS_CALENDAR, calendarSwatch, parseAllCalendarsPrefs, type AllCalendarsPrefs } from "@/lib/calendar-color";
import type { AllCalendars } from "@/lib/all-calendars";
import type { Field, Row, View } from "@/lib/types";
import "@/app/all-calendars.css";

// The day the screen was left on: back from an event it opens there again
// (until the app loads anew).
let lastDay: string | undefined;

const FIELDS: Field[] = [
  { id: "title", name: "", type: "text" },
  { id: "start", name: "", type: "date" },
  { id: "end", name: "", type: "date" },
];

type Entry = { calendar: string; hash?: string; external?: ExternalEventItem; task?: TickTask };
// A link that was never read loads in the background: asked again this often.
const PENDING_TRIES = 6;
const PENDING_MS = 2000;

export default function AllCalendarsScreen({ workspaceId, userId, meetings, canPlan, navigate, onError }: { workspaceId: string; userId: string; meetings: boolean; canPlan: boolean; navigate: (hash: string) => void; onError: (message: string) => void }) {
  const t = useT();
  const phone = useMedia(PHONE_MEDIA);
  const key = `flowplan.all-calendars.${userId}.${workspaceId}`;
  const [prefs, setPrefs] = useState<AllCalendarsPrefs>(() => {
    try {
      return parseAllCalendarsPrefs(localStorage.getItem(key));
    } catch {
      return parseAllCalendarsPrefs(null);
    }
  });
  const change = (next: AllCalendarsPrefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
  };
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [data, setData] = useState<AllCalendars | null>(null);
  const [planned, setPlanned] = useState<MeetingListItem[]>([]);
  const [failed, setFailed] = useState<unknown>(null);
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const asked = useRef(0);
  const { open: openExternal, dialog } = useExternalEvent(workspaceId);
  const { isTicked, tick } = useTicks(onError);
  const hiddenPages = prefs.hidden.filter((id) => id !== MEETINGS_CALENDAR).join(",");
  const load = useCallback(async () => {
    if (!range) return;
    const ask = ++asked.current;
    const at = (day: string) => String(new Date(`${day}T00:00:00`).getTime());
    const [found, list] = await Promise.allSettled([
      api<AllCalendars>("/api/home/calendars", { workspaceId, ...range, zone: browserZone(), hidden: hiddenPages ? hiddenPages.split(",") : [] }),
      meetings
        ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: at(range.from), to: at(addDays(range.to, 1)) })}`)
        : Promise.resolve({ meetings: [] }),
    ]);
    // A later range or choice was asked for meanwhile.
    if (ask !== asked.current) return;
    if (found.status === "fulfilled") setData(found.value);
    if (list.status === "fulfilled") setPlanned(list.value.meetings);
    setFailed(found.status === "rejected" ? found.reason : list.status === "rejected" ? list.reason : null);
  }, [workspaceId, meetings, range, hiddenPages]);
  useEffect(() => void load(), [load]);
  useEffect(() => () => void asked.current++, []);
  // A calendar connected or changed, a task ticked off (or that undone).
  useEffect(() => {
    const again = () => void load();
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
  }, [load]);
  const pending = !!data?.calendars.some((c) => c.state === "pending");
  const tries = useRef(0);
  useEffect(() => {
    if (!pending) {
      tries.current = 0;
      return;
    }
    if (tries.current >= PENDING_TRIES) return;
    const timer = window.setTimeout(() => {
      tries.current++;
      void load();
    }, PENDING_MS);
    return () => window.clearTimeout(timer);
  }, [data, pending, load]);

  const calendars = useMemo(
    () => [
      ...(data?.calendars ?? []).map((c) => ({ id: c.id, name: c.name, swatch: calendarSwatch(c), state: c.state })),
      ...(data ? [{ id: TASKS_CALENDAR, name: t("Meine Aufgaben", "My tasks"), swatch: "var(--blue)", state: undefined }] : []),
      ...(meetings ? [{ id: MEETINGS_CALENDAR, name: t("Meetings", "Meetings"), swatch: "var(--ok)", state: undefined }] : []),
    ],
    [data, meetings, t],
  );
  const hidden = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  // The entries as rows of the calendar; what each one opens.
  const swatches = useMemo(() => new Map(calendars.map((c) => [c.id, c.swatch])), [calendars]);
  const { rows, entries } = useMemo(() => {
    const rows: Row[] = [];
    const entries = new Map<string, Entry>();
    const add = (id: string, entry: Entry, title: string, start: string, end: string) => {
      if (hidden.has(entry.calendar) || entries.has(id)) return;
      entries.set(id, entry);
      rows.push({ id, version: 0, cells: { title, start, end } } as unknown as Row);
    };
    // A meeting planned from a database's calendar is a record there as well:
    // once is enough, as the meeting – unless the meetings are hidden.
    const twice = new Set(hidden.has(MEETINGS_CALENDAR) ? [] : planned.flatMap((m) => (m.status === "scheduled" && m.calendar ? [`${m.calendar.pageId}/${m.calendar.rowId}`] : [])));
    for (const e of data?.events ?? []) if (!twice.has(`${e.pageId}/${e.rowId}`)) add(e.id, { calendar: e.pageId, hash: pageLocationHash({ pageId: e.pageId, rowId: e.rowId }) }, e.title, e.start, e.end);
    const names = new Map((data?.calendars ?? []).map((c) => [c.id, c.name]));
    for (const e of data?.external ?? []) {
      const day = e.timed ? localDay(new Date(e.start)) : e.start;
      const external: ExternalEventItem = { ...e, day: day < data!.from ? data!.from : day, name: names.get(e.calendar) ?? "", swatch: swatches.get(e.calendar) ?? "var(--chart-1)" };
      add(`${e.calendar}:${e.key}`, { calendar: e.calendar, external }, e.title, e.start, e.end);
    }
    for (const { id, day, page: _page, pageId, rowId, ...done } of data?.tasks ?? []) {
      const title = done.text || t("Ohne Text", "No text");
      add(id, { calendar: TASKS_CALENDAR, hash: pageLocationHash({ pageId, ...(rowId ? { rowId } : {}) }), task: { pageId, rowId, title, tick: done } }, title, day, day);
    }
    for (const m of planned)
      // A whole-day meeting is on its day wherever one is.
      if (m.status === "scheduled" && m.day) add(`${m.id}:${m.start}`, { calendar: MEETINGS_CALENDAR, hash: meetingHash(m.id) }, m.title, m.day, m.day);
      else if (m.status === "scheduled") add(`${m.id}:${m.start}`, { calendar: MEETINGS_CALENDAR, hash: meetingHash(m.id) }, m.title, new Date(m.start).toISOString(), new Date(m.end).toISOString());
    // Per day: whole days first, then by time (a day sorts before its times).
    const order = (row: Row) => `${row.cells.start} ${row.cells.title}`;
    rows.sort((a, b) => (order(a) < order(b) ? -1 : 1));
    return { rows, entries };
  }, [data, planned, hidden, swatches, t]);
  const view: View = useMemo(
    () => ({ id: "all", name: "", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", calendar: withLayout({ mode: "month", timeZone: browserZone(), ...(prefs.weekNumbers ? { weekNumbers: true } : {}) }, prefs.mode) }),
    [prefs.mode, prefs.weekNumbers],
  );
  const show = (id: string, on: boolean) => change({ ...prefs, hidden: on ? prefs.hidden.filter((h) => h !== id) : [...prefs.hidden, id] });
  // Planned here one stays here: the calendar shows the new meeting.
  const plan = (day: string, start?: number) =>
    planMeeting({
      start: start ?? new Date(`${day}T09:00:00`).getTime(),
      allDay: start === undefined,
      onPlanned: () => {
        if (hidden.has(MEETINGS_CALENDAR)) show(MEETINGS_CALENDAR, true);
        void load();
      },
    });
  const shown = calendars.filter((c) => !hidden.has(c.id)).length;
  return (
    <div className="utility-content all-calendars">
      <header className="utility-title">
        <CalendarDots size={30} aria-hidden />
        <h1>{t("Alle Kalender", "All calendars")}</h1>
      </header>
      {failed !== null && <LoadFailed size="sm" error={failed} onRetry={() => void load()} />}
      {!data && failed === null && <SlowLoad onRetry={() => void load()} />}
      {data?.capped && (
        <p className="all-calendars-note" role="status">
          {t("Es gibt mehr Termine, als hier Platz haben. Blende Kalender aus oder wechsle zur Woche, um alle zu sehen.", "There are more events than fit here. Hide calendars or switch to the week to see them all.")}
        </p>
      )}
      <div className="all-calendars-body" aria-busy={!data && failed === null}>
        {calendars.length > 0 && (
          <details className="all-calendars-list" open={listOpen ?? !phone} onToggle={(e) => setListOpen(e.currentTarget.open)}>
            <summary className="fold-summary">
              {t("Kalender", "Calendars")} <small>{t(`${shown} von ${calendars.length}`, `${shown} of ${calendars.length}`)}</small>
            </summary>
            <ul>
              {calendars.map((c) => (
                <li key={c.id}>
                  <label>
                    <input type="checkbox" checked={!hidden.has(c.id)} onChange={(e) => show(c.id, e.target.checked)} />
                    <span className="all-calendars-dot" style={{ "--swatch": c.swatch } as CSSProperties} aria-hidden />
                    <span className="all-calendars-name">
                      {c.name}
                      {c.state && (
                        <small>
                          {c.state === "failed" ? <Warning size={12} aria-hidden /> : null}
                          {c.state === "failed" ? t("Antwortet gerade nicht", "Not answering right now") : t("Wird geladen …", "Loading …")}
                        </small>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        )}
        {data && !data.calendars.length && !meetings && (
          <p className="all-calendars-note">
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
            day: lastDay,
            onShow: (from, to, day) => {
              lastDay = day;
              setRange((r) => (r?.from === from && r.to === to ? r : { from, to }));
            },
            onPlan: canPlan ? plan : undefined,
          }}
          colorOf={(row) => swatches.get(entries.get(row.id)?.calendar ?? "")}
          onOpen={(id) => {
            const entry = entries.get(id);
            if (entry?.external) openExternal(entry.external);
            else if (entry?.hash) navigate(entry.hash);
          }}
          check={(row) => {
            const task = entries.get(row.id)?.task;
            if (!task) return undefined;
            return { done: isTicked(task), box: <TickBox title={task.title} checked={isTicked(task)} disabled={!canTick(task)} onTick={() => void tick(task)} /> };
          }}
          onView={async ({ calendar }) => {
            if (!calendar) return;
            const layout = calendarLayout(calendar);
            change({ mode: layout === "day" ? "week" : layout, hidden: prefs.hidden, ...(calendar.weekNumbers ? { weekNumbers: true } : {}) });
          }}
          onCreate={async () => {}}
          onSchedule={async () => {}}
        />
      </div>
      {dialog}
    </div>
  );
}
