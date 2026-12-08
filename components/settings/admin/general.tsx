"use client";
// Administration → Instanz: the instance's name and public demo, the running
// version and whether a newer one is out, what "Neuigkeiten nach
// Updates" new accounts start with (#223), the default formatting
// toolbar (#292), the starter content of new accounts (#381), the
// features new accounts see (#378) and the instance settings file (#447). The other instance settings live
// where they belong: registration and two-factor under Anmeldung & SSO,
// limits under Grenzen & Aufbewahrung, backups under Speicher & Sicherung,
// the notice under Wartung & Hinweise, extensions and domains under
// Erweiterungen & Domains.
import { formatDateTime } from "@/lib/clock";
import { useState } from "react";
import { LockSimpleOpen } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useLocale, useT } from "../../i18n";
import { httpsDocsUrl, usePlainHttpText } from "../../plain-http-note";
import { SettingGroup, SettingRow, StatusBadge } from "../../settings-ui";
import { useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus, FixLink, InstanceSelect, InstanceSwitch, InstanceText } from "./parts";
import { InstanceToolbarLayout } from "./toolbar-layout-default";
import { StarterContent } from "./starter-content";
import { InstanceModules, InstanceModulesOff } from "./modules-default";
import { CallsMedia } from "./calls-media";
import { SettingsFile } from "./settings-file";
import { DiagnosticsCopy } from "../diagnostics-copy";
import UpdateHintCard from "./update-hint";
import UpdateCheckNow from "./update-check-now";

