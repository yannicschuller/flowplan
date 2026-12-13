// "SSO / Verzeichnis einrichten" (modules/settings/ui/sso-wizard.tsx): the pure parts
// of the wizard. Single sign-on (OIDC) and the LDAP directory are configured
// through the environment (modules/auth/oidc.ts, modules/auth/ldap.ts) – no admin endpoint
// stores them – so the wizard builds the lines to put into the .env file or
// the container's environment, from presets for the common providers;
// SCIM tokens and the central SSO group mappings are made through the
// existing admin commands. Secrets typed here stay in the browser: they go
// into the lines only when copied (the shown lines mask them), never to the
// server, never into a log.

export type SsoKind = "oidc" | "ldap" | "scim";
export const SSO_KINDS: SsoKind[] = ["oidc", "ldap", "scim"];
export type OidcPresetId = "keycloak" | "authentik" | "entra" | "google" | "other";
export const DEFAULT_SCOPES = "openid profile email groups";
export const DEFAULT_GROUPS_CLAIM = "groups";
export const DEFAULT_ADMIN_GROUP = "flowplan-admins";
export const DEFAULT_LDAP_FILTER = "(|(uid={user})(mail={user}))";
export const DEFAULT_LDAP_GROUP_ATTRIBUTE = "memberOf";

export type OidcPreset = {
  id: OidcPresetId;
  name: string;
  // The fields the issuer is made of, in order ("host", "realm", …); none:
  // a fixed issuer; ["issuer"]: typed as a whole.
  fields: ("host" | "realm" | "slug" | "tenant" | "issuer")[];
  // Placeholders of the fields, as an example.
  examples: Partial<Record<"host" | "realm" | "slug" | "tenant" | "issuer", string>>;
  // Scopes when the provider refuses the default's "groups" scope.
  scopes?: string;
  // Whether the provider can send groups at all (Google cannot).
  groups: boolean;
};
export const OIDC_PRESETS: OidcPreset[] = [
  { id: "keycloak", name: "Keycloak", fields: ["host", "realm"], examples: { host: "sso.example.org", realm: "main" }, groups: true },
  { id: "authentik", name: "Authentik", fields: ["host", "slug"], examples: { host: "auth.example.org", slug: "flowplan" }, groups: true },
  { id: "entra", name: "Microsoft Entra ID", fields: ["tenant"], examples: { tenant: "00000000-0000-0000-0000-000000000000" }, scopes: "openid profile email", groups: true },
  { id: "google", name: "Google", fields: [], examples: {}, scopes: "openid profile email", groups: false },
  { id: "other", name: "OIDC", fields: ["issuer"], examples: { issuer: "https://login.example.org" }, groups: true },
];
export const oidcPreset = (id: OidcPresetId) => OIDC_PRESETS.find((p) => p.id === id) ?? OIDC_PRESETS[OIDC_PRESETS.length - 1];

// A host as typed, without scheme, path or trailing dot.
const bareHost = (value: string) =>
  value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");

// The issuer of a preset from its fields: Keycloak https://host/realms/realm,
// Authentik https://host/application/o/slug/, Entra ID
// https://login.microsoftonline.com/tenant/v2.0, Google
// https://accounts.google.com; "other" as typed.
export function oidcIssuer(preset: OidcPresetId, fields: Partial<Record<"host" | "realm" | "slug" | "tenant" | "issuer", string>>) {
  const f = (key: keyof typeof fields) => (fields[key] ?? "").trim();
  switch (preset) {
    case "keycloak":
      return f("host") && f("realm") ? `https://${bareHost(f("host"))}/realms/${encodeURIComponent(f("realm"))}` : "";
    case "authentik":
      return f("host") && f("slug") ? `https://${bareHost(f("host"))}/application/o/${encodeURIComponent(f("slug"))}/` : "";
    case "entra":
      return f("tenant") ? `https://login.microsoftonline.com/${encodeURIComponent(f("tenant"))}/v2.0` : "";
    case "google":
      return "https://accounts.google.com";
    default:
      return f("issuer");
  }
}

// Whether an issuer can work: https (http only on this machine, as
// modules/auth/oidc.ts allows it outside production with OIDC_ALLOW_LOCAL_HTTP).
export function issuerProblem(issuer: string): "empty" | "invalid" | "http" | null {
  if (!issuer.trim()) return "empty";
  let url: URL;
  try {
    url = new URL(issuer.trim());
  } catch {
    return "invalid";
  }
  if (url.protocol === "https:") return url.hostname.includes(".") || url.hostname === "localhost" ? null : "invalid";
  if (url.protocol === "http:") return "http";
  return "invalid";
}

