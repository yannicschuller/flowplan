"use client";
// "Meeting planen" as steps (on components/step-dialog.tsx) – a title is
// enough: "Planen" creates the meeting at once with the defaults (the next
// half hour, 30 minutes, the agenda and minutes page in the first space,
// a reminder ten minutes before); "Weiter einrichten" goes through
//
//   1 Was     the title and the kind: a fixed time or a poll
//   2 Wann    day, start – end, time zone, repeat and a meeting room; for a poll the
//             proposed times (three working days pre-filled) and the length
//   3 Wer     members and addresses by e-mail (where the instance sends
//             mail), "Zeit finden" (free/busy: the scheduling grid,
//             components/scheduling/scheduling-grid.tsx, and suggestions),
//             the guest link
//   4 Extras  where the agenda and minutes page goes, the agenda, the
//             reminder, and what the call offers (recording)
//   5 Übersicht  everything at a glance
//
// with a preview card beside the steps (wide screens). Nothing is made
// before "Planen" / "Jetzt planen": then one scheduling.create
// (lib/meeting-wizard.ts builds it) makes the meeting, its page, the
// record in the calendar view it was opened from and the guest link in
// one transaction – a failure leaves nothing behind and says why. Editing
// a meeting stays in components/scheduling/meeting-dialog.tsx.
import { useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowsClockwise,
  Bell,
  CalendarBlank,
  CheckCircle,
  Circle,
  Clock,
  FileText,
  Globe,
  Hourglass,
  LinkSimple,
  MagnifyingGlass,
  MapPin,
  Plus,
  Record as RecordIcon,
  Trash,
  UsersThree,
} from "@phosphor-icons/react";
import { useT } from "../i18n";
import { api, reportError } from "../ui";
import { showToast } from "../toast";
import { Select } from "../select";
import { PeoplePicker } from "../people-picker";
import { StepDialog, type StepDialogStep } from "../step-dialog";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Recurrence } from "@/lib/recurrence";
import {
  ALL_DAY_REMIND_CHOICES,
  MEETING_LIMITS,
  REMIND_CHOICES,
  dayStart,
  defaultMeetingDraft,
  defaultProposals,
  durationTo,
  endOf,
  isAllDay,
  meetingPayload,
  meetingProblems,
  meetingRule,
  pollSlots,
  type MeetingDraft,
  type MeetingKind,
  type MeetingProblem,
} from "@/lib/meeting-wizard";
import { browserZone, formatWhen, formatWholeDay, localOf, nextHalfHour, remindText, timeZones, zonedMs } from "./meeting-format";
import type { MeetingDialogContext } from "./meeting-dialog";
import { SchedulingGrid } from "./scheduling-grid";
import { useRooms } from "../rooms/room-data";
import { RoomPicker } from "../rooms/room-picker";
import "@/app/scheduling.css";
import { focusAdded } from "../focus-after";
import "@/app/scheduling-wizards.css";

type T = (de: string, en: string) => string;
type FreeBusy = { people: { id: string; name: string; shared: boolean; busy: [number, number][] }[]; slots: number[] };
type Change = (patch: Partial<MeetingDraft>) => void;

function problemText(t: T, p: MeetingProblem) {
  return {
    title: t("Gib dem Meeting einen Titel.", "Give the meeting a title."),
    start: t("Wähle Tag und Uhrzeit.", "Choose the day and time."),
    duration: t("Ein Meeting dauert 5 Minuten bis 24 Stunden.", "A meeting lasts 5 minutes to 24 hours."),
    slots: t("Schlag mindestens zwei Zeiten vor.", "Propose at least two times."),
    until: t("Das Ende der Wiederholung liegt vor dem ersten Termin.", "The repeat ends before the first meeting."),
  }[p];
}
function repeatText(t: T, rule: Recurrence | null) {
  if (!rule) return t("Einmalig", "Once");
  const n = rule.interval;
  const base =
    rule.freq === "daily"
      ? n === 1 ? t("Täglich", "Daily") : t(`Alle ${n} Tage`, `Every ${n} days`)
      : rule.freq === "weekly"
        ? n === 1 ? t("Wöchentlich", "Weekly") : t(`Alle ${n} Wochen`, `Every ${n} weeks`)
        : rule.freq === "monthly"
          ? n === 1 ? t("Monatlich", "Monthly") : t(`Alle ${n} Monate`, `Every ${n} months`)
          : n === 1 ? t("Jährlich", "Yearly") : t(`Alle ${n} Jahre`, `Every ${n} years`);
  return rule.until ? t(`${base} bis ${rule.until}`, `${base} until ${rule.until}`) : rule.count ? t(`${base}, ${rule.count}-mal`, `${base}, ${rule.count} times`) : base;
}

