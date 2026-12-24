"use client";
// The team booking pages (#1656) in a member's own settings: being asked to
// join, leaving again, and the way to the pages one manages. Nobody can be
// booked through a team before saying yes here.
import { useId, useState } from "react";
import { Plus } from "@phosphor-icons/react";
import type { OwnAppointments } from "@/modules/appointments/manage";
import type { TeamEntry } from "@/modules/appointments/team";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";

export function TeamList({ data, workspaceId, onOpen, onChanged }: { data: OwnAppointments; workspaceId: string; onOpen: (id: string) => void; onChanged: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [title, setTitle] = useState("");
  const [status, run] = useSaveState();
  if (!data.teams.length && !data.owner) return null;
  const saving = status.state === "saving";
  const answer = async (team: TeamEntry, agree: boolean) => {
    if (team.agreed && !(await confirmDanger(t(`„${team.title}“ verlassen? Über diese Seite landet dann nichts Neues mehr bei dir. Was schon gebucht ist, bleibt bei dir, bis es jemand übernimmt.`, `Leave “${team.title}”? Nothing new will reach you through this page then. What is already booked stays with you until somebody takes it over.`), t("Verlassen", "Leave")))) return;
    await run(async () => {
      await api("/api/command", { action: "appointments.teamAnswer", teamId: team.id, agree });
      await onChanged();
    });
  };
  const create = () =>
    run(async () => {
      const made = await api<{ id: string }>("/api/command", { action: "appointments.team", workspaceId, title: title.trim() });
      setTitle("");
      await onChanged();
      onOpen(made.id);
    });
  return (
    <SettingGroup id="appointment-teams" title={t("Team-Buchungsseiten", "Team booking pages")} description={t("Termine bei mehreren Mitgliedern: reihum bei einem, das frei ist, oder gemeinsam mit allen.", "Appointments with several members: in turn with one who is free, or with all of them together.")} actions={<SaveState status={status} />}>
      {data.teams.length > 0 && (
        <ul className="booking-upcoming">
          {data.teams.map((team) => (
            <li key={team.id}>
              <span>
                <strong>{team.title}</strong>
                {team.agreed && <small>{t("Du bist dabei", "You are in")}</small>}
              </span>
              <span className="booking-actions">
                {!team.enabled && <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>}
                {team.agreed && (
                  <button type="button" className="button compact" disabled={saving} aria-label={t(`Verlassen: ${team.title}`, `Leave: ${team.title}`)} onClick={() => void answer(team, false)}>
                    {t("Verlassen", "Leave")}
                  </button>
                )}
                {team.manages && (
                  <button type="button" className="button compact" aria-label={t(`Verwalten: ${team.title}`, `Manage: ${team.title}`)} onClick={() => onOpen(team.id)}>
                    {t("Verwalten", "Manage")}
                  </button>
                )}
              </span>
              {team.asked && (
                <div className="booking-question" role="note">
                  <p>
                    {t("Bist du dabei? Wer über diese Seite bucht, bekommt dann auch Termine bei dir, wenn du frei bist. Dein Name steht in der Bestätigung. Wann und womit du beschäftigt bist, erfährt im Team niemand.", "Are you in? Whoever books through this page then also gets appointments with you when you are free. Your name is in the confirmation. Nobody in the team learns when you are busy or why.")}
                    {team.people && ` ${t("Dein Name und dein Bild stehen außerdem auf der öffentlichen Seite.", "Your name and picture are also on the public page.")}`}
                  </p>
                  <div className="booking-actions">
                    <button type="button" className="button primary" disabled={saving} onClick={() => void answer(team, true)}>
                      {t("Ich bin dabei", "I'm in")}
                    </button>
                    <button type="button" className="button" disabled={saving} onClick={() => void answer(team, false)}>
                      {t("Ablehnen", "Decline")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.owner && (
        <form
          className="booking-link-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void create();
          }}
        >
          <div className="booking-field">
            <label htmlFor={`${id}-title`}>{t("Name des Teams", "The team's name")}</label>
            <input id={`${id}-title`} required maxLength={120} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <button type="submit" className="button" disabled={saving}>
            <Plus size={16} aria-hidden /> {t("Teamseite anlegen", "Create team page")}
          </button>
        </form>
      )}
    </SettingGroup>
  );
}
