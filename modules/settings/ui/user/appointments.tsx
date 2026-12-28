"use client";
// Settings → Terminbuchung (#1655, modules/appointments/): one's own booking
// page in this workspace – its address, whether it is on – and the
// appointment types offered there. A type opens in its own dialog
// (modules/appointments/ui/type-editor.tsx), a team's page (#1656) in place
// of one's own (modules/appointments/ui/team-page.tsx). What is booked is a meeting
// like any other and is moved and cancelled there.
import { useCallback, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import type { OwnAppointments } from "@/modules/appointments/manage";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { CalendarChanged } from "@/modules/appointments/ui/calendar-question";
import { AppointmentCalendarSettings } from "@/modules/appointments/ui/calendar-settings";
import { EmbedSettings } from "@/modules/appointments/ui/embed-settings";
import { OneTimeLinks } from "@/modules/appointments/ui/one-time-links";
import { PageSettings, TypeList } from "@/modules/appointments/ui/page-settings";
import { BookingNumbers, PastBookings } from "@/modules/appointments/ui/past-bookings";
import { ROW, ROW_NOTE, ROW_TEXT, ROWS } from "@/modules/appointments/ui/styles";
import { TeamList } from "@/modules/appointments/ui/team-list";
import { TeamPage } from "@/modules/appointments/ui/team-page";
import { TypeEditor } from "@/modules/appointments/ui/type-editor";
import { HiddenFeatureHint } from "@/modules/feature-modules/ui/hidden-feature-hint";
import { useT } from "@/modules/i18n/ui/i18n";
import { browserZone, formatWhen } from "@/modules/ui/ui/meeting-format";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { settingsError, useUserSettings } from "../user-context";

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
  const fetchPage = useCallback((signal?: AbortSignal) => api<OwnAppointments>(`/api/scheduling/appointments?workspace=${encodeURIComponent(workspaceId)}`, undefined, {}, signal), [workspaceId]);
  const failed = (e: Parameters<typeof settingsError>[0]) => onError(settingsError(e));
  useAbortableTask(fetchPage, { onSuccess: setData, onError: failed });
  const load = async () => {
    try {
      setData(await fetchPage());
    } catch (e) {
      failed(e);
    }
  };
  if (!data) return <p className="setting-note">{t("Lädt …", "Loading …")}</p>;
  if (team) return <TeamPage key={team} id={team} me={boot.user.id} workspaceId={workspaceId} onBack={() => { setTeam(null); load().catch(failed); }} onError={onError} />;
  // A question to this person comes first.
  const teams = <TeamList data={data} workspaceId={workspaceId} onOpen={setTeam} onChanged={load} />;
  const asked = data.teams.some((x) => x.asked);
  const open = data.types.find((x) => x.id === editing?.id) ?? null;
  return (
    <>
      {!data.mail && (
        <p className="setting-note flex items-start gap-2 text-warn" role="note">
          <WarningCircle size={16} className="mt-1 flex-none" aria-hidden /> {t("Diese Instanz kann noch keine E-Mails verschicken. Ohne sie lassen sich keine Termine bestätigen, deshalb bleibt deine Seite aus. Eine Verwaltung richtet den Mailversand ein.", "This instance can't send e-mail yet. Without it no appointment can be confirmed, so your page stays off. An administrator sets up sending e-mail.")}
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
          <ul className={ROWS}>
            {data.upcoming.map((b) => (
              <li key={b.id} className={ROW}>
                <span className={ROW_TEXT}>
                  <strong className="font-medium">{b.meetingId ? <a href={meetingHash(b.meetingId)}>{b.name}</a> : b.name}</strong>
                  <small className={ROW_NOTE}>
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
