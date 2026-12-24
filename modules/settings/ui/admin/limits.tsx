"use client";
// Administration → Grenzen & Aufbewahrung: the defaults for storage, own
// workspaces and uploads, the limits per group, their export / import as
// one file (limits-file.tsx), and how long page versions are kept. Single
// workspaces and people can differ (Arbeitsbereiche, Benutzer).
import { useRef } from "react";
import { Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { ResponsiveTable, SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { AdminTableFrame } from "./admin-table-frame";
import { useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus, InstanceNumber, InstanceText, NumberInput } from "./parts";
import { WorkflowLimits } from "./workflow-limits";
import { GroupPicker, groupLabel } from "./group-picker";
import { LimitsFile } from "./limits-file";
import { DirectoryMembersButton } from "./directory-groups";
import { directoryName, isDirectoryKey } from "@/modules/instance/group-keys";
import { Select } from "@/modules/ui/ui/select";
import type { GroupLimitRule, GroupLimits, StorageMode, UserLimits } from "@/modules/admin/user-limits";
import { MAX_UPLOAD_MB } from "@/modules/instance/upload-limit";
import { MAX_RECORDING_MINUTES } from "@/modules/shared/transcription";

export default function LimitsSection() {
  const t = useT();
  const { data } = useAdminData();
  if (!data) return <AdminLoading />;
  const s = data.settings;
  const unlimited = t("unbegrenzt", "unlimited");
  const quota = s.defaultQuotaMb ?? data.metrics.defaultQuotaMb;
  return (
    <>
      <AdminStatus
        items={[
          {
            tone: "info",
            label: t(`Upload bis ${s.maxUploadMb} MB`, `Uploads up to ${s.maxUploadMb} MB`),
          },
          {
            tone: quota ? "info" : "off",
            label: quota ? t(`${quota} MB je Arbeitsbereich`, `${quota} MB per workspace`) : t("Arbeitsbereiche unbegrenzt", "Workspaces unlimited"),
          },
          {
            tone: data.metrics.retentionDays ? "info" : "off",
            label: data.metrics.retentionDays ? t(`Versionen ${data.metrics.retentionDays} Tage`, `Versions ${data.metrics.retentionDays} days`) : t("Versionen für immer", "Versions forever"),
          },
          {
            tone: (s.trashDays ?? 30) > 0 ? "info" : "off",
            label: (s.trashDays ?? 30) > 0 ? t(`Papierkorb ${s.trashDays ?? 30} Tage`, `Trash ${s.trashDays ?? 30} days`) : t("Papierkorb ohne Frist", "Trash kept until emptied"),
          },
        ]}
      >
        {t("Standardwerte für alle. 0 = unbegrenzt; für Admins gelten keine Grenzen.", "Defaults for everyone. 0 = unlimited; admins are not limited.")}
      </AdminStatus>
      <SettingGroup
        id="storage-limits"
        title={t("Speicher und Uploads", "Storage and uploads")}
        description={
          <>
            {t("Abweichungen für einzelne Arbeitsbereiche und Personen:", "Exceptions for single workspaces and people:")}{" "}
            <a href="#settings/instance/workspaces">{t("Arbeitsbereiche", "Workspaces")}</a>, <a href="#settings/instance/users">{t("Benutzer", "Users")}</a>.
          </>
        }
      >
        <InstanceNumber
          field="defaultQuotaMb"
          label={t("Speicher je Arbeitsbereich", "Storage per workspace")}
          description={t("Dateien und Bilder aller Mitglieder zusammen. Leer = Wert aus der Umgebung.", "Files and images of all members together. Empty = value from the environment.")}
          unit="MB"
          placeholder={data.metrics.defaultQuotaMb ? String(data.metrics.defaultQuotaMb) : "∞"}
        />
        <InstanceNumber
          field="defaultUserStorageMb"
          label={t("Speicher je Person", "Storage per person")}
          description={t("Alles, was eine Person hochlädt oder kopiert – über alle Arbeitsbereiche.", "Everything a person uploads or copies – across all workspaces.")}
          unit="MB"
          placeholder={unlimited}
        />
        <InstanceNumber
          field="defaultUserWorkspaces"
          label={t("Eigene Arbeitsbereiche je Person", "Own workspaces per person")}
          description={t("Wie viele Arbeitsbereiche eine Person besitzen darf.", "How many workspaces a person may own.")}
          max={10000}
          placeholder={unlimited}
        />
        <InstanceNumber
          field="maxUploadMb"
          label={t("Größte Datei beim Hochladen", "Largest upload")}
          description={t(
            "Für jede einzelne Datei, bis 10240 MB (10 GB); je Person änderbar. Gilt auch für Importe aus AFFiNE, Obsidian, Confluence sowie Notion- und Markdown-ZIPs (mindestens 100 MB, höchstens 1024 MB). Für große Dateien muss auch der Reverse Proxy so große Anfragen durchlassen.",
            "For each single file, up to 10240 MB (10 GB); can differ per person. Also applies to imports from AFFiNE, Obsidian, Confluence, Notion and Markdown ZIPs (at least 100 MB, at most 1024 MB). For large files the reverse proxy must let requests that large through too.",
          )}
          unit="MB"
          min={1}
          max={MAX_UPLOAD_MB}
          fallback={10}
        />
        <InstanceText
          field="moreLimitsUrl"
          label={t("Link für mehr Speicher oder KI", "Link for more storage or AI")}
          description={t(
            "Optional: eine Adresse, die Personen unter Einstellungen → „Speicher & KI“ sehen – etwa eine Seite, auf der sie mehr bekommen. Leer = kein Link.",
            "Optional: an address people see under Settings → “Storage & AI” – for example a page where they get more. Empty = no link.",
          )}
          placeholder="https://"
          maxLength={500}
        />
      </SettingGroup>
      <SettingGroup
        id="public-sharing"
        title={t("Öffentlich teilen", "Public sharing")}
        description={t(
          "Wer veröffentlichen, öffentliche Links erstellen und Formulare öffentlich machen darf – gegen Missbrauch öffentlicher Seiten. Pro Gruppe änderbar (etwa für bezahlte Pläne), für Admins gilt keine Grenze.",
          "Who may publish, create public links and make forms public – against abuse of public pages. Can differ per group (for example for paid plans); admins are not limited.",
        )}
      >
        <InstanceNumber
          field="publicMinAgeDays"
          label={t("Mindestalter des Kontos", "Minimum account age")}
          description={t(
            "Erst so viele Tage nach dem Erstellen des Kontos – und nur mit bestätigter E-Mail-Adresse. 0 = sofort, ohne Bestätigung. Für öffentlich erreichbare Instanzen mit freier Registrierung empfohlen: 7.",
            "Only this many days after the account was created – and only with a confirmed e-mail address. 0 = right away, without confirmation. Recommended for publicly reachable instances with open sign-up: 7.",
          )}
          unit={t("Tage", "days")}
          max={3650}
          fallback={0}
          placeholder="0"
        />
        <InstanceNumber
          field="publicDailyLimit"
          label={t("Neue öffentliche Links pro Tag", "New public links per day")}
          description={t(
            "Veröffentlichungen, öffentliche Links und öffentliche Formulare, die eine Person in 24 Stunden neu erstellen darf. 0 = unbegrenzt.",
            "Publications, public links and public forms a person may newly create within 24 hours. 0 = unlimited.",
          )}
          max={10000}
          fallback={0}
          placeholder={unlimited}
        />
      </SettingGroup>
      <GroupLimits />
      <LimitsFile />
      <SettingGroup
        id="retention"
        title={t("Aufbewahrung", "Retention")}
        description={t(
          "Wie lange ältere Stände aufbewahrt werden. Die Sicherungen stellst du unter Speicher & Sicherung ein.",
          "How long older states are kept. Backups are set under Storage & backup.",
        )}
      >
        <InstanceNumber
          field="retentionDays"
          label={t("Versionen aufbewahren", "Keep versions")}
          description={t(
            "Ältere Versionsstände von Seiten werden danach gelöscht. 0 = für immer, leer = Wert aus der Umgebung.",
            "Older page versions are deleted afterwards. 0 = forever, empty = value from the environment.",
          )}
          unit={t("Tage", "days")}
          max={36500}
          placeholder={data.metrics.retentionDays ? String(data.metrics.retentionDays) : "∞"}
        />
        <InstanceNumber
          field="fileVersionsMax"
          label={t("Versionen je Datei", "Versions per file")}
          description={t(
            "So viele frühere Versionen einer Datei bleiben höchstens. Sie zählen zum Speicher. 0 = keine: Eine neue Version ersetzt den Inhalt dann endgültig.",
            "At most this many earlier versions of a file are kept. They count towards the storage. 0 = none: a new version then replaces the content for good.",
          )}
          max={1000}
          fallback={20}
          placeholder="20"
        />
        <InstanceNumber
          field="fileVersionsDays"
          label={t("Dateiversionen aufbewahren", "Keep file versions")}
          description={
            <>
              {t("So lange bleibt eine frühere Version, nachdem sie ersetzt wurde. 0 = ohne Frist.", "This long an earlier version is kept after it was replaced. 0 = no limit.")}{" "}
              <a href="#settings/instance/storage">{t("Belegter Speicher", "Storage used")}</a>
            </>
          }
          unit={t("Tage", "days")}
          max={3650}
          fallback={90}
          placeholder="90"
        />
        <InstanceNumber
          field="trashDays"
          label={t("Papierkorb leeren nach", "Empty the trash after")}
          description={t(
            "Gelöschte Seiten, Bereiche, Datenbankeinträge und Vorlagen werden nach so vielen Tagen im Papierkorb endgültig gelöscht – mit ihren Dateien. 0 = nie automatisch.",
            "Deleted pages, spaces, database records and templates are deleted permanently after this many days in the trash – with their files. 0 = never automatically.",
          )}
          unit={t("Tage", "days")}
          max={3650}
          fallback={30}
          placeholder="30"
        />
      </SettingGroup>
      <WorkflowLimits />
    </>
  );
}

// "Grenzen pro Gruppe": storage, own workspaces and the largest upload for
// the members of a group (modules/admin/user-limits.ts). Saved per row at once.
function GroupLimits() {
  const t = useT();
  const { data, mutate, load } = useAdminData();
  const [status, run] = useSaveState();
  // Each save sends a group's whole row, built from what is shown. Until
  // the reload after a save arrives, the table still shows the row from
  // before it: a second change made in that time (the storage right after
  // "Zusätzlich (Add-on)") would be built on the old row and undo the
  // first. So the rows as last saved are kept here until their reload is
  // in, and the saves go out one after another, in the order made.
  const pending = useRef(new Map<string, { limits: GroupLimits | null; n: number }>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const view = data?.groupLimits;
  if (!view) return null;
  const save = (target: string, limits: GroupLimits | null) => {
    const n = (pending.current.get(target)?.n ?? 0) + 1;
    pending.current.set(target, { limits, n });
    queue.current = queue.current.then(() =>
      run(async () => {
        try {
          await mutate({ action: "admin.groupLimits", target, limits });
          await load();
        } finally {
          // The reload shows this save; a later one of the row stays pending.
          if (pending.current.get(target)?.n === n) pending.current.delete(target);
        }
      }),
    );
  };
  // A row as the next change should start from.
  const latest = (rule: GroupLimitRule): GroupLimits => {
    const p = pending.current.get(rule.target);
    return p ? (p.limits ?? {}) : rule.limits;
  };
  const name = (target: string) => {
    const g = view.groups.find((x) => x.id === target);
    return g ? groupLabel(g, t) : t("Gelöschte Gruppe", "Deleted group");
  };
  const rows = [...view.rules].sort((a, b) => name(a.target).localeCompare(name(b.target)));
  const taken = new Set(rows.map((r) => r.target));
  const unlimited = t("unbegrenzt", "unlimited");
  const s = data.settings;
  const td = view.transcriptionDefaults;
  const set = (rule: GroupLimitRule, field: keyof UserLimits, value: number | boolean | null) => {
    const next: GroupLimits = { ...latest(rule), [field]: value };
    if (value === null) delete next[field];
    save(rule.target, next);
  };
  // "Zusätzlich (Add-on)": the storage is added on top instead of competing.
  const setMode = (rule: GroupLimitRule, mode: StorageMode) => {
    const next: GroupLimits = { ...latest(rule), storageMode: mode };
    if (mode === "limit") delete next.storageMode;
    // 0 (unlimited) means nothing as an add-on.
    else if (next.storageMb === 0) delete next.storageMb;
    save(rule.target, next);
  };
  const members = (target: string) => view.groups.find((g) => g.id === target)?.members;
  return (
    <SettingGroup
      id="group-limits"
      title={t("Grenzen pro Gruppe", "Limits per group")}
      description={t(
        "Mehr (oder weniger) für die Mitglieder einer Gruppe. Für eine Person gilt ihr eigener Wert, sonst der großzügigste ihrer Gruppen (0 = unbegrenzt), sonst der Standard; Speicher-Add-ons kommen dazu. Leer = von der Gruppe nicht festgelegt. Für Admins gelten keine Grenzen.",
        "More (or less) for the members of a group. A person gets their own value, else the most generous of their groups (0 = unlimited), else the default; storage add-ons come on top. Empty = not set by the group. Admins are not limited.",
      )}
      actions={<SaveState status={status} />}
    >
      {rows.length > 0 && (
        <AdminTableFrame className="group-limits-table">
          <ResponsiveTable
            label={t("Grenzen pro Gruppe", "Limits per group")}
            rows={rows}
            rowKey={(r) => r.target}
            columns={[
              {
                key: "name",
                header: t("Gruppe", "Group"),
                primary: true,
                render: (r) => (
                  <span>
                    {name(r.target)}
                    {members(r.target) !== undefined && <small className="limit-source block text-secondary-text [font-size:var(--text-sm)]">{t(`${members(r.target)} Mitglieder`, `${members(r.target)} members`)}</small>}
                    {isDirectoryKey(r.target) && <DirectoryMembersButton name={directoryName(r.target)} label={name(r.target)} />}
                  </span>
                ),
              },
              {
                key: "storage",
                header: t("Speicher (MB)", "Storage (MB)"),
                render: (r) => {
                  const addon = r.limits.storageMode === "add";
                  return (
                    <span className="group-limits-storage flex flex-wrap items-center gap-fixed-6">
                      <NumberInput
                        value={r.limits.storageMb ?? null}
                        min={addon ? 1 : 0}
                        max={10_000_000}
                        label={t(`${name(r.target)}: Speicher`, `${name(r.target)}: storage`)}
                        placeholder={addon ? "+ MB" : s.defaultUserStorageMb ? String(s.defaultUserStorageMb) : unlimited}
                        onCommit={(v) => set(r, "storageMb", v)}
                      />
                      <Select
                        className="group-limits-mode"
                        aria-label={t(`${name(r.target)}: Art des Speichers`, `${name(r.target)}: kind of storage`)}
                        value={addon ? "add" : "limit"}
                        onChange={(e) => setMode(r, e.target.value === "add" ? "add" : "limit")}
                      >
                        <option value="limit">{t("Grenze", "Limit")}</option>
                        <option value="add">{t("Zusätzlich (Add-on)", "Additional (add-on)")}</option>
                      </Select>
                    </span>
                  );
                },
              },
              {
                key: "workspaces",
                header: t("Eigene Arbeitsbereiche", "Own workspaces"),
                render: (r) => <NumberInput value={r.limits.workspaces ?? null} max={10_000} label={t(`${name(r.target)}: eigene Arbeitsbereiche`, `${name(r.target)}: own workspaces`)} placeholder={s.defaultUserWorkspaces ? String(s.defaultUserWorkspaces) : unlimited} onCommit={(v) => set(r, "workspaces", v)} />,
              },
              {
                key: "upload",
                header: t("Größte Datei (MB)", "Largest file (MB)"),
                render: (r) => <NumberInput value={r.limits.uploadMb ?? null} min={1} max={MAX_UPLOAD_MB} label={t(`${name(r.target)}: größte Datei`, `${name(r.target)}: largest file`)} placeholder={String(s.maxUploadMb)} onCommit={(v) => set(r, "uploadMb", v)} />,
              },
              ...(view.transcription
                ? [
                    {
                      key: "transcription",
                      header: t("Transkription (Min./Monat)", "Transcription (min/month)"),
                      render: (r: GroupLimitRule) => (
                        <NumberInput
                          value={r.limits.transcriptionMinutes ?? null}
                          max={1_000_000}
                          label={t(`${name(r.target)}: Transkriptionsminuten je Monat`, `${name(r.target)}: transcription minutes per month`)}
                          placeholder={td?.transcriptionMinutes ? String(td.transcriptionMinutes) : unlimited}
                          onCommit={(v) => set(r, "transcriptionMinutes", v)}
                        />
                      ),
                    },
                    {
                      key: "recording",
                      header: t("Längste Aufnahme (Min.)", "Longest recording (min)"),
                      render: (r: GroupLimitRule) => (
                        <NumberInput
                          value={r.limits.recordingMaxMinutes ?? null}
                          max={MAX_RECORDING_MINUTES}
                          label={t(`${name(r.target)}: längste Aufnahme in Minuten`, `${name(r.target)}: longest recording in minutes`)}
                          placeholder={String(td?.recordingMaxMinutes || MAX_RECORDING_MINUTES)}
                          onCommit={(v) => set(r, "recordingMaxMinutes", v)}
                        />
                      ),
                    },
                    {
                      key: "live",
                      header: t("Live-Transkription", "Live transcription"),
                      render: (r: GroupLimitRule) => (
                        <Select
                          aria-label={t(`${name(r.target)}: Live-Transkription`, `${name(r.target)}: live transcription`)}
                          value={r.limits.liveTranscription === true ? "on" : r.limits.liveTranscription === false ? "off" : ""}
                          onChange={(e) => set(r, "liveTranscription", e.target.value === "on" ? true : e.target.value === "off" ? false : null)}
                        >
                          <option value="">{td?.liveTranscription === false ? t("Standard (aus)", "Default (off)") : t("Standard (an)", "Default (on)")}</option>
                          <option value="on">{t("An", "On")}</option>
                          <option value="off">{t("Aus", "Off")}</option>
                        </Select>
                      ),
                    },
                  ]
                : []),
              // The media server for calls the group's members start (modules/calls/route.ts) – only where the instance has one.
              ...(view.mediaServerConfigured
                ? [
                    {
                      key: "mediaServer",
                      header: t("Medienserver für Anrufe", "Media server for calls"),
                      render: (r: GroupLimitRule) => (
                        <Select
                          aria-label={t(`${name(r.target)}: Medienserver für Anrufe`, `${name(r.target)}: media server for calls`)}
                          value={r.limits.mediaServer === true ? "on" : r.limits.mediaServer === false ? "off" : ""}
                          onChange={(e) => set(r, "mediaServer", e.target.value === "on" ? true : e.target.value === "off" ? false : null)}
                        >
                          <option value="">{view.mediaServerDefault === false ? t("Standard (aus)", "Default (off)") : t("Standard (an)", "Default (on)")}</option>
                          <option value="on">{t("An", "On")}</option>
                          <option value="off">{t("Aus", "Off")}</option>
                        </Select>
                      ),
                    },
                  ]
                : []),
              // Who may share publicly (#819, modules/publishing/public-sharing.ts).
              {
                key: "publicAge",
                header: t("Öffentlich teilen ab (Tage)", "Public sharing after (days)"),
                render: (r) => (
                  <NumberInput
                    value={r.limits.publicMinAgeDays ?? null}
                    max={3650}
                    label={t(`${name(r.target)}: öffentlich teilen ab Tagen nach dem Erstellen`, `${name(r.target)}: public sharing from days after sign-up`)}
                    placeholder={String(s.publicMinAgeDays ?? 0)}
                    onCommit={(v) => set(r, "publicMinAgeDays", v)}
                  />
                ),
              },
              {
                key: "publicDaily",
                header: t("Öffentliche Links pro Tag", "Public links per day"),
                render: (r) => (
                  <NumberInput
                    value={r.limits.publicDaily ?? null}
                    max={10_000}
                    label={t(`${name(r.target)}: neue öffentliche Links pro Tag`, `${name(r.target)}: new public links per day`)}
                    placeholder={s.publicDailyLimit ? String(s.publicDailyLimit) : unlimited}
                    onCommit={(v) => set(r, "publicDaily", v)}
                  />
                ),
              },
              {
                key: "remove",
                header: "",
                render: (r) => (
                  <button type="button" className="icon-button" aria-label={t(`Grenzen für ${name(r.target)} entfernen`, `Remove the limits for ${name(r.target)}`)} onClick={() => save(r.target, null)}>
                    <Trash size={16} />
                  </button>
                ),
              },
            ]}
          />
          <p className="limit-source block text-secondary-text [font-size:var(--text-sm)] group-limits-note m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-22)_theme(--spacing-fixed-14)]">
            {t(
              "Zusätzlich (Add-on): der Speicher der Gruppe kommt zur Grenze der Person dazu (Gruppe oder Standard), statt mit ihren anderen Gruppen verglichen zu werden – nicht bei einem eigenen Wert der Person.",
              "Additional (add-on): the group’s storage is added to the person’s limit (a group or the default) instead of being compared with their other groups – not when the person has their own value.",
            )}
          </p>
        </AdminTableFrame>
      )}
      <GroupPicker
        label={t("Gruppe hinzufügen", "Add a group")}
        description={t("Gruppen der Arbeitsbereiche (in allen Arbeitsbereichen einer Person) und Verzeichnisgruppen aus SCIM, LDAP und SSO.", "Workspace groups (in all of a person's workspaces) and directory groups from SCIM, LDAP and SSO.")}
        groups={view.groups}
        taken={taken}
        onPick={(target) => save(target, {})}
      />
    </SettingGroup>
  );
}
