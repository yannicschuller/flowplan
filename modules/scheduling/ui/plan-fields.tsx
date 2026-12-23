"use client";
// The fields of planning a meeting (#953), shared by editing one
// (meeting-dialog.tsx) and the steps of "Meeting planen" (meeting-wizard.tsx):
// lines with a symbol in front (its label beside it, the fields below), the
// day and times as wide as their contents, the time zone, the repeat, who is
// invited, "Zeit finden" (only busy blocks, never what they are), the
// reminder and the agenda.
import { DatePart } from "@/modules/ui/ui/date-part";
import { useMemo, useState, type ReactNode } from "react";
import { Globe, MagnifyingGlass } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { cn } from "@/modules/ui/cn";
import { api, reportError } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { PeoplePicker } from "@/modules/chat/ui/people-picker";
import { MEETING_LIMITS } from "@/modules/shared/meeting-rules";
import { REMIND_CHOICES, durationTo, endOf, type MeetingDraft, type MeetingProblem } from "@/modules/scheduling/meeting-wizard";
import type { freeBusy } from "@/modules/scheduling/freebusy";
import { formatWhen, localOf, timeZones, zonedMs } from "@/modules/ui/ui/meeting-format";
import { SchedulingGrid } from "./scheduling-grid";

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
type T = (de: string, en: string) => string;
type Time = Pick<MeetingDraft, "start" | "duration" | "zone">;
export type Repeat = Pick<MeetingDraft, "freq" | "interval" | "until" | "count">;
export type Invitees = Pick<MeetingDraft, "members" | "emails">;
type FreeBusy = Awaited<ReturnType<typeof freeBusy>>;

export const TIMES = cn("flex flex-wrap items-center gap-2");
export const NUMBER = cn("input w-[5.5em]");
const INLINE_BASE = cn("m-0 inline-flex min-w-0 flex-row items-center gap-1.5 font-normal");
export const INLINE = cn(INLINE_BASE, "[&>span]:text-secondary-text");
export const NOTE = cn("m-0 text-sm text-muted-foreground");
export const FIELD = cn("m-0 flex min-w-0 flex-col gap-1.5 font-normal");
export const FIELD_LABEL = cn("font-medium");
export const MUTED_SMALL = cn("text-sm text-muted-foreground");
// Keep the native controls wide enough to edit in the device locale.
const DATE = cn("input w-auto");

export const remindText = (t: T, n: number) => (n ? t(`${n} Minuten vorher`, `${n} minutes before`) : t("Keine", "None"));

// One line of the plan: an icon centred on the label above the fields (the
// fields carry their own names).
export function PlanLine({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="display-grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 [align-items:start]">
      <span className="inline-flex justify-center pt-px text-secondary-text" aria-hidden="true">
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <span className="-mb-0.5 text-sm-plus leading-5 font-medium text-secondary-text" aria-hidden="true">
          {label}
        </span>
        {children}
      </div>
    </div>
  );
}

export function ZoneSelect({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const t = useT();
  const zones = useMemo(() => timeZones(), []);
  return (
    <span className={cn(INLINE_BASE, "flex-[1_1_11.25rem] at-sheet:basis-full")}>
      <Globe size={16} className="text-secondary-text" aria-hidden="true" />
      <Select className="max-w-full flex-1" value={value} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => onChange(e.target.value)}>
        {zones.map((z) => (
          <option key={z} value={z}>
            {z}
          </option>
        ))}
      </Select>
    </span>
  );
}

