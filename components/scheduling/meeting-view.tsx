"use client";
// The meetings screen (#953): #meetings lists the next four weeks' meetings
// and the running polls, #meeting/<id> shows one – its time, agenda and who
// is invited with their answers; "Beitreten" joins its call (the call
// context "meeting", components/calls/call-store.ts); its agenda and
// minutes page (a series' occurrence gets its own when opened); action
// items into a database; the poll; and for moderators the guest link
// (switch "guestlinks") with the waiting room, editing and cancelling.
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowsClockwise, CalendarBlank, CalendarCheck, CalendarPlus, CaretLeft, CircleNotch, Copy, DotsThree, FileText, Hourglass, LinkBreak, MapPin, PencilSimple, PhoneCall, Plus, UserCirclePlus } from "@phosphor-icons/react";
import { CopyButton } from "../confirm-button";
import { useT } from "../i18n";
import { loadView } from "../load-view";
import { ApiError, Avatar, api, reportError } from "../ui";
import { showToast } from "../toast";
import { LoadState } from "../load-state";
import { useLoad } from "../use-load";
import { useOnce } from "../use-once";
import { ListSkeleton } from "../skeleton";
import { confirmAsk, confirmDanger } from "../confirm-dialog";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { meetingListed, meetingLive } from "@/lib/sidebar-month";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { joinCall } from "../calls/call-store";
import { WaitingBanner } from "../calls/waiting-room";
import { ContextMenu } from "../context-menu";
import { GroupHeading, Segmented, SettingsBlock, SettingsDisclosure, SettingsGroup, SettingsRow } from "../settings-dialog";
import { browserZone, formatDay, formatTime, formatWhen, formatWholeDay, meetingHash, type MeetingDetail, type MeetingListItem, type MeetingResponse } from "./meeting-format";
import { CalendarChanged } from "../appointments/calendar-question";
import { HostChange } from "../appointments/host-change";
import { placeLabel } from "../appointments/labels";
import type { MeetingDialogContext } from "./meeting-dialog";
import { MayPlanMeetings } from "./schedule-button";
import { useRooms } from "../rooms/room-data";
import { RoomState } from "../rooms/room-state";
import "@/app/scheduling.css";

const MeetingDialog = dynamic(() => loadView(() => import("./meeting-dialog").then((m) => ({ default: m.MeetingDialog }))), { ssr: false });
// "Meeting planen" (components/scheduling/meeting-wizard.tsx).
const MeetingWizard = dynamic(() => loadView(() => import("./meeting-wizard").then((m) => ({ default: m.MeetingWizard }))), { ssr: false });
// "Räume": when the meeting rooms are taken (#1472).
const RoomsDay = dynamic(() => loadView(() => import("../rooms/rooms-day").then((m) => ({ default: m.RoomsDay }))), { ssr: false });
// Who was in the meeting's calls, for its moderators (lib/calls/history.ts).
const MeetingAttendance = dynamic(() => loadView(() => import("../calls/call-history-views").then((m) => ({ default: m.MeetingAttendance })), { quiet: true }), { ssr: false });

export type MeetingScreenProps = {
  ctx: MeetingDialogContext;
  selected: string | null;
  databases: readonly { id: string; title: string }[];
  navigate: (hash: string) => void;
  openPage: (pageId: string) => void;
};

