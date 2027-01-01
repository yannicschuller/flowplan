"use client";
// Editing a meeting (#953), one compact column like a calendar's event:
// the title; day, start – end and time zone; the repeat; who is invited
// (members, and addresses by e-mail when the instance sends mail) with
// "Zeit finden" below it – it asks for everyone's busy times (only blocks,
// never what they are), shows them in the scheduling grid
// (components/scheduling/scheduling-grid.tsx) and offers the free ones –;
// then, folded away under
// "Mehr Optionen", the reminder and the agenda. Planning a new meeting is
// the step dialog of components/scheduling/meeting-wizard.tsx.
import { useMemo, useState, type ReactNode } from "react";
import { ArrowsClockwise, CalendarBlank, CaretRight, Globe, MagnifyingGlass, MapPin, UsersThree } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Modal, api, reportError } from "../ui";
import { Select } from "../select";
import { PeoplePicker, type ExternalInvitee } from "../people-picker";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Recurrence } from "@/lib/recurrence";
import { repeatUnit } from "@/lib/task-repeat";
import { ALL_DAY_REMIND_CHOICES, DEFAULT_DURATION, DEFAULT_REMIND, MEETING_LIMITS, REMIND_CHOICES, clock, dayStart, durationTo, meetingProblems, minutesOf } from "@/lib/meeting-wizard";
import { formatWhen, localOf, meetingProblemText, remindText, timeZones, zonedMs, type MeetingDetail } from "./meeting-format";
import { SchedulingGrid } from "./scheduling-grid";
import { useRooms, type RoomPick } from "../rooms/room-data";
import { RoomPicker } from "../rooms/room-picker";
import { useChanged } from "../use-changed";
import "@/app/scheduling.css";

export type MeetingDialogContext = {
  workspaceId: string;
  me: { id: string; name: string };
  members: readonly { id: string; name: string; email?: string | null; guest?: boolean | number }[];
  // Spaces the person may add pages to (the minutes page goes there).
  spaces: readonly { id: string; name: string }[];
  guestLinks: boolean;
  mail: boolean;
  // Calls are on, and calls this person starts can be recorded (a media
  // server): what the wizard's "Extras" says about recording.
  calls?: boolean;
  recording?: boolean;
};
type FreeBusy = { people: { id: string; name: string; shared: boolean; busy: [number, number][] }[]; slots: number[] };
const DAY_MIN = 24 * 60;

// One line of the plan: an icon, a small label (what the fields are for;
// the fields carry their own names) and the fields.
function Line({ icon, label, children, className = "" }: { icon: ReactNode; label?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`mp-line ${className}`}>
      <span className="mp-line-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="mp-line-body">
        {label && (
          <span className="mp-line-label" aria-hidden="true">
            {label}
          </span>
        )}
        {children}
      </div>
    </div>
  );
}

