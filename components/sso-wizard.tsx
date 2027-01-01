"use client";
// "SSO / Verzeichnis einrichten": single sign-on (OIDC), the LDAP directory
// or SCIM provisioning step by step, on the step dialog
// (components/step-dialog.tsx), opened from Administration → Anmeldung &
// SSO. The cards there stay for everything afterwards.
//
//   1 Art           OIDC (presets: Keycloak, Authentik, Entra ID, Google,
//                   other), LDAP or SCIM
//   2 Adresse       the callback address to enter at the provider (OIDC),
//                   the SCIM base address (SCIM); LDAP needs none
//   3 Verbindung    issuer from the preset's fields, client ID and secret;
//                   LDAP server, base DN, search account; a SCIM token
//                   (created here, shown once)
//   4 Test          what the server says now: the latest SSO sign-in's
//                   groups (lib/sso-group-report.ts), the LDAP connection
//                   test, the provider's latest SCIM requests – in words
//   5 Gruppen       admin group, groups claim, who may sign in, and a
//                   central group → workspace role mapping (skippable)
//   6 Anmeldung     new accounts, password sign-in on or off – with a
//                   warning while that could lock the admins out (skippable)
//   7 Zusammenfassung  the environment lines to copy and what "Fertig" saves
//
// OIDC and LDAP live in the environment (lib/oidc.ts, lib/ldap.ts): the
// wizard builds the lines (lib/sso-setup.ts) – the secrets typed here stay
// in this browser, are masked on screen and only part of what "Kopieren"
// copies; nothing of them reaches the server or a log. What it saves goes
// through the admin endpoints the cards use (scim.token.create,
// admin.ssoMapping.add), with their checks and activity log.
import { useCallback, useEffect, useState } from "react";
import { Buildings, Cloud, IdentificationCard, Key, Plugs, TreeStructure, UsersThree } from "@phosphor-icons/react";
import {
  DEFAULT_ADMIN_GROUP,
  DEFAULT_GROUPS_CLAIM,
  DEFAULT_LDAP_FILTER,
  DEFAULT_LDAP_GROUP_ATTRIBUTE,
  OIDC_PRESETS,
  appUrlOfScim,
  callbackUrl,
  emptySsoDraft,
  envText,
  ldapProblem,
  lockoutRisk,
  oidcIssuer,
  oidcPreset,
  ssoDraftProblems,
  ssoEnvLines,
  type LdapProblem,
  type OidcPresetId,
  type SsoDraft,
  type SsoDraftProblem,
  type SsoKind,
} from "@/lib/sso-setup";
import { ConfirmButton } from "./confirm-button";
import { useT } from "./i18n";
import { api } from "./ui";
import { Select } from "./select";
import { Switch } from "./settings-ui";
import { showToast } from "./toast";
import { StepDialog, type StepDialogStep } from "./step-dialog";
import { useAdminData } from "./settings/admin-context";
import type { DirectoryOverview } from "./admin-directory";
import { invalid } from "@/lib/field-error";
import { CopyBlock, CopyValue, SetupNote, SetupSummary, SetupTiles, type SummaryRow } from "./setup-wizard-parts";

type T = (de: string, en: string) => string;
type Mapping = { ssoGroup: string; workspaceId: string; role: "viewer" | "editor" | "owner" };
const DIRECTORY = "/api/admin/directory";
type FieldKey = "host" | "realm" | "slug" | "tenant" | "issuer";