const WEEKS = 4;
const DAY_MS = 86_400_000;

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
  const mayPlan = useContext(MayPlanMeetings);
  const [creating, setCreating] = useState<"time" | "poll" | null>(null);
  const rooms = useRooms(ctx.workspaceId);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const {
    data: items,
    error: failed,
    reload: load,
  } = useLoad(
    async () => {
      const from = Date.now() - DAY_MS;
      const q = new URLSearchParams({ workspace: ctx.workspaceId, from: String(from), to: String(from + WEEKS * 7 * DAY_MS) });
      return (await api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${q}`)).meetings;
    },
    { key: ctx.workspaceId },
  );
  // A meeting's call started or ended (#1126): the list asks again, so a
  // meeting whose call runs past its end stays with "Beitreten" – and goes
  // once the call is over. A moment later: several changes come together.
  useEffect(() => {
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
  }, [load]);
  const now = Date.now();
  const polls = (items ?? []).filter((i) => i.status === "poll");
  const upcoming = (items ?? []).filter((i) => meetingListed(i, now));
  const any = polls.length + upcoming.length > 0;
  const callsShown = moduleShownIn(hidden, "calls");
  const days: { label: string; items: MeetingListItem[] }[] = [];
  for (const i of upcoming) {
    const label = dayLabel(t, i.day ? new Date(`${i.day}T12:00:00`).getTime() : i.start, now);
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
      <li key={`${i.id}-${i.start}`} className="meetings-item" data-selected={selected === i.id ? "true" : "false"} data-live={live ? "true" : "false"}>
        <button type="button" className="meetings-item-open" aria-current={selected === i.id ? "true" : undefined} onClick={() => navigate(meetingHash(i.id))}>
          <span className="meetings-item-time">
            {i.status === "poll" ? (
              <Hourglass size={16} aria-label={t("Abstimmung läuft", "Poll running")} />
            ) : (
              <>
                <span>{i.allDay ? t("Ganztägig", "All day") : formatTime(i.start, LOCALE_TAG)}</span>
                {!i.allDay && <small>{formatTime(i.end, LOCALE_TAG)}</small>}
              </>
            )}
          </span>
          <span className="meetings-item-text">
            <span className="meetings-item-title">
              {live && <span className="meetings-item-live">{t("Läuft", "Live||meeting")}</span>}
              {i.title}
            </span>
            <small>{i.status === "poll" ? t("Abstimmung läuft", "Poll running") : meta.join(" · ")}</small>
          </span>
        </button>
        {live && callsShown && (
          <button type="button" className="button compact primary meetings-item-join" onClick={() => void joinCall({ kind: "meeting", id: i.id }, ctx.me, undefined, undefined, { check: true })}>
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
    <div className="utility-content meetings-screen" data-selected={selected ? "true" : "false"}>
      <header className="utility-title">
        <CalendarCheck size={30} aria-hidden />
        <h1>{t("Meetings", "Meetings")}</h1>
        {(any || (items === null && failed === null)) && <p>{subtitle}</p>}
        <div className="utility-title-actions">
          {rooms.length > 0 && (
            <button type="button" className="button" onClick={() => setRoomsOpen(true)}>
              <MapPin size={16} aria-hidden /> {t("Räume", "Rooms")}
            </button>
          )}
          {mayPlan && (any || selected) && (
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
        <div className="empty-state meetings-empty">
          <CalendarCheck size={38} aria-hidden />
          <h2>{t("Noch keine Meetings geplant", "No meetings planned yet")}</h2>
          <p>
            {t(
              "Ein Meeting bringt Einladung, Agenda und Protokollseite zusammen – mit einem Anruf zum Beitreten, auf Wunsch als Serie. Steht die Zeit noch nicht fest, stimmen alle ab.",
              "A meeting brings invitation, agenda and minutes page together – with a call to join, as a series if you like. When the time is not settled yet, everyone votes.",
            )}
          </p>
          {mayPlan && (
            <>
              <div className="meetings-empty-actions">
                <button type="button" className="button primary" onClick={() => setCreating("time")}>
                  <Plus size={16} aria-hidden /> {t("Meeting planen", "Plan a meeting")}
                </button>
                <button type="button" className="button" onClick={() => setCreating("poll")}>
                  <Hourglass size={16} aria-hidden /> {t("Zeit abstimmen lassen", "Let everyone vote on a time")}
                </button>
              </div>
              <p className="meetings-empty-hint">
                {t("Auch aus dem Kalender: In der Kalenderansicht einer Datenbank erstellt „Meeting planen“ den Termin zugleich als Eintrag.", "From a calendar too: in a database's calendar view, “Plan a meeting” also adds the meeting as a record.")}
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="meetings-body" data-split={selected && any ? "true" : "false"}>
          {/* The list loads: the same rows as the screen's placeholder
              (components/page-skeleton.tsx MeetingsLoading). */}
          {items === null && !selected && (
            <LoadState error={failed} onRetry={() => void load()}>
              <ListSkeleton rows={4} />
            </LoadState>
          )}
          {any && (
            <nav className="meetings-list" aria-label={t("Meetings", "Meetings")}>
              {polls.length > 0 && (
                <section className="meetings-day">
                  <h2>{t("Terminabstimmungen", "Polls||times")}</h2>
                  <ul>{polls.map(item)}</ul>
                </section>
              )}
              {days.map((d) => (
                <section key={d.label} className="meetings-day">
                  <h2>{d.label}</h2>
                  <ul>{d.items.map(item)}</ul>
                </section>
              ))}
            </nav>
          )}
          {selected && (
            <div className="meeting-detail">
              <a
                className="button compact meetings-back"
                href={meetingHash()}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(meetingHash());
                }}
              >
                <CaretLeft size={14} aria-hidden /> {t("Alle Meetings", "All meetings")}
              </a>
              <MeetingDetailView key={selected} id={selected} ctx={ctx} databases={databases} onChanged={() => void load()} navigate={navigate} openPage={openPage} />
            </div>
          )}
        </div>
      )}
      {roomsOpen && <RoomsDay workspaceId={ctx.workspaceId} onClose={() => setRoomsOpen(false)} />}
      {creating && (
        <MeetingWizard
          ctx={ctx}
          initialKind={creating}
          onClose={() => setCreating(null)}
          onSaved={(id) => {
            setCreating(null);
            void load();
            navigate(meetingHash(id));
          }}
        />
      )}
    </div>
  );
}

function responseLabel(t: ReturnType<typeof useT>, r: MeetingResponse) {
  return { needs: t("Offen", "Pending||reply"), accepted: t("Zugesagt", "Accepted"), declined: t("Abgesagt", "Declined"), tentative: t("Vielleicht", "Maybe") }[r];
}

// One meeting (rebuilt with the settings dialogs' groups): the waiting
// room's banner for moderators; a top card with time, status, "Beitreten"
// and "Protokoll"; the answer, the poll and the agenda; the people
// invited with their roles; the guest link (one field with "Kopieren", the
// rest in ⋯ and a disclosure); taking over action items – and "Bearbeiten"
// / "Absagen" in a footer that stays at the bottom.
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
  const [m, setM] = useState<MeetingDetail | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [editing, setEditing] = useState(false);
  const [database, setDatabase] = useState(databases[0]?.id ?? "");
  const [share, setShare] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const request = ++asked.current;
    try {
      const next = await api<MeetingDetail>(`/api/scheduling/meeting?id=${encodeURIComponent(id)}`);
      if (request !== asked.current) return;
      setM(next);
      setFailed(null);
    } catch (e) {
      if (request !== asked.current) return;
      setFailed(e);
      // Cancelled, or no longer open to this person. Anything else is a
      // refresh that failed: the meeting stays, with what is being edited.
      if (e instanceof ApiError && !e.transient && (e.status === 403 || e.status === 404)) setM(null);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  // The waiting room and the call change while one looks: asked again –
  // at once when the live signal says this meeting changed (a guest knocked).
  useEffect(() => {
    if (!m) return;
    const timer = window.setInterval(() => void load(), m.me.moderator && m.guest ? 5000 : 30_000);
    const changed = (e: Event) => {
      const keys = (e as CustomEvent<string[] | null>).detail;
      if (!keys || keys.includes(`meeting:${m.id}`)) void load();
    };
    window.addEventListener("flowplan:calls-changed", changed);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("flowplan:calls-changed", changed);
    };
  }, [m, load]);
  const command = async (body: Record<string, unknown>, done?: string, more = false) => {
    try {
      const result = await api<Record<string, unknown>>("/api/command", body);
      if (done) showToast({ text: done });
      // Others follow at once: the meeting loads after the last one.
      if (more) return result;
      await load();
      onChanged();
      return result;
    } catch (e) {
      reportError(e);
      return null;
    }
  };
  // The button whose work is on its way turns, and none of them starts a
  // second time meanwhile: "Diese Zeit nehmen" sends the invitations.
  const { busy, run: once } = useOnce();
  const [pressed, setPressed] = useState("");
  const press = (button: string, work: () => Promise<unknown>) =>
    void once(async () => {
      setPressed(button);
      await work();
    });
  const working = (button: string) => ({ disabled: busy, "aria-busy": (busy && pressed === button) || undefined });
  const turning = (button: string) => busy && pressed === button && <CircleNotch size={14} className="spin" aria-hidden />;
  if (!m)
    return (
      <LoadState
        error={failed}
        onRetry={() => {
          setFailed(null);
          void load();
        }}
      >
        <ListSkeleton rows={4} />
      </LoadState>
    );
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
  const slotTime = (at: number) => formatWhen(at, m.duration, zone, LOCALE_TAG);
  // A guest link belongs to the call.
  const guestsShown = m.guestLinks && (!place || !!m.callRunning || !!m.guest);
  const series = !!m.rule;
  const guest = (guestId: string, allow: boolean, more = false) => command({ action: "scheduling.guest", meetingId: m.id, guestId, allow }, undefined, more);
  const admitAll = async () => {
    for (const g of m.waiting.filter((x) => x.state === "waiting")) await guest(g.id, true, true);
    await load();
    onChanged();
  };
  const minutes = async () => {
    if (!series) return openPage(m.pageId!);
    const opened = await command({ action: "scheduling.minutes", meetingId: m.id, ...(m.next ? { occurrence: m.next } : {}) });
    const pageId = (opened?.pageId as string | null) ?? m.pageId;
    if (pageId) openPage(pageId);
  };
  // Its call runs on past the planned end (#1126): still "Läuft gerade".
  const status = m.status === "poll" ? "poll" : m.running || m.callRunning ? "running" : "scheduled";
  const admittedGuests = m.waiting.filter((g) => g.state !== "waiting");
  return (
    <GroupHeading.Provider value="h2">
      <div className="mv">
        {m.me.moderator && guestsShown && <WaitingBanner guests={m.waiting} onDecide={guest} onAll={admitAll} />}
        <section className="mv-top" aria-labelledby="mv-title">
          <div className="mv-top-text">
            <span className="mv-status" data-status={status}>
              {status === "poll" ? t("Termin wird abgestimmt", "Time is being voted on") : status === "running" ? t("Läuft gerade", "Running now") : t("Geplant", "Planned")}
              {series && ` · ${t("Serie", "Series||meeting")}`}
            </span>
            <h1 id="mv-title">{m.title}</h1>
            {m.status !== "poll" && (
              <p className="mv-when">
                <CalendarBlank size={16} aria-hidden />
                <span>{m.allDay ? formatWholeDay(when, m.timeZone, LOCALE_TAG) : formatWhen(when, m.duration, zone, LOCALE_TAG)}</span>
                <small>{m.allDay ? t("Ganztägig", "All day") : zone}</small>
              </p>
            )}
            {m.room && <RoomState room={m.room} minutes={m.duration} zone={zone} onChanged={load} />}
          </div>
          {((callsShown && m.status === "scheduled") || m.pageId) && (
            <div className="mv-top-actions">
              {callsShown && m.status === "scheduled" && (
                <button type="button" className="button primary" onClick={() => void joinCall({ kind: "meeting", id: m.id }, ctx.me, undefined, undefined, { check: true })}>
                  <PhoneCall size={16} aria-hidden /> {t("Beitreten", "Join")}
                </button>
              )}
              {m.pageId && (
                <button type="button" className="button" {...working("minutes")} onClick={() => press("minutes", minutes)}>
                  {turning("minutes") || <FileText size={16} aria-hidden />} {t("Protokoll", "Minutes||meeting")}
                </button>
              )}
            </div>
          )}
        </section>
        {m.me.attendee && !m.booking && m.status === "scheduled" && (
          <SettingsGroup title={t("Deine Antwort", "Your answer")}>
            <SettingsRow label={t("Kommst du?", "Are you coming?")}>
              <Segmented
                name={`answer-${m.id}`}
                label={t("Deine Antwort", "Your answer")}
                value={m.me.response === "needs" || !m.me.response ? ("" as "accepted") : m.me.response}
                options={[
                  { value: "accepted", title: t("Zusagen", "Accept") },
                  { value: "tentative", title: t("Vielleicht", "Maybe") },
                  { value: "declined", title: t("Absagen", "Decline") },
                ]}
                onPick={(r) => command({ action: "scheduling.respond", meetingId: m.id, response: r })}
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
                <p className="mv-agenda">{a.value}</p>
              </SettingsRow>
            ))}
            {m.booking.reason && (
              <SettingsRow label={t("Grund der Änderung", "Reason for the change")} wide>
                <p className="mv-agenda">{m.booking.reason}</p>
              </SettingsRow>
            )}
          </SettingsGroup>
        )}
        {m.poll && (
          <SettingsGroup title={t("Terminabstimmung", "Finding a time")}>
            {m.poll.map((s) => (
              <SettingsRow key={s.id} label={slotTime(s.startsAt)} hint={t(`${s.yes} ja · ${s.maybe} vielleicht · ${s.no} nein`, `${s.yes} yes · ${s.maybe} maybe · ${s.no} no`)}>
                {m.me.attendee && (
                  <select className="input" aria-label={t(`Deine Stimme: ${slotTime(s.startsAt)}`, `Your vote: ${slotTime(s.startsAt)}`)} value={s.mine ?? ""} onChange={(e) => void command({ action: "scheduling.vote", meetingId: m.id, votes: { [s.id]: e.target.value } })}>
                    <option value="" disabled>
                      –
                    </option>
                    <option value="yes">{t("Ja", "Yes")}</option>
                    <option value="maybe">{t("Vielleicht", "Maybe")}</option>
                    <option value="no">{t("Nein", "No")}</option>
                  </select>
                )}
                {m.me.moderator && (
                  <button type="button" className="button compact" aria-label={t(`Diese Zeit nehmen: ${slotTime(s.startsAt)}`, `Take this time: ${slotTime(s.startsAt)}`)} {...working(s.id)} onClick={() => press(s.id, () => command({ action: "scheduling.decide", meetingId: m.id, slotId: s.id }, t("Termin festgelegt – die Einladungen sind unterwegs.", "Time set – the invitations are on their way.")))}>
                    {turning(s.id)} {t("Diese Zeit nehmen", "Take this time")}
                  </button>
                )}
              </SettingsRow>
            ))}
          </SettingsGroup>
        )}
        {m.agenda.trim() && m.agenda !== place?.value && (
          <SettingsGroup title={t("Agenda", "Agenda")}>
            <SettingsBlock>
              <p className="mv-agenda">{m.agenda}</p>
            </SettingsBlock>
          </SettingsGroup>
        )}
        <SettingsGroup title={t("Teilnehmende", "Participants")} labelled>
          <ul className="mv-people">
            {m.organizer && (
              <li>
                <Avatar name={m.organizer.name} userId={m.organizer.id} small />
                <span className="mv-person-name">{m.organizer.name}</span>
                <span className="mv-badge" data-role="organizer">
                  {t("Organisation", "Organiser")}
                </span>
              </li>
            )}
            {m.attendees.map((a) => {
              const name = a.name || a.email || t("Gast", "Guest");
              return (
                <li key={a.id}>
                  <Avatar name={name} userId={a.userId} small />
                  <span className="mv-person-name">{name}</span>
                  {a.external && <span className="mv-badge">{t("per E-Mail", "by e-mail")}</span>}
                  <span className="mv-badge" data-response={a.response}>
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
                  <div className="mv-link">
                    <input className="input mv-link-field" readOnly value={m.guest.url} aria-label={t("Gastlink", "Guest link")} onFocus={(e) => e.currentTarget.select()} />
                    <CopyButton className="button compact" icon={<Copy size={14} aria-hidden />} value={m.guest.url}>
                      {t("Kopieren", "Copy")}
                    </CopyButton>
                    <button
                      type="button"
                      className="icon-button mv-link-more"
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
                    <ul className="mv-people">
                      {admittedGuests.map((g) => (
                        <li key={g.id}>
                          <Avatar name={g.name} small />
                          <span className="mv-person-name">{g.name}</span>
                          <span className="mv-badge" data-state={g.state}>
                            {g.state === "incall" ? t("im Anruf", "in the call") : t("hereingelassen", "let in")}
                          </span>
                          <button
                            type="button"
                            className="button compact"
                            aria-label={t(`Entfernen: ${g.name}`, `Remove: ${g.name}`)}
                            onClick={async () => {
                              if (await confirmAsk(t(`${g.name} entfernen? Über den Gastlink geht es dann nur zurück in den Warteraum.`, `Remove ${g.name}? The guest link then only leads back to the waiting room.`), t("Entfernen", "Remove"))) void guest(g.id, false);
                            }}
                          >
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
                      className="mv-share"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const token = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(share)?.[1] ?? null;
                        press("share", () => command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on", share: token }, token ? t("Gäste sehen diese geteilte Seite.", "Guests see this shared page.") : t("Gäste sehen keine Seite.", "Guests see no page.")));
                      }}
                    >
                      <input
                        className="input"
                        value={share}
                        onChange={(e) => setShare(e.target.value)}
                        placeholder={m.guest.share ? t("Eine geteilte Seite ist gewählt", "A shared page is chosen") : t("Freigabelink einer Seite (optional)", "Share link of a page (optional)")}
                        aria-label={t("Freigabelink einer Seite für Gäste", "Share link of a page for guests")}
                      />
                      <button type="submit" className="button compact" {...working("share")}>
                        {turning("share")} {t("Für Gäste zeigen", "Show to guests")}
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
                        run: async () => {
                          setMenu(null);
                          if (await confirmDanger(t("Neuen Gastlink erstellen? Der bisherige gilt dann nicht mehr: Wer ihn hat, kommt damit nicht mehr herein.", "Create a new guest link? The current one stops working: whoever has it can't get in with it any more."), t("Neuer Link", "New link")))
                            void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "new" }, t("Neuer Link – der alte gilt nicht mehr.", "New link – the old one no longer works."));
                        },
                      },
                      {
                        icon: <LinkBreak size={16} />,
                        label: t("Link aufheben", "Withdraw link"),
                        danger: true,
                        run: async () => {
                          setMenu(null);
                          if (await confirmDanger(t("Gastlink aufheben? Wer ihn hat, kommt damit nicht mehr herein, und Gäste im Anruf sind nicht mehr dabei.", "Withdraw the guest link? Whoever has it can't get in with it any more, and guests in the call are no longer in."), t("Link aufheben", "Withdraw link")))
                            void command({ action: "scheduling.guestLink", meetingId: m.id, mode: "off" }, t("Gastlink aufgehoben.", "Guest link withdrawn."));
                        },
                      },
                    ]}
                  />
                )}
              </>
            ) : (
              <SettingsRow label={t("Gäste ohne Konto einladen", "Invite guests without an account")} hint={t("Über einen Link kommen sie in den Warteraum; du lässt sie herein.", "Through a link they get into the waiting room; you let them in.")}>
                <button type="button" className="button compact" {...working("guests")} onClick={() => press("guests", () => command({ action: "scheduling.guestLink", meetingId: m.id, mode: "on" }))}>
                  {turning("guests") || <UserCirclePlus size={14} aria-hidden />} {t("Gastlink erstellen", "Create a guest link")}
                </button>
              </SettingsRow>
            )}
          </SettingsGroup>
        )}
        {m.pageId && databases.length > 0 && (
          <SettingsGroup title={t("Aufgaben übernehmen", "Take over action items")}>
            <SettingsRow label={t("In die Datenbank", "Into the database")} hint={t("Offene Aufgaben der Protokollseite werden Einträge der gewählten Datenbank – jede einmal.", "Open tasks of the minutes page become records of the chosen database – each once.")} wide>
              <div className="mv-actions-row">
                <select className="input" aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => setDatabase(e.target.value)}>
                  {databases.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="button compact"
                  {...working("actions")}
                  disabled={busy || !database}
                  onClick={() => press("actions", async () => {
                    let pageId = m.pageId!;
                    if (series) {
                      const opened = await command({ action: "scheduling.minutes", meetingId: m.id, ...(m.next ? { occurrence: m.next } : {}) });
                      if (!opened) return;
                      if (opened.pageId) pageId = opened.pageId as string;
                    }
                    const result = await command({ action: "scheduling.actions", meetingId: m.id, pageId, databaseId: database });
                    if (!result) return;
                    const n = ((result.created as unknown[]) ?? []).length;
                    showToast({
                      text: !n
                        ? t("Keine neuen offenen Aufgaben.", "No new open tasks.")
                        : n === 1
                          ? t("1 Aufgabe übernommen.", "1 action item taken over.")
                          : t(`${n} Aufgaben übernommen.`, `${n} action items taken over.`),
                    });
                  })}
                >
                  {turning("actions")} {t("Übernehmen", "Take over")}
                </button>
              </div>
            </SettingsRow>
          </SettingsGroup>
        )}
        {m.me.moderator && callsShown && <MeetingAttendance meetingId={m.id} />}
        {m.me.moderator && (
          <footer className="mv-footer">
            <button type="button" className="button" onClick={() => setEditing(true)}>
              <PencilSimple size={16} aria-hidden /> {t("Bearbeiten", "Edit")}
            </button>
            <span className="mv-footer-gap" />
            {series && m.next && (
              <button
                type="button"
                className="button"
                {...working("next")}
                onClick={async () => {
                  if (await confirmDanger(t("Nur der nächste Termin der Serie fällt aus; alle Eingeladenen werden benachrichtigt.", "Only the next meeting of the series is cancelled; everyone invited is told."), t("Termin absagen", "Cancel meeting")))
                    press("next", () => command({ action: "scheduling.cancel", meetingId: m.id, occurrence: m.next }, t("Termin abgesagt.", "Meeting cancelled.")));
                }}
              >
                {turning("next")} {t("Nächsten Termin absagen", "Cancel the next meeting")}
              </button>
            )}
            <button
              type="button"
              className="button sd-danger-button"
              {...working("cancel")}
              onClick={async () => {
                if (!(await confirmDanger(t("Alle Eingeladenen werden benachrichtigt. Die Protokollseiten bleiben, Adressen ohne Konto werden gelöscht.", "Everyone invited is told. The minutes pages stay; addresses without an account are deleted."), t("Meeting absagen", "Cancel meeting"))))
                  return;
                press("cancel", async () => {
                  if (await command({ action: "scheduling.cancel", meetingId: m.id }, t("Meeting abgesagt.", "Meeting cancelled."))) navigate("#meetings");
                });
              }}
            >
              {turning("cancel")} {series ? t("Ganze Serie absagen", "Cancel the whole series") : t("Absagen", "Cancel||meeting")}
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
              void load();
              onChanged();
            }}
          />
        )}
      </div>
    </GroupHeading.Provider>
  );
}
