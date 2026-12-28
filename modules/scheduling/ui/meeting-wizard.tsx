"use client";
// "Meeting planen" as steps (on modules/ui/ui/step-dialog.tsx) – a title is
// enough: "Planen" creates the meeting at once with the defaults (the next
// half hour, 30 minutes, the agenda and minutes page in the first space,
// a reminder ten minutes before); "Weiter einrichten" goes through
//
//   1 Was     the title and the kind: a fixed time or a poll
//   2 Wann    day, start – end, time zone, repeat and a meeting room; for a poll the
//             proposed times (three working days pre-filled) and the length
//   3 Wer     members and addresses by e-mail (where the instance sends
//             mail), "Zeit finden" (free/busy: the scheduling grid,
//             modules/scheduling/ui/scheduling-grid.tsx, and suggestions),
//             the guest link
//   4 Extras  where the agenda and minutes page goes, the agenda, the
//             reminder, and what the call offers (recording)
//   5 Übersicht  everything at a glance
//
// with a preview card beside the steps (wide screens). Nothing is made
// before "Planen" / "Jetzt planen": then one scheduling.create
// (modules/scheduling/meeting-wizard.ts builds it) makes the meeting, its page, the
// record in the calendar view it was opened from and the guest link in
// one transaction – a failure leaves nothing behind and says why. Editing
// a meeting stays in modules/scheduling/ui/meeting-dialog.tsx.
import { DatePart } from "@/modules/ui/ui/date-part";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowsClockwise,
  Bell,
  CalendarBlank,
  CheckCircle,
  Circle,
  Clock,
  FileText,
  Hourglass,
  LinkSimple,
  MapPin,
  Plus,
  Record as RecordIcon,
  Trash,
  UsersThree,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { api } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { Select } from "@/modules/ui/ui/select";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { Recurrence } from "@/modules/shared/recurrence";
import { MAX_DURATION_MIN, MEETING_LIMITS, MIN_DURATION_MIN } from "@/modules/shared/meeting-rules";
import {
  defaultMeetingDraft,
  defaultProposals,
  meetingPayload,
  meetingProblems,
  meetingRule,
  pollSlots,
  type MeetingDraft,
  type MeetingKind,
  type MeetingProblem,
} from "@/modules/scheduling/meeting-wizard";
import { browserZone, formatWhen, localOf, nextHalfHour, zonedMs } from "@/modules/ui/ui/meeting-format";
import {
  AgendaField,
  FIELD,
  FIELD_LABEL,
  FindTime,
  INLINE,
  InviteeFields,
  MUTED_SMALL,
  NOTE,
  NUMBER,
  PlanLine,
  ReminderField,
  RepeatFields,
  TIMES,
  TimeFields,
  ZoneSelect,
  remindText,
  type MeetingDialogContext,
} from "./plan-fields";
import { useRooms } from "@/modules/rooms/ui/room-data";
import { RoomPicker } from "@/modules/rooms/ui/room-picker";
import "@/modules/calendar/ui/scheduling-wizards.css";