function fieldLabel(t: T, key: FieldKey) {
  return {
    host: t("Server des Anbieters", "Provider's server"),
    realm: t("Realm", "Realm"),
    slug: t("Slug der Anwendung", "Application slug"),
    tenant: t("Mandanten-ID (Tenant)", "Tenant ID"),
    issuer: t("Issuer-Adresse", "Issuer URL"),
  }[key];
}
// Where the callback address goes at each provider, in one line.
function callbackWhere(t: T, preset: OidcPresetId) {
  return {
    keycloak: t("Keycloak: Clients → Client erstellen (OpenID Connect, „Client authentication“ an) → „Valid redirect URIs“.", "Keycloak: Clients → Create client (OpenID Connect, “Client authentication” on) → “Valid redirect URIs”."),
    authentik: t("Authentik: Anwendungen → Provider (OAuth2/OpenID, vertraulich) → „Redirect URIs/Origins“.", "Authentik: Applications → Providers (OAuth2/OpenID, confidential) → “Redirect URIs/Origins”."),
    entra: t("Entra ID: App-Registrierungen → Neue Registrierung → Umleitungs-URI „Web“; danach unter „Zertifikate & Geheimnisse“ einen geheimen Clientschlüssel erstellen.", "Entra ID: App registrations → New registration → redirect URI “Web”; then create a client secret under “Certificates & secrets”."),
    google: t("Google Cloud Console: APIs & Dienste → Anmeldedaten → OAuth-Client-ID (Webanwendung) → „Autorisierte Weiterleitungs-URIs“.", "Google Cloud Console: APIs & Services → Credentials → OAuth client ID (web application) → “Authorized redirect URIs”."),
    other: t("Beim Anbieter als Redirect- oder Callback-URI eines vertraulichen Clients (Authorization Code) eintragen.", "Enter it at the provider as the redirect or callback URI of a confidential client (authorization code)."),
  }[preset];
}
// Where the groups come from at each provider.
function groupsWhere(t: T, preset: OidcPresetId) {
  return {
    keycloak: t("Keycloak schickt Gruppen erst mit einem Mapper: Client scopes → …-dedicated → „Group Membership“, Token Claim Name „groups“, „Full group path“ aus.", "Keycloak sends groups only with a mapper: Client scopes → …-dedicated → “Group Membership”, token claim name “groups”, “Full group path” off."),
    authentik: t("Authentik schickt die Gruppen im Claim „groups“ (Scope „profile“).", "Authentik sends the groups in the claim “groups” (scope “profile”)."),
    entra: t("Entra ID: Tokenkonfiguration → Gruppenanspruch hinzufügen. Entra schickt die Objekt-IDs der Gruppen – trage die ID der Admin-Gruppe ein.", "Entra ID: Token configuration → Add groups claim. Entra sends the groups' object IDs – enter the admin group's ID."),
    google: t("Google schickt keine Gruppen. Admins machst du unter Benutzer zu Admins; eine Admin-Gruppe greift hier nicht.", "Google sends no groups. Make people admins under Users; an admin group does not apply here."),
    other: t("Der Anbieter muss die Gruppen in einem Claim schicken (meist „groups“).", "The provider must send the groups in a claim (usually “groups”)."),
  }[preset];
}
function problemText(t: T, problem: SsoDraftProblem) {
  return {
    issuer: t("Die Issuer-Adresse ist unvollständig oder keine https-Adresse.", "The issuer URL is incomplete or not an https address."),
    issuerHttp: t("Der Issuer muss über https erreichbar sein.", "The issuer must be reachable over https."),
    clientId: t("Die Client-ID fehlt.", "The client ID is missing."),
    clientSecret: t("Das Client-Secret fehlt.", "The client secret is missing."),
    ldapUrl: t("Die Server-Adresse beginnt mit ldap:// oder ldaps://, z. B. ldaps://ldap.example.org.", "The server address starts with ldap:// or ldaps://, e.g. ldaps://ldap.example.org."),
    baseDn: t("Der Basis-DN fehlt oder hat nicht die Form dc=example,dc=org.", "The base DN is missing or not of the form dc=example,dc=org."),
    bindDn: t("Der DN des Suchkontos hat nicht die Form cn=…,dc=….", "The search account's DN is not of the form cn=…,dc=…."),
    bindPassword: t("Das Passwort des Suchkontos fehlt.", "The search account's password is missing."),
  }[problem];
}
function ldapHint(t: T, problem: LdapProblem) {
  return {
    dns: t("Den Servernamen gibt es nicht – prüfe die Schreibweise in LDAP_URL.", "The server name does not exist – check the spelling in LDAP_URL."),
    unreachable: t("Der Server lehnt die Verbindung ab: Prüfe Port (389 bzw. 636 für ldaps://) und Firewall.", "The server refuses the connection: check the port (389, or 636 for ldaps://) and the firewall."),
    timeout: t("Der Server antwortet nicht – meist eine Firewall dazwischen.", "The server does not answer – usually a firewall in between."),
    certificate: t("Das Zertifikat wird nicht anerkannt: Gib die Zertifizierungsstelle in LDAP_TLS_CA an, bei anderem Namen LDAP_TLS_SERVERNAME.", "The certificate is not accepted: give the certificate authority in LDAP_TLS_CA, for another name LDAP_TLS_SERVERNAME."),
    encryption: t("Der Server verlangt Verschlüsselung: ldaps:// oder StartTLS einschalten.", "The server requires encryption: use ldaps:// or switch on StartTLS."),
    credentials: t("Das Suchkonto wird abgelehnt: DN und Passwort prüfen.", "The search account is refused: check DN and password."),
    base: t("Der Basis-DN existiert nicht oder ist für das Suchkonto nicht lesbar.", "The base DN does not exist or the search account cannot read it."),
    filter: t("Der Benutzerfilter ist ungültig – er braucht den Platzhalter {user}.", "The user filter is invalid – it needs the placeholder {user}."),
    notConfigured: t("Auf dem Server ist noch kein LDAP eingerichtet: erst die Zeilen eintragen und Flowplan neu starten.", "No LDAP is set up on the server yet: add the lines and restart Flowplan first."),
    other: t("Prüfe Adresse, Basis-DN und Suchkonto.", "Check address, base DN and search account."),
  }[problem];
}

