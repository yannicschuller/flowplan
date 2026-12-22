"use client";
// Administration → Name & version → Mail (docs/specs/mail.md,
// modules/mail/mail-client-config.ts): the mail client for everyone on the instance
// (off by default), "KI für Mail", the public OAuth client ids for sign-in
// with Google and Microsoft (PKCE in the browser – never a client secret)
// and the relay's limits and host lists. Each person adds their own mail
// accounts; their credentials and mails never reach this server unencrypted.
import { useId } from "react";
import { Info } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { FixLink, InstanceNumber, InstanceSwitch, InstanceText, useAdminSave, useDocs, useInstanceSettings, useSettingDraft } from "./parts";

const listOf = (text: string) =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);

export function MailClientSettings() {
  const t = useT();
  const docs = useDocs();
  const { settings } = useInstanceSettings();
  const on = !!settings?.mailClient;
  // The building block "mail" switched off for the instance wins over the
  // switch here (mailClientPolicyOf): the feature assistant's "No" does that.
  const blockOff = !!settings?.modulesOff.includes("mail");
  return (
    <>
      {on && blockOff && (
        <div className="callout admin-update" role="status">
          <Info size={20} aria-hidden="true" />
          <span>
            {t(
              "Der Mail-Client bleibt aus: Der Baustein „E-Mail“ ist für diese Instanz ausgeschaltet.",
              "The mail client stays off: the building block “Email” is switched off for this instance.",
            )}
          </span>
          <span className="admin-update-links flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-14)] ml-auto">
            <FixLink href="#settings/instance/general/features">{t("Funktionen dieser Instanz", "Features of this instance")}</FixLink>
          </span>
        </div>
      )}
      <SettingGroup
        id="mail-client"
        title={t("Mail-Client", "Mail client")}
        description={
          <>
            {t(
              "Jede Person verbindet ihre eigenen Mailkonten. Der Browser spricht verschlüsselt (TLS) direkt mit dem Mailserver; dieser Server leitet nur verschlüsselte Daten weiter und speichert Zugangsdaten nur verschlüsselt mit einer Passphrase, die er nie erfährt.",
              "Everyone connects their own mail accounts. The browser talks to the mail server encrypted (TLS) itself; this server only passes encrypted data on and stores credentials only encrypted with a passphrase it never learns.",
            )}{" "}
            <a href={docs("mail-privacy")} target="_blank" rel="noreferrer">
              {t("Mehr dazu", "Learn more")}
            </a>
          </>
        }
      >
        <InstanceSwitch field="mailClient" label={t("Mail-Client einschalten", "Switch on the mail client")} description={t("Ein Tab „Mail“ neben Seiten, Chat und Kalender. Jede Person kann ihn für sich ausblenden.", "A “Mail” tab next to Pages, Chat and Calendar. Everyone can hide it for themselves.")} />
        <InstanceSwitch
          field="mailClientAi"
          disabled={!on}
          label={t("KI für Mail", "AI for mail")}
          description={t(
            "Zusammenfassungen, Aufgaben und Entwürfe aus einer Mail – nur auf Klick. Dann geht der Text dieser Mail über diesen Server an den KI-Anbieter; die Person sieht vorher einen Hinweis.",
            "Summaries, tasks and drafts from a mail – only on a click. Then that mail's text goes through this server to the AI provider; the person sees a notice first.",
          )}
        />
        <InstanceSwitch
          field="mailClientShare"
          disabled={!on}
          label={t("Postfächer teilen erlauben", "Allow sharing mailboxes")}
          description={t(
            "Wer ein Konto verbunden hat, kann es Ende-zu-Ende-verschlüsselt mit Personen oder einem Arbeitsbereich teilen. Ausgeschaltet wird nichts Neues geteilt; bestehende geteilte Postfächer bleiben.",
            "Who connected an account can share it, end-to-end encrypted, with people or a workspace. Off, nothing new is shared; existing shared mailboxes stay.",
          )}
        />
        <InstanceSwitch
          field="mailClientSerial"
          disabled={!on}
          label={t("Serienmails erlauben", "Allow serial mail")}
          description={t(
            "„An diese Ansicht senden …“ in Datenbanken: eine Mail je Datensatz, höchstens 200 je Lauf, aus dem Browser über das eigene Mailkonto, mit Abmeldelink. Ausgeschaltet startet niemand einen neuen Lauf; Abmeldelinks gesendeter Mails gelten weiter.",
            "“Send to this view …” in databases: one mail per record, at most 200 per run, from the browser through one's own mail account, with an unsubscribe link. Off, nobody starts a new run; unsubscribe links of mails already sent keep working.",
          )}
        />
        {on && (
          <>
            <InstanceText
              field="mailClientMicrosoftId"
              maxLength={36}
              label={t("Microsoft: Anwendungs-ID", "Microsoft: application ID")}
              placeholder="00000000-0000-0000-0000-000000000000"
              description={t(
                "Für „Mit Microsoft anmelden“ (Outlook, Microsoft 365) als öffentlicher Client mit PKCE. Kein Client-Secret. Gmail verbindet sich mit einem App-Passwort.",
                "For “Sign in with Microsoft” (Outlook, Microsoft 365) as a public client with PKCE. No client secret. Gmail connects with an app password.",
              )}
            />
            <InstanceNumber
              field="mailRelayConnections"
              label={t("Verbindungen je Person", "Connections per person")}
              description={t("Gleichzeitige Verbindungen zu Mailservern.", "Connections to mail servers at once.")}
              min={1}
              max={50}
              fallback={4}
            />
            <InstanceNumber
              field="mailRelayDailyMb"
              label={t("Datenmenge je Person und Tag", "Data per person and day")}
              description={t("Beide Richtungen zusammen (0: unbegrenzt).", "Both directions together (0: unlimited).")}
              unit="MB"
              min={0}
              max={1_000_000}
              fallback={2048}
            />
            <HostList
              field="mailRelayAllowHosts"
              label={t("Nur diese Mailserver", "Only these mail servers")}
              description={t(
                "Leer: alle öffentlichen Mailserver. Sonst je Zeile ein Hostname (mit Subdomains), *.domain, eine IP-Adresse oder ein CIDR-Bereich. Interne Adressen sind immer gesperrt.",
                "Empty: every public mail server. Otherwise one host name (with subdomains), *.domain, IP address or CIDR range per line. Internal addresses are always blocked.",
              )}
              placeholder={"gmail.com\noutlook.office365.com"}
            />
            <HostList
              field="mailRelayDenyHosts"
              label={t("Gesperrte Mailserver", "Blocked mail servers")}
              description={t("Je Zeile ein Hostname, *.domain, eine IP-Adresse oder ein CIDR-Bereich.", "One host name, *.domain, IP address or CIDR range per line.")}
              placeholder="mail.example.org"
            />
          </>
        )}
      </SettingGroup>
    </>
  );
}

function HostList({ field, label, description, placeholder }: { field: "mailRelayAllowHosts" | "mailRelayDenyHosts"; label: string; description: string; placeholder: string }) {
  const t = useT();
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const stored = (settings?.[field] ?? []).join("\n");
  const [draft, setDraft] = useSettingDraft(stored);
  const dirty = listOf(draft).join("\n") !== stored;
  return (
    <SettingRow wide id={id} label={label} description={description}>
      <div className="admin-text-setting multiline flex-wrap items-center gap-fixed-8 w-full">
        <textarea id={id} rows={3} maxLength={20_000} placeholder={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
        {(dirty || status.state !== "idle") && (
          <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
            {dirty && (
              <>
                <button type="button" className="button" onClick={() => setDraft(stored)} disabled={status.state === "saving"}>
                  {t("Verwerfen", "Discard")}
                </button>
                <button type="button" className="button primary" onClick={() => run(() => save({ [field]: listOf(draft) }))} disabled={status.state === "saving"}>
                  {t("Speichern", "Save")}
                </button>
              </>
            )}
            <SaveState status={status} />
          </span>
        )}
      </div>
    </SettingRow>
  );
}