export function MeetingWizard({
  ctx,
  initialStart,
  initialKind = "time",
  initialAllDay,
  calendar,
  onClose,
  onSaved,
}: {
  ctx: MeetingDialogContext;
  initialStart?: number;
  initialKind?: MeetingKind;
  // Opened for a day ("Alle Kalender", #1901).
  initialAllDay?: boolean;
  // Opened from a calendar view: a record for the meeting there.
  calendar?: { pageId: string; viewId: string } | null;
  onClose: () => void;
  onSaved: (id: string, kind: MeetingKind) => void;
}) {
  const t = useT();
  const [initial] = useState(() => {
    const zone = browserZone();
    return defaultMeetingDraft({ start: localOf(initialStart ?? nextHalfHour(), zone), zone, spaceId: ctx.spaces[0]?.id, kind: initialKind, allDay: initialAllDay });
  });
  const [draft, setDraft] = useState<MeetingDraft>(initial);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [missing, setMissing] = useState<MeetingProblem[]>([]);
  const titleField = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const change: Change = (patch) => {
    setFailed("");
    setMissing([]);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const poll = draft.kind === "poll";

  const create = async () => {
    if (busy) return;
    const problems = meetingProblems(draft);
    if (problems.length) {
      setMissing(problems.map((p) => p.problem));
      setStep(problems[0].step);
      if (problems[0].step === 0) titleField.current?.focus();
      return;
    }
    setBusy(true);
    setFailed("");
    try {
      const created = await api<{ id: string }>("/api/command", meetingPayload(draft, { workspaceId: ctx.workspaceId, calendar, guestLinks: ctx.guestLinks, mail: ctx.mail }));
      showToast({ text: poll ? t("Terminabstimmung verschickt.", "Poll sent.") : t("Meeting geplant.", "Meeting planned.") });
      onSaved(created.id, draft.kind);
    } catch (e) {
      setFailed((e as Error).message || t("Das hat nicht geklappt. Bitte erneut versuchen.", "That did not work. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const steps: StepDialogStep[] = [
    { id: "what", label: t("Was", "What"), canContinue: !!draft.title.trim(), content: <WhatStep draft={draft} change={change} field={titleField} missing={missing} busy={busy} given={initialStart !== undefined} /> },
    { id: "when", label: t("Wann", "When"), content: <WhenStep ctx={ctx} draft={draft} change={change} missing={missing} /> },
    { id: "who", label: t("Wer", "Who"), skippable: true, content: <WhoStep ctx={ctx} draft={draft} change={change} /> },
    { id: "extras", label: t("Extras", "Extras"), skippable: true, content: <ExtrasStep ctx={ctx} draft={draft} change={change} /> },
    { id: "summary", label: t("Übersicht", "Summary"), content: <Summary ctx={ctx} draft={draft} calendar={!!calendar} full /> },
  ];
  return (
    <StepDialog
      title={t("Meeting planen", "Plan a meeting")}
      className="meeting-wizard"
      steps={steps}
      step={step}
      onStepChange={setStep}
      firstFocus={titleField}
      quick={{ continueLabel: t("Weiter einrichten", "Continue setting up"), submitLabel: poll ? t("Abstimmung starten", "Start the poll") : t("Planen", "Plan") }}
      submitEverywhere
      submitLabel={poll ? t("Abstimmung verschicken", "Send poll") : t("Jetzt planen", "Plan now")}
      busy={busy}
      busyLabel={t("Wird geplant …", "Planning …")}
      dirty={dirty}
      discardText={t("Das Meeting verwerfen? Was du eingestellt hast, geht verloren.", "Discard the meeting? What you set up will be lost.")}
      onSubmit={create}
      onClose={onClose}
      aside={step < steps.length - 1 ? <Summary ctx={ctx} draft={draft} calendar={!!calendar} /> : undefined}
      note={
        failed ? (
          <p className="step-dialog-failed" role="alert">
            {failed} {t("Das Meeting wurde nicht erstellt – nichts davon ist gespeichert.", "The meeting was not created – none of it was saved.")}
          </p>
        ) : missing.length ? (
          <p className="step-dialog-failed" role="alert">
            {missing.map((p) => problemText(t, p)).join(" ")}
          </p>
        ) : null
      }
    />
  );
}

type StepProps = { draft: MeetingDraft; change: Change };

function WhatStep({ draft, change, field, missing, busy, given }: StepProps & { field: RefObject<HTMLInputElement | null>; missing: MeetingProblem[]; busy: boolean; given: boolean }) {
  const t = useT();
  const hint = useId();
  const name = useId();
  // Opened for a time: which one, before anything else.
  const when = whenOf(t, draft);
  const kinds: { id: MeetingKind; icon: ReactNode; label: string; text: string }[] = [
    { id: "time", icon: <CalendarBlank size={26} weight={draft.kind === "time" ? "fill" : "duotone"} aria-hidden />, label: t("Fester Termin", "Fixed time"), text: t("Du legst Tag und Uhrzeit fest und lädst ein.", "You set the day and time and invite people.") },
    { id: "poll", icon: <Hourglass size={26} weight={draft.kind === "poll" ? "fill" : "duotone"} aria-hidden />, label: t("Terminabstimmung", "Poll||times"), text: t("Du schlägst Zeiten vor, alle stimmen ab.", "You propose times, everyone votes.") },
  ];
  return (
    <div className="mw-what">
      <label className="mw-title">
        {t("Titel", "Title")}
        <input
          ref={field}
          required
          autoFocus
          maxLength={MEETING_LIMITS.title}
          value={draft.title}
          disabled={busy}
          aria-describedby={hint}
          aria-invalid={missing.includes("title") || undefined}
          placeholder={t("z. B. Wochenplanung", "e.g. Weekly planning")}
          onChange={(e) => change({ title: e.target.value })}
        />
      </label>
      <fieldset className="mw-kinds">
        <legend className="sr-only">{t("Art", "Kind")}</legend>
        <div className="assistant-tiles wizard-tiles">
          {kinds.map((k) => {
            const on = draft.kind === k.id;
            return (
              <label key={k.id} className="assistant-tile wizard-tile" data-checked={on || undefined} data-kind={k.id}>
                <input type="radio" name={name} value={k.id} checked={on} onChange={() => change({ kind: k.id })} />
                {k.icon}
                <span className="wizard-tile-text">
                  <span>{k.label}</span>
                  <small>{k.text}</small>
                </span>
                <span className="assistant-tile-check" aria-hidden>
                  {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <p id={hint} className="wizard-hint">
        {draft.kind === "poll"
          ? t(
              "„Abstimmung starten“ schlägt gleich drei Zeiten an den nächsten Werktagen vor – „Weiter einrichten“ führt dich durch Zeiten, Eingeladene und Extras.",
              "“Start the poll” proposes three times on the next working days right away – “Continue setting up” takes you through times, invitees and extras.",
            )
          : given || draft.allDay
          ? t(`„Planen“ erstellt das Meeting gleich: ${when}. „Weiter einrichten“ führt dich durch Zeit, Eingeladene und Extras.`, `“Plan” creates the meeting right away: ${when}. “Continue setting up” takes you through time, invitees and extras.`)
          : t(
              "„Planen“ erstellt das Meeting gleich – zur nächsten halben Stunde, 30 Minuten lang. „Weiter einrichten“ führt dich durch Zeit, Eingeladene und Extras.",
              "“Plan” creates the meeting right away – at the next half hour, 30 minutes long. “Continue setting up” takes you through time, invitees and extras.",
            )}
      </p>
    </div>
  );
}

// When a fixed meeting is, in words.
function whenOf(t: T, draft: MeetingDraft) {
  const at = zonedMs(draft.start, draft.zone);
  if (!Number.isFinite(at)) return "–";
  return isAllDay(draft) ? `${formatWholeDay(at, draft.zone, LOCALE_TAG)}, ${t("ganztägig", "all day")}` : `${formatWhen(at, draft.duration, draft.zone, LOCALE_TAG)} (${draft.zone})`;
}

function ZoneSelect({ draft, change }: StepProps) {
  const t = useT();
  const zones = useMemo(timeZones, []);
  return (
    <span className="mp-zone-wrap">
      <Globe size={16} aria-hidden="true" />
      <Select className="mp-zone" value={draft.zone} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => change({ zone: e.target.value })}>
        {zones.map((z) => (
          <option key={z} value={z}>
            {z}
          </option>
        ))}
      </Select>
    </span>
  );
}

function Line({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="mp-line">
      <span className="mp-line-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="mp-line-body">
        <span className="mp-line-label" aria-hidden="true">
          {label}
        </span>
        {children}
      </div>
    </div>
  );
}

function WhenStep({ ctx, draft, change, missing }: StepProps & { ctx: MeetingDialogContext; missing: MeetingProblem[] }) {
  const t = useT();
  const rooms = useRooms(ctx.workspaceId);
  const day = draft.start.slice(0, 10);
  const from = draft.start.slice(11, 16);
  const { end, nextDay } = endOf(draft);
  if (draft.kind === "poll")
    return (
      <div className="mw-when">
        <p className="wizard-hint">{t("Schlag die Zeiten vor, zwischen denen die Eingeladenen wählen. Wenn alle abgestimmt haben, legst du die Zeit fest.", "Propose the times the invitees choose from. Once everyone has voted, you settle the time.")}</p>
        <Line icon={<Clock size={18} />} label={t("Dauer und Zeitzone", "Length and time zone")}>
          <div className="mp-times">
            <label className="mp-inline">
              <input
                className="input mp-number"
                type="number"
                min={5}
                max={1440}
                step={5}
                value={draft.duration}
                aria-label={t("Dauer (Minuten)", "Length (minutes)")}
                aria-invalid={missing.includes("duration") || undefined}
                onChange={(e) => change({ duration: Number(e.target.value) })}
              />
              <span>{t("Min.", "min")}</span>
            </label>
            <ZoneSelect draft={draft} change={change} />
          </div>
        </Line>
        <Line icon={<Hourglass size={18} />} label={t("Vorgeschlagene Zeiten", "Proposed times")}>
          <div className="mp-proposals" role="group" aria-label={t("Vorgeschlagene Zeiten", "Proposed times")}>
            {draft.slots.map((slot, i) => (
              <div className="mp-proposal" key={i}>
                <input
                  className="input"
                  type="datetime-local"
                  aria-label={t(`Zeit ${i + 1}`, `Time ${i + 1}`)}
                  value={slot}
                  onChange={(e) => change({ slots: draft.slots.map((s, j) => (j === i ? e.target.value : s)) })}
                />
                <button type="button" className="icon-button" aria-label={t(`Zeit ${i + 1} entfernen`, `Remove time ${i + 1}`)} onClick={() => change({ slots: draft.slots.filter((_, j) => j !== i) })}>
                  <Trash size={16} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="button compact"
              disabled={draft.slots.length >= MEETING_LIMITS.slots}
              onClick={(e) => {
                const box = e.currentTarget.parentElement;
                focusAdded(() => box?.querySelectorAll(".mp-proposal"));
                const last = pollSlots(draft.slots).at(-1) ?? draft.start;
                change({ slots: [...draft.slots, defaultProposals(last, 1)[0] ?? last] });
              }}
            >
              <Plus size={14} aria-hidden="true" /> {t("Zeit hinzufügen", "Add a time")}
            </button>
            {pollSlots(draft.slots).length < 2 && <p className="mp-note">{t("Mindestens zwei Zeiten vorschlagen.", "Propose at least two times.")}</p>}
          </div>
        </Line>
      </div>
    );
  const freq = draft.freq;
  return (
    <div className="mw-when">
      <Line icon={<CalendarBlank size={18} />} label={t("Tag und Uhrzeit", "Day and time")}>
        <div className="mp-times">
          <input
            className="input mp-date"
            type="date"
            value={day}
            required
            aria-label={t("Datum", "Date")}
            aria-invalid={missing.includes("start") || undefined}
            onChange={(e) => e.target.value && change({ start: `${e.target.value}T${from}` })}
          />
          {!draft.allDay && <span className="mp-span">
            <input className="input mp-time" type="time" value={from} required aria-label={t("Beginn", "Start")} onChange={(e) => e.target.value && change({ start: `${day}T${e.target.value}` })} />
            <span aria-hidden="true">–</span>
            <input
              className="input mp-time"
              type="time"
              value={end}
              required
              aria-label={t("Ende", "End")}
              aria-invalid={missing.includes("duration") || undefined}
              onChange={(e) => e.target.value && change({ duration: durationTo(draft.start, e.target.value) })}
            />
            {nextDay && <span className="mp-note">{t("(+1 Tag)", "(+1 day)")}</span>}
          </span>}
          {!draft.allDay && <ZoneSelect draft={draft} change={change} />}
        </div>
        <label className="checkbox-label mp-all-day">
          <input type="checkbox" checked={draft.allDay} onChange={(e) => change({ allDay: e.target.checked })} />
          {t("Ganztägig", "All day")}
        </label>
        {draft.allDay && <p className="mp-note">{t("Ohne Anruf; der Tag gilt nicht als belegt.", "Without a call; the day does not count as busy.")}</p>}
      </Line>
      <Line icon={<ArrowsClockwise size={18} />} label={t("Wiederholen", "Repeat")}>
        <div className="mp-times">
          <Select className="mp-repeat" value={freq} aria-label={t("Wiederholen", "Repeat")} onChange={(e) => change({ freq: e.target.value as Recurrence["freq"] | "" })}>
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
                  value={draft.interval}
                  aria-label={t("Alle … (Intervall)", "Every … (interval)")}
                  onChange={(e) => change({ interval: Number(e.target.value) })}
                />
              </label>
              <label className="mp-inline">
                <span>{t("bis", "until")}</span>
                <input
                  className="input mp-date"
                  type="date"
                  value={draft.until}
                  aria-label={t("Bis (Datum)", "Until (date)")}
                  aria-invalid={missing.includes("until") || undefined}
                  onChange={(e) => change({ until: e.target.value })}
                />
              </label>
              <label className="mp-inline">
                <span>{t("oder", "or")}</span>
                <input
                  className="input mp-number"
                  type="number"
                  min={2}
                  max={1000}
                  value={draft.count}
                  disabled={!!draft.until}
                  aria-label={t("Oder Anzahl", "Or count")}
                  onChange={(e) => change({ count: e.target.value ? Number(e.target.value) : "" })}
                />
                <span>{t("mal", "times")}</span>
              </label>
            </>
          )}
        </div>
      </Line>
      {rooms.length > 0 && (
        <Line icon={<MapPin size={18} />} label={t("Raum", "Room")}>
          <RoomPicker
            query={{ workspaceId: ctx.workspaceId, start: draft.allDay ? dayStart(draft.start) : draft.start, timeZone: draft.zone, duration: draft.allDay ? 1440 : Math.min(1440, Math.max(5, draft.duration)), ...(draft.allDay ? { allDay: true } : {}), rule: meetingRule(draft) }}
            zone={draft.zone}
            value={draft.room}
            onChange={(room) => change({ room })}
            mayShow
          />
        </Line>
      )}
    </div>
  );
}

function WhoStep({ ctx, draft, change }: StepProps & { ctx: MeetingDialogContext }) {
  const t = useT();
  const id = useId();
  const [free, setFree] = useState<FreeBusy | null>(null);
  const people = useMemo(
    () => ctx.members.filter((m) => !m.guest && m.id !== ctx.me.id).map((m) => ({ id: m.id, name: m.name, ...(m.email ? { email: m.email } : {}) })),
    [ctx.members, ctx.me.id],
  );
  const noMail = t(
    "Einladungen per E-Mail an Adressen ohne Konto gehen erst, wenn die Instanz E-Mails verschicken kann (SMTP).",
    "Invitations by e-mail to addresses without an account need the instance to send e-mail (SMTP).",
  );
  const gridPeople = useMemo(() => [ctx.me.id, ...draft.members], [ctx.me.id, draft.members]);
  const nameOf = useMemo(() => {
    const names = new Map([[ctx.me.id, ctx.me.name], ...ctx.members.map((m) => [m.id, m.name] as const)]);
    return (id: string) => names.get(id) ?? "";
  }, [ctx.me, ctx.members]);
  async function findTime() {
    try {
      const from = Math.max(Date.now(), zonedMs(`${draft.start.slice(0, 10)}T00:00`, draft.zone));
      const q = new URLSearchParams({
        workspace: ctx.workspaceId,
        users: [ctx.me.id, ...draft.members].join(","),
        from: String(from),
        to: String(from + 14 * 86_400_000),
        duration: String(draft.duration),
        zone: draft.zone,
      });
      setFree(await api<FreeBusy>(`/api/scheduling/freebusy?${q}`));
    } catch (e) {
      reportError(e);
    }
  }
  return (
    <div className="mw-who">
      <Line icon={<UsersThree size={18} />} label={t("Eingeladen", "Invited")}>
        <PeoplePicker
          people={people}
          chosen={draft.members}
          onChange={(members) => change({ members })}
          max={MEETING_LIMITS.members}
          label={t("Eingeladen", "Invited")}
          hideLabel
          listOnFocus
          hint={ctx.mail ? t("Mitglieder auswählen oder eine E-Mail-Adresse eingeben und Enter drücken.", "Choose members, or type an e-mail address and press Enter.") : noMail}
          full={t(`Höchstens ${MEETING_LIMITS.members} Mitglieder.`, `At most ${MEETING_LIMITS.members} members.`)}
          workspaceId={ctx.workspaceId}
          externals={{ list: draft.emails, onChange: (emails) => change({ emails }), allowed: ctx.mail, reason: noMail, max: MEETING_LIMITS.emails }}
        />
        {draft.kind === "time" && !draft.allDay && (
          <div className="mp-find">
            <button type="button" className="button compact" onClick={() => void findTime()}>
              <MagnifyingGlass size={14} aria-hidden="true" /> {t("Zeit finden", "Find a time")}
            </button>
            {free && (
              <SchedulingGrid
                workspaceId={ctx.workspaceId}
                people={gridPeople}
                names={nameOf}
                start={draft.start}
                duration={draft.duration}
                zone={draft.zone}
                onChange={(start, duration) => change({ start, duration })}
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
                    const value = localOf(s, draft.zone);
                    return (
                      <button type="button" key={s} className="button compact" aria-pressed={value === draft.start} onClick={() => change({ start: value })}>
                        {formatWhen(s, draft.duration, draft.zone, LOCALE_TAG)}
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
      {ctx.guestLinks && !isAllDay(draft) && (
        <div className="mw-switch-row">
          <LinkSimple size={18} aria-hidden="true" />
          <span className="mp-toggle-text">
            <span id={`${id}-guest`}>{t("Gastlink", "Guest link")}</span>
            <small id={`${id}-guest-note`}>{t("Teilnahme ohne Konto, mit Warteraum – du bekommst den Link im Meeting zum Kopieren.", "Join without an account, with a waiting room – you get the link to copy in the meeting.")}</small>
          </span>
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={draft.guestLink}
            aria-labelledby={`${id}-guest`}
            aria-describedby={`${id}-guest-note`}
            onClick={() => change({ guestLink: !draft.guestLink })}
          >
            <span />
          </button>
        </div>
      )}
      <p className="wizard-hint">
        {t(
          "Eingeladene Mitglieder sehen das Meeting und antworten mit Zusage, Vielleicht oder Absage. Ändern und absagen können du und wer den Bereich bearbeiten darf.",
          "Invited members see the meeting and answer yes, maybe or no. You and whoever may edit the space can change and cancel it.",
        )}
      </p>
    </div>
  );
}

function ExtrasStep({ ctx, draft, change }: StepProps & { ctx: MeetingDialogContext }) {
  const t = useT();
  return (
    <div className="mw-extras">
      <label className="mp-field">
        <span>{t("Agenda- und Protokollseite in", "Agenda and minutes page in")}</span>
        <Select value={draft.spaceId} onChange={(e) => change({ spaceId: e.target.value })}>
          <option value="">{t("Keine Seite erstellen", "Don't create a page")}</option>
          {ctx.spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="mp-field">
        <span>{t("Agenda (ein Punkt pro Zeile)", "Agenda (one item per line)")}</span>
        <textarea className="input" rows={4} maxLength={MEETING_LIMITS.agenda} value={draft.agenda} onChange={(e) => change({ agenda: e.target.value })} />
      </label>
      <label className="mp-field">
        <span>{t("Erinnerung", "Reminder")}</span>
        <Select value={isAllDay(draft) ? draft.dayRemind : draft.remind} onChange={(e) => change({ [isAllDay(draft) ? "dayRemind" : "remind"]: Number(e.target.value) })}>
          {(isAllDay(draft) ? ALL_DAY_REMIND_CHOICES : REMIND_CHOICES).map((n) => (
            <option key={n} value={n}>
              {remindText(t, n, isAllDay(draft))}
            </option>
          ))}
        </Select>
      </label>
      {ctx.calls && !isAllDay(draft) && (
        <p className="mw-info">
          <RecordIcon size={16} aria-hidden="true" />
          <span>
            {ctx.recording
              ? t(
                  "Aufzeichnung und Transkript startest du im Anruf unter Werkzeuge → Aufzeichnen – alle werden vorher um Zustimmung gebeten.",
                  "You start a recording and transcript in the call under Tools → Record – everyone is asked to agree first.",
                )
              : t("Aufzeichnungen brauchen einen Medienserver – die Administration kann ihn einrichten.", "Recordings need a media server – the administrators can set one up.")}
          </span>
        </p>
      )}
    </div>
  );
}

// The meeting as it will be: beside the steps (aside) and as the last step.
function Summary({ ctx, draft, calendar, full = false }: { ctx: MeetingDialogContext; draft: MeetingDraft; calendar: boolean; full?: boolean }) {
  const t = useT();
  const poll = draft.kind === "poll";
  const slots = pollSlots(draft.slots);
  const when = poll
    ? t(`${slots.length} Zeiten zur Abstimmung, je ${draft.duration} Min.`, `${slots.length} times to vote on, ${draft.duration} min each`)
    : whenOf(t, draft);
  const allDay = isAllDay(draft);
  const invited = draft.members.length + (ctx.mail ? draft.emails.length : 0);
  const space = ctx.spaces.find((s) => s.id === draft.spaceId)?.name;
  const rows: { key: string; icon: ReactNode; label: string; value: string }[] = [
    { key: "when", icon: poll ? <Hourglass size={15} /> : <CalendarBlank size={15} />, label: t("Wann", "When"), value: when },
    ...(poll ? [] : [{ key: "repeat", icon: <ArrowsClockwise size={15} />, label: t("Wiederholen", "Repeat"), value: repeatText(t, meetingRule(draft)) }]),
    ...(draft.room && !poll ? [{ key: "room", icon: <MapPin size={15} />, label: t("Raum", "Room"), value: draft.room.name }] : []),
    { key: "who", icon: <UsersThree size={15} />, label: t("Eingeladen", "Invited"), value: invited ? t(`${invited} Personen und du`, `${invited} people and you`) : t("Nur du – einladen kannst du auch später", "Only you – you can invite people later too") },
    ...(ctx.guestLinks && !allDay ? [{ key: "guest", icon: <LinkSimple size={15} />, label: t("Gastlink", "Guest link"), value: draft.guestLink ? t("Ja", "Yes") : t("Nein", "No") }] : []),
    { key: "page", icon: <FileText size={15} />, label: t("Agenda und Protokoll", "Agenda and minutes"), value: space ? t(`Seite in „${space}“`, `Page in “${space}”`) : t("Keine Seite", "No page") },
    { key: "remind", icon: <Bell size={15} />, label: t("Erinnerung", "Reminder"), value: remindText(t, allDay ? draft.dayRemind : draft.remind, allDay) },
  ];
  return (
    <aside className={`mw-summary${full ? " full" : ""}`} aria-label={full ? undefined : t("Vorschau des Meetings", "Preview of the meeting")}>
      {!full && (
        <p className="wizard-preview-caption" aria-hidden>
          {t("Vorschau", "Preview")}
        </p>
      )}
      <div className="mw-card">
        <strong className="mw-card-title">{draft.title.trim() || t("Neues Meeting", "New meeting")}</strong>
        {poll && <span className="mw-badge">{t("Terminabstimmung", "Poll||times")}</span>}
        <dl>
          {rows.map((r) => (
            <div key={r.key} data-row={r.key}>
              <dt>
                <span aria-hidden="true">{r.icon}</span>
                {r.label}
              </dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
        {calendar && <p className="mw-note">{t("Dazu ein Eintrag im Kalender, aus dem du planst.", "Plus a record in the calendar you plan from.")}</p>}
        {full && (draft.agenda.trim() || (poll && slots.length > 0)) && (
          <div className="mw-card-more">
            {poll && (
              <ul className="mw-slots" aria-label={t("Vorgeschlagene Zeiten", "Proposed times")}>
                {slots.map((s) => {
                  const ms = zonedMs(s, draft.zone);
                  return <li key={s}>{Number.isFinite(ms) ? formatWhen(ms, draft.duration, draft.zone, LOCALE_TAG) : s}</li>;
                })}
              </ul>
            )}
            {draft.agenda.trim() && (
              <ul className="mw-agenda" aria-label={t("Agenda", "Agenda")}>
                {draft.agenda
                  .split("\n")
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .slice(0, 20)
                  .map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