export function SsoWizard({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { data, load } = useAdminData("base", "people");
  const [initial] = useState<SsoDraft>(() => ({ ...emptySsoDraft(), adminGroup: data?.adminGroup || DEFAULT_ADMIN_GROUP, passwordSignIn: data?.localLogin ?? true }));
  const [draft, setDraft] = useState<SsoDraft>(initial);
  const [mapping, setMapping] = useState<Mapping>({ ssoGroup: "", workspaceId: data?.workspaces?.[0]?.id ?? "", role: "editor" });
  const [directory, setDirectory] = useState<DirectoryOverview | null>(null);
  // afterRequest: the newest SCIM request before the token was created – the
  // test step shows only what arrived since, not an older provider's request.
  const [scimToken, setScimToken] = useState<{ name: string; token: string; afterRequest: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const loadDirectory = useCallback(async () => {
    try {
      setDirectory(await api<DirectoryOverview>(DIRECTORY));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void loadDirectory(), [loadDirectory]);
  const appUrl = directory ? appUrlOfScim(directory.scim.baseUrl) : typeof window === "undefined" ? "" : window.location.origin;
  const ssoAdminSeen = !!data?.ssoGroups?.some((r) => r.hasAdminGroup);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || !!mapping.ssoGroup.trim() || !!scimToken;
  const change = (patch: Partial<SsoDraft>) => {
    setFailure(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const directoryAct = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    setError("");
    try {
      const result = await api<DirectoryOverview & { token?: string }>(DIRECTORY, body);
      setDirectory({ scim: result.scim, ldap: result.ldap, contacts: result.contacts, proxy: result.proxy });
      return result;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  };
  const finish = async () => {
    if (busy) return;
    setFailure(null);
    if (mapping.ssoGroup.trim() && mapping.workspaceId) {
      setBusy("finish");
      try {
        await api("/api/command", { action: "admin.ssoMapping.add", workspaceId: mapping.workspaceId, ssoGroup: mapping.ssoGroup.trim(), role: mapping.role, groupId: null });
      } catch (e) {
        setFailure((e as Error).message);
        return;
      } finally {
        setBusy("");
      }
      void load();
    }
    showToast({ text: t("Die Einrichtung ist abgeschlossen.", "The setup is complete.") });
    onClose();
  };
  const lines = ssoEnvLines(draft);
  const steps: StepDialogStep[] = [
    { id: "kind", label: t("Art", "Kind"), content: <KindStep draft={draft} change={change} /> },
    { id: "address", label: t("Adresse", "Address"), content: <AddressStep draft={draft} appUrl={appUrl} scimBase={directory?.scim.baseUrl ?? ""} /> },
    {
      id: "connection",
      label: t("Verbindung", "Connection"),
      canContinue: draft.kind === "scim" ? true : !ssoDraftProblems(draft).length,
      content: (
        <ConnectionStep
          draft={draft}
          change={change}
          scimToken={scimToken}
          busy={busy}
          error={error}
          onCreateToken={async (name) => {
            const afterRequest = directory?.scim.requests[0]?.id ?? 0;
            const result = await directoryAct("token", { action: "scim.token.create", name });
            if (result?.token) setScimToken({ name, token: result.token, afterRequest });
          }}
        />
      ),
    },
    {
      id: "test",
      label: t("Test", "Test"),
      skippable: true,
      content: (
        <TestStep
          draft={draft}
          directory={directory}
          scimAfterRequest={scimToken?.afterRequest ?? null}
          oidcConfigured={!!data?.oidcConfigured}
          report={[...(data?.ssoGroups ?? [])].sort((a, b) => b.at - a.at)[0] ?? null}
          busy={busy}
          error={error}
          onLdapTest={async () => !!(await directoryAct("ldap", { action: "ldap.test" }))?.ldap.lastTest?.ok}
          onReload={async () => {
            setBusy("reload");
            await Promise.all([load(), loadDirectory()]);
            setBusy("");
          }}
        />
      ),
    },
    {
      id: "groups",
      label: t("Gruppen", "Groups"),
      skippable: true,
      content: <GroupsStep draft={draft} change={change} mapping={mapping} setMapping={setMapping} workspaces={data?.workspaces ?? []} />,
    },
    { id: "signin", label: t("Anmeldung", "Sign-in"), skippable: true, content: <SignInStep draft={draft} change={change} ssoAdminSeen={ssoAdminSeen} /> },
    {
      id: "summary",
      label: t("Zusammenfassung", "Summary"),
      content: <SummaryStep draft={draft} lines={lines} mapping={mapping} workspaces={data?.workspaces ?? []} scimToken={scimToken} ssoAdminSeen={ssoAdminSeen} />,
    },
  ];
  return (
    <StepDialog
      title={t("SSO / Verzeichnis einrichten", "Set up SSO / directory")}
      className="setup-wizard sso-wizard"
      steps={steps}
      step={step}
      onStepChange={(next) => {
        setError("");
        setStep(next);
      }}
      submitLabel={t("Fertig", "Done")}
      busy={!!busy}
      busyLabel={busy === "finish" ? t("Wird gespeichert …", "Saving …") : undefined}
      dirty={dirty}
      discardText={
        scimToken
          ? t("Schließen? Der SCIM-Token ist schon erstellt und bleibt gültig; was du sonst eingegeben hast, geht verloren.", "Close? The SCIM token is already created and stays valid; whatever else you entered will be lost.")
          : t("Verwerfen? Was du eingegeben hast, geht verloren – auch die Secrets, sie sind nirgends gespeichert.", "Discard? What you entered will be lost – the secrets too, they are stored nowhere.")
      }
      onSubmit={finish}
      onClose={onClose}
      note={
        failure && (
          <p className="step-dialog-failed" role="status">
            {failure} {t("Die Gruppen-Zuordnung wurde nicht gespeichert.", "The group mapping was not saved.")}{" "}
            {scimToken && <>{t("Der SCIM-Token ist erstellt.", "The SCIM token is created.")} </>}
            {t("Die Zeilen für die Umgebung speichert Flowplan nie – kopiere sie aus der Zusammenfassung.", "Flowplan never stores the environment lines – copy them from the summary.")}
          </p>
        )
      }
    />
  );
}

type StepProps = { draft: SsoDraft; change: (patch: Partial<SsoDraft>) => void };

function KindStep({ draft, change }: StepProps) {
  const t = useT();
  return (
    <div className="setup-step">
      <SetupTiles<SsoKind>
        legend={t("Wie sollen Personen hereinkommen?", "How should people come in?")}
        value={draft.kind}
        onChange={(kind) => change({ kind })}
        tiles={[
          { value: "oidc", icon: IdentificationCard, label: t("Single Sign-on (OIDC)", "Single sign-on (OIDC)"), description: t("Anmelden über Keycloak, Authentik, Entra ID, Google & Co.", "Sign in through Keycloak, Authentik, Entra ID, Google & co.") },
          { value: "ldap", icon: TreeStructure, label: t("LDAP-Verzeichnis", "LDAP directory"), description: t("Anmelden mit dem Verzeichnis-Passwort (Active Directory, OpenLDAP …).", "Sign in with the directory password (Active Directory, OpenLDAP …).") },
          { value: "scim", icon: UsersThree, label: "SCIM", description: t("Der Anbieter erstellt Konten und Gruppen und deaktiviert sie.", "The provider creates, updates and deactivates accounts and groups.") },
        ]}
      />
      {draft.kind === "oidc" && (
        <SetupTiles<OidcPresetId>
          legend={t("Welcher Anbieter?", "Which provider?")}
          value={draft.preset}
          onChange={(preset) => change({ preset })}
          tiles={OIDC_PRESETS.map((p) => ({
            value: p.id,
            icon: p.id === "entra" ? Buildings : p.id === "google" ? Cloud : p.id === "other" ? Key : IdentificationCard,
            label: p.id === "other" ? t("Anderer (OIDC)", "Other (OIDC)") : p.name,
          }))}
        />
      )}
      <p className="wizard-hint">
        {t(
          "SAML unterstützt Flowplan nicht – die meisten Anbieter (Keycloak, Authentik, Entra ID, Okta) bieten dieselbe Anwendung auch per OIDC an.",
          "Flowplan does not support SAML – most providers (Keycloak, Authentik, Entra ID, Okta) offer the same application over OIDC too.",
        )}
      </p>
    </div>
  );
}

function AddressStep({ draft, appUrl, scimBase }: { draft: SsoDraft; appUrl: string; scimBase: string }) {
  const t = useT();
  if (draft.kind === "ldap")
    return (
      <div className="setup-step">
        <p className="wizard-hint">
          {t(
            "LDAP braucht keine Rückleitungsadresse: Flowplan fragt das Verzeichnis selbst. Es muss nur vom Flowplan-Server aus erreichbar sein (Port 389, mit ldaps:// 636).",
            "LDAP needs no callback address: Flowplan asks the directory itself. It only has to be reachable from the Flowplan server (port 389, with ldaps:// 636).",
          )}
        </p>
      </div>
    );
  if (draft.kind === "scim")
    return (
      <div className="setup-step">
        <p className="wizard-hint">{t("Trage diese Adresse beim Anbieter als SCIM-Basis-URL (Tenant-URL) ein.", "Enter this address at the provider as the SCIM base URL (tenant URL).")}</p>
        <CopyValue label={t("SCIM-Basis-URL", "SCIM base URL")} value={scimBase} />
        <ul className="setup-list">
          <li>{t("Entra ID: Unternehmensanwendungen → Bereitstellung → Automatisch → Mandanten-URL.", "Entra ID: Enterprise applications → Provisioning → Automatic → Tenant URL.")}</li>
          <li>{t("Okta: Anwendung → Provisioning → SCIM connector base URL, Authentifizierung „HTTP Header“.", "Okta: application → Provisioning → SCIM connector base URL, authentication “HTTP Header”.")}</li>
          <li>{t("Authentik: Provider → SCIM-Provider → URL.", "Authentik: Providers → SCIM provider → URL.")}</li>
        </ul>
      </div>
    );
  return (
    <div className="setup-step">
      <p className="wizard-hint">{t("Der Anbieter schickt Personen nach der Anmeldung an diese Adresse zurück. Trage sie dort genau so ein:", "The provider sends people back to this address after signing in. Enter it there exactly like this:")}</p>
      <CopyValue label={t("Callback-URL", "Callback URL")} value={callbackUrl(appUrl)} />
      <p className="wizard-hint">{callbackWhere(t, draft.preset)}</p>
      <p className="wizard-hint">
        {t("Stimmt die Adresse nicht (z. B. hinter einem Proxy), prüfe APP_URL in der Umgebung – sie muss die Adresse sein, unter der Flowplan im Browser erreichbar ist.", "If the address is wrong (e.g. behind a proxy), check APP_URL in the environment – it must be the address at which Flowplan is reached in the browser.")}
      </p>
    </div>
  );
}

function ConnectionStep({
  draft,
  change,
  scimToken,
  busy,
  error,
  onCreateToken,
}: StepProps & { scimToken: { name: string; token: string } | null; busy: string; error: string; onCreateToken: (name: string) => Promise<void> }) {
  const t = useT();
  const [tokenName, setTokenName] = useState("");
  // What is wrong with a field is said once it was left.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const preset = oidcPreset(draft.preset);
  // The issuer is made of the preset's fields: the first empty one is meant.
  const issuerField = preset.fields.find((key) => !draft.fields[key]?.trim()) ?? preset.fields[0];
  const problems = ssoDraftProblems(draft).map((problem) => ({ problem, field: problem === "issuer" || problem === "issuerHttp" ? (issuerField ?? "") : problem }));
  const shown = problems.filter(({ field }) => left.has(field));
  const tied = (field: FieldKey | SsoDraftProblem) => ({
    onBlur: () => setLeft((now) => new Set(now).add(field)),
    ...invalid(`sso-problem-${field}`, shown.some((p) => p.field === field)),
  });
  if (draft.kind === "scim")
    return (
      <div className="setup-step">
        <p className="wizard-hint">
          {t(
            "Der Anbieter meldet sich mit einem Token an. Er wird nur einmal angezeigt – trag ihn gleich beim Anbieter als Bearer-Token (Geheimes Token) ein.",
            "The provider signs in with a token. It is shown only once – enter it right away at the provider as the bearer token (secret token).",
          )}
        </p>
        {scimToken ? (
          <SetupNote tone="ok" title={t(`Token „${scimToken.name}“ erstellt – jetzt kopieren, er wird nicht noch einmal angezeigt.`, `Token “${scimToken.name}” created – copy it now, it is not shown again.`)}>
            <CopyValue label={t("Token", "Token")} value={scimToken.token} copyLabel={t("SCIM-Token kopieren", "Copy SCIM token")} />
          </SetupNote>
        ) : (
          <div className="setup-fields">
            <label className="wide">
              {t("Name des Anbieters", "Provider's name")}
              <input value={tokenName} maxLength={80} placeholder={t("z. B. Entra ID", "e.g. Entra ID")} onChange={(e) => setTokenName(e.target.value)} />
            </label>
            <div className="setup-inline">
              <button type="button" className="button primary" disabled={!!busy || !tokenName.trim()} onClick={() => void onCreateToken(tokenName.trim())}>
                <Key size={16} aria-hidden /> {busy === "token" ? t("Erstellt …", "Creating …") : t("Token erstellen", "Create token")}
              </button>
            </div>
          </div>
        )}
        {error && <SetupNote tone="error" title={error} />}
      </div>
    );
  const field = (key: FieldKey) => (
    <label key={key} className={key === "issuer" ? "wide" : undefined}>
      {fieldLabel(t, key)}
      <input value={draft.fields[key] ?? ""} spellCheck={false} autoComplete="off" placeholder={preset.examples[key]} {...tied(key)} onChange={(e) => change({ fields: { ...draft.fields, [key]: e.target.value } })} />
    </label>
  );
  return (
    <div className="setup-step">
      {draft.kind === "oidc" ? (
        <>
          <div className="setup-fields">
            {preset.fields.map(field)}
            <label className="wide">
              {t("Client-ID", "Client ID")}
              <input {...tied("clientId")} value={draft.clientId} spellCheck={false} autoComplete="off" onChange={(e) => change({ clientId: e.target.value })} />
            </label>
            <label className="wide">
              {t("Client-Secret", "Client secret")}
              <input {...tied("clientSecret")} type="password" value={draft.clientSecret} autoComplete="new-password" onChange={(e) => change({ clientSecret: e.target.value })} />
              <small>{t("Bleibt in diesem Browser: Flowplan speichert es nicht und schickt es nirgendwohin. Es kommt nur in die Zeilen, die du kopierst.", "Stays in this browser: Flowplan does not store it or send it anywhere. It only goes into the lines you copy.")}</small>
            </label>
          </div>
          {preset.fields.length > 0 && preset.id !== "other" && oidcIssuer(draft.preset, draft.fields) && <CopyValue label={t("Issuer", "Issuer")} value={oidcIssuer(draft.preset, draft.fields)} />}
        </>
      ) : (
        <div className="setup-fields">
          <label className="wide">
            {t("Server", "Server")}
            <input {...tied("ldapUrl")} value={draft.ldapUrl} spellCheck={false} autoComplete="off" placeholder="ldaps://ldap.example.org" onChange={(e) => change({ ldapUrl: e.target.value })} />
          </label>
          <div className="setup-switch-row setup-field wide">
            <span>
              StartTLS
              <small>{t("Für ldap:// mit Verschlüsselung; bei ldaps:// aus lassen.", "For ldap:// with encryption; leave off with ldaps://.")}</small>
            </span>
            <Switch checked={draft.ldapStartTls} label="StartTLS" onChange={(ldapStartTls) => change({ ldapStartTls })} />
          </div>
          <label className="wide">
            {t("Basis-DN", "Base DN")}
            <input {...tied("baseDn")} value={draft.baseDn} spellCheck={false} autoComplete="off" placeholder="dc=example,dc=org" onChange={(e) => change({ baseDn: e.target.value })} />
          </label>
          <label>
            {t("Suchkonto (Bind-DN)", "Search account (bind DN)")}
            <input {...tied("bindDn")} value={draft.bindDn} spellCheck={false} autoComplete="off" placeholder="cn=flowplan,ou=services,dc=example,dc=org" onChange={(e) => change({ bindDn: e.target.value })} />
            <small>{t("Leer: anonyme Suche.", "Empty: anonymous search.")}</small>
          </label>
          <label>
            {t("Passwort des Suchkontos", "Search account's password")}
            <input {...tied("bindPassword")} type="password" value={draft.bindPassword} autoComplete="new-password" onChange={(e) => change({ bindPassword: e.target.value })} />
            <small>{t("Bleibt in diesem Browser – nur in den Zeilen, die du kopierst.", "Stays in this browser – only in the lines you copy.")}</small>
          </label>
          <label className="wide">
            {t("Benutzerfilter", "User filter")}
            <input value={draft.userFilter} spellCheck={false} autoComplete="off" placeholder={DEFAULT_LDAP_FILTER} onChange={(e) => change({ userFilter: e.target.value })} />
            <small>{t("{user} ist der Anmeldename. Active Directory: (sAMAccountName={user}).", "{user} is the sign-in name. Active Directory: (sAMAccountName={user}).")}</small>
          </label>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="setup-list setup-field-error" role="status">
          {shown.map(({ problem, field }) => (
            <li key={problem} id={`sso-problem-${field}`}>
              {problemText(t, problem)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TestStep({
  draft,
  directory,
  scimAfterRequest,
  oidcConfigured,
  report,
  busy,
  error,
  onLdapTest,
  onReload,
}: {
  draft: SsoDraft;
  directory: DirectoryOverview | null;
  scimAfterRequest: number | null;
  oidcConfigured: boolean;
  report: { at: number; claim: string; claimMissing: boolean | null; groupCount: number; adminGroup: string; hasAdminGroup: boolean } | null;
  busy: string;
  error: string;
  onLdapTest: () => Promise<boolean>;
  onReload: () => Promise<void>;
}) {
  const t = useT();
  const lines = ssoEnvLines(draft);
  const reload = (
    <button type="button" className="button" disabled={!!busy} onClick={() => void onReload()}>
      {busy === "reload" ? t("Wird geladen …", "Loading …") : t("Erneut prüfen", "Check again")}
    </button>
  );
  if (draft.kind === "scim") {
    const latest = directory?.scim.requests.find((r) => scimAfterRequest === null || r.id > scimAfterRequest);
    return (
      <div className="setup-step">
        <p className="wizard-hint">
          {t(
            "Starte beim Anbieter „Verbindung testen“ oder die Bereitstellung. Hier siehst du, ob seine Anfragen ankommen.",
            "Start “Test connection” or the provisioning at the provider. Here you see whether its requests arrive.",
          )}
        </p>
        <div className="setup-inline">{reload}</div>
        {latest ? (
          <SetupNote
            tone={latest.status < 400 ? "ok" : "error"}
            title={latest.status < 400 ? t("Die letzte SCIM-Anfrage hat geklappt", "The latest SCIM request worked") : t(`Die letzte SCIM-Anfrage schlug fehl (${latest.status})`, `The latest SCIM request failed (${latest.status})`)}
          >
            <p>
              <code>
                {latest.method} {latest.path}
              </code>{" "}
              {latest.detail}
            </p>
            {latest.status === 401 && <p>{t("Der Token stimmt nicht – kopiere ihn neu oder erstelle einen neuen.", "The token is wrong – copy it again or create a new one.")}</p>}
          </SetupNote>
        ) : (
          <SetupNote tone="info" title={t("Noch keine SCIM-Anfrage angekommen.", "No SCIM request has arrived yet.")} />
        )}
      </div>
    );
  }
  const env = <CopyBlock label={t("Zeilen für die Umgebung (.env)", "Lines for the environment (.env)")} shown={envText(lines, true)} copied={envText(lines, false)} copyLabel={t("Kopieren", "Copy")} />;
  const steps = (
    <ol className="setup-list">
      <li>{t("Trage die Zeilen in die Umgebung ein (.env oder compose.yaml).", "Add the lines to the environment (.env or compose.yaml).")}</li>
      <li>{t("Starte Flowplan neu.", "Restart Flowplan.")}</li>
      {draft.kind === "oidc" ? (
        <li>{t("Melde dich in einem privaten Fenster mit „Mit SSO anmelden“ an – als jemand aus der Admin-Gruppe.", "Sign in with “Sign in with SSO” in a private window – as someone in the admin group.")}</li>
      ) : (
        <li>{t("Teste hier die Verbindung.", "Test the connection here.")}</li>
      )}
    </ol>
  );
  if (draft.kind === "ldap") {
    const ldap = directory?.ldap;
    const last = ldap?.lastTest;
    return (
      <div className="setup-step">
        <p className="wizard-hint">{t("Getestet wird, was gerade in der Umgebung steht – die Werte von eben wirken erst nach einem Neustart.", "What is in the environment right now is tested – the values from before take effect only after a restart.")}</p>
        {steps}
        {env}
        {ldap?.configured ? (
          <>
            <CopyValue label={t("Jetzt eingerichtet", "Set up now")} value={ldap.url} />
            <div className="setup-inline">
              <ConfirmButton className="button" disabled={!!busy} icon={<Plugs size={16} aria-hidden />} done={t("Verbunden", "Connected")} onClick={onLdapTest}>
                {t("Verbindung testen", "Test connection")}
              </ConfirmButton>
            </div>
            {last &&
              (last.ok ? (
                <SetupNote tone="ok" title={t(`Verbunden (${last.ms} ms)`, `Connected (${last.ms} ms)`)} />
              ) : (
                <SetupNote tone="error" title={last.error}>
                  <p>{ldapHint(t, ldapProblem(last.error))}</p>
                </SetupNote>
              ))}
          </>
        ) : (
          <SetupNote tone="info" title={t("Auf dem Server ist noch kein LDAP eingerichtet.", "No LDAP is set up on the server yet.")}>
            <p>{t("Nach dem Neustart kannst du hier – oder auf der Karte „LDAP-Verzeichnis“ – die Verbindung testen.", "After the restart you can test the connection here – or on the “LDAP directory” card.")}</p>
          </SetupNote>
        )}
        {error && <SetupNote tone="error" title={error} />}
        <div className="setup-inline">{reload}</div>
      </div>
    );
  }
  return (
    <div className="setup-step">
      <p className="wizard-hint">{t("Die Werte wirken, sobald sie in der Umgebung stehen und Flowplan neu gestartet ist. Danach zeigt dieser Schritt die letzte SSO-Anmeldung.", "The values take effect once they are in the environment and Flowplan was restarted. Then this step shows the latest SSO sign-in.")}</p>
      {steps}
      {env}
      {!oidcConfigured ? (
        <SetupNote tone="info" title={t("SSO ist auf dieser Instanz noch nicht eingerichtet.", "SSO is not set up on this instance yet.")} />
      ) : !report ? (
        <SetupNote tone="info" title={t("SSO ist eingerichtet – es hat sich aber noch niemand darüber angemeldet.", "SSO is set up – but nobody has signed in through it yet.")} />
      ) : report.claimMissing ? (
        <SetupNote tone="warn" title={t(`Die letzte SSO-Anmeldung kam ohne den Claim „${report.claim}“.`, `The latest SSO sign-in came without the claim “${report.claim}”.`)}>
          <p>{groupsWhere(t, draft.preset)}</p>
        </SetupNote>
      ) : report.hasAdminGroup ? (
        <SetupNote tone="ok" title={t("Die letzte SSO-Anmeldung kam mit der Admin-Gruppe.", "The latest SSO sign-in came with the admin group.")}>
          <p>{t(`${report.groupCount} Gruppen im Claim „${report.claim}“, darunter „${report.adminGroup}“.`, `${report.groupCount} groups in the claim “${report.claim}”, “${report.adminGroup}” among them.`)}</p>
        </SetupNote>
      ) : (
        <SetupNote tone="warn" title={t("Die letzte SSO-Anmeldung kam ohne die Admin-Gruppe.", "The latest SSO sign-in came without the admin group.")}>
          <p>
            {t(
              `${report.groupCount} Gruppen im Claim „${report.claim}“, aber nicht „${report.adminGroup}“. Gruppen werden genau verglichen – „/Admins“ ist nicht „Admins“.`,
              `${report.groupCount} groups in the claim “${report.claim}”, but not “${report.adminGroup}”. Groups are compared exactly – “/Admins” is not “Admins”.`,
            )}
          </p>
        </SetupNote>
      )}
      <div className="setup-inline">{reload}</div>
    </div>
  );
}

function GroupsStep({
  draft,
  change,
  mapping,
  setMapping,
  workspaces,
}: StepProps & { mapping: Mapping; setMapping: (m: Mapping) => void; workspaces: { id: string; name: string }[] }) {
  const t = useT();
  const groups = draft.kind !== "oidc" || oidcPreset(draft.preset).groups;
  return (
    <div className="setup-step">
      {draft.kind === "oidc" && <p className="wizard-hint">{groupsWhere(t, draft.preset)}</p>}
      {draft.kind !== "scim" && groups && (
        <div className="setup-fields">
          <label>
            {t("Admin-Gruppe", "Admin group")}
            <input value={draft.adminGroup} spellCheck={false} autoComplete="off" placeholder={DEFAULT_ADMIN_GROUP} onChange={(e) => change({ adminGroup: e.target.value })} />
            <small>{t("Wer in dieser Gruppe ist, verwaltet die Instanz.", "Whoever is in this group administers the instance.")}</small>
          </label>
          {draft.kind === "oidc" ? (
            <label>
              {t("Claim mit den Gruppen", "Claim with the groups")}
              <input value={draft.groupsClaim} spellCheck={false} autoComplete="off" placeholder={DEFAULT_GROUPS_CLAIM} onChange={(e) => change({ groupsClaim: e.target.value })} />
            </label>
          ) : (
            <label>
              {t("Attribut mit den Gruppen", "Attribute with the groups")}
              <input value={draft.groupAttribute} spellCheck={false} autoComplete="off" placeholder={DEFAULT_LDAP_GROUP_ATTRIBUTE} onChange={(e) => change({ groupAttribute: e.target.value })} />
            </label>
          )}
          {draft.kind === "oidc" && (
            <label className="wide">
              {t("Nur diese Gruppe darf sich anmelden (optional)", "Only this group may sign in (optional)")}
              <input value={draft.allowedGroup} spellCheck={false} autoComplete="off" onChange={(e) => change({ allowedGroup: e.target.value })} />
            </label>
          )}
        </div>
      )}
      <section aria-labelledby="sso-wizard-mapping">
        <h4 id="sso-wizard-mapping">{t("Gruppe einem Arbeitsbereich zuordnen (optional)", "Map a group to a workspace (optional)")}</h4>
        <p className="wizard-hint">
          {t(
            "Wer in der Gruppe ist, bekommt bei jeder Anmeldung die Rolle im Arbeitsbereich. Weitere Zuordnungen machst du später unter „SSO-Gruppen zentral zuordnen“.",
            "Whoever is in the group gets the role in the workspace at every sign-in. Add more mappings later under “Map SSO groups centrally”.",
          )}
        </p>
        <div className="setup-fields">
          <label>
            {t("Gruppe beim Anbieter", "Group at the provider")}
            <input value={mapping.ssoGroup} spellCheck={false} autoComplete="off" maxLength={200} placeholder={t("z. B. team-design", "e.g. team-design")} onChange={(e) => setMapping({ ...mapping, ssoGroup: e.target.value })} />
          </label>
          <label>
            {t("Arbeitsbereich", "Workspace")}
            <Select value={mapping.workspaceId} onChange={(e) => setMapping({ ...mapping, workspaceId: e.target.value })}>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            {t("Rolle", "Role")}
            <Select value={mapping.role} onChange={(e) => setMapping({ ...mapping, role: e.target.value as Mapping["role"] })}>
              <option value="viewer">{t("Ansehen", "View||role")}</option>
              <option value="editor">{t("Bearbeiten", "Edit")}</option>
              <option value="owner">{t("Eigentümer", "Owner")}</option>
            </Select>
          </label>
        </div>
      </section>
    </div>
  );
}

function SignInStep({ draft, change, ssoAdminSeen }: StepProps & { ssoAdminSeen: boolean }) {
  const t = useT();
  const risk = lockoutRisk(draft, ssoAdminSeen);
  if (draft.kind === "scim")
    return (
      <div className="setup-step">
        <p className="wizard-hint">
          {t(
            "SCIM erstellt Konten – anmelden tun sich die Personen über SSO. Richte dafür zusätzlich OIDC ein, falls das noch fehlt (diesen Assistenten noch einmal mit „Single Sign-on“).",
            "SCIM creates the accounts – people sign in through SSO. Set up OIDC for that as well if it is still missing (this wizard once more with “Single sign-on”).",
          )}
        </p>
      </div>
    );
  return (
    <div className="setup-step">
      <p className="wizard-hint">{t("Auf der Anmeldeseite heißt der Knopf „Mit SSO anmelden“; einen eigenen Text gibt es dafür nicht.", "On the sign-in page the button reads “Sign in with SSO”; there is no custom text for it.")}</p>
      {draft.kind === "oidc" && (
        <>
          <div className="setup-switch-row">
            <span>
              {t("Konten automatisch erstellen", "Create accounts automatically")}
              <small>{t("Aus: SSO-Anmeldungen kommen nur in Konten, die es schon gibt (eingeladen, per SCIM oder verbunden).", "Off: SSO sign-ins only reach accounts that exist already (invited, through SCIM or connected).")}</small>
            </span>
            <Switch checked={draft.newAccounts} label={t("Konten automatisch erstellen", "Create accounts automatically")} onChange={(newAccounts) => change({ newAccounts })} />
          </div>
          <div className="setup-switch-row">
            <span>
              {t("Verbundene Konten nur noch über SSO", "Connected accounts only through SSO")}
              <small>{t("Wer sein Konto mit SSO verbunden hat, meldet sich nicht mehr mit Passwort an.", "Whoever connected their account to SSO no longer signs in with a password.")}</small>
            </span>
            <Switch checked={draft.linkedSsoOnly} label={t("Verbundene Konten nur noch über SSO", "Connected accounts only through SSO")} onChange={(linkedSsoOnly) => change({ linkedSsoOnly })} />
          </div>
        </>
      )}
      <div className="setup-switch-row">
        <span>
          {t("Anmeldung mit E-Mail und Passwort", "Sign-in with e-mail and password")}
          <small>{t("Aus: Nur noch über SSO oder das Verzeichnis – auch für Admins.", "Off: only through SSO or the directory – for admins too.")}</small>
        </span>
        <Switch checked={draft.passwordSignIn} label={t("Anmeldung mit E-Mail und Passwort", "Sign-in with e-mail and password")} onChange={(passwordSignIn) => change({ passwordSignIn })} />
      </div>
      {risk && (
        <SetupNote tone="warn" title={t("Vorsicht: Damit kannst du dich aussperren.", "Careful: this can lock you out.")}>
          <p>
            {risk === "noGroups"
              ? t(
                  "Dieser Anbieter schickt keine Gruppen – über SSO wird niemand Admin. Lass die Passwort-Anmeldung an, bis ein Admin-Konto mit SSO verbunden ist.",
                  "This provider sends no groups – nobody becomes an admin through SSO. Keep password sign-in on until an admin account is connected to SSO.",
                )
              : risk === "noAdminGroup"
                ? t("Ohne Admin-Gruppe wird über SSO niemand Admin. Trag im Schritt „Gruppen“ eine ein.", "Without an admin group nobody becomes an admin through SSO. Enter one in the “Groups” step.")
                : t(
                    "Bisher hat sich noch niemand mit der Admin-Gruppe über SSO angemeldet. Schalte die Passwort-Anmeldung erst aus, wenn das in einem privaten Fenster geklappt hat (Schritt „Test“).",
                    "Nobody has signed in through SSO with the admin group so far. Switch password sign-in off only once that worked in a private window (the “Test” step).",
                  )}
          </p>
        </SetupNote>
      )}
    </div>
  );
}

function SummaryStep({
  draft,
  lines,
  mapping,
  workspaces,
  scimToken,
  ssoAdminSeen,
}: {
  draft: SsoDraft;
  lines: ReturnType<typeof ssoEnvLines>;
  mapping: Mapping;
  workspaces: { id: string; name: string }[];
  scimToken: { name: string } | null;
  ssoAdminSeen: boolean;
}) {
  const t = useT();
  const kind = draft.kind === "oidc" ? `${t("Single Sign-on (OIDC)", "Single sign-on (OIDC)")} · ${oidcPreset(draft.preset).id === "other" ? t("Anderer (OIDC)", "Other (OIDC)") : oidcPreset(draft.preset).name}` : draft.kind === "ldap" ? t("LDAP-Verzeichnis", "LDAP directory") : "SCIM";
  const roleName = mapping.role === "owner" ? t("Eigentümer", "Owner") : mapping.role === "editor" ? t("Bearbeiten", "Edit") : t("Ansehen", "View||role");
  const rows: SummaryRow[] = [
    { label: t("Art", "Kind"), value: kind, state: "ok" },
    ...(draft.kind === "oidc" ? [{ label: t("Issuer", "Issuer"), value: oidcIssuer(draft.preset, draft.fields) || "–", state: "ok" as const }] : []),
    ...(draft.kind === "ldap" ? [{ label: t("Server", "Server"), value: draft.ldapUrl.trim() || "–", state: "ok" as const }] : []),
    ...(draft.kind === "scim"
      ? [{ label: t("SCIM-Token", "SCIM token"), value: scimToken ? t(`„${scimToken.name}“ – erstellt`, `“${scimToken.name}” – created`) : t("Keiner erstellt", "None created"), state: scimToken ? ("ok" as const) : ("warn" as const) }]
      : [{ label: t("Admin-Gruppe", "Admin group"), value: draft.adminGroup.trim() || "–", state: draft.adminGroup.trim() ? ("ok" as const) : ("skip" as const) }]),
    {
      label: t("Zuordnung", "Mapping"),
      value: mapping.ssoGroup.trim() ? `${mapping.ssoGroup.trim()} → ${workspaces.find((w) => w.id === mapping.workspaceId)?.name ?? "?"} (${roleName}) · ${t("wird mit „Fertig“ gespeichert", "saved with “Done”")}` : t("Keine", "None"),
      state: mapping.ssoGroup.trim() ? "todo" : "skip",
    },
    ...(draft.kind !== "scim"
      ? [
          {
            label: t("Passwort-Anmeldung", "Password sign-in"),
            value: draft.passwordSignIn ? t("Bleibt an", "Stays on") : t("Aus", "Off"),
            state: !draft.passwordSignIn && lockoutRisk(draft, ssoAdminSeen) ? ("warn" as const) : ("ok" as const),
          },
        ]
      : []),
  ];
  return (
    <div className="setup-step">
      <SetupSummary rows={rows} />
      {lines.length > 0 && (
        <>
          <CopyBlock label={t("Zeilen für die Umgebung (.env)", "Lines for the environment (.env)")} shown={envText(lines, true)} copied={envText(lines, false)} copyLabel={t("Kopieren", "Copy")} />
          <SetupNote tone="info" title={t("Diese Zeilen speichert Flowplan nicht.", "Flowplan does not store these lines.")}>
            <p>
              {t(
                "Trag sie in die Umgebung ein und starte Flowplan neu. Die Secrets sind hier verdeckt; „Kopieren“ übernimmt sie, wie du sie eingegeben hast.",
                "Add them to the environment and restart Flowplan. The secrets are hidden here; “Copy” takes them as you entered them.",
              )}
            </p>
          </SetupNote>
        </>
      )}
    </div>
  );
}