export default function GeneralSection() {
  const t = useT();
  const locale = useLocale();
  const plainHttpText = usePlainHttpText();
  const { data } = useAdminData();
  // The feature assistant (#838) changed both lists: the cards start anew.
  const [modulesKey, setModulesKey] = useState(0);
  if (!data) return <AdminLoading />;
  const build = data.build;
  const update = data.update;
  // "Jetzt prüfen" only while the check is on and the build has a version.
  const checkOn = !data.updateCheckForcedOff && data.settings.updateCheck !== false && !!build?.version;
  return (
    <>
      <AdminStatus
        items={[
          {
            tone: "ok",
            label: build?.version ? `v${build.version}` : t("Version unbekannt", "Version unknown"),
          },
          update
            ? {
                tone: "info",
                label: t(`${update.latest} verfügbar`, `${update.latest} available`),
              }
            : { tone: "ok", label: t("Aktuell", "Up to date") },
          ...(data.plainHttp ? [{ tone: "warn" as const, label: t("Ohne HTTPS", "Without HTTPS") }] : []),
        ]}
        action={checkOn ? <UpdateCheckNow checkedAt={data.updateCheckedAt ?? null} /> : undefined}
      />
      {data.plainHttp && (
        // APP_URL is plain http (#62): fine for trying it out, not for real use.
        <div className="callout admin-update" role="status">
          <LockSimpleOpen size={20} aria-hidden="true" />
          <span>
            <strong>{t("Diese Instanz läuft ohne HTTPS.", "This instance runs without HTTPS.")}</strong> {plainHttpText}
          </span>
          <span className="admin-update-links">
            <a href={httpsDocsUrl(locale)} target="_blank" rel="noreferrer">
              {t("So richtest du HTTPS ein", "How to set up HTTPS")}
            </a>
          </span>
        </div>
      )}
      {/* A newer release (lib/update-check.ts): always here, "Später" only on the overview. */}
      {update && <UpdateHintCard hint={update} installMethod={data.installMethod} />}
      <SettingGroup
        id="instance"
        title={t("Instanz", "Instance")}
        description={t("Wie die Instanz heißt und was Besucher ohne Konto dürfen.", "What the instance is called and what visitors without an account may do.")}
      >
        <InstanceText
          field="name"
          maxLength={60}
          label={t("Name der Instanz", "Instance name")}
          description={t("Erscheint bei der Anmeldung und im Browser-Tab.", "Shown when signing in and in the browser tab.")}
          placeholder={t("z. B. Flowplan der Muster GmbH", "e.g. Flowplan of Example Ltd")}
        />
        <InstanceSwitch
          field="publicDemo"
          label={t("Öffentliche Demo", "Public demo")}
          description={t(
            "Besucher bekommen unter /demo ohne Konto einen Arbeitsbereich mit Beispielen. Er verschwindet nach 45 Minuten ohne Aktivität (spätestens nach 3 Stunden). Demos können nichts veröffentlichen, teilen oder einladen.",
            "Visitors get a workspace with examples at /demo without an account. It disappears after 45 minutes without activity (3 hours at the latest). Demos cannot publish, share or invite.",
          )}
        />
      </SettingGroup>
      <SettingGroup id="version" title={t("Version", "Version")}>
        <SettingRow
          label={t("Laufende Version", "Running version")}
          description={build?.builtAt ? t(`Gebaut am ${formatDateTime(new Date(build.builtAt), LOCALE_TAG)}`, `Built on ${formatDateTime(new Date(build.builtAt), LOCALE_TAG)}`) : undefined}
        >
          {build && (
            <span className="admin-build">
              {build.version && <strong>v{build.version}</strong>}
              {build.commit ? (
                <a href={`${build.repository}/commit/${build.commit}`} target="_blank" rel="noreferrer" title={t(`Commit ${build.commit} auf GitHub ansehen`, `View commit ${build.commit} on GitHub`)}>
                  <code>{build.commit.slice(0, 7)}</code>
                </a>
              ) : (
                <span title={t("Beim Bauen war kein Commit bekannt (GIT_COMMIT oder SOURCE_COMMIT).", "No commit was known when building (GIT_COMMIT or SOURCE_COMMIT).")}>
                  {t("Commit unbekannt", "commit unknown")}
                </span>
              )}
            </span>
          )}
        </SettingRow>
        {/* "Für Bug-Report kopieren" (#630), with the instance details. */}
        <DiagnosticsCopy />
        {/* The daily question for a newer release (lib/update-check.ts). */}
        {data.updateCheckForcedOff ? (
          <SettingRow
            label={t("Nach neuen Versionen suchen", "Check for new versions")}
            description={t("Über FLOWPLAN_UPDATE_CHECK=off in der Umgebung ausgeschaltet.", "Switched off through FLOWPLAN_UPDATE_CHECK=off in the environment.")}
          >
            <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>
          </SettingRow>
        ) : (
          <InstanceSwitch
            field="updateCheck"
            label={t("Nach neuen Versionen suchen", "Check for new versions")}
            description={t(
              "Der Server fragt einmal am Tag bei GitHub nach dem neuesten Release und zeigt Admins hier einen Hinweis. Dabei geht nichts über diese Instanz mit – keine Version, Adresse oder Kennung.",
              "Once a day the server asks GitHub for the latest release and shows admins a hint here. Nothing about this instance goes along – no version, address or id.",
            )}
          />
        )}
        <SettingRow
          label={t("Admin-Gruppe", "Admin group")}
          description={t("Personen dieser SSO- oder LDAP-Gruppe verwalten die Instanz (OIDC_ADMIN_GROUP).", "People in this SSO or LDAP group administer the instance (OIDC_ADMIN_GROUP).")}
        >
          <code>{data.adminGroup}</code>
        </SettingRow>
        {/* "Neuigkeiten nach Updates" (#223): what new accounts start with. */}
        <InstanceSelect
          field="updateNotesDefault"
          label={t("Neuigkeiten nach Updates für neue Konten", "What’s new after updates for new accounts")}
          description={t(
            "Ob neue Konten nach einem Update einmal „Neu in Flowplan“ sehen. Jede Person kann es unter Darstellung & Sprache ändern, pro Person legst du es unter Benutzer fest; bestehende Konten behalten ihre Einstellung, Konten auf „Instanz-Standard“ folgen dieser hier.",
            "Whether new accounts see “New in Flowplan” once after an update. Everyone can change it under Appearance & language, and you set it per person under Users; existing accounts keep their setting, accounts on “Instance default” follow this one.",
          )}
          options={[
            { value: "all", label: t("Alle anzeigen", "Show all") },
            { value: "breaking", label: t("Nur Breaking Changes", "Only breaking changes") },
            { value: "never", label: t("Nie", "Never") },
          ]}
        />
        {/* The settings level (#294): accounts without one of their own. */}
        <InstanceSelect
          field="settingsLevelDefault"
          label={t("Einstellungsstufe für neue Konten", "Settings level for new accounts")}
          description={t(
            "Welche Einstellungen neue Konten sehen: Einsteiger das Wichtigste, Normal die meisten, Experte alle. Die Suche findet immer alle, und jede Person kann ihre Stufe oben in den Einstellungen ändern; pro Person legst du sie unter Benutzer fest. Konten von vor dieser Einstellung sehen weiter alles (Experte).",
            "Which settings new accounts see: Beginner the essentials, Normal most of them, Expert all. The search always finds all of them, and everyone can change their level at the top of Settings; you set it per person under Users. Accounts from before this setting keep seeing everything (Expert).",
          )}
          options={[
            { value: "beginner", label: t("Einsteiger", "Beginner") },
            { value: "normal", label: t("Normal", "Normal") },
            { value: "expert", label: t("Experte", "Expert") },
          ]}
        />
      </SettingGroup>
      {/* The formatting toolbar of everyone without their own (#292). */}
      <SettingGroup id="editor" title={t("Editor", "Editor")}>
        <InstanceToolbarLayout />
      </SettingGroup>
      {/* What new personal workspaces start with (#381). */}
      <StarterContent />
      {/* Features switched off for the instance (#386), then the features
          new accounts see (#378). */}
      <InstanceModulesOff key={`off-${modulesKey}`} onAssistantApplied={() => setModulesKey((k) => k + 1)} />
      <InstanceModules key={`default-${modulesKey}`} />
      {/* Recordings and transcripts of calls (#954). */}
      <CallsMedia />
      {/* The instance settings file (#447): instance, AI and limits in one file. */}
      <SettingsFile />
      <SettingGroup id="moved" title={t("Weitere Einstellungen der Instanz", "More instance settings")}>
        <SettingRow label={t("Registrierung, Zwei-Faktor, SSO", "Sign-up, two-factor, SSO")}>
          <FixLink href="#settings/instance/signin">{t("Anmeldung & SSO", "Sign-in & SSO")}</FixLink>
        </SettingRow>
        <SettingRow label={t("Kontingente, Uploads, Versionen", "Quotas, uploads, versions")}>
          <FixLink href="#settings/instance/limits">{t("Grenzen & Aufbewahrung", "Limits & retention")}</FixLink>
        </SettingRow>
        <SettingRow label={t("Geplante Sicherung", "Scheduled backup")}>
          <FixLink href="#settings/instance/storage/backup">{t("Speicher & Sicherung", "Storage & backup")}</FixLink>
        </SettingRow>
        <SettingRow label={t("Hinweis für alle, Wartung", "Notice for everyone, maintenance")}>
          <FixLink href="#settings/instance/maintenance">{t("Wartung & Hinweise", "Maintenance & notices")}</FixLink>
        </SettingRow>
        <SettingRow label={t("Block-Erweiterungen, eigene Domains", "Block extensions, custom domains")}>
          <FixLink href="#settings/instance/extensions">{t("Erweiterungen & Domains", "Extensions & domains")}</FixLink>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
