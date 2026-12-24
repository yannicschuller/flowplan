"use client";
// A booking page's own settings and the list of its appointment types, for
// a member's page (#1655) and a team's (#1656) alike. `team`: the team
// page's id – then it always has a name, and may show its members.
import { useState } from "react";
import { CalendarPlus, Plus } from "@phosphor-icons/react";
import type { OwnType } from "@/modules/appointments/manage";
import { APPOINTMENT_LIMITS } from "@/modules/appointments/shared";
import type { TeamType } from "@/modules/appointments/team";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { browserZone } from "@/modules/ui/ui/meeting-format";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { api } from "@/modules/ui/ui/ui";
import { durationLabel, placeLabel } from "./labels";
import { ACTIONS, ROW_NOTE, ROW_TEXT, ROW_WARNING, ROWS, SETTING_BLOCK } from "./styles";
import { TypeSwatch } from "./type-swatch";

type PageText = { slug: string; title: string; intro: string };
type PageData = { base: string; mail: boolean; page: { slug: string; title: string; intro: string; enabled: boolean; people?: boolean } };
export function PageSettings({ data, workspaceId, team, onSaved }: { data: PageData; workspaceId: string; team?: string; onSaved: () => Promise<void> }) {
  const t = useT();
  const [draft, setDraft] = useState<PageText | null>(null);
  const [status, run] = useSaveState();
  const value = draft ?? data.page;
  const url = `${data.base}${data.page.slug}`;
  const save = (patch: Partial<PageText> & { enabled?: boolean; people?: boolean }) =>
    run(async () => {
      await api("/api/command", { ...(team ? { action: "appointments.team", teamId: team } : { action: "appointments.page", workspaceId }), ...patch });
      await onSaved();
      return true;
    });
  return (
    <SettingGroup
      id="appointment-page"
      title={team ? t("Buchungsseite des Teams", "The team's booking page") : t("Deine Buchungsseite", "Your booking page")}
      description={team ? t("Andere sehen dort nur freie Zeiten, nie, wer gerade keine hat.", "Others only see free times there, never who has none.") : t("Andere sehen dort nur freie Zeiten, nie deine Termine.", "Others only see free times there, never your appointments.")}
      actions={<SaveState status={status} />}
    >
      <SwitchRow
        label={t("Buchungsseite einschalten", "Switch the booking page on")}
        description={team ? t("Wer die Adresse kennt, kann ohne Konto einen Termin beim Team buchen.", "Whoever knows the address can book an appointment with the team, without an account.") : t("Wer die Adresse kennt, kann ohne Konto einen Termin bei dir buchen.", "Whoever knows the address can book an appointment with you, without an account.")}
        checked={data.page.enabled}
        disabled={status.state === "saving" || (!data.mail && !data.page.enabled)}
        onChange={(enabled) => save({ enabled })}
      />
      {team && (
        <SwitchRow
          label={t("Mitglieder zeigen", "Show members")}
          description={t("Namen und Bilder stehen auf der Seite. Aus: Wer bucht, erfährt erst mit dem festen Termin, mit wem er ist.", "Names and pictures are on the page. Off: whoever books only learns with the firm appointment whom it is with.")}
          checked={!!data.page.people}
          disabled={status.state === "saving"}
          onChange={(people) => save({ people })}
        />
      )}
      {data.page.enabled && (
        <SettingRow label={t("Adresse", "Address")} description={<a href={url} target="_blank" rel="noreferrer">{url}</a>}>
          <button
            type="button"
            className="button"
            onClick={async () => {
              if (await copyToClipboard(url)) showToast({ text: t("Adresse kopiert.", "Address copied.") });
            }}
          >
            {t("Kopieren", "Copy")}
          </button>
        </SettingRow>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (draft && (await save(draft))) setDraft(null);
        }}
      >
        <SettingRow id="appointment-slug" label={t("Ende der Adresse", "End of the address")} description={t("Kleinbuchstaben, Ziffern und Bindestriche. Links mit der alten Adresse gelten danach nicht mehr.", "Small letters, digits and hyphens. Links with the old address stop working.")}>
          <input id="appointment-slug" required minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" autoComplete="off" spellCheck={false} value={value.slug} onChange={(e) => setDraft({ ...pick(value), slug: e.target.value })} />
        </SettingRow>
        <SettingRow id="appointment-title" label={t("Name auf der Seite", "Name on the page")} description={team ? undefined : t("Leer: dein Name.", "Empty: your name.")}>
          <input id="appointment-title" required={!!team} maxLength={120} autoComplete="off" value={value.title} onChange={(e) => setDraft({ ...pick(value), title: e.target.value })} />
        </SettingRow>
        <SettingRow id="appointment-intro" label={t("Begrüßung", "Welcome text")} wide>
          <textarea id="appointment-intro" rows={2} maxLength={APPOINTMENT_LIMITS.intro} value={value.intro} onChange={(e) => setDraft({ ...pick(value), intro: e.target.value })} />
        </SettingRow>
        {draft && (
          <div className={`${SETTING_BLOCK} ${ACTIONS}`}>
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
const pick = ({ slug, title, intro }: PageText) => ({ slug, title, intro });

// The types, and a new one: made at once, then opened.
export function TypeList({ types, calls, workspaceId, team, onEdit, onChanged, onError }: { types: (OwnType | TeamType)[]; calls: boolean; workspaceId: string; team?: string; onEdit: (id: string) => void; onChanged: () => Promise<void>; onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const type = await api<OwnType>("/api/command", { action: "appointments.create", workspaceId, teamId: team, name: t("Neuer Termin", "New appointment"), timeZone: browserZone() });
      await onChanged();
      onEdit(type.id);
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingGroup
      id="appointment-types"
      title={t("Terminarten", "Appointment types")}
      description={team ? t("Was andere beim Team buchen können: reihum bei einem Mitglied oder mit mehreren gemeinsam.", "What others can book with the team: with one member in turn or with several together.") : t("Was andere bei dir buchen können. Jede Art hat ihre Dauer, ihre Zeiten und ihren Ort.", "What others can book with you. Each type has its length, its times and its place.")}
      actions={
        types.length > 0 && types.length < APPOINTMENT_LIMITS.types ? (
          <button type="button" className="button" disabled={busy} onClick={add}>
            <Plus size={16} aria-hidden /> {t("Terminart hinzufügen", "Add type")}
          </button>
        ) : undefined
      }
    >
      {types.length ? (
        <ul className={ROWS}>
          {types.map((type) => (
            <li key={type.id} className="border-t border-border first:border-t-0">
              <button type="button" className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-wrap items-center justify-start gap-3 px-2 py-3 text-start font-normal hover-hover:hover:bg-hover" onClick={() => onEdit(type.id)}>
                <TypeSwatch color={type.config.color} />
                <span className={ROW_TEXT}>
                  <strong className="font-medium">{type.name}</strong>
                  <small className={ROW_NOTE}>
                    {durationLabel(type.config.duration, t)} · {placeLabel(type.config.place.kind, t)}
                    {"hosts" in type && ` · ${type.together ? t("Gemeinsam", "Together||appointment") : t("Reihum", "In turn")} · ${type.hosts.length === 1 ? t("1 Mitglied", "1 member") : t(`${type.hosts.length} Mitglieder`, `${type.hosts.length} members`)}`}
                  </small>
                  {type.config.place.kind === "call" && !calls && <small className={ROW_WARNING}>{t("Fehlt auf deiner Seite: Anrufe und Gastlinks sind in diesem Arbeitsbereich aus.", "Missing on your page: calls and guest links are off in this workspace.")}</small>}
                  {"hosts" in type && !type.open && <small className={ROW_WARNING}>{notOpen(type, t)}</small>}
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
            <button type="button" className="button primary" disabled={busy} onClick={add}>
              <Plus size={16} aria-hidden /> {t("Terminart hinzufügen", "Add type")}
            </button>
          }
        >
          {t("Zum Beispiel ein Kennenlernen von 30 Minuten, werktags zwischen 9 und 17 Uhr.", "For example an introduction of 30 minutes, on weekdays between 9 and 5.")}
        </EmptyState>
      )}
    </SettingGroup>
  );
}
// Why a team's type is not offered yet.
const notOpen = (type: TeamType, t: ReturnType<typeof useT>) =>
  !type.hosts.length
    ? t("Noch nicht buchbar: Es ist kein Mitglied ausgewählt.", "Not bookable yet: no member is chosen.")
    : type.together
      ? t("Noch nicht buchbar: Alle ausgewählten Mitglieder müssen erst zustimmen.", "Not bookable yet: all chosen members have to agree first.")
      : t("Noch nicht buchbar: Mindestens ein ausgewähltes Mitglied muss erst zustimmen.", "Not bookable yet: at least one chosen member has to agree first.");
