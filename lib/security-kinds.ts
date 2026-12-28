// Security events and detection rules (lib/security-events.ts,
// lib/security-detect.ts) with their default severity and their names –
// client-safe, for the administration's security section.
export type SecuritySeverity = "info" | "warn" | "critical";

type Kind = { severity: SecuritySeverity; de: string; en: string };
export const securityKinds = {
  "login.success": { severity: "info", de: "Anmeldung", en: "Sign-in" },
  "login.failure": { severity: "warn", de: "Fehlgeschlagene Anmeldung", en: "Failed sign-in" },
  "login.refused": { severity: "warn", de: "Anmeldung abgewiesen (Limit oder Sperre)", en: "Sign-in refused (limit or block)" },
  "login.new_device": { severity: "warn", de: "Anmeldung von neuem Gerät", en: "Sign-in from a new device" },
  "session.revoked": { severity: "warn", de: "Sitzungen beendet", en: "Sessions ended" },
  "account.password": { severity: "warn", de: "Passwort geändert", en: "Password changed" },
  "account.password_reset": { severity: "warn", de: "Passwort zurückgesetzt", en: "Password reset" },
  "account.passkey_added": { severity: "info", de: "Passkey hinzugefügt", en: "Passkey added" },
  "account.passkey_removed": { severity: "warn", de: "Passkey entfernt", en: "Passkey removed" },
  // "Passkey hinzufügen" in the iPhone/iPad/Android app (lib/app-passkey.ts).
  "account.passkey_app_link": { severity: "info", de: "Passkey-Link für die App erstellt", en: "Passkey link for the app created" },
  "account.passkey_app_link_used": { severity: "info", de: "Passkey-Link der App benutzt", en: "Passkey link of the app used" },
  "account.2fa_on": { severity: "info", de: "Zwei-Faktor eingeschaltet", en: "Two-factor turned on" },
  "account.2fa_off": { severity: "warn", de: "Zwei-Faktor ausgeschaltet", en: "Two-factor turned off" },
  "account.token_created": { severity: "info", de: "API-Token erstellt", en: "API token created" },
  "account.token_revoked": { severity: "info", de: "API-Token widerrufen", en: "API token revoked" },
  // Apps connected by signing in (#1862, lib/oauth.ts).
  "account.app_connected": { severity: "info", de: "App verbunden", en: "App connected" },
  "account.app_disconnected": { severity: "info", de: "App getrennt", en: "App disconnected" },
  // App passwords for folders over WebDAV (#1663, lib/webdav-passwords.ts).
  "account.webdav_created": { severity: "info", de: "WebDAV-Passwort erstellt", en: "WebDAV password created" },
  "account.webdav_revoked": { severity: "info", de: "WebDAV-Passwort widerrufen", en: "WebDAV password revoked" },
  "webdav.refused": { severity: "warn", de: "WebDAV-Anmeldung abgewiesen", en: "WebDAV sign-in refused" },
  "account.messenger_added": { severity: "info", de: "Chat-App verbunden", en: "Chat app connected" },
  "account.messenger_removed": { severity: "info", de: "Chat-App getrennt", en: "Chat app disconnected" },
  // A dormant account woken up (lib/dormant-accounts.ts): by the e-mail
  // link after a sign-in, the "Konto behalten" link or the identity provider.
  "account.reactivated": { severity: "info", de: "Ruhendes Konto reaktiviert", en: "Dormant account reactivated" },
  "account.deleted": { severity: "warn", de: "Konto gelöscht", en: "Account deleted" },
  // Sign-in identities (lib/identities.ts, #101).
  "account.sso_linked": { severity: "warn", de: "SSO-Konto verbunden", en: "SSO identity connected" },
  "account.sso_unlinked": { severity: "warn", de: "SSO-Konto getrennt", en: "SSO identity disconnected" },
  "account.sso_link_refused": { severity: "warn", de: "SSO-Verbindung abgelehnt", en: "SSO connection refused" },
  "account.password_removed": { severity: "warn", de: "Passwort entfernt (nur SSO)", en: "Password removed (SSO only)" },
  // Changing the e-mail address (#405, lib/email-change.ts).
  "account.email_change_requested": { severity: "info", de: "Änderung der E-Mail-Adresse angefordert", en: "E-mail address change requested" },
  "account.email_change_cancelled": { severity: "info", de: "Änderung der E-Mail-Adresse abgebrochen", en: "E-mail address change cancelled" },
  "account.email_changed": { severity: "warn", de: "E-Mail-Adresse geändert", en: "E-mail address changed" },
  "admin.merge": { severity: "critical", de: "Konten zusammengeführt", en: "Accounts merged" },
  "admin.granted": { severity: "critical", de: "Adminrechte vergeben", en: "Admin rights granted" },
  "admin.revoked": { severity: "warn", de: "Adminrechte entzogen", en: "Admin rights removed" },
  "admin.user": { severity: "warn", de: "Konto durch Admin geändert", en: "Account changed by an admin" },
  // Administration → Benutzer → "Konto erstellen" (#433, lib/account-create.ts).
  "admin.account_created": { severity: "warn", de: "Konto durch Admin erstellt", en: "Account created by an admin" },
  // Accounts with an unconfirmed address marked for deletion (#436, lib/unconfirmed-deletion.ts).
  "admin.deletion_marked": { severity: "warn", de: "Unbestätigte Konten zur Löschung vorgemerkt", en: "Unconfirmed accounts marked for deletion" },
  "admin.deletion_cancelled": { severity: "info", de: "Vorgemerkte Löschung abgebrochen", en: "Pending deletion cancelled" },
  "account.deletion_averted": { severity: "info", de: "Löschung durch Bestätigen der Adresse abgewendet", en: "Deletion averted by confirming the address" },
  "admin.messenger_bot": { severity: "warn", de: "Telegram-Bot der Instanz geändert", en: "Instance Telegram bot changed" },
  "admin.settings": { severity: "warn", de: "Sicherheitsrelevante Einstellung geändert", en: "Security-relevant setting changed" },
  // SSO groups → workspace roles and groups (lib/sso-mappings.ts, #321).
  "admin.sso_mapping_changed": { severity: "warn", de: "SSO-Gruppenzuordnung geändert", en: "SSO group mapping changed" },
  // Displays (#1473, lib/displays).
  "display.paired": { severity: "warn", de: "Display gekoppelt", en: "Display paired" },
  "display.pair_refused": { severity: "warn", de: "Zu viele Display-Codes probiert", en: "Too many display codes tried" },
  "display.share_refused": { severity: "warn", de: "Zu viele Codes zum Bildschirmteilen probiert", en: "Too many screen sharing codes tried" },
  "display.declined": { severity: "info", de: "Display abgelehnt", en: "Display declined" },
  "display.assigned": { severity: "info", de: "Inhalt einem Display zugewiesen", en: "Content assigned to a display" },
  "display.revoked": { severity: "info", de: "Display abgemeldet oder entfernt", en: "Display signed out or removed" },
  "role.changed": { severity: "info", de: "Rolle geändert", en: "Role changed" },
  "invite.created": { severity: "info", de: "Einladung verschickt", en: "Invitation sent" },
  // Invitation links for several people (#320, lib/invite-links.ts).
  "invite_link.created": { severity: "info", de: "Einladungslink erstellt", en: "Invite link created" },
  "invite_link.revoked": { severity: "info", de: "Einladungslink zurückgezogen", en: "Invite link revoked" },
  "invite_link.used": { severity: "info", de: "Über Einladungslink beigetreten", en: "Joined through an invite link" },
  "invite_link.refused": { severity: "warn", de: "Einladungslink abgewiesen", en: "Invite link refused" },
  "share.created": { severity: "info", de: "Freigabelink erstellt", en: "Share link created" },
  "share.public": { severity: "warn", de: "Seite öffentlich gemacht", en: "Page made public" },
  "share.revoked": { severity: "info", de: "Freigaben widerrufen", en: "Shares revoked" },
  // Protected pages (#950, lib/protected-pages.ts): a workspace owner removed
  // a space's protection password nobody knew.
  "protection.reset": { severity: "warn", de: "Schutzpasswort zurückgesetzt", en: "Protection password reset" },
  "data.export": { severity: "info", de: "Export", en: "Export||section" },
  "request.origin": { severity: "warn", de: "Anfrage von fremder Herkunft", en: "Request from a foreign origin" },
  "request.probing": { severity: "warn", de: "Viele abgewiesene Anfragen", en: "Many refused requests" },
  "blocked.ssrf": { severity: "warn", de: "Interne Adresse abgewiesen (SSRF)", en: "Internal address refused (SSRF)" },
  // The office server (#1664, lib/wopi.ts): a request with a valid token
  // that its keys did not sign.
  "office.proof": { severity: "warn", de: "Office-Anfrage ohne gültige Signatur abgewiesen", en: "Office request without a valid signature refused" },
  "blocked.content": { severity: "warn", de: "Gefährlicher Inhalt abgewiesen", en: "Dangerous content refused" },
  "security.block": { severity: "warn", de: "Adresse gesperrt", en: "Address blocked" },
  "security.unblock": { severity: "info", de: "Sperre aufgehoben", en: "Block lifted" },
  "instance.move": { severity: "critical", de: "Instanzumzug", en: "Instance move" },
  "instance.move_refused": { severity: "warn", de: "Umzugstoken abgewiesen", en: "Move token refused" },
  "security.blocked_request": { severity: "warn", de: "Anfrage einer gesperrten Adresse", en: "Request from a blocked address" },
  // Workflows (#168, docs/specs/workflows.md §9.9).
  "workflow.hook.refused": { severity: "warn", de: "Workflow-Webhook abgewiesen (Signatur oder Token)", en: "Workflow webhook refused (signature or token)" },
  "workflow.auto_paused": { severity: "info", de: "Workflow automatisch pausiert", en: "Workflow paused automatically" },
  "workflow.approval.refused": { severity: "warn", de: "Freigabe aus der App abgewiesen (Bestätigung oder Gerät)", en: "Approval from the app refused (confirmation or device)" },
  "workflow.limit": { severity: "warn", de: "Workflow am Limit (Kaskade oder Rate)", en: "Workflow at its limit (cascade or rate)" },
  // Emergency access for trusted contacts (#281, lib/emergency-access.ts).
  "emergency.designated": { severity: "info", de: "Vertrauensperson eingetragen", en: "Trusted contact added" },
  "emergency.accepted": { severity: "info", de: "Rolle als Vertrauensperson angenommen", en: "Trusted contact role accepted" },
  "emergency.removed": { severity: "info", de: "Vertrauensperson entfernt", en: "Trusted contact removed" },
  "emergency.requested": { severity: "warn", de: "Notfallzugriff angefragt", en: "Emergency access requested" },
  "emergency.reminder": { severity: "info", de: "Erinnerung an angefragten Notfallzugriff", en: "Reminder of requested emergency access" },
  "emergency.cancelled": { severity: "info", de: "Anfrage auf Notfallzugriff zurückgezogen", en: "Emergency access request withdrawn" },
  "emergency.denied": { severity: "info", de: "Notfallzugriff abgelehnt", en: "Emergency access denied" },
  "emergency.granted": { severity: "warn", de: "Notfallzugriff freigegeben", en: "Emergency access granted" },
  "emergency.revoked": { severity: "info", de: "Notfallzugriff beendet", en: "Emergency access ended" },
  "emergency.expired": { severity: "info", de: "Notfallzugriff abgelaufen", en: "Emergency access expired" },
  "emergency.viewed": { severity: "info", de: "Inhalte über Notfallzugriff gelesen", en: "Content read through emergency access" },
  "emergency.exported": { severity: "warn", de: "Export über Notfallzugriff", en: "Export through emergency access" },
  // Inactivity message per workspace (#282, lib/dead-man-switch.ts).
  "deadman.armed": { severity: "info", de: "Nachricht bei Inaktivität eingeschaltet", en: "Inactivity message switched on" },
  "deadman.disarmed": { severity: "info", de: "Nachricht bei Inaktivität ausgeschaltet", en: "Inactivity message switched off" },
  "deadman.changed": { severity: "info", de: "Nachricht bei Inaktivität geändert", en: "Inactivity message changed" },
  "deadman.recipients": { severity: "warn", de: "Empfänger der Nachricht bei Inaktivität geändert", en: "Recipients of the inactivity message changed" },
  "deadman.warning": { severity: "info", de: "Erinnerung vor der Nachricht bei Inaktivität", en: "Reminder before the inactivity message" },
  "deadman.fired": { severity: "warn", de: "Nachricht bei Inaktivität verschickt", en: "Inactivity message sent" },
  "deadman.checkin": { severity: "info", de: "Lebenszeichen zur Nachricht bei Inaktivität", en: "Check-in for the inactivity message" },
  "deadman.rearmed": { severity: "info", de: "Nachricht bei Inaktivität wieder eingeschaltet", en: "Inactivity message switched on again" },
} as const satisfies Record<string, Kind>;
export type SecurityKind = keyof typeof securityKinds;
export const isSecurityKind = (value: string): value is SecurityKind => value in securityKinds;