export function MeetingDialog({ ctx, meeting, onClose, onSaved }: { ctx: MeetingDialogContext; meeting: MeetingDetail; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useT();
  const tag = LOCALE_TAG;
  const zones = useMemo(timeZones, []);
  const [zone, setZone] = useState(meeting.timeZone);
  const [title, setTitle] = useState(meeting.title);
  const [start, setStart] = useState(meeting.allDay ? `${meeting.start.slice(0, 10)}T09:00` : meeting.start);
  const [duration, setDuration] = useState(meeting.allDay ? DEFAULT_DURATION : meeting.duration);
  // A whole day (#1901); a booked appointment keeps its time.
  const [allDay, setAllDay] = useState(!!meeting.allDay);
  const [agenda, setAgenda] = useState(meeting.agenda);
  const [freq, setFreq] = useState<Recurrence["freq"] | "">(meeting.rule?.freq ?? "");
  const [interval, setInterval] = useState(meeting.rule?.interval ?? 1);
  const [until, setUntil] = useState(meeting.rule?.until ?? "");
  const [count, setCount] = useState<number | "">(meeting.rule?.count ?? "");
  const [members, setMembers] = useState<string[]>(meeting.attendees.filter((a) => a.userId).map((a) => a.userId!));
  const [emails, setEmails] = useState<ExternalInvitee[]>(
    meeting.attendees.filter((a) => a.external && a.email).map((a) => (a.name && a.name !== a.email ? { email: a.email!, name: a.name } : { email: a.email! })),
  );
  const [remind, setRemind] = useState(meeting.allDay ? DEFAULT_REMIND : meeting.remindMin);
  const [dayRemind, setDayRemind] = useState(meeting.allDay ? meeting.remindMin : 0);
  const rooms = useRooms(meeting.workspaceId);
  const [room, setRoom] = useState<RoomPick | null>(meeting.room ? { id: meeting.room.id, name: meeting.room.name, show: meeting.room.show, notes: meeting.room.notes, partly: false } : null);
  const [more, setMore] = useState(false);
  const [free, setFree] = useState<FreeBusy | null>(null);
  const [busy, setBusy] = useState(false);
  const poll = meeting.status === "poll";
  const people = useMemo(
    () => ctx.members.filter((m) => !m.guest && m.id !== ctx.me.id).map((m) => ({ id: m.id, name: m.name, ...(m.email ? { email: m.email } : {}) })),
    [ctx.members, ctx.me.id],
  );
  const noMail = t(
    "Einladungen per E-Mail an Adressen ohne Konto gehen erst, wenn die Instanz E-Mails verschicken kann (SMTP).",
    "Invitations by e-mail to addresses without an account need the instance to send e-mail (SMTP).",
  );

  // Day, start and end: the end keeps the length when the start moves; an
  // end before the start is on the next day.
  const day = start.slice(0, 10);
  const from = start.slice(11, 16);
  const endMin = (minutesOf(from) + duration) % DAY_MIN;
  const nextDay = minutesOf(from) + duration >= DAY_MIN;

  const rule = (): Recurrence | null =>
    freq ? { freq, interval: Math.max(1, Math.min(99, interval || 1)), ...(until ? { until } : {}), ...(count && !until ? { count: Number(count) } : {}) } : null;

  const gridPeople = useMemo(() => [ctx.me.id, ...members], [ctx.me.id, members]);
  const nameOf = useMemo(() => {
    const names = new Map([[ctx.me.id, ctx.me.name], ...ctx.members.map((m) => [m.id, m.name] as const)]);
    return (id: string) => names.get(id) ?? "";
  }, [ctx.me, ctx.members]);
  async function findTime() {
    try {
      const from = Math.max(Date.now(), zonedMs(`${start.slice(0, 10)}T00:00`, zone));
      const q = new URLSearchParams({
        workspace: ctx.workspaceId,
        users: [ctx.me.id, ...members].join(","),
        from: String(from),
        to: String(from + 14 * 86_400_000),
        duration: String(duration),
        zone,
        // Its own time is not busy.
        except: meeting.id,
      });
      setFree(await api<FreeBusy>(`/api/scheduling/freebusy?${q}`));
    } catch (e) {
      reportError(e);
    }
  }
  async function save() {
    setBusy(true);
    try {
      await api("/api/command", {
        action: "scheduling.update",
        meetingId: meeting.id,
        title,
        agenda,
        timeZone: zone,
        duration: allDay ? DAY_MIN : duration,
        members,
        emails,
        remindMin: allDay ? dayRemind : remind,
        ...(poll ? {} : { start: allDay ? dayStart(start) : start, allDay, rule: rule() }),
        ...(!poll && (room || meeting.room) ? { room: room && { id: room.id, show: room.show, notes: room.notes, ...(room.partly ? { skipTaken: true } : {}) } } : {}),
      });
      onSaved(meeting.id);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  // What the picker finds out about the room by itself is no change.
  const dirty = useChanged([zone, title, start, duration, allDay, agenda, freq, interval, until, count, members, emails, remind, dayRemind, room && [room.id, room.show, room.notes]]);
  // Checked as when planning one (a poll's times are not edited here); said
  // once saving was tried.
  const [tried, setTried] = useState(false);
  const problems = meetingProblems({ kind: "time", title, start, duration, allDay, freq, until, slots: [] });

  return (
    <Modal open onClose={onClose} dirty={dirty} title={t("Meeting bearbeiten", "Edit meeting")} sheet className="meeting-dialog">
      <form
        className="mp-plan"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!problems.length) void save();
        }}
      >
        <input
          className="input mp-title"
          value={title}
          maxLength={MEETING_LIMITS.title}
          required
          autoFocus
          aria-label={t("Titel", "Title")}
          placeholder={t("Titel hinzufügen", "Add a title")}
          onChange={(e) => setTitle(e.target.value)}
        />

        {!poll && (
          <Line icon={<CalendarBlank size={18} />} label={t("Wann", "When")}>
            <div className="mp-times">
              <input
                className="input mp-date"
                type="date"
                value={day}
                required
                aria-label={t("Datum", "Date")}
                onChange={(e) => e.target.value && setStart(`${e.target.value}T${from}`)}
              />
              {!allDay && <span className="mp-span">
                <input
                  className="input mp-time"
                  type="time"
                  value={from}
                  required
                  aria-label={t("Beginn", "Start")}
                  onChange={(e) => e.target.value && setStart(`${day}T${e.target.value}`)}
                />
                <span aria-hidden="true">–</span>
                <input
                  className="input mp-time"
                  type="time"
                  value={clock(endMin)}
                  required
                  aria-label={t("Ende", "End")}
                  onChange={(e) => e.target.value && setDuration(durationTo(start, e.target.value))}
                />
                {nextDay && <span className="mp-note">{t("(+1 Tag)", "(+1 day)")}</span>}
              </span>}
              {!allDay && <span className="mp-zone-wrap">
                <Globe size={16} aria-hidden="true" />
                <Select className="mp-zone" value={zone} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => setZone(e.target.value)}>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </Select>
              </span>}
            </div>
            {!meeting.booking && (
              <label className="checkbox-label mp-all-day">
                <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
                {t("Ganztägig", "All day")}
              </label>
            )}
            {allDay && <p className="mp-note">{t("Ohne Anruf; der Tag gilt nicht als belegt.", "Without a call; the day does not count as busy.")}</p>}
          </Line>
        )}

        {!poll && (
          <Line icon={<ArrowsClockwise size={18} />} label={t("Wiederholen", "Repeat")}>
            <div className="mp-times">
              <Select className="mp-repeat" value={freq} aria-label={t("Wiederholen", "Repeat")} onChange={(e) => setFreq(e.target.value as Recurrence["freq"] | "")}>
                <option value="">{t("Wiederholt sich nicht", "Does not repeat")}</option>
                <option value="daily">{t("Täglich", "Daily")}</option>
                <option value="weekly">{t("Wöchentlich", "Weekly")}</option>
                <option value="monthly">{t("Monatlich", "Monthly")}</option>
                <option value="yearly">{t("Jährlich", "Yearly")}</option>
              </Select>
              {freq && (
                <>
                  <label className="mp-inline">
                    <span>{t("alle", "every")}</span>
                    <input
                      className="input mp-number"
                      type="number"
                      min={1}
                      max={99}
                      value={interval}
                      aria-label={t("Alle … (Intervall)", "Every … (interval)")}
                      onChange={(e) => setInterval(Number(e.target.value))}
                    />
                    <span>{repeatUnit(freq, interval, t)}</span>
                  </label>
                  <label className="mp-inline">
                    <span>{t("bis", "until")}</span>
                    <input className="input mp-date" type="date" value={until} aria-label={t("Bis (Datum)", "Until (date)")} onChange={(e) => setUntil(e.target.value)} />
                  </label>
                  <label className="mp-inline">
                    <span>{t("oder", "or")}</span>
                    <input
                      className="input mp-number"
                      type="number"
                      min={2}
                      max={1000}
                      value={count}
                      disabled={!!until}
                      aria-label={t("Oder Anzahl", "Or count")}
                      onChange={(e) => setCount(e.target.value ? Number(e.target.value) : "")}
                    />
                    <span>{t("mal", "times")}</span>
                  </label>
                </>
              )}
            </div>
          </Line>
        )}

        {!poll && (rooms.length > 0 || room) && (
          <Line icon={<MapPin size={18} />} label={t("Raum", "Room")}>
            <RoomPicker
              query={{ workspaceId: meeting.workspaceId, meetingId: meeting.id, start: allDay ? dayStart(start) : start, timeZone: zone, duration: allDay ? DAY_MIN : Math.min(DAY_MIN, Math.max(5, duration)), ...(allDay ? { allDay: true } : {}), rule: rule() }}
              zone={zone}
              value={room}
              onChange={setRoom}
              mayShow={meeting.room ? meeting.room.mayShow : meeting.me.organizer}
            />
          </Line>
        )}

        <Line icon={<UsersThree size={18} />} label={t("Eingeladen", "Invited")}>
          <PeoplePicker
            people={people}
            chosen={members}
            onChange={setMembers}
            max={MEETING_LIMITS.members}
            label={t("Eingeladen", "Invited")}
            hideLabel
            listOnFocus
            hint={ctx.mail ? t("Mitglieder auswählen oder eine E-Mail-Adresse eingeben und Enter drücken.", "Choose members, or type an e-mail address and press Enter.") : noMail}
            full={t(`Höchstens ${MEETING_LIMITS.members} Mitglieder.`, `At most ${MEETING_LIMITS.members} members.`)}
            workspaceId={ctx.workspaceId}
            externals={{ list: emails, onChange: setEmails, allowed: ctx.mail, reason: noMail, max: MEETING_LIMITS.emails }}
          />
          {!poll && !allDay && (
            <div className="mp-find">
              <button type="button" className="button compact" onClick={() => void findTime()}>
                <MagnifyingGlass size={14} aria-hidden="true" /> {t("Zeit finden", "Find a time")}
              </button>
              {free && (
                <SchedulingGrid
                  workspaceId={ctx.workspaceId}
                  people={gridPeople}
                  names={nameOf}
                  start={start}
                  duration={duration}
                  zone={zone}
                  except={meeting.id}
                  onChange={(s, d) => {
                    setStart(s);
                    setDuration(d);
                  }}
                />
              )}
              {free && free.people.some((p) => !p.shared) && (
                <p className="mp-note">
                  {t("Ohne freigegebene Zeiten:", "Without shared times:")} {free.people.filter((p) => !p.shared).map((p) => p.name).join(", ")}
                </p>
              )}
              {free &&
                (free.slots.length ? (
                  <div className="meeting-slots" role="group" aria-label={t("Freie Zeiten", "Free times")}>
                    {free.slots.map((s) => {
                      const value = localOf(s, zone);
                      return (
                        <button type="button" key={s} className="button compact" aria-pressed={value === start} onClick={() => setStart(value)}>
                          {formatWhen(s, duration, zone, tag)}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mp-note">{t("In den nächsten zwei Wochen gibt es keine gemeinsame freie Zeit.", "There is no common free time in the next two weeks.")}</p>
                ))}
            </div>
          )}
        </Line>

        <details className="mp-more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>
            <CaretRight size={14} weight="bold" aria-hidden="true" />
            {t("Mehr Optionen", "More options")}
          </summary>
          <div className="mp-more-body">
            <label className="mp-field">
              <span>{t("Erinnerung", "Reminder")}</span>
              <Select value={allDay ? dayRemind : remind} onChange={(e) => (allDay ? setDayRemind : setRemind)(Number(e.target.value))}>
                {(allDay ? ALL_DAY_REMIND_CHOICES : [...new Set([...REMIND_CHOICES, remind])]).map((n) => (
                  <option key={n} value={n}>
                    {remindText(t, n, allDay)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="mp-field">
              <span>{t("Agenda (ein Punkt pro Zeile)", "Agenda (one item per line)")}</span>
              <textarea className="input" rows={4} maxLength={MEETING_LIMITS.agenda} value={agenda} onChange={(e) => setAgenda(e.target.value)} />
            </label>
          </div>
        </details>

        {tried && problems.length > 0 && (
          <p className="error" role="alert">
            {problems.map((p) => meetingProblemText(t, p.problem)).join(" ")}
          </p>
        )}
        <div className="modal-actions mp-plan-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