export function ldapUrlProblem(url: string): "empty" | "invalid" | null {
  if (!url.trim()) return "empty";
  return /^ldaps?:\/\/[^\s/:]+(:\d{1,5})?\/?$/i.test(url.trim()) ? null : "invalid";
}
// A DN needs at least one attribute=value pair.
export const dnProblem = (dn: string, required: boolean): "empty" | "invalid" | null =>
  !dn.trim() ? (required ? "empty" : null) : /^[A-Za-z][\w-]*=[^,]+(,\s*[A-Za-z][\w-]*=[^,]+)*$/.test(dn.trim()) ? null : "invalid";

export type SsoDraft = {
  kind: SsoKind;
  preset: OidcPresetId;
  fields: Partial<Record<"host" | "realm" | "slug" | "tenant" | "issuer", string>>;
  clientId: string;
  clientSecret: string;
  ldapUrl: string;
  ldapStartTls: boolean;
  baseDn: string;
  bindDn: string;
  bindPassword: string;
  userFilter: string;
  groupAttribute: string;
  groupsClaim: string;
  adminGroup: string;
  allowedGroup: string;
  newAccounts: boolean;
  passwordSignIn: boolean;
  linkedSsoOnly: boolean;
};
export function emptySsoDraft(kind: SsoKind = "oidc"): SsoDraft {
  return {
    kind,
    preset: "keycloak",
    fields: {},
    clientId: "",
    clientSecret: "",
    ldapUrl: "",
    ldapStartTls: false,
    baseDn: "",
    bindDn: "",
    bindPassword: "",
    userFilter: "",
    groupAttribute: "",
    groupsClaim: "",
    adminGroup: DEFAULT_ADMIN_GROUP,
    allowedGroup: "",
    newAccounts: true,
    passwordSignIn: true,
    linkedSsoOnly: false,
  };
}

export type EnvLine = { name: string; value: string; secret?: boolean };
// The lines of the environment for a draft: only what differs from the
// defaults, besides the required ones. Empty for SCIM (nothing to set).
export function ssoEnvLines(draft: SsoDraft): EnvLine[] {
  const lines: EnvLine[] = [];
  const add = (name: string, value: string, secret = false) => lines.push({ name, value, ...(secret && { secret }) });
  if (draft.kind === "scim") return lines;
  if (draft.kind === "oidc") {
    const preset = oidcPreset(draft.preset);
    add("OIDC_ISSUER", oidcIssuer(draft.preset, draft.fields));
    add("OIDC_CLIENT_ID", draft.clientId.trim());
    add("OIDC_CLIENT_SECRET", draft.clientSecret, true);
    if (preset.scopes) add("OIDC_SCOPES", preset.scopes);
    if (draft.groupsClaim.trim() && draft.groupsClaim.trim() !== DEFAULT_GROUPS_CLAIM) add("OIDC_GROUPS_CLAIM", draft.groupsClaim.trim());
    if (draft.allowedGroup.trim()) add("OIDC_ALLOWED_GROUP", draft.allowedGroup.trim());
    if (!draft.newAccounts) add("OIDC_NEW_ACCOUNTS", "false");
    if (draft.linkedSsoOnly) add("OIDC_LINKED_SSO_ONLY", "true");
  } else {
    add("LDAP_URL", draft.ldapUrl.trim());
    add("LDAP_BASE_DN", draft.baseDn.trim());
    if (draft.bindDn.trim()) {
      add("LDAP_BIND_DN", draft.bindDn.trim());
      add("LDAP_BIND_PASSWORD", draft.bindPassword, true);
    }
    if (draft.ldapStartTls) add("LDAP_STARTTLS", "true");
    if (draft.userFilter.trim() && draft.userFilter.trim() !== DEFAULT_LDAP_FILTER) add("LDAP_USER_FILTER", draft.userFilter.trim());
    if (draft.groupAttribute.trim() && draft.groupAttribute.trim() !== DEFAULT_LDAP_GROUP_ATTRIBUTE) add("LDAP_GROUP_ATTRIBUTE", draft.groupAttribute.trim());
  }
  // The admin group counts for SSO and LDAP sign-ins alike (modules/auth/auth.ts).
  if (draft.adminGroup.trim() && draft.adminGroup.trim() !== DEFAULT_ADMIN_GROUP) add("OIDC_ADMIN_GROUP", draft.adminGroup.trim());
  if (!draft.passwordSignIn) add("FLOWPLAN_LOCAL_LOGIN", "false");
  return lines;
}