// The detection rules (lib/security-detect.ts): each opens an incident.
export const securityRules = {
  brute_force_account: { severity: "warn", de: "Passwort-Raten bei einem Konto", en: "Password guessing on an account" },
  brute_force_address: { severity: "warn", de: "Viele Fehlversuche von einer Adresse", en: "Many failures from one address" },
  credential_stuffing: { severity: "critical", de: "Viele Konten von einer Adresse probiert", en: "Many accounts tried from one address" },
  login_after_failures: { severity: "critical", de: "Anmeldung nach vielen Fehlversuchen", en: "Sign-in after many failures" },
  admin_new_device: { severity: "warn", de: "Admin meldet sich von neuem Gerät an", en: "Admin signs in from a new device" },
  impossible_travel: { severity: "critical", de: "Anmeldungen aus zwei Ländern kurz nacheinander", en: "Sign-ins from two countries in a short time" },
  privilege_change: { severity: "critical", de: "Rechte oder Anmeldung der Instanz geändert", en: "Rights or sign-in of the instance changed" },
  // Instance-wide alerts (#321).
  admin_2fa_off: { severity: "critical", de: "Zwei-Faktor eines Admins ausgeschaltet", en: "Two-factor of an admin turned off" },
  instance_policy_change: { severity: "warn", de: "Zugang zur Instanz geöffnet oder SSO-Zuordnung geändert", en: "Access to the instance opened or SSO mapping changed" },
  emergency_access: { severity: "warn", de: "Notfallzugriff freigegeben oder für einen Export genutzt", en: "Emergency access granted or used for an export" },
  e2ee_reset: { severity: "warn", de: "Verschlüsselungsschlüssel zurückgesetzt", en: "Encryption key reset" },
  e2ee_mass_reset: { severity: "critical", de: "Mehrere Verschlüsselungsschlüssel zurückgesetzt", en: "Several encryption keys reset" },
  mass_export: { severity: "warn", de: "Ungewöhnlich viele Exporte", en: "Unusually many exports" },
  probing: { severity: "warn", de: "Abtasten von Adressen und IDs", en: "Probing of addresses and IDs" },
  injection_attempts: { severity: "warn", de: "Wiederholte Angriffsversuche über Inhalte", en: "Repeated attack attempts through content" },
  emergency_requests: { severity: "warn", de: "Mehrere Anfragen auf Notfallzugriff in kurzer Zeit", en: "Several emergency access requests in a short time" },
} as const satisfies Record<string, Kind>;
export type SecurityRule = keyof typeof securityRules;

