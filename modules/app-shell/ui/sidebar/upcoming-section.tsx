// The layout's "upcoming" section (P4): the next meetings and events, in
// time order, from the sources of the Meetings tab's calendar
// (modules/scheduling/ui/sidebar-calendar.tsx): the scheduled meetings of
// the next 7 days while meetings are on, the events of this week's
// calendar and timeline views and synced calendars (the start page's
// calendar widget) while the calendar is on. Shown only to full members
// with one of them on (sidebar-home.tsx). Asked again when a meeting's call
// starts or ends and when the live signal reconnects.
import { useCallback, useState } from "react";
import { CalendarBlank, Users } from "@phosphor-icons/react";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { clockOptions } from "@/modules/ui/clock";
import { dayOf } from "@/modules/scheduling/sidebar-month";
import { localDay, localZone } from "@/modules/ui/ui/format";
import type { MeetingListItem } from "@/modules/calls/meetings";
import { shownLimit, sectionDefaultLimit, type SidebarSection } from "@/modules/shared/sidebar-layout";
import type { ShellModel } from "../shell-model";
import { SectionEmpty, SectionFrame, SectionMore } from "./section-parts";
import { useSectionReload } from "./use-section-reload";
import { upcomingEntries, type DayEvent, type UpcomingEntry } from "./upcoming-entries";

type WidgetAnswer = { widgets: { ok: boolean; data?: { items?: DayEvent[]; sourcePages?: string[] } }[] };

const MEETING_DAYS = 7;
const CALENDAR_MAX = 10;
const LIVE_EVENTS = ["flowplan:calls-changed", "flowplan:workspace-changed"];
type Found = { meetings: MeetingListItem[]; events: DayEvent[]; sourcePages: readonly string[]; calendarFailed: boolean; after: number; at: number };

export function UpcomingSection({ shell, section, label }: { shell: ShellModel; section: SidebarSection; label: string }) {
  "use no memo";
  const { core, env, frames, prefs, sidebarTabState } = shell;
  const { boot } = core;
  const { t } = env;
  const { setMobile } = frames;
  const { featureShown } = prefs;
  const { meetingsShown } = sidebarTabState;
  const calendar = featureShown("calendar");
  const workspaceId = boot.workspace.id;
  const limit = shownLimit(section.limit, sectionDefaultLimit("upcoming"));
  const [unlimited, setUnlimited] = useState(false);
  const [limitSeen, setLimitSeen] = useState(limit);
  if (limitSeen !== limit) {
    setLimitSeen(limit);
    setUnlimited(false);
  }
  // "Now" moves on: what ended leaves, what started shows "Live"; a new
  // day asks again (this week's events start from today).
  const [now, setNow] = useState(() => Date.now());
  useSubscription(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const day = localDay(new Date(now));
  const [daySeen, setDaySeen] = useState(day);
  const [days, setDays] = useState(0);
  if (daySeen !== day) {
    setDaySeen(day);
    setDays((n) => n + 1);
  }
  const [found, setFound] = useState<Found | null>(null);
  // A signal naming a meeting, or a page this section's calendars read
  // (an event added, moved, renamed or made unreadable), asks again; one
  // naming only other calls or pages (each edit of a page) does not.
  // Until the calendars are known (the first answer), every page signal does.
  const sourcePages = found?.sourcePages;
  const reload = useSectionReload(LIVE_EVENTS, (keys) => keys.some((k) => k.startsWith("meeting:") || (calendar && (!sourcePages || sourcePages.includes(k)))));
  const load = useCallback(
    async (signal: AbortSignal) => {
      // Timed events that ended by now are left out before the widget's 10.
      const after = Date.now();
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const from = start.getTime();
      // Seven local days on (a daylight-saving change makes one 23 or 25 hours).
      const to = new Date(start).setDate(start.getDate() + MEETING_DAYS);
      const [meetings, events] = await Promise.all([
        meetingsShown
          ? api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(to) })}`, undefined, {}, signal).then((a) => a.meetings)
          : Promise.resolve([]),
        calendar
          ? api<WidgetAnswer>(
              "/api/home/data",
              { workspaceId, today: localDay(), zone: localZone(), widgets: [{ id: "sidebar-upcoming", kind: "calendar", config: { range: "week", tasks: false, max: CALENDAR_MAX, after } }] },
              {},
              signal,
            ).then((answer) => answer.widgets[0])
          : Promise.resolve(null),
      ]);
      // A calendar that failed to load is said so, not shown as empty.
      const calendarFailed = calendar && !events?.ok;
      return { meetings, events: events?.data?.items ?? [], sourcePages: events?.data?.sourcePages ?? [], calendarFailed, after, at: Date.now() };
    },
    [workspaceId, meetingsShown, calendar],
  );
  // A full calendar answer (the widget's 10) whose timed event ended since
  // it was asked for may have left out the next one: ask once more with
  // the new time.
  const [askedAfter, setAskedAfter] = useState(0);
  const capped = !!found && found.events.length >= CALENDAR_MAX;
  const ended = capped && found.events.some((e) => e.timed && Date.parse(e.end) > found.after && Date.parse(e.end) <= Math.max(now, found.at));
  if (ended && askedAfter !== found.at) {
    setAskedAfter(found.at);
    setDays((n) => n + 1);
  }
  useAbortableTask(load, { reload: reload + days, onSuccess: setFound, onError: reportError });
  const at = Math.max(now, found?.at ?? 0);
  const entries = found ? upcomingEntries(found.meetings, found.events, at, localDay(new Date(at))) : [];
  const cut = limit !== undefined && !unlimited ? limit : entries.length;
  const today = localDay(new Date(at));
  const time = (ms: number) => new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ timeStyle: "short" })).format(ms);
  const when = (entry: UpcomingEntry) => {
    const day = dayOf(entry.at) === today ? "" : new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short" }).format(entry.at);
    if (!entry.timed) return day || t("Heute", "Today");
    return day ? `${day} ${time(entry.at)}` : time(entry.at);
  };
  return (
    <SectionFrame label={label} kind="upcoming">
      {found?.calendarFailed && <SectionEmpty>{t("Konnte nicht geladen werden. Bitte noch einmal versuchen.", "Could not load. Please try again.")}</SectionEmpty>}
      {found && !found.calendarFailed && !entries.length && <SectionEmpty>{t("Nichts geplant", "Nothing coming up")}</SectionEmpty>}
      {entries.slice(0, cut).map((entry) => (
        <a
          key={entry.key}
          href={entry.hash}
          className="favorite-nav flex justify-start no-underline"
          data-upcoming={entry.meeting ? "meeting" : "event"}
          // The address opens it (the hash route); the drawer closes.
          onClick={() => setMobile(false)}
        >
          {entry.meeting ? <Users size={16} aria-hidden /> : <CalendarBlank size={16} aria-hidden />}
          <span className="min-w-0 flex-1 truncate">{entry.title || t("Ohne Titel", "Untitled")}</span>
          <span className={`flex-none text-xs tabular-nums ${entry.live ? "font-semibold text-ok" : "text-muted-foreground"}`}>{entry.live ? t("Läuft", "Live") : when(entry)}</span>
        </a>
      ))}
      <SectionMore count={entries.length - cut} label={t(`${entries.length - cut} weitere`, `${entries.length - cut} more`)} onClick={() => setUnlimited(true)} />
    </SectionFrame>
  );
}