// A value as an .env line takes it: plain where that is safe, otherwise in
// single quotes (double quotes when it holds a single quote).
export function envValue(value: string) {
  if (/^[A-Za-z0-9_.:/@+,=-]*$/.test(value)) return value;
  return value.includes("'") ? JSON.stringify(value) : `'${value}'`;
}
// The block of lines: `mask` hides the secrets (what is shown); the copy
// takes them as typed (an empty secret stays a placeholder to fill in).
export function envText(lines: EnvLine[], mask: boolean) {
  return lines
    .map(({ name, value, secret }) => `${name}=${secret ? (value ? (mask ? "••••••••" : envValue(value)) : "<…>") : envValue(value)}`)
    .join("\n");
}

export type SsoDraftProblem = "issuer" | "issuerHttp" | "clientId" | "clientSecret" | "ldapUrl" | "baseDn" | "bindDn" | "bindPassword";
// What is still missing or wrong on the connection step.
export function ssoDraftProblems(draft: SsoDraft): SsoDraftProblem[] {
  const problems: SsoDraftProblem[] = [];
  if (draft.kind === "oidc") {
    const issuer = issuerProblem(oidcIssuer(draft.preset, draft.fields));
    if (issuer === "http") problems.push("issuerHttp");
    else if (issuer) problems.push("issuer");
    if (!draft.clientId.trim()) problems.push("clientId");
    // A public client has no secret; every preset here uses a confidential one.
    if (!draft.clientSecret) problems.push("clientSecret");
  } else if (draft.kind === "ldap") {
    if (ldapUrlProblem(draft.ldapUrl)) problems.push("ldapUrl");
    if (dnProblem(draft.baseDn, true)) problems.push("baseDn");
    if (dnProblem(draft.bindDn, false)) problems.push("bindDn");
    if (draft.bindDn.trim() && !draft.bindPassword) problems.push("bindPassword");
  }
  return problems;
}

// What can lock the administrators out: password sign-in off while nobody
// is known to come in as an admin through SSO or LDAP.
export type LockoutRisk = "noGroups" | "noAdminGroup" | "untested" | null;
export function lockoutRisk(draft: SsoDraft, ssoAdminSeen: boolean): LockoutRisk {
  if (draft.passwordSignIn || draft.kind === "scim") return null;
  if (draft.kind === "oidc" && !oidcPreset(draft.preset).groups) return "noGroups";
  if (!draft.adminGroup.trim()) return "noAdminGroup";
  return ssoAdminSeen ? null : "untested";
}

// What a failed LDAP test (modules/auth/ldap.ts ldapTestMessage, German or English)
// means; the wizard words what to do about it.
export type LdapProblem = "dns" | "unreachable" | "timeout" | "certificate" | "encryption" | "credentials" | "base" | "filter" | "notConfigured" | "other";
export function ldapProblem(error: string): LdapProblem {
  const text = error.toLowerCase();
  if (/not configured|nicht eingerichtet/.test(text)) return "notConfigured";
  if (/enotfound|eai_again|getaddrinfo/.test(text)) return "dns";
  if (/econnrefused|ehostunreach|enetunreach|econnreset/.test(text)) return "unreachable";
  if (/timeout|timed out|zeitüberschreitung/.test(text)) return "timeout";
  if (/certificate|zertifikat|self[- ]signed|ldap_tls/.test(text)) return "certificate";
  if (/verschlüsselte verbindung|encrypted connection|starttls/.test(text)) return "encryption";
  if (/invalidcredentials|suchkonto|search account|bind_password|bind_dn/.test(text)) return "credentials";
  if (/base_dn|basis-dn|base dn|nosuchobject/.test(text)) return "base";
  if (/user_filter/.test(text)) return "filter";
  return "other";
}

// The address the provider sends people back to (app/api/auth/[action]).
export const callbackUrl = (appUrl: string) => `${appUrl.replace(/\/+$/, "")}/api/auth/callback`;
// The instance's address (APP_URL) from the SCIM base address the admin
// page gets (modules/auth/scim.ts scimBase: APP_URL + /api/scim/v2).
export const appUrlOfScim = (scimBaseUrl: string) => scimBaseUrl.replace(/\/api\/scim\/v2\/?$/, "");
