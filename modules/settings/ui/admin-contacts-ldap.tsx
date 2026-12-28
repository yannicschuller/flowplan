"use client";
// Administration → Anmeldung & SSO → "Kontakte aus LDAP" (issue #64): the
// directory area contacts databases import from. Server, search account
// and TLS are those of the LDAP sign-in (environment); here only the base
// DN, the person filter, the interval, the switch and the attributes
// mappings may use beyond the default mapping's – stored values win over
// LDAP_CONTACTS_BASE_DN / LDAP_CONTACTS_FILTER, attributes add to
// LDAP_CONTACTS_ATTRIBUTES. Changes are recorded as security events
// (modules/contacts/contacts-ldap-settings.ts).
import { useState } from "react";
import { Plugs } from "@phosphor-icons/react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge, CONTROL } from "@/modules/ui/ui/form-primitives";
import { when } from "@/modules/settings/ui/admin/format";
import type { ScimOverview } from "@/modules/auth/scim";
import type { LdapStatus } from "@/modules/auth/ldap-auth";
import type { ProxyAuthStatus } from "@/modules/auth/proxy-auth";
import type { ContactsLdapStatus } from "@/modules/contacts/contacts-ldap-settings";

type DirectoryFields = {
  name?: string;
  id?: ScimOverview["tokens"][number]["id"];
  settings?: Partial<Pick<ContactsLdapStatus, "baseDn" | "filter" | "intervalMinutes" | "attributes" | "enabled">>;
};
type DirectoryActionResult = {
  scim: ScimOverview;
  ldap: LdapStatus;
  contacts?: ContactsLdapStatus;
  proxy?: ProxyAuthStatus;
  token?: string;
  test?: { ok: boolean; ms: number; error: string; at: number };
};

// "a, b c" → ["a", "b", "c"]; the server checks each name.
const attributeNames = (value: string) => [...new Set(value.split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean))];