// Day, start – end and zone: the end keeps the length when the start moves;
// an end before the start is on the next day.
export function TimeFields({ value, onChange, missing = [] }: { value: Time; onChange: (patch: Partial<Time>) => void; missing?: readonly MeetingProblem[] }) {
  const t = useT();
  const day = value.start.slice(0, 10);
  const from = value.start.slice(11, 16);
  const { end, nextDay } = endOf(value);
  return (
    <div className={TIMES}>
      <DatePart
        className={DATE}
        type="date"
        value={day}
        required
        aria-label={t("Datum", "Date")}
        aria-invalid={missing.includes("start") || undefined}
        onChange={(e) => e.target.value && onChange({ start: `${e.target.value}T${from}` })}
      />
      <span className={INLINE_BASE}>
        <DatePart className={DATE} type="time" value={from} required aria-label={t("Beginn", "Start")} onChange={(e) => e.target.value && onChange({ start: `${day}T${e.target.value}` })} />
        <span className="text-secondary-text" aria-hidden="true">
          –
        </span>
        <DatePart
          className={DATE}
          type="time"
          value={end}
          required
          aria-label={t("Ende", "End")}
          aria-invalid={missing.includes("duration") || undefined}
          onChange={(e) => e.target.value && onChange({ duration: durationTo(value.start, e.target.value) })}
        />
        {nextDay && <span className={NOTE}>{t("(+1 Tag)", "(+1 day)")}</span>}
      </span>
      <ZoneSelect value={value.zone} onChange={(zone) => onChange({ zone })} />
    </div>
  );
}

export function RepeatFields({ value, onChange, missing = [] }: { value: Repeat; onChange: (patch: Partial<Repeat>) => void; missing?: readonly MeetingProblem[] }) {
  const t = useT();
  return (
    <div className={TIMES}>
      <Select className="min-w-[13em]" value={value.freq} aria-label={t("Wiederholen", "Repeat")} onChange={(e) => {
        const freq = e.target.value;
        if (freq === "" || freq === "daily" || freq === "weekly" || freq === "monthly" || freq === "yearly") onChange({ freq });
      }}>
        <option value="">{t("Wiederholt sich nicht", "Does not repeat")}</option>
        <option value="daily">{t("Täglich", "Daily")}</option>
        <option value="weekly">{t("Wöchentlich", "Weekly")}</option>
        <option value="monthly">{t("Monatlich", "Monthly")}</option>
        <option value="yearly">{t("Jährlich", "Yearly")}</option>
      </Select>
      {value.freq && (
        <>
          <label className={INLINE}>
            <span>{t("alle", "every")}</span>
            <input
              className={NUMBER}
              type="number"
              min={1}
              max={99}
              value={value.interval}
              aria-label={t("Alle … (Intervall)", "Every … (interval)")}
              onChange={(e) => onChange({ interval: Number(e.target.value) })}
            />
          </label>
          <label className={INLINE}>
            <span>{t("bis", "until")}</span>
            <DatePart
              className={DATE}
              type="date"
              value={value.until}
              aria-label={t("Bis (Datum)", "Until (date)")}
              aria-invalid={missing.includes("until") || undefined}
              onChange={(e) => onChange({ until: e.target.value })}
            />
          </label>
          <label className={INLINE}>
            <span>{t("oder", "or")}</span>
            <input
              className={NUMBER}
              type="number"
              min={2}
              max={1000}
              value={value.count}
              disabled={!!value.until}
              aria-label={t("Oder Anzahl", "Or count")}
              onChange={(e) => onChange({ count: e.target.value ? Number(e.target.value) : "" })}
            />
            <span>{t("mal", "times")}</span>
          </label>
        </>
      )}
    </div>
  );
}

// Members of the workspace (not guests, not oneself) and, where the instance
// sends mail, addresses by e-mail.
export function InviteeFields({ ctx, value, onChange }: { ctx: MeetingDialogContext; value: Invitees; onChange: (patch: Partial<Invitees>) => void }) {
  const t = useT();
  const people = useMemo(() => ctx.members.filter((m) => !m.guest && m.id !== ctx.me.id).map((m) => ({ id: m.id, name: m.name, ...(!!m.email && { email: m.email }) })), [ctx.members, ctx.me.id]);
  const noMail = t(
    "Einladungen per E-Mail an Adressen ohne Konto gehen erst, wenn die Instanz E-Mails verschicken kann (SMTP).",
    "Invitations by e-mail to addresses without an account need the instance to send e-mail (SMTP).",
  );
  return (
    <PeoplePicker
      people={people}
      chosen={value.members}
      onChange={(members) => onChange({ members })}
      max={MEETING_LIMITS.members}
      label={t("Eingeladen", "Invited")}
      hideLabel
      listOnFocus
      hint={ctx.mail ? t("Mitglieder auswählen oder eine E-Mail-Adresse eingeben und Enter drücken.", "Choose members, or type an e-mail address and press Enter.") : noMail}
      full={t(`Höchstens ${MEETING_LIMITS.members} Mitglieder.`, `At most ${MEETING_LIMITS.members} members.`)}
      workspaceId={ctx.workspaceId}
      externals={{ list: value.emails, onChange: (emails) => onChange({ emails }), allowed: ctx.mail, reason: noMail, max: MEETING_LIMITS.emails }}
    />
  );
}

