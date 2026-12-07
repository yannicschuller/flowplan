"use client";
// Planning a meeting (#953): title, time and time zone, length, repeat,
// who is invited (members, and addresses by e-mail when the instance sends
// mail), where its agenda and minutes page goes, the reminder, a guest
// link – or, instead of one time, proposed times to vote on. "Zeit finden"
// asks for everyone's busy times (only blocks, never what they are) and
// offers the free ones.
import { useMemo, useState } from "react";
import { MagnifyingGlass, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Modal, api, reportError } from "../ui";
import { showToast } from "../toast";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { Recurrence } from "@/lib/recurrence";
import { browserZone, formatWhen, localOf, timeZones, type MeetingDetail } from "./meeting-format";
import "@/app/scheduling.css";

export type MeetingDialogContext = {
  workspaceId: string;
  me: { id: string; name: string };
  members: readonly { id: string; name: string; guest?: boolean | number }[];
  // Spaces the person may add pages to (the minutes page goes there).
  spaces: readonly { id: string; name: string }[];
  guestLinks: boolean;
  mail: boolean;
};
type FreeBusy = { people: { id: string; name: string; shared: boolean; busy: [number, number][] }[]; slots: number[] };

const nextHalfHour = () => {
  const d = new Date(Date.now() + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d.getTime();
};
const parseEmails = (text: string) =>
  text
    .split(/[\n,;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = /^(.*?)\s*<([^>]+)>$/.exec(line);
      return m ? { email: m[2].trim(), name: m[1].replace(/^"|"$/g, "").trim() || undefined } : { email: line };
    });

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
  const [emails, setEmails] = useState(meeting ? meeting.attendees.filter((a) => a.external && a.email).map((a) => (a.name && a.name !== a.email ? `${a.name} <${a.email}>` : a.email!)).join("\n") : "");
  const [spaceId, setSpaceId] = useState(meeting ? (meeting.spaceId ?? "") : (ctx.spaces[0]?.id ?? ""));
  const [remind, setRemind] = useState(meeting?.remindMin ?? 10);
  const [guestLink, setGuestLink] = useState(false);
  const [pollMode, setPollMode] = useState(initialPoll && !meeting);
  const [slots, setSlots] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [free, setFree] = useState<FreeBusy | null>(null);
  const [busy, setBusy] = useState(false);
  const people = ctx.members.filter((m) => !m.guest && m.id !== ctx.me.id);
  const shown = query ? people.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())) : people;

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
      const common = { title, agenda, timeZone: zone, duration, members, emails: parseEmails(emails), remindMin: remind };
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
    <Modal open onClose={onClose} title={meeting ? t("Meeting bearbeiten", "Edit meeting") : t("Meeting planen", "Plan a meeting")} wide sheet className="meeting-dialog">
      <form
        className="meeting-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        <label>
          <span>{t("Titel", "Title")}</span>
          <input className="input" value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} />
        </label>
        {!meeting && (
          <label className="check">
            <input type="checkbox" checked={pollMode} onChange={(e) => setPollMode(e.target.checked)} />
            <span>{t("Termin abstimmen lassen (mehrere Zeiten vorschlagen)", "Let people vote (propose several times)")}</span>
          </label>
        )}
        <div className="meeting-row">
          {!pollMode && (
            <label>
              <span>{t("Beginn", "Start")}</span>
              <input className="input" type="datetime-local" value={start} required onChange={(e) => setStart(e.target.value)} />
            </label>
          )}
          <label>
            <span>{t("Dauer (Minuten)", "Length (minutes)")}</span>
            <input className="input" type="number" min={5} max={1440} step={5} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          </label>
          <label>
            <span>{t("Zeitzone", "Time zone")}</span>
            <select className="input" value={zone} onChange={(e) => setZone(e.target.value)}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
        </div>
        {pollMode && (
          <fieldset className="meeting-section">
            <legend>{t("Vorgeschlagene Zeiten", "Proposed times")}</legend>
            {slots.map((slot, i) => (
              <div className="meeting-row" key={i}>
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
              <Plus size={14} /> {t("Zeit hinzufügen", "Add a time")}
            </button>
          </fieldset>
        )}
        {!pollMode && (
          <div className="meeting-row">
            <label>
              <span>{t("Wiederholen", "Repeat")}</span>
              <select className="input" value={freq} onChange={(e) => setFreq(e.target.value as Recurrence["freq"] | "")}>
                <option value="">{t("Nicht wiederholen", "Does not repeat")}</option>
                <option value="daily">{t("Täglich", "Daily")}</option>
                <option value="weekly">{t("Wöchentlich", "Weekly")}</option>
                <option value="monthly">{t("Monatlich", "Monthly")}</option>
                <option value="yearly">{t("Jährlich", "Yearly")}</option>
              </select>
            </label>
            {freq && (
              <>
                <label>
                  <span>{t("Alle … (Intervall)", "Every … (interval)")}</span>
                  <input className="input" type="number" min={1} max={99} value={interval} onChange={(e) => setInterval(Number(e.target.value))} />
                </label>
                <label>
                  <span>{t("Bis (Datum)", "Until (date)")}</span>
                  <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
                </label>
                <label>
                  <span>{t("Oder Anzahl", "Or count")}</span>
                  <input className="input" type="number" min={2} max={1000} value={count} disabled={!!until} onChange={(e) => setCount(e.target.value ? Number(e.target.value) : "")} />
                </label>
              </>
            )}
          </div>
        )}
        <fieldset className="meeting-section">
          <legend>{t("Eingeladen", "Invited")}</legend>
          <input type="search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Name suchen", "Search names")} aria-label={t("Name suchen", "Search names")} />
          <div className="meeting-people-pick">
            {shown.map((p) => (
              <label className="check" key={p.id}>
                <input type="checkbox" checked={members.includes(p.id)} onChange={() => setMembers(members.includes(p.id) ? members.filter((x) => x !== p.id) : [...members, p.id])} />
                <span>{p.name}</span>
              </label>
            ))}
            {!shown.length && <p className="muted">{t("Niemand gefunden.", "Nobody found.")}</p>}
          </div>
          {ctx.mail ? (
            <label>
              <span>{t("Weitere Personen per E-Mail (eine Adresse pro Zeile)", "More people by e-mail (one address per line)")}</span>
              <textarea className="input" rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="Name <name@example.org>" />
            </label>
          ) : (
            <p className="muted">{t("Einladungen per E-Mail an Adressen ohne Konto gehen erst, wenn die Instanz E-Mails verschicken kann (SMTP).", "Invitations by e-mail to addresses without an account need the instance to send e-mail (SMTP).")}</p>
          )}
          {!pollMode && (
            <button type="button" className="button compact" onClick={() => void findTime()}>
              <MagnifyingGlass size={14} /> {t("Zeit finden", "Find a time")}
            </button>
          )}
          {free && (
            <div className="meeting-section">
              {free.people.some((p) => !p.shared) && (
                <p className="muted">
                  {t("Ohne freigegebene Zeiten:", "Without shared times:")} {free.people.filter((p) => !p.shared).map((p) => p.name).join(", ")}
                </p>
              )}
              {free.slots.length ? (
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
                <p className="muted">{t("In den nächsten zwei Wochen gibt es keine gemeinsame freie Zeit.", "There is no common free time in the next two weeks.")}</p>
              )}
            </div>
          )}
        </fieldset>
        {!meeting && (
          <label>
            <span>{t("Agenda- und Protokollseite in", "Agenda and minutes page in")}</span>
            <select className="input" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
              <option value="">{t("Keine Seite anlegen", "Don't create a page")}</option>
              {ctx.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span>{t("Agenda (ein Punkt pro Zeile)", "Agenda (one item per line)")}</span>
          <textarea className="input" rows={4} maxLength={5000} value={agenda} onChange={(e) => setAgenda(e.target.value)} />
        </label>
        <div className="meeting-row">
          <label>
            <span>{t("Erinnerung", "Reminder")}</span>
            <select className="input" value={remind} onChange={(e) => setRemind(Number(e.target.value))}>
              <option value={0}>{t("Keine", "None")}</option>
              {[5, 10, 15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {t(`${n} Minuten vorher`, `${n} minutes before`)}
                </option>
              ))}
            </select>
          </label>
          {!meeting && ctx.guestLinks && (
            <label className="check">
              <input type="checkbox" checked={guestLink} onChange={(e) => setGuestLink(e.target.checked)} />
              <span>{t("Gastlink erstellen (Teilnahme ohne Konto, mit Warteraum)", "Create a guest link (join without an account, with a waiting room)")}</span>
            </label>
          )}
        </div>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy || !valid}>
            {meeting ? t("Speichern und benachrichtigen", "Save and notify") : pollMode ? t("Abstimmung verschicken", "Send poll") : t("Einladen", "Invite")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