export function AdminContactsLdap({
  status,
  busy,
  act,
}: {
  status: ContactsLdapStatus;
  busy: string;
  act: (action: string, extra?: DirectoryFields) => Promise<DirectoryActionResult | undefined>;
}) {
  const t = useT();
  const [baseDn, setBaseDn] = useState(status.baseDnSource === "admin" ? status.baseDn : "");
  const [filter, setFilter] = useState(status.filterSource === "admin" ? status.filter : "");
  const [interval, setInterval_] = useState(status.intervalMinutes);
  const [attributes, setAttributes] = useState(status.attributes.join(", "));
  const [test, setTest] = useState<NonNullable<DirectoryActionResult["test"]> | null>(null);
  const [saved, setSaved] = useState(status);
  if (saved.baseDn !== status.baseDn || saved.baseDnSource !== status.baseDnSource || saved.filter !== status.filter ||
      saved.filterSource !== status.filterSource || !Object.is(saved.intervalMinutes, status.intervalMinutes) || saved.attributes !== status.attributes) {
    setSaved(status);
    setBaseDn(status.baseDnSource === "admin" ? status.baseDn : "");
    setFilter(status.filterSource === "admin" ? status.filter : "");
    setInterval_(status.intervalMinutes);
    setAttributes(status.attributes.join(", "));
  }
  const tone = !status.server || !status.enabled ? "off" : status.lastSync && !status.lastSync.ok ? "error" : "ok";
  const source = (s: string) =>
    s === "admin" ? t("hier gesetzt", "set here") : s === "env" ? t("aus der Umgebung", "from the environment") : s === "sign-in" ? t("wie die Anmeldung (LDAP_BASE_DN)", "as for sign-in (LDAP_BASE_DN)") : t("Standard", "default");
  return (
    <SettingGroup
      id="ldap-contacts"
      title={t("Kontakte aus LDAP", "Contacts from LDAP")}
      description={
        status.server
          ? t(
              "Kontakte-Datenbanken übernehmen Personen aus einer OU und gleichen sie regelmäßig ab (nur Verzeichnis → K-Note). Server, Suchkonto und TLS sind die der LDAP-Anmeldung; das Passwort bleibt in der Umgebung.",
              "Contacts databases import people from an OU and sync them regularly (directory → K-Note only). Server, search account and TLS are those of the LDAP sign-in; the password stays in the environment.",
            )
          : t("Nicht verfügbar: LDAP_URL ist nicht gesetzt.", "Not available: LDAP_URL is not set.")
      }
      actions={<StatusBadge tone={tone}>{tone === "off" ? t("Aus", "Off") : tone === "error" ? t("Fehler", "Error") : t("An", "On")}</StatusBadge>}
    >
      {status.server && (
        <>
          <SettingRow label={t("Kontakte aus dem Verzeichnis", "Contacts from the directory")} description={t("Ausgeschaltet können keine Personen importiert werden und der Abgleich ruht.", "Switched off, nobody can import people and the sync rests.")}>
            <label className="checkbox-label">
              <input type="checkbox" checked={status.enabled} disabled={!!busy} onChange={(e) => act("contacts.ldap.save", { settings: { enabled: e.target.checked } })} />
              {t("Erlaubt", "Allowed")}
            </label>
          </SettingRow>
          <SettingRow id="contacts-base-dn" label={t("Basis-DN für Kontakte", "Base DN for contacts")} description={`${status.baseDn || "–"} · ${source(status.baseDnSource)}`}>
            <input id="contacts-base-dn" className={CONTROL.lg} value={baseDn} placeholder={status.baseDnSource === "admin" ? "" : status.baseDn} spellCheck={false} onChange={(e) => setBaseDn(e.target.value)} />
          </SettingRow>
          <SettingRow id="contacts-filter" label={t("Filter für Personen", "Filter for people")} description={source(status.filterSource)}>
            <input id="contacts-filter" className={CONTROL.lg} value={filter} placeholder={status.filterSource === "admin" ? "" : status.filter} spellCheck={false} onChange={(e) => setFilter(e.target.value)} />
          </SettingRow>
          <SettingRow id="contacts-interval" label={t("Abgleich alle", "Sync every")} description={t("Minuten (15 bis 1440)", "minutes (15 to 1440)")}>
            <input id="contacts-interval" className={CONTROL.sm} type="number" min={15} max={1440} value={interval} onChange={(e) => setInterval_(Number(e.target.value))} />
          </SettingRow>
          <SettingRow
            id="contacts-attributes"
            label={t("Weitere Attribute", "More attributes")}
            description={
              t(
                "Kontakte-Datenbanken dürfen nur freigegebene Attribute zuordnen: die der Standardzuordnung und die hier genannten (durch Kommas getrennt).",
                "Contacts databases may only map allowed attributes: those of the default mapping and the ones named here (separated by commas).",
              ) + (status.envAttributes.length ? ` LDAP_CONTACTS_ATTRIBUTES: ${status.envAttributes.join(", ")}` : "")
            }
          >
            <input id="contacts-attributes" className={CONTROL.lg} value={attributes} placeholder="employeeNumber, department" spellCheck={false} onChange={(e) => setAttributes(e.target.value)} />
          </SettingRow>
          <SettingRow
            label={t("Übernehmen", "Apply")}
            description={
              test
                ? test.ok
                  ? t(`Erreichbar (${test.ms} ms) · ${when(test.at)}`, `Reachable (${test.ms} ms) · ${when(test.at)}`)
                  : t(`Fehler: ${test.error} · ${when(test.at)}`, `Error: ${test.error} · ${when(test.at)}`)
                : t("Leere Felder nehmen den Wert aus der Umgebung.", "Empty fields take the value from the environment.")
            }
          >
            <span className="no-select inline-flex flex-wrap gap-2">
              <ConfirmButton
                className="button primary"
                disabled={!!busy}
                done={t("Gespeichert", "Saved")}
                onClick={async () => !!(await act("contacts.ldap.save", { settings: { baseDn: baseDn.trim(), filter: filter.trim(), intervalMinutes: Math.min(1440, Math.max(15, Math.round(interval) || 60)), attributes: attributeNames(attributes) } }))}
              >
                {t("Speichern", "Save")}
              </ConfirmButton>
              <ConfirmButton
                className="button"
                disabled={!!busy}
                icon={<Plugs size={16} />}
                done={t("Verbunden", "Connected")}
                onClick={async () => {
                  const r = await act("contacts.ldap.test");
                  if (r?.test) setTest(r.test);
                  return !!r?.test?.ok;
                }}
              >
                {t("Verbindung testen", "Test connection")}
              </ConfirmButton>
            </span>
          </SettingRow>
          <SettingRow
            label={t("Stand", "Status")}
            description={
              status.lastSync
                ? status.lastSync.ok
                  ? t(
                      `${when(status.lastSync.at)} · ${status.databases} Datenbanken, ${status.records} Kontakte aus dem Verzeichnis`,
                      `${when(status.lastSync.at)} · ${status.databases} databases, ${status.records} contacts from the directory`,
                    )
                  : t(`${when(status.lastSync.at)} · Fehler: ${status.lastSync.error}`, `${when(status.lastSync.at)} · Error: ${status.lastSync.error}`)
                : t(`Noch kein Abgleich · ${status.databases} Datenbanken`, `No sync yet · ${status.databases} databases`)
            }
          >
            <span />
          </SettingRow>
        </>
      )}
    </SettingGroup>
  );
}