/* ---------- Details in the reader's language (#1016) ---------- */

type T = (de: string, en: string) => string;
// The detail of a probing event (request.probing) and of its incident, as
// stored: the numbers and an example request only ("probing 60/73 404
// /api/pages/:id") – worded in the reader's language when shown
// (securityDetail), not in German at the moment it was detected.
export const probingDetail = (distinct: number, total: number, sample: string) => `probing ${distinct}/${total} ${sample}`.trim();
const PROBING = /^probing (\d+)\/(\d+)(?: (.*))?$/s;
// Written in German before #1016 (lib/security-detect.ts noteRefusal):
// "60 verschiedene Anfragen mit 401/403/404 (73 insgesamt), z. B. …" and,
// before that, "60 × 401/403/404, z. B. …". Not anchored at the start: an
// incident's detail may carry something before it.
const PROBING_DE = /(\d+) verschiedene Anfragen mit 401\/403\/404 \((\d+) insgesamt\)(?:, z\. B\. (.*))?$/s;
const PROBING_DE_OLD = /(\d+) × 401\/403\/404(?:, z\. B\. (.*))?$/s;
// An instance move's token (lib/instance-move.ts): "prepare bis <time>" before #1016.
const MOVE_DE = /^prepare bis /;
// A workflow that paused itself (lib/workflows/notices.ts): "<page>: <reason>",
// the reason a German server message.
const WORKFLOW_PAUSED = /^([\w-]+): (.+)$/s;

