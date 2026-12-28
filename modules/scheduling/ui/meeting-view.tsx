"use client";
// The meetings screen (#953): #meetings lists the next four weeks' meetings
// and the running polls, #meeting/<id> shows one – its time, agenda and who
// is invited with their answers; "Beitreten" joins its call (the call
// context "meeting", modules/calls/ui/call-store.ts); its agenda and
// minutes page (a series' occurrence gets its own when opened); action
// items into a database; the poll; and for moderators the guest link
// (switch "guestlinks") with the waiting room, editing and cancelling.
import { Suspense, useCallback, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ArrowsClockwise, CalendarBlank, CalendarCheck, CalendarPlus, CaretLeft, Copy, DotsThree, FileText, Hourglass, LinkBreak, MapPin, PencilSimple, PhoneCall, Plus, UserCirclePlus } from "@phosphor-icons/react";
import { CopyButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { Avatar, api, reportError } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { meetingListed, meetingLive } from "@/modules/shared/sidebar-month";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { joinCall } from "@/modules/calls/ui/call-store";
import { WaitingBanner } from "@/modules/calls/ui/waiting-room";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import { Segmented, SettingsBlock, SettingsDisclosure, SettingsGroup, SettingsRow } from "@/modules/settings-kit/ui/settings-dialog";
import type { MeetingListItem, MeetingView, Response as MeetingResponse } from "@/modules/calls/meetings";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { browserZone, formatDay, formatTime, formatWhen } from "@/modules/ui/ui/meeting-format";
import type { MeetingDialogContext } from "./plan-fields";
import { ANSWERS, VoteSelect, answerText } from "./meeting-answers";
import { placeLabel } from "./place-label";
import { cn } from "@/modules/ui/cn";
import { z } from "zod";
import type { BookingTeam, CalendarQuestion } from "@/modules/calls/meeting-bookings";
import { slot } from "@/modules/ui/host-slots";
import { useRooms } from "@/modules/rooms/ui/room-data";
import { RoomState } from "@/modules/rooms/ui/room-state";

const MeetingDialog = dynamic(() => import("./meeting-dialog").then((m) => ({ default: m.MeetingDialog })), { ssr: false });
const MeetingWizard = dynamic(() => import("./meeting-wizard").then((m) => ({ default: m.MeetingWizard })), { ssr: false });
// "Räume": when the meeting rooms are taken (#1472).
const RoomsDay = dynamic(() => loadView(() => import("@/modules/rooms/ui/rooms-day").then((m) => ({ default: m.RoomsDay }))), { ssr: false });
// Who was in the meeting's calls, for its moderators (modules/calls/history.ts).
const MeetingAttendance = dynamic(() => import("@/modules/calls/ui/call-history-views").then((m) => ({ default: m.MeetingAttendance })), { ssr: false });

// The booking pages are built on the meetings: what they show in a booked one
// (modules/appointments/ui/meeting-booking.ts) comes from the shell as slots.
function CalendarChanged(props: { bookingId: string; question: CalendarQuestion; zone: string; onAnswered: (cancelled: boolean) => Promise<void> }) {
  const [Question] = useState(() => slot("CalendarChanged"));
  return (
    <Suspense fallback={null}>
      <Question {...props} />
    </Suspense>
  );
}
function HostChange(props: { bookingId: string; name: string; hosts: BookingTeam["hosts"]; others: BookingTeam["others"]; me: string; onChanged: (from: string) => Promise<void> | void }) {
  const [Handover] = useState(() => slot("HostChange"));
  return (
    <Suspense fallback={null}>
      <Handover {...props} />
    </Suspense>
  );
}

type MeetingScreenProps = {
  ctx: MeetingDialogContext;
  selected: string | null;
  databases: readonly { id: string; title: string }[];
  navigate: (hash: string) => void;
  openPage: (pageId: string) => void;
};

const WEEKS = 4;
const DAY_MS = 86_400_000;
// A day of the list: its heading over a line, its meetings.
const DAY_HEADING = cn("mx-0 mt-0 mb-1.5 border-b border-b-border pb-1.5 text-md font-semibold");
const DAY_LIST = cn("m-0 flex list-none flex-col gap-0.5 p-0");
// One person of a list (invited, or a guest let in), and an answer or role beside the name.
const PERSON = cn("flex min-h-9 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5");
const PERSON_NAME = cn("min-w-0 flex-[1_1_7.5rem] truncate");
const PEOPLE = cn("m-0 display-grid list-none gap-0.5 px-4 pt-1 pb-3 [.sd-block_&]:p-0");
const BADGE = cn(
  "no-select flex-none rounded-control bg-hover px-2 py-px text-sm text-secondary-text data-[role=organizer]:bg-blue-light data-[role=organizer]:text-primary data-[response=accepted]:bg-chip-green-bg data-[response=accepted]:text-chip-green-fg data-[state=incall]:bg-chip-green-bg data-[state=incall]:text-chip-green-fg data-[response=declined]:bg-chip-red-bg data-[response=declined]:text-chip-red-fg data-[response=tentative]:bg-chip-yellow-bg data-[response=tentative]:text-chip-yellow-fg",
);

// "Heute", "Morgen" or the weekday and date of a start.
function dayLabel(t: ReturnType<typeof useT>, ms: number, now: number) {
  const startOf = (x: number) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((startOf(ms) - startOf(now)) / DAY_MS);
  if (days === 0) return t("Heute", "Today");
  if (days === 1) return t("Morgen", "Tomorrow");
  return formatDay(ms, LOCALE_TAG);
}

// The page: a header with the title and "Meeting planen"; without any
// meeting one explaining empty state; otherwise the list grouped by day –
// and beside it (on a phone: instead of it) the meeting opened.
export default function MeetingScreen({ ctx, selected, databases, navigate, openPage }: MeetingScreenProps) {
  const t = useT();
  const hidden = useHiddenModules();
  const [items, setItems] = useState<MeetingListItem[] | null>(null);
  const [creating, setCreating] = useState<"time" | "poll" | null>(null);
  const rooms = useRooms(ctx.workspaceId);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    const from = Date.now() - DAY_MS;
    const q = new URLSearchParams({ workspace: ctx.workspaceId, from: String(from), to: String(from + WEEKS * 7 * DAY_MS) });
    api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${q}`)
      .then(({ meetings }) => {
        if (request === latest.current) setItems(meetings);
      })
      .catch((e) => {
        if (request !== latest.current) return;
        reportError(e);
        setItems([]);
      });
  }, [ctx.workspaceId]);
  useSubscription(() => {
    load();
    return () => {
      latest.current++;
    };
  }, [load]);
  // A meeting's call started or ended (#1126): the list asks again, so a
  // meeting whose call runs past its end stays with "Beitreten" – and goes
  // once the call is over. A moment later: several changes come together.
  useSubscription(() => {
    let soon = 0;
    const changed = (e: Event) => {
      const keys: unknown = e instanceof CustomEvent ? e.detail : null;
      if (Array.isArray(keys) && !keys.some((k) => !!z.string().safeParse(k).data?.startsWith("meeting:"))) return;
      window.clearTimeout(soon);
      soon = window.setTimeout(load, 1000);
    };
    window.addEventListener("flowplan:calls-changed", changed);
    return () => {
      window.clearTimeout(soon);
      window.removeEventListener("flowplan:calls-changed", changed);
    };
  }, [load]);
  // The clock is state the render reads, so the list's "live" marks and the
  // ended meetings follow the time (the compiler caches a bare Date.now()).
  const [now, setNow] = useState(Date.now);
  useSubscription(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const polls = (items ?? []).filter((i) => i.status === "poll");
  const upcoming = (items ?? []).filter((i) => meetingListed(i, now));
  const any = polls.length + upcoming.length > 0;
  const callsShown = moduleShownIn(hidden, "calls");
  const split = !!selected && any;
  const days: { label: string; items: MeetingListItem[] }[] = [];
  for (const i of upcoming) {
    const label = dayLabel(t, i.start, now);
    if (days[days.length - 1]?.label === label) days[days.length - 1].items.push(i);
    else days.push({ label, items: [i] });
  }
  const item = (i: MeetingListItem) => {
    const live = meetingLive(i, now);
    const meta = [
      i.people === 1 ? t("1 Person", "1 person") : t(`${i.people} Personen`, `${i.people} people`),
      ...(i.series ? [t("Serie", "Series||meeting")] : []),
      ...(i.response === "needs" ? [t("Antwort offen", "Not answered")] : []),
    ];
    return (
      <li
        key={`${i.id}-${i.start}`}
        className="flex items-center gap-2 rounded-control hover-any:bg-hover data-[selected=true]:bg-hover data-[selected=true]:shadow-meeting-current"
        data-selected={selected === i.id ? "true" : "false"} data-live={live ? "true" : "false"}>
        <button
          type="button"
          className="meetings-item-open flex min-w-0 flex-1 cursor-pointer items-center justify-start gap-3.5 rounded-control [border:0] [background:none] px-2.5 py-2.25 text-left text-inherit font-inherit hover:[background:var(--hover)]"
          aria-current={selected === i.id ? "true" : undefined} onClick={() => navigate(meetingHash(i.id))}>
          <span className="flex w-18 flex-none flex-col items-start font-semibold whitespace-nowrap tabular-nums">
            {i.status === "poll" ? (
              <Hourglass size={16} className="text-muted-foreground" aria-label={t("Abstimmung läuft", "Poll running")} />
            ) : (
              <>
                <span className={cn(live && "text-ok")}>{formatTime(i.start, LOCALE_TAG)}</span>
                <small className="text-sm font-normal text-muted-foreground">{formatTime(i.end, LOCALE_TAG)}</small>
              </>
            )}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate">
              {live && <span className="mr-1.5 text-xs font-semibold text-ok">{t("Läuft", "Live||meeting")}</span>}
              {i.title}
            </span>
            <small className="text-sm font-normal text-muted-foreground">{i.status === "poll" ? t("Abstimmung läuft", "Poll running") : meta.join(" · ")}</small>
          </span>
        </button>
        {live && callsShown && (
          <button type="button" className={cn("button compact primary mr-2 flex-none", split && "hidden")} onClick={() => { joinCall({ kind: "meeting", id: i.id }, ctx.me, undefined, undefined, { check: true }).catch(reportError); }}>
            <PhoneCall size={14} aria-hidden /> {t("Beitreten", "Join")}
          </button>
        )}
      </li>
    );
  };
  const subtitle =
    items === null
      ? t("Lädt …", "Loading …")
      : upcoming.length
        ? upcoming.length === 1
          ? t(`1 Termin in den nächsten ${WEEKS} Wochen`, `1 meeting in the next ${WEEKS} weeks`)
          : t(`${upcoming.length} Termine in den nächsten ${WEEKS} Wochen`, `${upcoming.length} meetings in the next ${WEEKS} weeks`)
        : t(`Keine Meetings in den nächsten ${WEEKS} Wochen.`, `No meetings in the next ${WEEKS} weeks.`);
  return (
    <div
      className="meetings-screen mx-auto my-0 flex w-full max-w-295 flex-col gap-5 px-12 pt-10 pb-20 data-[selected=false]:max-w-215 meetings-narrow:px-4 meetings-narrow:pt-5 meetings-narrow:pb-16"
      data-selected={selected ? "true" : "false"}
    >
      <header className={cn("flex flex-wrap items-end justify-between gap-x-4 gap-y-3", selected && "meetings-narrow:hidden")}>
        <div>
          <h1 className="m-0 text-[1.75rem] leading-[1.2] meetings-narrow:text-[1.5rem]">{t("Meetings", "Meetings")}</h1>
          {(any || items === null) && <p className="mx-0 mt-1 mb-0 text-md text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {rooms.length > 0 && (
            <button type="button" className="button" onClick={() => setRoomsOpen(true)}>
              <MapPin size={16} aria-hidden /> {t("Räume", "Rooms")}
            </button>
          )}
          {(any || selected) && (
            <button type="button" className="button primary" onClick={() => setCreating("time")}>
              <Plus size={16} aria-hidden /> {t("Meeting planen", "Plan a meeting")}
            </button>
          )}
          {moduleShownIn(hidden, "appointments") && (
            <a className="button" href="#settings/appointments">
              <CalendarPlus size={16} aria-hidden /> {t("Terminbuchung", "Appointments")}
            </a>
          )}
        </div>
      </header>
      {items !== null && !any && !selected ? (
        <div className="empty-state text-center items-center meetings-empty mx-auto mt-6 mb-0 max-w-130 px-5 py-12 meetings-narrow:px-1 meetings-narrow:py-8">
          <CalendarCheck size={38} aria-hidden />
          <h3 className="text-[1.125rem]">{t("Noch keine Meetings geplant", "No meetings planned yet")}</h3>
          <p className="leading-[1.5]">
            {t(
              "Ein Meeting bringt Einladung, Agenda und Protokollseite zusammen – mit einem Anruf zum Beitreten, auf Wunsch als Serie. Steht die Zeit noch nicht fest, stimmen alle ab.",
              "A meeting brings invitation, agenda and minutes page together – with a call to join, as a series if you like. When the time is not settled yet, everyone votes.",
            )}
          </p>
          <div className="no-select mt-1 flex flex-wrap justify-center gap-2">
            <button type="button" className="button primary" onClick={() => setCreating("time")}>
              <Plus size={16} aria-hidden /> {t("Meeting planen", "Plan a meeting")}
            </button>
            <button type="button" className="button" onClick={() => setCreating("poll")}>
              <Hourglass size={16} aria-hidden /> {t("Zeit abstimmen lassen", "Let everyone vote on a time")}
            </button>
          </div>
          <p className="text-sm leading-[1.5] text-muted-foreground">
            {t("Auch aus dem Kalender: In der Kalenderansicht einer Datenbank erstellt „Meeting planen“ den Termin zugleich als Eintrag.", "From a calendar too: in a database's calendar view, “Plan a meeting” also adds the meeting as a record.")}
          </p>
        </div>
      ) : (
        <div
          className={cn(
            "display-grid grid-cols-[minmax(0,1fr)] gap-8 [align-items:start]",
            split && "grid-cols-[minmax(16.25rem,21.25rem)_minmax(0,1fr)] meetings-narrow:grid-cols-[minmax(0,1fr)]",
          )}
          data-split={split ? "true" : "false"}
        >
          {items === null && !selected && <ListSkeleton rows={4} />}
          {any && (
            <nav className={cn("meetings-list flex min-w-0 flex-col gap-5", split && "meetings-narrow:hidden")} aria-label={t("Meetings", "Meetings")}>
              {polls.length > 0 && (
                <section>
                  <h2 className={DAY_HEADING}>{t("Terminabstimmungen", "Polls||times")}</h2>
                  <ul className={DAY_LIST}>{polls.map(item)}</ul>
                </section>
              )}
              {days.map((d) => (
                <section key={d.label}>
                  <h2 className={DAY_HEADING}>{d.label}</h2>
                  <ul className={DAY_LIST}>{d.items.map(item)}</ul>
                </section>
              ))}
            </nav>
          )}
          {selected && (
            <main className="meeting-detail flex min-w-0 flex-col gap-4">
              <a
                className="button compact hidden self-start text-foreground no-underline meetings-narrow:inline-flex"
                href={meetingHash()}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(meetingHash());
                }}
              >
                <CaretLeft size={14} aria-hidden /> {t("Alle Meetings", "All meetings")}
              </a>
              <MeetingDetailView key={selected} id={selected} ctx={ctx} databases={databases} onChanged={load} navigate={navigate} openPage={openPage} />
            </main>
          )}
        </div>
      )}
      {items === null && <p className="loading-content p-fixed-50 text-muted-foreground text-md">{t("Lädt …", "Loading …")}</p>}
      {roomsOpen && <RoomsDay workspaceId={ctx.workspaceId} onClose={() => setRoomsOpen(false)} />}
      {creating && (
        <MeetingWizard
          ctx={ctx}
          initialKind={creating}
          onClose={() => setCreating(null)}
          onSaved={(id) => {
            setCreating(null);
            load();
            navigate(meetingHash(id));
          }}
        />
      )}
    </div>
  );
}

// "Bearbeiten" and "Absagen": on a phone the footer's buttons share its width.
const FOOTER_BUTTON = cn("button at-sheet:flex-auto at-sheet:justify-center");

function responseLabel(t: ReturnType<typeof useT>, r: MeetingResponse) {
  return { needs: t("Offen", "Pending||reply"), accepted: t("Zugesagt", "Accepted"), declined: t("Abgesagt", "Declined"), tentative: t("Vielleicht", "Maybe") }[r];
}

// One meeting (rebuilt with the settings dialogs' groups): the waiting
// room's banner for moderators; a top card with time, status, "Beitreten"
// and "Protokoll"; the answer, the poll and the agenda; the people
// invited with their roles; the guest link (one field with "Kopieren", the
// rest in ⋯ and a disclosure); taking over action items – and "Bearbeiten"
// / "Absagen" in a footer that stays at the bottom.
type MeetingCommand = { meetingId: string } & (
  | { action: "scheduling.guest"; guestId: string; allow: boolean }
  | { action: "scheduling.minutes" | "scheduling.cancel"; occurrence?: number | null }
  | { action: "scheduling.respond"; response: MeetingResponse }
  | { action: "scheduling.vote"; votes: Record<string, string> }
  | { action: "scheduling.decide"; slotId: string }
  | { action: "scheduling.guestLink"; mode: "on" | "off" | "new"; share?: string | null }
  | { action: "scheduling.actions"; pageId: string | null; databaseId: string }
);

function MeetingDetailView({
  id,
  ctx,
  databases,
  onChanged,
  navigate,
  openPage,
}: {
  id: string;
  ctx: MeetingDialogContext;
  databases: readonly { id: string; title: string }[];
  onChanged: () => void;
  navigate: (hash: string) => void;
  openPage: (pageId: string) => void;
}) {
  const t = useT();
  const [m, setM] = useState<MeetingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [database, setDatabase] = useState(databases[0]?.id ?? "");
  const [share, setShare] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const reads = useRef({ started: 0, applied: 0 });
  const load = useCallback(async () => {
    const request = ++reads.current.started;
    try {
      const meeting = await api<MeetingView>(`/api/scheduling/meeting?id=${encodeURIComponent(id)}`);
      if (request <= reads.current.applied) return;
      reads.current.applied = request;
      setM(meeting);
      setError(null);
    } catch (e) {
      if (request <= reads.current.applied) return;
      reads.current.applied = request;
      setError(e instanceof Error && e.message.trim() ? e.message : t("Unbekannter Fehler.", "Unknown error."));
    }
  }, [id, t]);
  const refresh = useCallback(() => {
    load().catch(reportError);
  }, [load]);
  useSubscription(() => {
    refresh();
    return () => {
      reads.current.applied = reads.current.started;
    };
  }, [refresh]);
  // The waiting room and the call change while one looks: asked again –
  // at once when the live signal says this meeting changed (a guest knocked).
  useSubscription(() => {
    const changed = (e: Event) => {
      const keys = e instanceof CustomEvent && Array.isArray(e.detail) ? e.detail : null;
      if (!keys || keys.includes(`meeting:${id}`)) refresh();
    };
    const timer = m ? window.setInterval(refresh, m.me.moderator && m.guest ? 5000 : 30_000) : undefined;
    if (m) window.addEventListener("flowplan:calls-changed", changed);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("flowplan:calls-changed", changed);
    };
  }, [m, id, refresh]);
  const command = async (body: MeetingCommand, done?: string) => {
    try {
      const result = await api<{ pageId?: string | null; created?: { text: string; rowId: string }[] }>("/api/command", body);
      if (done) showToast({ text: done });
      await load();
      onChanged();
      return result;
    } catch (e) {
      reportError(e);
      return null;
    }
  };
  if (error) return <p className="loading-content p-fixed-50 text-muted-foreground text-md">{error}</p>;
  if (!m) return <p className="muted">{t("Lädt …", "Loading …")}</p>;
  const when = m.next ?? m.startsAt;
  // The server checks the switches of the meeting's own workspace (and the
  // instance): the open workspace's switches don't apply to a meeting of
  // another workspace, e.g. one opened from an invitation.
  // A booking in person, by phone or with a link of one's own has no call
  // here, unless one runs.
  const place = m.booking && m.booking.place.kind !== "call" ? m.booking.place : null;
  const callsShown = m.calls && (!place || !!m.callRunning);
  // Times are read where one is; the meeting's own zone is named when it is
  // another one.
  const zone = browserZone();
  // A guest link belongs to the call.
  const guestsShown = m.guestLinks && (!place || !!m.callRunning || !!m.guest);
  const series = !!m.rule;
  const guest = (guestId: string, allow: boolean) => command({ action: "scheduling.guest", meetingId: m.id, guestId, allow });
  const admitAll = async () => {
    for (const g of m.waiting.filter((x) => x.state === "waiting")) await guest(g.id, true);
  };
  // A series' occurrence has its own minutes page, made when first opened.
  const minutesPage = async () => {
    if (!series) return m.pageId;
    const opened = await command({ action: "scheduling.minutes", meetingId: m.id, ...(!!m.next && { occurrence: m.next }) });
    return opened?.pageId ?? m.pageId;
  };
  const minutes = async () => {
    const pageId = await minutesPage();
    if (pageId) openPage(pageId);
  };
  // Its call runs on past the planned end (#1126): still "Läuft gerade".
  const status = m.status === "poll" ? "poll" : m.running || m.callRunning ? "running" : "scheduled";
  const admittedGuests = m.waiting.filter((g) => g.state !== "waiting");
  return (
    <div className="mv flex max-w-190 min-w-0 flex-col gap-4 at-sheet:[&_:is(input,select):not(.mv-link-field)]:text-[1rem]">
      {m.me.moderator && guestsShown && <WaitingBanner guests={m.waiting} onDecide={guest} onAll={admitAll} />}
      <section
        className="mv-top flex flex-wrap items-end justify-between gap-x-6 gap-y-4 rounded-[0.875rem] border border-border bg-surface p-5 at-sheet:p-4"
        aria-labelledby="mv-title"
      >
        <div className="display-grid min-w-0 flex-[1_1_17.5rem] gap-1.5">
          <span
            className="[justify-self:start] rounded-control bg-hover px-2.5 py-0.5 text-sm font-semibold text-secondary-text data-[status=poll]:bg-warn-soft data-[status=poll]:text-warn data-[status=running]:bg-ok-soft data-[status=running]:text-ok"
            data-status={status}
          >
            {status === "poll" ? t("Termin wird abgestimmt", "Time is being voted on") : status === "running" ? t("Läuft gerade", "Running now") : t("Geplant", "Planned")}
            {series && ` · ${t("Serie", "Series||meeting")}`}
          </span>
          <h1 id="mv-title" className="m-0 text-[1.5rem] leading-[1.25] wrap-anywhere at-sheet:text-[1.3125rem]">
            {m.title}
          </h1>
          {m.status !== "poll" && (
            <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-secondary-text">
              <CalendarBlank size={16} className="flex-none text-muted-foreground" aria-hidden />
              <span>{formatWhen(when, m.duration, zone, LOCALE_TAG)}</span>
              <small className="text-sm text-muted-foreground">{zone}</small>
            </p>
          )}
          {m.room && <RoomState room={m.room} minutes={m.duration} zone={zone} onChanged={refresh} />}
        </div>
        {((callsShown && m.status === "scheduled") || m.pageId) && (
          <div className="no-select flex flex-wrap gap-2 at-sheet:flex-[1_1_100%]">
            {callsShown && m.status === "scheduled" && (
              <button type="button" className="button primary at-sheet:flex-[1_1_0rem] at-sheet:justify-center" onClick={() => { joinCall({ kind: "meeting", id: m.id }, ctx.me, undefined, undefined, { check: true }).catch(reportError); }}>
                <PhoneCall size={16} aria-hidden /> {t("Beitreten", "Join")}
              </button>
            )}
            {m.pageId && (
              <button type="button" className="button at-sheet:flex-[1_1_0rem] at-sheet:justify-center" onClick={() => { minutes().catch(reportError); }}>
                <FileText size={16} aria-hidden /> {t("Protokoll", "Minutes||meeting")}
              </button>
            )}
          </div>
        )}
      </section>
      {m.me.attendee && !m.booking && m.status === "scheduled" && (
        <SettingsGroup title={t("Deine Antwort", "Your answer")}>
          <SettingsRow label={t("Kommst du?", "Are you coming?")} inline>
            <Segmented
              name={`answer-${m.id}`}
              label={t("Deine Antwort", "Your answer")}
              value={m.me.response === "needs" || !m.me.response ? "" : m.me.response}
              options={ANSWERS.map((value) => ({ value, title: answerText(t, value) }))}
              onPick={(r) => r && command({ action: "scheduling.respond", meetingId: m.id, response: r })}
            />
          </SettingsRow>
        </SettingsGroup>
      )}
      {m.booking && (
        // What the visitor gave on the booking page (#1655): only for the
        // member it was booked with.
        <SettingsGroup title={t("Buchung", "Booking")}>
          {m.booking.question && <CalendarChanged bookingId={m.booking.id} question={m.booking.question} zone={zone} onAnswered={async (cancelled) => {
              onChanged();
              if (cancelled) navigate("#meetings");
              else await load();
            }} />}
          <SettingsRow label={t("Gebucht von", "Booked by")} hint={m.booking.type}>
            <span>
              {m.booking.name} · <a href={`mailto:${m.booking.email}`}>{m.booking.email}</a>
            </span>
          </SettingsRow>
          {place?.value && (
            <SettingsRow label={t("Ort", "Place")} hint={placeLabel(place.kind, t)}>
              {place.kind === "link" ? (
                <a href={place.value} target="_blank" rel="noreferrer">
                  {place.value}
                </a>
              ) : (
                <span>{place.value}</span>
              )}
            </SettingsRow>
          )}
          {m.booking.team && (
            <SettingsRow label={m.booking.team.name} hint={m.booking.team.hosts.map((h) => h.name).join(", ")}>
              <HostChange bookingId={m.booking.id} name={m.booking.name} hosts={m.booking.team.hosts} others={m.booking.team.others} me={ctx.me.id} onChanged={async (from) => {
                onChanged();
                // No longer one's own.
                if (from === ctx.me.id) navigate("#meetings");
                else await load();
              }} />
            </SettingsRow>
          )}
          {m.booking.answers.map((a, i) => (
            <SettingsRow key={i} label={a.label || t("Telefonnummer", "Phone number")} wide>
              <p className="m-0 leading-prose whitespace-pre-wrap">{a.value}</p>
            </SettingsRow>
          ))}
          {m.booking.reason && (
            <SettingsRow label={t("Grund der Änderung", "Reason for the change")} wide>
              <p className="m-0 leading-prose whitespace-pre-wrap">{m.booking.reason}</p>
            </SettingsRow>
          )}
        </SettingsGroup>
      )}
      {m.poll && (
        <SettingsGroup title={t("Terminabstimmung", "Finding a time")}>
          {m.poll.map((s) => (
            <SettingsRow key={s.id} label={formatWhen(s.startsAt, m.duration, zone, LOCALE_TAG)} hint={t(`${s.yes} ja · ${s.maybe} vielleicht · ${s.no} nein`, `${s.yes} yes · ${s.maybe} maybe · ${s.no} no`)}>
              {m.me.attendee && (
                <VoteSelect value={s.mine} onChange={(vote) => { command({ action: "scheduling.vote", meetingId: m.id, votes: { [s.id]: vote } }).catch(reportError); }} />
              )}
              {m.me.moderator && (
                <button type="button" className="button compact" onClick={() => { command({ action: "scheduling.decide", meetingId: m.id, slotId: s.id }, t("Termin festgelegt – die Einladungen sind unterwegs.", "Time set – the invitations are on their way.")).catch(reportError); }}>
                  {t("Diese Zeit nehmen", "Take this time")}
                </button>
              )}
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}
      {m.agenda.trim() && m.agenda !== place?.value && (
        <SettingsGroup title={t("Agenda", "Agenda")}>
          <SettingsBlock>
            <p className="m-0 leading-prose whitespace-pre-wrap">{m.agenda}</p>
          </SettingsBlock>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("Teilnehmende", "Participants")} labelled>
        <ul className={PEOPLE}>
          {m.organizer && (
            <li className={PERSON}>
              <Avatar name={m.organizer.name} userId={m.organizer.id} small />
              <span className={PERSON_NAME}>{m.organizer.name}</span>
              <span className={BADGE} data-role="organizer">
                {t("Organisation", "Organiser")}
              </span>
            </li>
          )}
          {m.attendees.map((a) => {
            const name = a.name || a.email || t("Gast", "Guest");
            return (
              <li key={a.id} className={PERSON}>
                <Avatar name={name} userId={a.userId} small />
                <span className={PERSON_NAME}>{name}</span>
                {a.external && <span className={BADGE}>{t("per E-Mail", "by e-mail")}</span>}
                <span className={BADGE} data-response={a.response}>
                  {responseLabel(t, a.response)}
                </span>
              </li>
            );
          })}
        </ul>
      </SettingsGroup>
      {m.me.moderator && guestsShown && m.status === "scheduled" && (
        <SettingsGroup title={t("Gastlink", "Guest link")} labelled className="mv-guest">
          {m.guest ? (
            <>
              <SettingsBlock>
                <small>{t("Wer den Link hat, kommt in den Warteraum; du lässt Gäste herein. Gäste hören, sehen und teilen nur den Anruf.", "Whoever has the link gets into the waiting room; you let guests in. Guests only hear, see and share in the call.")}</small>
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    className="input mv-link-field min-w-0 flex-auto truncate [font-family:var(--font-mono)] text-sm text-secondary-text at-sheet:text-[0.875rem]"
                    readOnly value={m.guest.url} aria-label={t("Gastlink", "Guest link")} onFocus={(e) => e.currentTarget.select()} />
                  <CopyButton className="button compact flex-none" icon={<Copy size={14} aria-hidden />} value={m.guest.url}>
                    {t("Kopieren", "Copy")}
                  </CopyButton>
                  <button
                    type="button"
                    className="icon-button flex-none"
                    aria-label={t("Mehr zum Gastlink", "More for the guest link")}
                    title={t("Mehr zum Gastlink", "More for the guest link")}
                    aria-haspopup="menu"
                    aria-expanded={!!menu}
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu(menu ? null : { x: r.right - 220, y: r.bottom + 4 });
                    }}
                  >
                    <DotsThree size={18} weight="bold" aria-hidden />
                  </button>
                </div>
                {m.guest.share && <small>{t("Gäste sehen eine geteilte Seite neben dem Anruf.", "Guests see a shared page beside the call.")}</small>}
              </SettingsBlock>
              {admittedGuests.length > 0 && (
                <SettingsBlock>
                  <ul className={PEOPLE}>
                    {admittedGuests.map((g) => (
                      <li key={g.id} className={PERSON}>
                        <Avatar name={g.name} small />
                        <span className={PERSON_NAME}>{g.name}</span>
                        <span className={BADGE} data-state={g.state}>
                          {g.state === "incall" ? t("im Anruf", "in the call") : t("hereingelassen", "let in")}
                        </span>
                        <button type="button" className="button compact" onClick={() => { guest(g.id, false).catch(reportError); }}>
                          {t("Entfernen", "Remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                </SettingsBlock>
              )}
              <SettingsBlock>
                <SettingsDisclosure label={t("Eine Seite für Gäste zeigen", "Show a page to guests")}>
                  <form
                    className="flex min-w-0 flex-wrap gap-2 pt-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const token = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(share)?.[1] ?? null;
                      command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on", share: token }, token ? t("Gäste sehen diese geteilte Seite.", "Guests see this shared page.") : t("Gäste sehen keine Seite.", "Guests see no page.")).catch(reportError);
                    }}
                  >
                    <input
                      className="input min-w-0 flex-[1_1_13.75rem]"
                      value={share}
                      onChange={(e) => setShare(e.target.value)}
                      placeholder={m.guest.share ? t("Eine geteilte Seite ist gewählt", "A shared page is chosen") : t("Freigabelink einer Seite (optional)", "Share link of a page (optional)")}
                      aria-label={t("Freigabelink einer Seite für Gäste", "Share link of a page for guests")}
                    />
                    <button type="submit" className="button compact">
                      {t("Für Gäste zeigen", "Show to guests")}
                    </button>
                  </form>
                </SettingsDisclosure>
              </SettingsBlock>
              {menu && (
                <ContextMenu
                  x={menu.x}
                  y={menu.y}
                  label={t("Gastlink", "Guest link")}
                  onClose={() => setMenu(null)}
                  items={[
                    {
                      icon: <ArrowsClockwise size={16} />,
                      label: t("Neuer Link", "New link"),
                      run: () => {
                        setMenu(null);
                        command({ action: "scheduling.guestLink", meetingId: m.id, mode: "new" }, t("Neuer Link – der alte gilt nicht mehr.", "New link – the old one no longer works.")).catch(reportError);
                      },
                    },
                    {
                      icon: <LinkBreak size={16} />,
                      label: t("Link aufheben", "Withdraw link"),
                      danger: true,
                      run: () => {
                        setMenu(null);
                        command({ action: "scheduling.guestLink", meetingId: m.id, mode: "off" }).catch(reportError);
                      },
                    },
                  ]}
                />
              )}
            </>
          ) : (
            <SettingsRow label={t("Gäste ohne Konto einladen", "Invite guests without an account")} hint={t("Über einen Link kommen sie in den Warteraum; du lässt sie herein.", "Through a link they get into the waiting room; you let them in.")}>
              <button type="button" className="button compact" onClick={() => { command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on" }).catch(reportError); }}>
                <UserCirclePlus size={14} aria-hidden /> {t("Gastlink erstellen", "Create a guest link")}
              </button>
            </SettingsRow>
          )}
        </SettingsGroup>
      )}
      {m.pageId && databases.length > 0 && (
        <SettingsGroup title={t("Aufgaben übernehmen", "Take over action items")}>
          <SettingsRow label={t("In die Datenbank", "Into the database")} hint={t("Offene Aufgaben der Protokollseite werden Einträge der gewählten Datenbank – jede einmal.", "Open tasks of the minutes page become records of the chosen database – each once.")} wide>
            <div className="no-select flex min-w-0 flex-wrap gap-2 pt-1">
              <select className="input min-w-0 flex-[1_1_13.75rem]" aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => setDatabase(e.target.value)}>
                {databases.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button compact"
                disabled={!database}
                onClick={async () => {
                  const result = await command({ action: "scheduling.actions", meetingId: m.id, pageId: await minutesPage(), databaseId: database });
                  const n = (result?.created ?? []).length;
                  showToast({ text: n ? t(`${n} Aufgaben übernommen.`, `${n} action items taken over.`) : t("Keine neuen offenen Aufgaben.", "No new open tasks.") });
                }}
              >
                {t("Übernehmen", "Take over")}
              </button>
            </div>
          </SettingsRow>
        </SettingsGroup>
      )}
      {m.me.moderator && callsShown && <MeetingAttendance meetingId={m.id} />}
      {m.me.moderator && (
        <footer className="mv-footer position-sticky bottom-0 z-2 mt-2 flex flex-wrap items-center gap-2 border-t border-t-border bg-background px-0 pt-3 pb-[calc(0.75rem+var(--safe-bottom,0rem))]">
          <button type="button" className={FOOTER_BUTTON} onClick={() => setEditing(true)}>
            <PencilSimple size={16} aria-hidden /> {t("Bearbeiten", "Edit")}
          </button>
          <span className="flex-[1_1_0rem] at-sheet:hidden" />
          {series && m.next && (
            <button
              type="button"
              className={FOOTER_BUTTON}
              onClick={async () => {
                if (await confirmDanger(t("Nur der nächste Termin der Serie fällt aus; alle Eingeladenen werden benachrichtigt.", "Only the next meeting of the series is cancelled; everyone invited is told."), t("Termin absagen", "Cancel meeting")))
                  await command({ action: "scheduling.cancel", meetingId: m.id, occurrence: m.next }, t("Termin abgesagt.", "Meeting cancelled."));
              }}
            >
              {t("Nächsten Termin absagen", "Cancel the next meeting")}
            </button>
          )}
          <button
            type="button"
            className="button sd-danger-button at-sheet:flex-auto at-sheet:justify-center"
            onClick={async () => {
              if (!(await confirmDanger(t("Alle Eingeladenen werden benachrichtigt. Die Protokollseiten bleiben, Adressen ohne Konto werden gelöscht.", "Everyone invited is told. The minutes pages stay; addresses without an account are deleted."), t("Meeting absagen", "Cancel meeting"))))
                return;
              if (await command({ action: "scheduling.cancel", meetingId: m.id }, t("Meeting abgesagt.", "Meeting cancelled."))) navigate(meetingHash());
            }}
          >
            {series ? t("Ganze Serie absagen", "Cancel the whole series") : t("Absagen", "Cancel||meeting")}
          </button>
        </footer>
      )}
      {editing && (
        <MeetingDialog
          ctx={ctx}
          meeting={m}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            refresh();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
