"use client";
// Settings → Terminbuchung (#1655, lib/appointments/): one's own booking
// page in this workspace – its address, whether it is on – and the
// appointment types offered there. A type opens in its own dialog
// (components/appointments/type-editor.tsx). What is booked is a meeting
// like any other and is moved and cancelled there.
import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, Plus, WarningCircle } from "@phosphor-icons/react";
import type { OwnAppointments, OwnType } from "@/lib/appointments/manage";
import { APPOINTMENT_LIMITS } from "@/lib/appointments/shared";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { CalendarChanged } from "../../appointments/calendar-question";
import { AppointmentCalendarSettings } from "../../appointments/calendar-settings";
import { durationLabel, placeLabel } from "../../appointments/labels";
import { OneTimeLinks } from "../../appointments/one-time-links";
import { BookingNumbers, PastBookings } from "../../appointments/past-bookings";
import { TypeEditor } from "../../appointments/type-editor";
import { copyToClipboard } from "../../clipboard-fallback";
import { HiddenFeatureHint } from "../../hidden-feature-hint";
import { useT } from "../../i18n";
import { browserZone, formatWhen, meetingHash } from "../../scheduling/meeting-format";
import { EmptyState, SaveState, SettingGroup, SettingRow, StatusBadge, SwitchRow, useSaveState } from "../../settings-ui";
import { showToast } from "../../toast";
import { api } from "../../ui";
import { useUserSettings } from "../user-context";
import "@/app/appointments.css";
import "@/app/option-colors.css";

export default function AppointmentsSection() {
  const shown = moduleShownIn(useHiddenModules(), "appointments");
  return shown ? <OwnPage /> : <HiddenFeatureHint module="appointments" />;
}

