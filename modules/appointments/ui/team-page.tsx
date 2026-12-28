"use client";
// One team booking page (#1656, modules/appointments/team.ts) for who manages
// it: the same settings as a member's own page, who can be booked, and the
// team's bookings to hand over. Never when somebody is busy.
import { useCallback, useId, useState } from "react";
import { CaretLeft, Trash } from "@phosphor-icons/react";
import type { TeamAppointments, TeamMember } from "@/modules/appointments/team";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { browserZone, formatWhen } from "@/modules/ui/ui/meeting-format";
import { Select } from "@/modules/ui/ui/select";
import { DangerZone, SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { EmbedSettings } from "./embed-settings";
import { HostChange } from "./host-change";
import { OneTimeLinks } from "./one-time-links";
import { PageSettings, TypeList } from "./page-settings";
import { BookingNumbers } from "./past-bookings";
import { FIELD, FIELD_INPUT, FIELD_LABEL, FIELD_LINE, ROW, ROW_ACTIONS, ROW_BUTTON, ROW_NOTE, ROW_TEXT, ROWS, SETTING_BLOCK } from "./styles";
import { TypeEditor } from "./type-editor";

export function TeamPage({ id, me, workspaceId, onBack, onError }: { id: string; me: string; workspaceId: string; onBack: () => void; onError: (message: string) => void }) {
  const t = useT();
  const [data, setData] = useState<TeamAppointments | null>(null);
  const [editing, setEditing] = useState<{ id: string; fresh?: boolean } | null>(null);
  const [status, run] = useSaveState();
  const fetchTeam = useCallback((signal?: AbortSignal) => api<TeamAppointments>(`/api/scheduling/appointments?team=${encodeURIComponent(id)}`, undefined, {}, signal), [id]);
  useAbortableTask(fetchTeam, { onSuccess: setData, onError: (e) => onError(e.message) });
  const load = async () => {
    try {
      setData(await fetchTeam());
    } catch (e) {
      onError(errorText(e));
    }
  };
  const back = (
    <button type="button" className="text-button gap-1 self-start justify-self-start hover-none:min-h-11 hover-hover:hover:text-foreground" onClick={onBack}>
      <CaretLeft size={16} aria-hidden /> {t("Zu deiner Buchungsseite", "To your booking page")}
    </button>
  );
  if (!data)
    return (
      <>
        {back}
        <p className="setting-note">{t("Lädt …", "Loading …")}</p>
      </>
    );
  const open = data.types.find((x) => x.id === editing?.id) ?? null;
  const remove = async () => {
    if (!(await confirmDanger(t(`Teamseite „${data.page.title}“ löschen? Ihre Terminarten und Links gehen mit. Was schon gebucht ist, bleibt bei den Mitgliedern.`, `Delete the team page “${data.page.title}”? Its types and links go with it. What is already booked stays with the members.`), t("Löschen", "Delete")))) return;
    const gone = await run(async () => {
      await api("/api/command", { action: "appointments.teamDelete", teamId: id });
      return true;
    });
    if (gone) onBack();
  };
  return (
    <>
      {back}
      <PageSettings data={data} workspaceId={workspaceId} team={id} onSaved={load} />
      <TeamMembers data={data} me={me} onChanged={load} />
      <TypeList types={data.types} calls={data.calls} workspaceId={workspaceId} team={id} onEdit={(id, fresh) => setEditing({ id, fresh })} onChanged={load} onError={onError} />
      <OneTimeLinks data={data} team onChanged={load} />
      <EmbedSettings data={data} workspaceId={workspaceId} team={id} onSaved={load} />
      {data.upcoming.length > 0 && (
        <SettingGroup id="appointment-bookings" title={t("Kommende Buchungen", "Upcoming bookings")} description={t("Wer übernimmt, muss frei sein. Wer gebucht hat, bekommt eine geänderte Einladung, keine zweite.", "Whoever takes over has to be free. The person who booked gets a changed invitation, not a second one.")}>
          <ul className={ROWS}>
            {data.upcoming.map((b) => (
              <li key={b.id} className={ROW}>
                <span className={ROW_TEXT}>
                  <strong className="font-medium">{b.name}</strong>
                  <small className={ROW_NOTE}>
                    {b.type} · {formatWhen(b.start, Math.round((b.end - b.start) / 60_000), browserZone(), LOCALE_TAG)}
                  </small>
                  <small className={ROW_NOTE}>{t(`Bei: ${b.hosts.map((h) => h.name).join(", ")}`, `With: ${b.hosts.map((h) => h.name).join(", ")}`)}</small>
                </span>
                {b.state === "held" && <StatusBadge tone="warn">{t("Noch nicht bestätigt", "Not confirmed yet")}</StatusBadge>}
                <HostChange bookingId={b.id} name={b.name} hosts={b.hosts} others={b.others} me={me} onChanged={load} />
              </li>
            ))}
          </ul>
        </SettingGroup>
      )}
      <BookingNumbers numbers={data.numbers} team />
      {data.owner && (
        <DangerZone>
          <SettingRow label={t("Teamseite löschen", "Delete team page")} description={status.state === "error" ? <SaveState status={status} /> : t("Was schon gebucht ist, bleibt bei den Mitgliedern.", "What is already booked stays with the members.")}>
            <button type="button" className="button danger" onClick={remove}>
              <Trash size={16} aria-hidden /> {t("Löschen", "Delete")}
            </button>
          </SettingRow>
        </DangerZone>
      )}
      {open && <TypeEditor key={open.id} type={open} fresh={editing?.fresh} data={data} members={data.members} onClose={() => setEditing(null)} onSaved={load} />}
    </>
  );
}

function TeamMembers({ data, me, onChanged }: { data: TeamAppointments; me: string; onChanged: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [chosen, setChosen] = useState("");
  const [status, run] = useSaveState();
  const saving = status.state === "saving";
  const set = (userId: string, patch: { hosts?: boolean; manages?: boolean }) =>
    run(async () => {
      await api("/api/command", { action: "appointments.teamMember", teamId: data.id, userId, ...patch });
      await onChanged();
    });
  const off = async (m: TeamMember) => {
    if (await confirmDanger(t(`${m.name} von der Seite nehmen? Neue Buchungen gehen dann an die anderen. Was schon gebucht ist, bleibt, bis du es übergibst.`, `Take ${m.name} off the page? New bookings then go to the others. What is already booked stays until you hand it over.`), t("Entfernen", "Remove"))) await set(m.id, { hosts: false });
  };
  const others = [...data.candidates, ...data.members.filter((m) => !m.hosts)];
  const pick = others.find((p) => p.id === chosen) ?? others[0];
  return (
    <SettingGroup id="appointment-members" title={t("Mitglieder", "Members")} description={t("Wer gebucht werden kann. Jedes Mitglied stimmt selbst zu, vorher landet nichts bei ihm.", "Who can be booked. Each member agrees themselves; nothing reaches them before.")} actions={<SaveState status={status} />}>
      {data.members.length > 0 && (
        <ul className={ROWS}>
          {data.members.map((m) => (
            <li key={m.id} className={ROW}>
              <span className={ROW_TEXT}>
                <strong className="font-medium">{m.name}</strong>
                {m.manages && <small className={ROW_NOTE}>{t("Verwaltet die Seite", "Manages the page")}</small>}
              </span>
              <span className={ROW_ACTIONS}>
                {data.owner && (
                  <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={saving} aria-label={m.manages ? t(`Verwalten entziehen: ${m.name}`, `Withdraw managing: ${m.name}`) : t(`Verwalten lassen: ${m.name}`, `Let manage: ${m.name}`)} onClick={() => set(m.id, { manages: !m.manages })}>
                    {m.manages ? t("Verwalten entziehen", "Withdraw managing") : t("Verwalten lassen", "Let manage")}
                  </Button>
                )}
                {m.hosts && (
                  <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={saving} aria-label={t(`Entfernen: ${m.name}`, `Remove: ${m.name}`)} onClick={() => off(m)}>
                    {t("Entfernen", "Remove")}
                  </Button>
                )}
              </span>
              {m.hosts && <StatusBadge tone={m.agreed ? "ok" : "warn"}>{m.agreed ? t("Dabei", "In||team") : t("Gefragt", "Asked")}</StatusBadge>}
            </li>
          ))}
        </ul>
      )}
      {pick && (
        <form
          className={`${SETTING_BLOCK} ${FIELD_LINE}`}
          onSubmit={async (e) => {
            e.preventDefault();
            await set(pick.id, { hosts: true });
          }}
        >
          <div className={FIELD}>
            <label className={FIELD_LABEL} htmlFor={`${id}-member`}>{t("Mitglied des Arbeitsbereichs", "Member of the workspace")}</label>
            <Select id={`${id}-member`} className={FIELD_INPUT} value={pick.id} onChange={(e) => setChosen(e.target.value)}>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <button type="submit" className="button h-11 justify-self-start" disabled={saving}>
            {pick.id === me ? t("Mitmachen", "Join in") : t("Fragen", "Ask||person")}
          </button>
        </form>
      )}
    </SettingGroup>
  );
}
