"use client";
// Planning a meeting (#953), one compact column like a calendar's event:
// the title; day, start – end and time zone; the repeat; who is invited
// (members, and addresses by e-mail when the instance sends mail) with
// "Zeit finden" below it – it asks for everyone's busy times (only blocks,
// never what they are) and offers the free ones –; the guest link; then,
// folded away under "Mehr Optionen", where its agenda and minutes page
// goes, the reminder, the agenda and – instead of one time – proposed
// times to vote on.
import { useId, useMemo, useState, type ReactNode } from "react";
import { ArrowsClockwise, CalendarBlank, CaretRight, Clock, Globe, LinkSimple, MagnifyingGlass, Plus, Trash, UsersThree } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Modal, api, reportError } from "../ui";
import { showToast } from "../toast";
import { Select } from "../select";
import { PeoplePicker, type ExternalInvitee } from "../people-picker";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Recurrence } from "@/lib/recurrence";
import { browserZone, formatWhen, localOf, timeZones, type MeetingDetail } from "./meeting-format";
import "@/app/scheduling.css";

export type MeetingDialogContext = {
  workspaceId: string;
  me: { id: string; name: string };
  members: readonly { id: string; name: string; email?: string | null; guest?: boolean | number }[];
  // Spaces the person may add pages to (the minutes page goes there).
  spaces: readonly { id: string; name: string }[];
  guestLinks: boolean;
  mail: boolean;
};
type FreeBusy = { people: { id: string; name: string; shared: boolean; busy: [number, number][] }[]; slots: number[] };

// The server's limits (lib/scheduling/meetings.ts LIMITS).
const MAX_MEMBERS = 100;
const MAX_EMAILS = 50;
const DAY_MIN = 24 * 60;