const probing = (distinct: string, total: string | undefined, sample: string | undefined, t: T) =>
  total
    ? sample
      ? t(`${distinct} verschiedene Anfragen mit 401/403/404 (${total} insgesamt), z. B. ${sample}`, `${distinct} different requests answered with 401/403/404 (${total} in total), e.g. ${sample}`)
      : t(`${distinct} verschiedene Anfragen mit 401/403/404 (${total} insgesamt)`, `${distinct} different requests answered with 401/403/404 (${total} in total)`)
    : sample
      ? t(`${distinct} × 401/403/404, z. B. ${sample}`, `${distinct} × 401/403/404, for example ${sample}`)
      : `${distinct} × 401/403/404`;

// Incidents about accounts (#1586): the detail as recorded, with the
// people's names in place of their ids (lib/security-detect.ts
// withAccountNames), and as an earlier notification's German text has it.
type Worded = { recorded: RegExp; german: RegExp; text: (t: T, a: string, b: string) => string };
const ACCOUNT_DETAILS: Worded[] = [
  {
    recorded: /^new local account (.+)$/s,
    german: /^Neues Konto mit Adminrechten: (.+)$/s,
    text: (t, a) => t(`Neues Konto mit Adminrechten: ${a}`, `New account with admin rights: ${a}`),
  },
  {
    recorded: /^local account (.+)$/s,
    german: /^Adminrechte für (.+)$/s,
    text: (t, a) => t(`Adminrechte für ${a}`, `Admin rights for ${a}`),
  },
  {
    recorded: /^revoked: local account (.+)$/s,
    german: /^Adminrechte entzogen: (.+)$/s,
    text: (t, a) => t(`Adminrechte entzogen: ${a}`, `Admin rights removed: ${a}`),
  },
  {
    recorded: /^(proxy|SSO|directory) group at sign-in$/,
    german: /^Adminrechte durch eine Gruppe bei der Anmeldung \((.+)\)$/,
    text: (t, a) => t(`Adminrechte durch eine Gruppe bei der Anmeldung (${groupSource(a)})`, `Admin rights through a group at sign-in (${groupSource(a)})`),
  },
  {
    recorded: /^revoked: (proxy|SSO|directory) group at sign-in$/,
    german: /^Adminrechte bei der Anmeldung entzogen, Gruppe fehlt \((.+)\)$/,
    text: (t, a) => t(`Adminrechte bei der Anmeldung entzogen, Gruppe fehlt (${groupSource(a)})`, `Admin rights removed at sign-in, group missing (${groupSource(a)})`),
  },
  {
    recorded: /^two-factor reset (.+) by (.+)$/s,
    german: /^Zurückgesetzt für (.+), durch (.+)$/s,
    text: (t, a, b) => t(`Zurückgesetzt für ${a}, durch ${b}`, `Reset for ${a}, by ${b}`),
  },
  {
    recorded: /^(?:\d+: )?holder:(.+) contact:(.+)$/s,
    german: /^Konto von (.+), Notfallkontakt: (.+)$/s,
    text: (t, a, b) => t(`Konto von ${a}, Notfallkontakt: ${b}`, `Account of ${a}, emergency contact: ${b}`),
  },
];
const groupSource = (source: string) => ({ proxy: "Proxy", directory: "LDAP" })[source] ?? source;