type T = (de: string, en: string) => string;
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
  calendar,
  onClose,
  onSaved,
}: {
  ctx: MeetingDialogContext;
  initialStart?: number;
  initialKind?: MeetingKind;
  // Opened from a calendar view: a record for the meeting there.
  calendar?: { pageId: string; viewId: string } | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useT();
  const [initial] = useState(() => {
    const zone = browserZone();
    return defaultMeetingDraft({ start: localOf(initialStart ?? nextHalfHour(), zone), zone, spaceId: ctx.spaces[0]?.id, kind: initialKind });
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
      onSaved(created.id);
    } catch (e) {
      setFailed(e instanceof Error && e.message.trim() ? e.message : t("Das hat nicht geklappt. Bitte erneut versuchen.", "That did not work. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const steps: StepDialogStep[] = [
    { id: "what", label: t("Was", "What"), canContinue: !!draft.title.trim(), content: <WhatStep draft={draft} change={change} field={titleField} missing={missing} busy={busy} /> },
    { id: "when", label: t("Wann", "When||time"), content: <WhenStep ctx={ctx} draft={draft} change={change} missing={missing} /> },
    { id: "who", label: t("Wer", "Who"), skippable: true, content: <WhoStep ctx={ctx} draft={draft} change={change} /> },
    { id: "extras", label: t("Extras", "Extras"), skippable: true, content: <ExtrasStep ctx={ctx} draft={draft} change={change} /> },
    { id: "summary", label: t("Übersicht", "Summary"), content: <Summary ctx={ctx} draft={draft} calendar={!!calendar} full /> },
  ];
  return (
    <StepDialog
      title={t("Meeting planen", "Plan a meeting")}
      className="meeting-wizard at-sheet:[&_:is(input,select,textarea)]:text-[1rem]"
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
          <p className="step-dialog-failed m-0 py-fixed-10 px-fixed-12 [background:var(--danger-soft)] text-danger text-sm-plus" role="alert">
            {failed} {t("Das Meeting wurde nicht erstellt – nichts davon ist gespeichert.", "The meeting was not created – none of it was saved.")}
          </p>
        ) : missing.length ? (
          <p className="step-dialog-failed m-0 py-fixed-10 px-fixed-12 [background:var(--danger-soft)] text-danger text-sm-plus" role="alert">
            {missing.map((p) => problemText(t, p)).join(" ")}
          </p>
        ) : null
      }
    />
  );
}

type StepProps = { draft: MeetingDraft; change: Change };
// A step's fields, one under the other.
const STEP = cn("display-grid min-w-0 gap-3.5");
// The proposed times and the agenda on the summary card.
const LIST = cn("m-0 ps-5 text-sm-plus");

function WhatStep({ draft, change, field, missing, busy }: StepProps & { field: RefObject<HTMLInputElement | null>; missing: MeetingProblem[]; busy: boolean }) {
  const t = useT();
  const hint = useId();
  const name = useId();
  const kinds: { id: MeetingKind; icon: ReactNode; label: string; text: string }[] = [
    { id: "time", icon: <CalendarBlank size={26} weight={draft.kind === "time" ? "fill" : "duotone"} aria-hidden />, label: t("Fester Termin", "Fixed time"), text: t("Du legst Tag und Uhrzeit fest und lädst ein.", "You set the day and time and invite people.") },
    { id: "poll", icon: <Hourglass size={26} weight={draft.kind === "poll" ? "fill" : "duotone"} aria-hidden />, label: t("Terminabstimmung", "Poll||times"), text: t("Du schlägst Zeiten vor, alle stimmen ab.", "You propose times, everyone votes.") },
  ];
  return (
    <div className={STEP}>
      <label className="m-0 display-grid min-w-0 gap-1.5 font-[550]">
        {t("Titel", "Title")}
        <input
          className="text-lg"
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
      <fieldset className="m-0 display-grid min-w-0 gap-2.5 [border:0] p-0">
        <legend className="sr-only">{t("Art", "Kind")}</legend>
        <div className="assistant-tiles display-grid gap-fixed-10 wizard-tiles at-sheet:grid-cols-[minmax(0,1fr)]">
          {kinds.map((k) => {
            const on = draft.kind === k.id;
            return (
              <label key={k.id} className="assistant-tile relative gap-fixed-10 wizard-tile" data-checked={on || undefined} data-kind={k.id}>
                <input type="radio" name={name} value={k.id} checked={on} onChange={() => change({ kind: k.id })} />
                {k.icon}
                <span className="wizard-tile-text display-grid gap-fixed-2 min-w-0">
                  <span>{k.label}</span>
                  <small>{k.text}</small>
                </span>
                <span className="assistant-tile-check flex" aria-hidden>
                  {on ? <CheckCircle size={20} weight="fill" /> : <Circle size={20} />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <p id={hint} className="wizard-hint text-secondary-text text-sm-plus leading-body">
        {draft.kind === "poll"
          ? t(
              "„Abstimmung starten“ schlägt gleich drei Zeiten an den nächsten Werktagen vor – „Weiter einrichten“ führt dich durch Zeiten, Eingeladene und Extras.",
              "“Start the poll” proposes three times on the next working days right away – “Continue setting up” takes you through times, invitees and extras.",
            )
          : t(
              "„Planen“ erstellt das Meeting gleich – zur nächsten halben Stunde, 30 Minuten lang. „Weiter einrichten“ führt dich durch Zeit, Eingeladene und Extras.",
              "“Plan” creates the meeting right away – at the next half hour, 30 minutes long. “Continue setting up” takes you through time, invitees and extras.",
            )}
      </p>
    </div>
  );
}

function WhenStep({ ctx, draft, change, missing }: StepProps & { ctx: MeetingDialogContext; missing: MeetingProblem[] }) {
  const t = useT();
  const rooms = useRooms(ctx.workspaceId);
  if (draft.kind === "poll")
    return (
      <div className={STEP}>
        <p className="wizard-hint text-secondary-text text-sm-plus leading-body">{t("Schlag die Zeiten vor, zwischen denen die Eingeladenen wählen. Wenn alle abgestimmt haben, legst du die Zeit fest.", "Propose the times the invitees choose from. Once everyone has voted, you settle the time.")}</p>
        <PlanLine icon={<Clock size={18} />} label={t("Dauer und Zeitzone", "Length and time zone")}>
          <div className={TIMES}>
            <label className={INLINE}>
              <input
                className={NUMBER}
                type="number"
                min={MIN_DURATION_MIN}
                max={MAX_DURATION_MIN}
                step={5}
                value={draft.duration}
                aria-label={t("Dauer (Minuten)", "Length (minutes)")}
                aria-invalid={missing.includes("duration") || undefined}
                onChange={(e) => change({ duration: Number(e.target.value) })}
              />
              <span>{t("Min.", "min")}</span>
            </label>
            <ZoneSelect value={draft.zone} onChange={(zone) => change({ zone })} />
          </div>
        </PlanLine>
        <PlanLine icon={<Hourglass size={18} />} label={t("Vorgeschlagene Zeiten", "Proposed times")}>
          <div className="flex flex-col items-start gap-2" role="group" aria-label={t("Vorgeschlagene Zeiten", "Proposed times")}>
            {draft.slots.map((slot, i) => (
              <div className="flex max-w-full items-center gap-1.5" key={i}>
                <DatePart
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
              onClick={() => {
                const last = pollSlots(draft.slots).at(-1) ?? draft.start;
                change({ slots: [...draft.slots, defaultProposals(last, 1)[0] ?? last] });
              }}
            >
              <Plus size={14} aria-hidden="true" /> {t("Zeit hinzufügen", "Add a time")}
            </button>
            {pollSlots(draft.slots).length < 2 && <p className={NOTE}>{t("Mindestens zwei Zeiten vorschlagen.", "Propose at least two times.")}</p>}
          </div>
        </PlanLine>
      </div>
    );
  return (
    <div className={STEP}>
      <PlanLine icon={<CalendarBlank size={18} />} label={t("Tag und Uhrzeit", "Day and time")}>
        <TimeFields value={draft} onChange={change} missing={missing} />
      </PlanLine>
      <PlanLine icon={<ArrowsClockwise size={18} />} label={t("Wiederholen", "Repeat")}>
        <RepeatFields value={draft} onChange={change} missing={missing} />
      </PlanLine>
      {rooms.length > 0 && (
        <PlanLine icon={<MapPin size={18} />} label={t("Raum", "Room")}>
          <RoomPicker
            query={{ workspaceId: ctx.workspaceId, start: draft.start, timeZone: draft.zone, duration: Math.min(MAX_DURATION_MIN, Math.max(MIN_DURATION_MIN, draft.duration)), rule: meetingRule(draft) }}
            zone={draft.zone}
            value={draft.room}
            onChange={(room) => change({ room })}
            mayShow
          />
        </PlanLine>
      )}
    </div>
  );
}

function WhoStep({ ctx, draft, change }: StepProps & { ctx: MeetingDialogContext }) {
  const t = useT();
  const id = useId();
  return (
    <div className={STEP}>
      <PlanLine icon={<UsersThree size={18} />} label={t("Eingeladen", "Invited")}>
        <InviteeFields ctx={ctx} value={draft} onChange={change} />
        {draft.kind === "time" && <FindTime ctx={ctx} time={draft} members={draft.members} onPick={(start, duration) => change({ start, duration })} />}
      </PlanLine>
      {ctx.guestLinks && (
        <div className="display-grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-3 text-secondary-text">
          <LinkSimple size={18} aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <span id={`${id}-guest`} className="text-foreground">
              {t("Gastlink", "Guest link")}
            </span>
            <small id={`${id}-guest-note`} className={MUTED_SMALL}>{t("Teilnahme ohne Konto, mit Warteraum – du bekommst den Link im Meeting zum Kopieren.", "Join without an account, with a waiting room – you get the link to copy in the meeting.")}</small>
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
      <p className="wizard-hint text-secondary-text text-sm-plus leading-body">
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
    <div className={STEP}>
      <label className={FIELD}>
        <span className={FIELD_LABEL}>{t("Agenda- und Protokollseite in", "Agenda and minutes page in")}</span>
        <Select value={draft.spaceId} onChange={(e) => change({ spaceId: e.target.value })}>
          <option value="">{t("Keine Seite erstellen", "Don't create a page")}</option>
          {ctx.spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <AgendaField value={draft.agenda} onChange={(agenda) => change({ agenda })} />
      <ReminderField value={draft.remind} onChange={(remind) => change({ remind })} />
      {ctx.calls && (
        <p className="m-0 flex items-start gap-2 rounded-[0.5rem] border border-border bg-surface px-3 py-2.5 text-sm-plus leading-body text-secondary-text">
          <RecordIcon size={16} className="mt-0.5 flex-none" aria-hidden="true" />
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
  const startMs = zonedMs(draft.start, draft.zone);
  const when = poll
    ? t(`${slots.length} Zeiten zur Abstimmung, je ${draft.duration} Min.`, `${slots.length} times to vote on, ${draft.duration} min each`)
    : Number.isFinite(startMs)
      ? formatWhen(startMs, draft.duration, draft.zone, LOCALE_TAG)
      : "–";
  const invited = draft.members.length + (ctx.mail ? draft.emails.length : 0);
  const space = ctx.spaces.find((s) => s.id === draft.spaceId)?.name;
  const rows: { key: string; icon: ReactNode; label: string; value: string }[] = [
    { key: "when", icon: poll ? <Hourglass size={15} /> : <CalendarBlank size={15} />, label: t("Wann", "When||time"), value: `${when}${poll ? "" : ` (${draft.zone})`}` },
    ...(poll ? [] : [{ key: "repeat", icon: <ArrowsClockwise size={15} />, label: t("Wiederholen", "Repeat"), value: repeatText(t, meetingRule(draft)) }]),
    ...(draft.room && !poll ? [{ key: "room", icon: <MapPin size={15} />, label: t("Raum", "Room"), value: draft.room.name }] : []),
    { key: "who", icon: <UsersThree size={15} />, label: t("Eingeladen", "Invited"), value: invited ? t(`${invited} Personen und du`, `${invited} people and you`) : t("Nur du – einladen kannst du auch später", "Only you – you can invite people later too") },
    ...(ctx.guestLinks ? [{ key: "guest", icon: <LinkSimple size={15} />, label: t("Gastlink", "Guest link"), value: draft.guestLink ? t("Ja", "Yes") : t("Nein", "No") }] : []),
    { key: "page", icon: <FileText size={15} />, label: t("Agenda und Protokoll", "Agenda and minutes"), value: space ? t(`Seite in „${space}“`, `Page in “${space}”`) : t("Keine Seite", "No page") },
    { key: "remind", icon: <Bell size={15} />, label: t("Erinnerung", "Reminder"), value: remindText(t, draft.remind) },
  ];
  return (
    <aside className={`mw-summary display-grid gap-fixed-6 min-w-[0]${full ? " full" : ""}`} aria-label={full ? undefined : t("Vorschau des Meetings", "Preview of the meeting")}>
      {!full && (
        <p className="wizard-preview-caption m-0 text-muted-foreground text-xs font-semibold tracking-label uppercase" aria-hidden>
          {t("Vorschau", "Preview")}
        </p>
      )}
      <div className="mw-card display-grid gap-fixed-10 [background:var(--surface)] min-w-0">
        <strong className="mw-card-title text-md wrap-anywhere">{draft.title.trim() || t("Neues Meeting", "New meeting")}</strong>
        {poll && <span className="no-select [justify-self:start] rounded-control bg-blue-light px-2 py-px text-sm font-[550] text-primary">{t("Terminabstimmung", "Poll||times")}</span>}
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
        {calendar && <p className="mw-note m-0 text-muted-foreground text-sm">{t("Dazu ein Eintrag im Kalender, aus dem du planst.", "Plus a record in the calendar you plan from.")}</p>}
        {full && (draft.agenda.trim() || (poll && slots.length > 0)) && (
          <div className="display-grid gap-2.5 border-t border-t-border pt-2.5">
            {poll && (
              <ul className={LIST} aria-label={t("Vorgeschlagene Zeiten", "Proposed times")}>
                {slots.map((s) => {
                  const ms = zonedMs(s, draft.zone);
                  return <li key={s}>{Number.isFinite(ms) ? formatWhen(ms, draft.duration, draft.zone, LOCALE_TAG) : s}</li>;
                })}
              </ul>
            )}
            {draft.agenda.trim() && (
              <ul className={LIST} aria-label={t("Agenda", "Agenda")}>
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