const nextHalfHour = () => {
  const d = new Date(Date.now() + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d.getTime();
};
const two = (n: number) => String(n).padStart(2, "0");
const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
const clock = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;

// One line of the form: its symbol (which names it, together with the
// field's accessible label) and the fields.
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

export function MeetingDialog({
  ctx,
  meeting,
  initialStart,
  calendar,
  initialPoll = false,
  onClose,
  onSaved,
}: {
  ctx: MeetingDialogContext;
  meeting?: MeetingDetail | null;
  initialStart?: number;
  calendar?: { pageId: string; viewId: string } | null;
  // Opens on "find a time" (a poll) instead of a fixed time.
  initialPoll?: boolean;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const id = useId();
  const tag = LOCALE_TAG;
  const zones = useMemo(timeZones, []);
  const [zone, setZone] = useState(meeting?.timeZone ?? browserZone());
  const [title, setTitle] = useState(meeting?.title ?? "");
  const [start, setStart] = useState(meeting?.start ?? localOf(initialStart ?? nextHalfHour(), zone));
  const [duration, setDuration] = useState(meeting?.duration ?? 30);
  const [agenda, setAgenda] = useState(meeting?.agenda ?? "");
  const [freq, setFreq] = useState<Recurrence["freq"] | "">(meeting?.rule?.freq ?? "");
  const [interval, setInterval] = useState(meeting?.rule?.interval ?? 1);
  const [until, setUntil] = useState(meeting?.rule?.until ?? "");
  const [count, setCount] = useState<number | "">(meeting?.rule?.count ?? "");
  const [members, setMembers] = useState<string[]>(meeting ? meeting.attendees.filter((a) => a.userId).map((a) => a.userId!) : []);
  const [emails, setEmails] = useState<ExternalInvitee[]>(
    meeting ? meeting.attendees.filter((a) => a.external && a.email).map((a) => (a.name && a.name !== a.email ? { email: a.email!, name: a.name } : { email: a.email! })) : [],
  );
  const [spaceId, setSpaceId] = useState(meeting ? (meeting.spaceId ?? "") : (ctx.spaces[0]?.id ?? ""));
  const [remind, setRemind] = useState(meeting?.remindMin ?? 10);
  const [guestLink, setGuestLink] = useState(false);
  const [pollMode, setPollMode] = useState(initialPoll && !meeting);
  const [more, setMore] = useState(initialPoll && !meeting);
  const [slots, setSlots] = useState<string[]>([]);
  const [free, setFree] = useState<FreeBusy | null>(null);
  const [busy, setBusy] = useState(false);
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
  const setEnd = (time: string) => {
    if (!time) return;
    const length = (minutesOf(time) - minutesOf(from) + DAY_MIN) % DAY_MIN;
    setDuration(length || DAY_MIN);
  };

  const rule = (): Recurrence | null =>
    freq ? { freq, interval: Math.max(1, Math.min(99, interval || 1)), ...(until ? { until } : {}), ...(count && !until ? { count: Number(count) } : {}) } : null;

  async function findTime() {
    try {
      const from = Math.max(Date.now(), new Date(`${start.slice(0, 10)}T00:00`).getTime());
      const q = new URLSearchParams({
        workspace: ctx.workspaceId,
        users: [ctx.me.id, ...members].join(","),
        from: String(from),
        to: String(from + 14 * 86_400_000),
        duration: String(duration),
        zone,
      });
      setFree(await api<FreeBusy>(`/api/scheduling/freebusy?${q}`));
    } catch (e) {
      reportError(e);
    }
  }
  async function save() {
    setBusy(true);
    try {
      const common = { title, agenda, timeZone: zone, duration, members, emails, remindMin: remind };
      if (meeting) {
        await api("/api/command", { action: "scheduling.update", meetingId: meeting.id, ...common, start, rule: rule() });
        onSaved(meeting.id);
      } else {
        const created = await api<{ id: string }>("/api/command", {
          action: "scheduling.create",
          workspaceId: ctx.workspaceId,
          ...common,
          start: pollMode ? (slots[0] ?? start) : start,
          ...(pollMode ? { poll: slots } : { rule: rule() }),
          spaceId: spaceId || null,
          ...(calendar ? { calendar } : {}),
          ...(guestLink ? { guestLink: true } : {}),
        });
        showToast({ text: pollMode ? t("Terminabstimmung verschickt.", "Poll sent.") : t("Meeting geplant.", "Meeting planned.") });
        onSaved(created.id);
      }
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  const valid = title.trim() && (pollMode ? slots.length >= 2 : !!start) && duration >= 5;

  return (
    <Modal open onClose={onClose} title={meeting ? t("Meeting bearbeiten", "Edit meeting") : t("Meeting planen", "Plan a meeting")} sheet className="meeting-dialog">
      <form
        className="mp-plan"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        <input
          className="input mp-title"
          value={title}
          maxLength={200}
          required
          autoFocus
          aria-label={t("Titel", "Title")}
          placeholder={t("Titel hinzufügen", "Add a title")}
          onChange={(e) => setTitle(e.target.value)}
        />

        {pollMode ? (
          <Line icon={<Clock size={18} />} label={t("Wann", "When")}>
            <div className="mp-times">
              <label className="mp-inline">
                <span>{t("Dauer", "Duration")}</span>
                <input
                  className="input mp-number"
                  type="number"
                  min={5}
                  max={1440}
                  step={5}
                  value={duration}
                  aria-label={t("Dauer (Minuten)", "Length (minutes)")}
                  onChange={(e) => setDuration(Number(e.target.value))}
                />
                <span>{t("Min.", "min")}</span>
              </label>
              <Select className="mp-zone" value={zone} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => setZone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </Select>
            </div>
            <p className="mp-note">{t("Die Zeiten zur Abstimmung schlägst du unter „Terminabstimmung“ vor.", "Propose the times to vote on under “Poll”.")}</p>
          </Line>
        ) : (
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
              <span className="mp-span">
                <input
                  className="input mp-time"
                  type="time"
                 
                  value={from}
                  required
                  aria-label={t("Beginn", "Start")}
                  onChange={(e) => e.target.value && setStart(`${day}T${e.target.value}`)}
                />
                <span aria-hidden="true">–</span>
                <input className="input mp-time" type="time" value={clock(endMin)} required aria-label={t("Ende", "End")} onChange={(e) => setEnd(e.target.value)} />
                {nextDay && <span className="mp-note">{t("(+1 Tag)", "(+1 day)")}</span>}
              </span>
              <span className="mp-zone-wrap">
                <Globe size={16} aria-hidden="true" />
                <Select className="mp-zone" value={zone} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => setZone(e.target.value)}>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </Select>
              </span>
            </div>
          </Line>
        )}

        {!pollMode && (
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

        <Line icon={<UsersThree size={18} />} label={t("Eingeladen", "Invited")}>
          <PeoplePicker
            people={people}
            chosen={members}
            onChange={setMembers}
            max={MAX_MEMBERS}
            label={t("Eingeladen", "Invited")}
            hideLabel
            listOnFocus
            hint={ctx.mail ? t("Mitglieder auswählen oder eine E-Mail-Adresse eingeben und Enter drücken.", "Choose members, or type an e-mail address and press Enter.") : noMail}
            full={t(`Höchstens ${MAX_MEMBERS} Mitglieder.`, `At most ${MAX_MEMBERS} members.`)}
            workspaceId={ctx.workspaceId}
            externals={{ list: emails, onChange: setEmails, allowed: ctx.mail, reason: noMail, max: MAX_EMAILS }}
          />
          {!pollMode && (
            <div className="mp-find">
              <button type="button" className="button compact" onClick={() => void findTime()}>
                <MagnifyingGlass size={14} aria-hidden="true" /> {t("Zeit finden", "Find a time")}
              </button>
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

        {!meeting && ctx.guestLinks && (
          <Line icon={<LinkSimple size={18} />} className="mp-line-toggle">
            <span className="mp-toggle-text">
              <span id={`${id}-guest`}>{t("Gastlink", "Guest link")}</span>
              <small id={`${id}-guest-note`}>{t("Teilnahme ohne Konto, mit Warteraum", "Join without an account, with a waiting room")}</small>
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              aria-checked={guestLink}
              aria-labelledby={`${id}-guest`}
              aria-describedby={`${id}-guest-note`}
              onClick={() => setGuestLink(!guestLink)}
            >
              <span />
            </button>
          </Line>
        )}

        <details className="mp-more" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>
            <CaretRight size={14} weight="bold" aria-hidden="true" />
            {t("Mehr Optionen", "More options")}
          </summary>
          <div className="mp-more-body">
            {!meeting && (
              <label className="mp-field">
                <span>{t("Agenda- und Protokollseite in", "Agenda and minutes page in")}</span>
                <Select value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
                  <option value="">{t("Keine Seite anlegen", "Don't create a page")}</option>
                  {ctx.spaces.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="mp-field">
              <span>{t("Erinnerung", "Reminder")}</span>
              <Select value={remind} onChange={(e) => setRemind(Number(e.target.value))}>
                <option value={0}>{t("Keine", "None")}</option>
                {[5, 10, 15, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    {t(`${n} Minuten vorher`, `${n} minutes before`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="mp-field">
              <span>{t("Agenda (ein Punkt pro Zeile)", "Agenda (one item per line)")}</span>
              <textarea className="input" rows={4} maxLength={5000} value={agenda} onChange={(e) => setAgenda(e.target.value)} />
            </label>
            {!meeting && (
              <div className="mp-field" role="group" aria-labelledby={`${id}-poll`}>
                <span id={`${id}-poll`}>{t("Terminabstimmung", "Poll")}</span>
                <label className="mp-check">
                  <input type="checkbox" checked={pollMode} onChange={(e) => setPollMode(e.target.checked)} />
                  <span>{t("Termin abstimmen lassen (mehrere Zeiten vorschlagen)", "Let people vote (propose several times)")}</span>
                </label>
                {pollMode && (
                  <div className="mp-proposals">
                    {slots.map((slot, i) => (
                      <div className="mp-proposal" key={i}>
                        <input
                          className="input"
                          type="datetime-local"
                          aria-label={t(`Zeit ${i + 1}`, `Time ${i + 1}`)}
                          value={slot}
                          onChange={(e) => setSlots(slots.map((s, j) => (j === i ? e.target.value : s)))}
                        />
                        <button type="button" className="icon-button" aria-label={t("Zeit entfernen", "Remove time")} onClick={() => setSlots(slots.filter((_, j) => j !== i))}>
                          <Trash size={16} />
                        </button>
                      </div>
                    ))}
                    <button type="button" className="button compact" disabled={slots.length >= 20} onClick={() => setSlots([...slots, start])}>
                      <Plus size={14} aria-hidden="true" /> {t("Zeit hinzufügen", "Add a time")}
                    </button>
                    {slots.length < 2 && <p className="mp-note">{t("Mindestens zwei Zeiten vorschlagen.", "Propose at least two times.")}</p>}
                  </div>
                )}
              </div>
            )}
          </div>
        </details>

        <div className="modal-actions mp-plan-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy || !valid}>
            {meeting ? t("Speichern", "Save") : pollMode ? t("Abstimmung verschicken", "Send poll") : t("Einladen", "Invite")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