// "Zeit finden": everyone's busy times in the two weeks from the chosen day
// (never what they are), and the free ones to pick; a meeting being moved
// (`except`) does not count as busy.
// "Zeit finden": everyone's busy times in the scheduling grid
// (modules/scheduling/ui/scheduling-grid.tsx) and the free ones as choices.
// `onPick` gets the chosen start and length.
export function FindTime({ ctx, time, members, except, onPick }: { ctx: MeetingDialogContext; time: Time; members: readonly string[]; except?: string; onPick: (start: string, duration: number) => void }) {
  const t = useT();
  const [free, setFree] = useState<FreeBusy | null>(null);
  const gridPeople = useMemo(() => [ctx.me.id, ...members], [ctx.me.id, members]);
  const nameOf = useMemo(() => {
    const names = new Map([[ctx.me.id, ctx.me.name], ...ctx.members.map((m) => [m.id, m.name] as const)]);
    return (id: string) => names.get(id) ?? "";
  }, [ctx.me, ctx.members]);
  async function find() {
    const from = Math.max(Date.now(), zonedMs(`${time.start.slice(0, 10)}T00:00`, time.zone));
    const q = new URLSearchParams({
      workspace: ctx.workspaceId,
      users: [ctx.me.id, ...members].join(","),
      from: String(from),
      to: String(from + 14 * 86_400_000),
      duration: String(time.duration),
      zone: time.zone,
      ...(!!except && { except }),
    });
    setFree(await api<FreeBusy>(`/api/scheduling/freebusy?${q}`));
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" className="button compact" onClick={() => { find().catch(reportError); }}>
        <MagnifyingGlass size={14} aria-hidden="true" /> {t("Zeit finden", "Find a time")}
      </button>
      {free && (
        <SchedulingGrid
          workspaceId={ctx.workspaceId}
          people={gridPeople}
          names={nameOf}
          start={time.start}
          duration={time.duration}
          zone={time.zone}
          except={except}
          onChange={onPick}
        />
      )}
      {free && free.people.some((p) => !p.shared) && (
        <p className={NOTE}>
          {t("Ohne freigegebene Zeiten:", "Without shared times:")} {free.people.filter((p) => !p.shared).map((p) => p.name).join(", ")}
        </p>
      )}
      {free &&
        (free.slots.length ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("Freie Zeiten", "Free times")}>
            {free.slots.map((s) => {
              const value = localOf(s, time.zone);
              return (
                <button type="button" key={s} className="button compact aria-pressed:border-ring" aria-pressed={value === time.start} onClick={() => onPick(value, time.duration)}>
                  {formatWhen(s, time.duration, time.zone, LOCALE_TAG)}
                </button>
              );
            })}
          </div>
        ) : (
          <p className={NOTE}>{t("In den nächsten zwei Wochen gibt es keine gemeinsame freie Zeit.", "There is no common free time in the next two weeks.")}</p>
        ))}
    </div>
  );
}

// The choices and, when it is another, the meeting's own value.
export function ReminderField({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const t = useT();
  return (
    <label className={FIELD}>
      <span className={FIELD_LABEL}>{t("Erinnerung", "Reminder")}</span>
      <Select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[...new Set([...REMIND_CHOICES, value])].map((n) => (
          <option key={n} value={n}>
            {remindText(t, n)}
          </option>
        ))}
      </Select>
    </label>
  );
}

export function AgendaField({ value, onChange }: { value: string; onChange: (agenda: string) => void }) {
  const t = useT();
  return (
    <label className={FIELD}>
      <span className={FIELD_LABEL}>{t("Agenda (ein Punkt pro Zeile)", "Agenda (one item per line)")}</span>
      <textarea className="input" rows={4} maxLength={MEETING_LIMITS.agenda} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