// The detail of a security event or incident as the reader sees it. Most
// details are technical and language-neutral ("all sessions of <id>",
// "scim.token.create", "ida@example.test: 10") and pass as they are; those
// with words are worded here – rows written in German before as well.
// `message` translates a German server message (lib/server-message.ts).
export function securityDetail(detail: string, t: T, kind = "", message: (text: string) => string = (text) => text): string {
  if (!detail) return detail;
  const now = PROBING.exec(detail);
  if (now) return probing(now[1], now[2], now[3], t);
  const de = PROBING_DE.exec(detail);
  if (de) return detail.slice(0, de.index) + probing(de[1], de[2], de[3], t);
  const old = PROBING_DE_OLD.exec(detail);
  if (old) return detail.slice(0, old.index) + probing(old[1], undefined, old[2], t);
  if (MOVE_DE.test(detail)) return detail.replace(MOVE_DE, "prepare until ");
  for (const { recorded, german, text } of ACCOUNT_DETAILS) {
    const m = recorded.exec(detail) ?? german.exec(detail);
    if (m) return text(t, m[1], m[2] ?? "");
  }
  if (kind === "workflow.auto_paused") {
    const paused = WORKFLOW_PAUSED.exec(detail);
    if (paused) return `${paused[1]}: ${message(paused[2])}`;
  }
  return detail;
}
