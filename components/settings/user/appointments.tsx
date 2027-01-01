"use client";
// Settings → Terminbuchung (#1655, lib/appointments/): one's own booking
// page in this workspace – its address, whether it is on – and the
// appointment types offered there. A type opens in its own dialog
// (components/appointments/type-editor.tsx), a team's page (#1656) in place
// of one's own (components/appointments/team-page.tsx). What is booked is a meeting
// like any other and is moved and cancelled there.
import { useCallback, useEffect, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import type { OwnAppointments } from "@/lib/appointments/manage";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { CalendarChanged } from "../../appointments/calendar-question";
import { AppointmentCalendarSettings } from "../../appointments/calendar-settings";
import { EmbedSettings } from "../../appointments/embed-settings";
import { OneTimeLinks } from "../../appointments/one-time-links";
import { PageSettings, TypeList } from "../../appointments/page-settings";
import { BookingNumbers, PastBookings } from "../../appointments/past-bookings";
import { TeamList } from "../../appointments/team-list";
import { TeamPage } from "../../appointments/team-page";
import { TypeEditor } from "../../appointments/type-editor";
import { HiddenFeatureHint } from "../../hidden-feature-hint";
import { useT } from "../../i18n";
import { browserZone, formatWhen, meetingHash } from "../../scheduling/meeting-format";
import { SettingGroup, StatusBadge } from "../../settings-ui";
import { api } from "../../ui";
import { useUserSettings } from "../user-context";
import "@/app/appointments.css";
import "@/app/option-colors.css";

export default function AppointmentsSection() {
  const shown = moduleShownIn(useHiddenModules(), "appointments");
  const { boot } = useUserSettings();
  return shown ? <OwnPage /> : <HiddenFeatureHint module="appointments" owner={boot.workspace.role === "owner"} />;
}

function OwnPage() {
  const t = useT();
  const { boot, onError } = useUserSettings();
  const workspaceId = boot.workspace.id;
  const [data, setData] = useState<OwnAppointments | null>(null);
  const [editing, setEditing] = useState<{ id: string; fresh?: boolean } | null>(null);
  const [team, setTeam] = useState<string | null>(null);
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
  if (!data) return <p className="setting-note">{t("Wird geladen …", "Loading …")}</p>;
  if (team) return <TeamPage key={team} id={team} me={boot.user.id} workspaceId={workspaceId} onBack={() => { setTeam(null); void load(); }} onError={onError} />;
  // A question to this person comes first.
  const teams = <TeamList data={data} workspaceId={workspaceId} onOpen={setTeam} onChanged={load} />;
  const asked = data.teams.some((x) => x.asked);
  const open = data.types.find((x) => x.id === editing?.id) ?? null;
  return (
    <>
      {!data.mail && (
        <p className="setting-note booking-warning" role="note">
          <WarningCircle size={16} aria-hidden />
          <span>{t("Diese Instanz kann noch keine E-Mails verschicken. Ohne sie lassen sich keine Termine bestätigen, deshalb bleibt deine Seite aus. Eine Verwaltung richtet den Mailversand ein.", "This instance can't send e-mail yet. Without it no appointment can be confirmed, so your page stays off. An administrator sets up sending e-mail.")}</span>
        </p>
      )}
      {asked && teams}
      <PageSettings data={data} workspaceId={workspaceId} onSaved={load} />
      <TypeList types={data.types} calls={data.calls} workspaceId={workspaceId} onEdit={(id, fresh) => setEditing({ id, fresh })} onChanged={load} onError={onError} />
      <OneTimeLinks data={data} onChanged={load} />
      <EmbedSettings data={data} workspaceId={workspaceId} onSaved={load} />
      {!asked && teams}
      <AppointmentCalendarSettings value={data.calendars} onChanged={load} />
      {data.upcoming.length > 0 && (
        <SettingGroup id="appointment-bookings" title={t("Kommende Buchungen", "Upcoming bookings")} description={t("Verschieben und absagen kannst du sie im Meeting.", "You move and cancel them in the meeting.")}>
          <ul className="booking-upcoming">
            {data.upcoming.map((b) => (
              <li key={b.id}>
                <span>
                  <strong>{b.meetingId ? <a href={meetingHash(b.meetingId)}>{b.name}</a> : b.name}</strong>
                  <small>
                    {b.type}
                    {b.team && ` (${b.team.name})`} · {formatWhen(b.start, Math.round((b.end - b.start) / 60_000), browserZone(), LOCALE_TAG)}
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
      {open && <TypeEditor key={open.id} type={open} fresh={editing?.fresh} data={data} onClose={() => setEditing(null)} onSaved={load} />}
    </>
  );
}