function OwnPage() {
  const t = useT();
  const { boot, onError } = useUserSettings();
  const workspaceId = boot.workspace.id;
  const [data, setData] = useState<OwnAppointments | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await api<OwnAppointments>(`/api/scheduling/appointments?workspace=${encodeURIComponent(workspaceId)}`));
    } catch (e) {
      onError((e as Error).message);
    }
  }, [workspaceId, onError]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data) return <p className="setting-note">{t("Lädt …", "Loading …")}</p>;
  const add = async () => {
    setBusy(true);
    try {
      const type = await api<OwnType>("/api/command", { action: "appointments.create", workspaceId, name: t("Neuer Termin", "New appointment"), timeZone: browserZone() });
      await load();
      setEditing(type.id);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const open = data.types.find((x) => x.id === editing) ?? null;
  return (
    <>
      {!data.mail && (
        <p className="setting-note booking-warning" role="note">
          <WarningCircle size={16} aria-hidden /> {t("Diese Instanz kann noch keine E-Mails verschicken. Ohne sie lassen sich keine Termine bestätigen, deshalb bleibt deine Seite aus. Eine Verwaltung richtet den Mailversand ein.", "This instance can't send e-mail yet. Without it no appointment can be confirmed, so your page stays off. An administrator sets up sending e-mail.")}
        </p>
      )}
      <PageSettings data={data} workspaceId={workspaceId} onSaved={load} />
      <SettingGroup
        id="appointment-types"
        title={t("Terminarten", "Appointment types")}
        description={t("Was andere bei dir buchen können. Jede Art hat ihre Dauer, ihre Zeiten und ihren Ort.", "What others can book with you. Each type has its length, its times and its place.")}
        actions={
          data.types.length > 0 && data.types.length < APPOINTMENT_LIMITS.types ? (
            <button type="button" className="button" disabled={busy} onClick={() => void add()}>
              <Plus size={16} aria-hidden /> {t("Terminart hinzufügen", "Add type")}
            </button>
          ) : undefined
        }
      >
        {data.types.length ? (
          <ul className="booking-own-types">
            {data.types.map((type) => (
              <li key={type.id}>
                <button type="button" className={`booking-own-type opt-${type.config.color}`} onClick={() => setEditing(type.id)}>
                  <span>
                    <strong>{type.name}</strong>
                    <small>
                      {durationLabel(type.config.duration, t)} · {placeLabel(type.config.place.kind, t)}
                    </small>
                    {type.config.place.kind === "call" && !data.calls && <small className="booking-warning">{t("Fehlt auf deiner Seite: Anrufe und Gastlinks sind in diesem Arbeitsbereich aus.", "Missing on your page: calls and guest links are off in this workspace.")}</small>}
                  </span>
                  <StatusBadge tone={type.enabled ? "ok" : "off"}>{type.enabled === "link" ? t("Nur mit Einmal-Link", "One-time link only") : type.enabled ? t("Buchbar", "Bookable") : t("Aus", "Off")}</StatusBadge>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={<CalendarPlus size={24} />}
            title={t("Noch keine Terminart", "No appointment type yet")}
            action={
              <button type="button" className="button primary" disabled={busy} onClick={() => void add()}>
                <Plus size={16} aria-hidden /> {t("Terminart hinzufügen", "Add type")}
              </button>
            }
          >
            {t("Zum Beispiel ein Kennenlernen von 30 Minuten, werktags zwischen 9 und 17 Uhr.", "For example an introduction of 30 minutes, on weekdays between 9 and 5.")}
          </EmptyState>
        )}
      </SettingGroup>
      <OneTimeLinks data={data} onChanged={load} />
      <AppointmentCalendarSettings value={data.calendars} onChanged={load} />
      {data.upcoming.length > 0 && (
        <SettingGroup id="appointment-bookings" title={t("Kommende Buchungen", "Upcoming bookings")} description={t("Verschieben und absagen kannst du sie im Meeting.", "You move and cancel them in the meeting.")}>
          <ul className="booking-upcoming">
            {data.upcoming.map((b) => (
              <li key={b.id}>
                <span>
                  <strong>{b.meetingId ? <a href={meetingHash(b.meetingId)}>{b.name}</a> : b.name}</strong>
                  <small>
                    {b.type} · {formatWhen(b.start, Math.round((b.end - b.start) / 60_000), browserZone(), LOCALE_TAG)}
                  </small>
                </span>
                {b.state === "held" && <StatusBadge tone="warn">{t("Noch nicht bestätigt", "Not confirmed yet")}</StatusBadge>}
                {b.question && <CalendarChanged bookingId={b.id} question={b.question} zone={browserZone()} onAnswered={load} />}
              </li>
            ))}
          </ul>
        </SettingGroup>
      )}
      <PastBookings data={data} onChanged={load} />
      <BookingNumbers numbers={data.numbers} />
      {open && <TypeEditor key={open.id} type={open} data={data} onClose={() => setEditing(null)} onSaved={load} />}
    </>
  );
}

function PageSettings({ data, workspaceId, onSaved }: { data: OwnAppointments; workspaceId: string; onSaved: () => Promise<void> }) {
  const t = useT();
  const [draft, setDraft] = useState<{ slug: string; title: string; intro: string } | null>(null);
  const [status, run] = useSaveState();
  const value = draft ?? data.page;
  const url = `${data.base}${data.page.slug}`;
  const save = (patch: Record<string, unknown>) =>
    run(async () => {
      await api("/api/command", { action: "appointments.page", workspaceId, ...patch });
      await onSaved();
      return true;
    });
  return (
    <SettingGroup id="appointment-page" title={t("Deine Buchungsseite", "Your booking page")} description={t("Andere sehen dort nur freie Zeiten, nie deine Termine.", "Others only see free times there, never your appointments.")} actions={<SaveState status={status} />}>
      <SwitchRow
        label={t("Buchungsseite einschalten", "Switch the booking page on")}
        description={t("Wer die Adresse kennt, kann ohne Konto einen Termin bei dir buchen.", "Whoever knows the address can book an appointment with you, without an account.")}
        checked={data.page.enabled}
        disabled={status.state === "saving" || (!data.mail && !data.page.enabled)}
        onChange={(enabled) => void save({ enabled })}
      />
      {data.page.enabled && (
        <SettingRow label={t("Adresse", "Address")} description={<a href={url} target="_blank" rel="noreferrer">{url}</a>}>
          <button
            type="button"
            className="button"
            onClick={() => void copyToClipboard(url).then((ok) => ok && showToast({ text: t("Adresse kopiert.", "Address copied.") }))}
          >
            {t("Kopieren", "Copy")}
          </button>
        </SettingRow>
      )}
      <form
        className="booking-page-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft) void save(draft).then((ok) => ok && setDraft(null));
        }}
      >
        <SettingRow id="appointment-slug" label={t("Ende der Adresse", "End of the address")} description={t("Kleinbuchstaben, Ziffern und Bindestriche. Links mit der alten Adresse gelten danach nicht mehr.", "Small letters, digits and hyphens. Links with the old address stop working.")}>
          <input id="appointment-slug" required minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" autoComplete="off" spellCheck={false} value={value.slug} onChange={(e) => setDraft({ ...pick(value), slug: e.target.value })} />
        </SettingRow>
        <SettingRow id="appointment-title" label={t("Name auf der Seite", "Name on the page")} description={t("Leer: dein Name.", "Empty: your name.")}>
          <input id="appointment-title" maxLength={120} autoComplete="off" value={value.title} onChange={(e) => setDraft({ ...pick(value), title: e.target.value })} />
        </SettingRow>
        <SettingRow id="appointment-intro" label={t("Begrüßung", "Welcome text")} wide>
          <textarea id="appointment-intro" rows={2} maxLength={APPOINTMENT_LIMITS.intro} value={value.intro} onChange={(e) => setDraft({ ...pick(value), intro: e.target.value })} />
        </SettingRow>
        {draft && (
          <div className="booking-actions">
            <button type="submit" className="button primary" disabled={status.state === "saving"}>
              {t("Speichern", "Save")}
            </button>
            <button type="button" className="button" onClick={() => setDraft(null)}>
              {t("Verwerfen", "Discard")}
            </button>
          </div>
        )}
      </form>
    </SettingGroup>
  );
}
const pick = ({ slug, title, intro }: { slug: string; title: string; intro: string }) => ({ slug, title, intro });
