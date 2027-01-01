// The pure parts of the three setup wizards:
//   - "Sicherungsziel einrichten" (lib/backup-setup.ts): the Hetzner Storage Box
//     login → host and port 23, the connection fields checked like the
//     server checks them, the commands that install the public key, failed
//     tests in words;
//   - "SSO / Verzeichnis einrichten" (lib/sso-setup.ts): the issuer of each
//     preset, the environment lines (only what differs from the defaults,
//     the secrets masked in what is shown), the checks of the fields, the
//     lock-out risk, LDAP errors in words;
//   - "Eigene Domain" (lib/domain-setup.ts): the host as the server takes it,
//     the zone and the records (CNAME for a subdomain, A/AAAA for an apex,
//     the TXT record as registrars want it), the state of the check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyCommands, keptSpan, sftpProblem, storageBoxLogin, targetProblems } from "../lib/backup-setup";
import {
  appUrlOfScim,
  callbackUrl,
  emptySsoDraft,
  envText,
  envValue,
  issuerProblem,
  ldapProblem,
  lockoutRisk,
  oidcIssuer,
  ssoDraftProblems,
  ssoEnvLines,
  type SsoDraft,
} from "../lib/sso-setup";
import { dnsRecords, domainInput, domainProblem, domainStage, zoneOf } from "../lib/domain-setup";

test("a Storage Box login gives its host and port 23, sub-accounts their own host", () => {
  assert.deepEqual(storageBoxLogin("u123456"), { user: "u123456", host: "u123456.your-storagebox.de", port: 23, account: "u123456", sub: null });
  assert.deepEqual(storageBoxLogin(" U123456-sub3 "), { user: "u123456-sub3", host: "u123456-sub3.your-storagebox.de", port: 23, account: "u123456", sub: 3 });
  assert.equal(storageBoxLogin("u123456@u123456.your-storagebox.de")?.host, "u123456.your-storagebox.de");
  assert.equal(storageBoxLogin("u123456-sub1.your-storagebox.de")?.user, "u123456-sub1");
  for (const bad of ["", "backup", "u12", "u123456-sub", "u123456-subx", "x123456"]) assert.equal(storageBoxLogin(bad), null, bad);
});

test("the connection fields are checked like the server checks them", () => {
  const ok = { kind: "sftp" as const, host: "backup.example.org", port: 22, username: "backup", directory: "flowplan-backups" };
  assert.deepEqual(targetProblems(ok), []);
  assert.deepEqual(targetProblems({ ...ok, host: "" }), ["host"]);
  assert.deepEqual(targetProblems({ ...ok, host: "-oProxyCommand=x" }), ["host"]);
  assert.deepEqual(targetProblems({ ...ok, host: "[::1]" }), []);
  assert.deepEqual(targetProblems({ ...ok, port: 0 }), ["port"]);
  assert.deepEqual(targetProblems({ ...ok, username: " " }), ["user"]);
  assert.deepEqual(targetProblems({ ...ok, directory: "../etc" }), ["folder"]);
  assert.deepEqual(targetProblems({ ...ok, directory: "a\\b" }), ["folder"]);
  assert.deepEqual(targetProblems({ ...ok, kind: "storagebox", username: "backup" }), ["storagebox"]);
  assert.deepEqual(targetProblems({ ...ok, kind: "storagebox", username: "u1234567", host: "u1234567.your-storagebox.de", port: 23 }), []);
});

test("the public key goes on the box with install-ssh-key or ssh-copy-id -s, elsewhere with ssh-copy-id", () => {
  const box = keyCommands({ kind: "storagebox", host: "u123456.your-storagebox.de", port: 23, username: "u123456" });
  assert.equal(box.generate, 'ssh-keygen -t ed25519 -N "" -C flowplan-backup -f flowplan-backup');
  assert.deepEqual(box.install, [
    "cat flowplan-backup.pub | ssh -p 23 u123456@u123456.your-storagebox.de install-ssh-key",
    "ssh-copy-id -p 23 -s -i flowplan-backup.pub u123456@u123456.your-storagebox.de",
  ]);
  assert.deepEqual(keyCommands({ kind: "sftp", host: "nas.local", port: 22, username: "backup" }).install, ["ssh-copy-id -i flowplan-backup.pub backup@nas.local"]);
  assert.deepEqual(keyCommands({ kind: "sftp", host: "nas.local", port: 2222, username: "backup" }).install, ["ssh-copy-id -p 2222 -i flowplan-backup.pub backup@nas.local"]);
});

test("a failed SFTP test is told apart by the server's message", () => {
  assert.equal(sftpProblem("Anmeldung am SFTP-Server fehlgeschlagen: Benutzer, Passwort oder Schlüssel stimmen nicht."), "auth");
  assert.equal(sftpProblem("Zeitüberschreitung beim Verbinden mit dem SFTP-Server."), "timeout");
  assert.equal(sftpProblem("Den SFTP-Server gibt es unter diesem Namen nicht."), "dns");
  assert.equal(sftpProblem("Der SFTP-Server ist nicht erreichbar."), "unreachable");
  assert.equal(sftpProblem("Der private Schlüssel kann nicht gelesen werden (Format oder Passphrase)."), "key");
  assert.equal(sftpProblem("Der Ordner auf dem SFTP-Server ist nicht beschreibbar."), "folder");
  assert.equal(sftpProblem("Verbindung zum SFTP-Server fehlgeschlagen."), "other");
  assert.equal(keptSpan({ schedule: true, hourly: false, keep: 14, uploads: true }), 336);
  assert.equal(keptSpan({ schedule: true, hourly: true, keep: 72, uploads: true }), 72);
});

const oidc = (patch: Partial<SsoDraft> = {}): SsoDraft => ({ ...emptySsoDraft("oidc"), clientId: "flowplan", clientSecret: "s3cr3t'x", ...patch });

test("the issuer of each preset", () => {
  assert.equal(oidcIssuer("keycloak", { host: "https://sso.example.org/", realm: "main" }), "https://sso.example.org/realms/main");
  assert.equal(oidcIssuer("keycloak", { host: "sso.example.org" }), "");
  assert.equal(oidcIssuer("authentik", { host: "auth.example.org", slug: "flowplan" }), "https://auth.example.org/application/o/flowplan/");
  assert.equal(oidcIssuer("entra", { tenant: "abc" }), "https://login.microsoftonline.com/abc/v2.0");
  assert.equal(oidcIssuer("google", {}), "https://accounts.google.com");
  assert.equal(oidcIssuer("other", { issuer: " https://id.example.org " }), "https://id.example.org");
  assert.equal(issuerProblem("https://id.example.org"), null);
  assert.equal(issuerProblem("http://id.example.org"), "http");
  assert.equal(issuerProblem("id.example.org"), "invalid");
  assert.equal(issuerProblem(""), "empty");
  assert.equal(callbackUrl("https://plan.example.org/"), "https://plan.example.org/api/auth/callback");
  assert.equal(appUrlOfScim("https://plan.example.org/api/scim/v2"), "https://plan.example.org");
});

test("the environment lines: the required ones, then only what differs; secrets masked when shown", () => {
  const draft = oidc({ fields: { host: "sso.example.org", realm: "main" } });
  assert.deepEqual(
    ssoEnvLines(draft).map((l) => l.name),
    ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"],
  );
  const shown = envText(ssoEnvLines(draft), true);
  assert.ok(!shown.includes("s3cr3t"), "the shown lines never hold the secret");
  assert.match(shown, /OIDC_CLIENT_SECRET=••••••••/);
  assert.match(envText(ssoEnvLines(draft), false), /OIDC_CLIENT_SECRET="s3cr3t'x"/);
  assert.match(envText(ssoEnvLines({ ...draft, clientSecret: "" }), false), /OIDC_CLIENT_SECRET=<…>/);
  const google = ssoEnvLines(oidc({ preset: "google", adminGroup: "admins", newAccounts: false, passwordSignIn: false, linkedSsoOnly: true, allowedGroup: "staff" }));
  assert.deepEqual(
    google.map((l) => `${l.name}=${l.value}`).filter((l) => !l.startsWith("OIDC_CLIENT")),
    ["OIDC_ISSUER=https://accounts.google.com", "OIDC_SCOPES=openid profile email", "OIDC_ALLOWED_GROUP=staff", "OIDC_NEW_ACCOUNTS=false", "OIDC_LINKED_SSO_ONLY=true", "OIDC_ADMIN_GROUP=admins", "FLOWPLAN_LOCAL_LOGIN=false"],
  );
  const ldap = ssoEnvLines({ ...emptySsoDraft("ldap"), ldapUrl: "ldaps://ldap.example.org", baseDn: "dc=example,dc=org", bindDn: "cn=reader,dc=example,dc=org", bindPassword: "pw", userFilter: "(uid={user})", ldapStartTls: true });
  assert.deepEqual(
    ldap.map((l) => l.name),
    ["LDAP_URL", "LDAP_BASE_DN", "LDAP_BIND_DN", "LDAP_BIND_PASSWORD", "LDAP_STARTTLS", "LDAP_USER_FILTER"],
  );
  assert.equal(ldap.find((l) => l.name === "LDAP_BIND_PASSWORD")?.secret, true);
  assert.deepEqual(ssoEnvLines(emptySsoDraft("scim")), []);
  assert.equal(envValue("(uid={user})"), "'(uid={user})'");
  assert.equal(envValue("dc=example,dc=org"), "dc=example,dc=org");
});

test("the connection step names what is missing", () => {
  assert.deepEqual(ssoDraftProblems(oidc({ fields: { host: "sso.example.org", realm: "main" } })), []);
  assert.deepEqual(ssoDraftProblems(oidc({ fields: { host: "sso.example.org" }, clientId: "", clientSecret: "" })), ["issuer", "clientId", "clientSecret"]);
  assert.deepEqual(ssoDraftProblems(oidc({ preset: "other", fields: { issuer: "http://id.example.org" } })), ["issuerHttp"]);
  const ldap = { ...emptySsoDraft("ldap"), ldapUrl: "ldap://ldap.example.org:389", baseDn: "dc=example,dc=org" };
  assert.deepEqual(ssoDraftProblems(ldap), []);
  assert.deepEqual(ssoDraftProblems({ ...ldap, ldapUrl: "https://x", baseDn: "example" }), ["ldapUrl", "baseDn"]);
  assert.deepEqual(ssoDraftProblems({ ...ldap, bindDn: "cn=reader,dc=example,dc=org" }), ["bindPassword"]);
  assert.deepEqual(ssoDraftProblems(emptySsoDraft("scim")), []);
});

test("switching password sign-in off warns until an admin came in through SSO", () => {
  assert.equal(lockoutRisk(oidc(), false), null);
  assert.equal(lockoutRisk(oidc({ passwordSignIn: false, preset: "google" }), true), "noGroups");
  assert.equal(lockoutRisk(oidc({ passwordSignIn: false, adminGroup: " " }), true), "noAdminGroup");
  assert.equal(lockoutRisk(oidc({ passwordSignIn: false }), false), "untested");
  assert.equal(lockoutRisk(oidc({ passwordSignIn: false }), true), null);
  assert.equal(lockoutRisk({ ...emptySsoDraft("scim"), passwordSignIn: false }, false), null);
});

test("LDAP errors in words", () => {
  assert.equal(ldapProblem("connect ECONNREFUSED 10.0.0.5:636"), "unreachable");
  assert.equal(ldapProblem("getaddrinfo ENOTFOUND ldap.example.org"), "dns");
  assert.equal(ldapProblem("The directory refuses the search account (invalidCredentials) – check LDAP_BIND_DN and LDAP_BIND_PASSWORD."), "credentials");
  assert.equal(ldapProblem("self-signed certificate in certificate chain – set LDAP_TLS_CA to the CA certificate of the LDAP server"), "certificate");
  assert.equal(ldapProblem("LDAP_BASE_DN not found"), "base");
  assert.equal(ldapProblem("LDAP is not configured"), "notConfigured");
  assert.equal(ldapProblem("Der Verzeichnisdienst verlangt eine verschlüsselte Verbindung (confidentialityRequired)"), "encryption");
  assert.equal(ldapProblem("something odd"), "other");
});

test("the domain as the server takes it, its zone and its records", () => {
  assert.deepEqual(domainInput("https://Docs.Example.org/start", "plan.example.org"), { host: "docs.example.org" });
  assert.deepEqual(domainInput("docs.example.org/x", "plan.example.org"), { host: "docs.example.org" });
  assert.deepEqual(domainInput("", "plan.example.org"), { problem: "empty" });
  assert.deepEqual(domainInput("localhost", "plan.example.org"), { problem: "invalid" });
  assert.deepEqual(domainInput("10.0.0.1", "plan.example.org"), { problem: "invalid" });
  assert.deepEqual(domainInput("docs.example", "plan.example.org"), { problem: "invalid" });
  assert.deepEqual(domainInput("plan.example.org", "plan.example.org"), { problem: "own" });
  assert.deepEqual(zoneOf("docs.example.org"), { zone: "example.org", relative: "docs" });
  assert.deepEqual(zoneOf("a.b.example.co.uk"), { zone: "example.co.uk", relative: "a.b" });
  assert.deepEqual(zoneOf("example.org"), { zone: "example.org", relative: "" });
  const record = (host: string) => ({ name: `_flowplan-verify.${host}`, value: "flowplan-verify-abc" });
  assert.deepEqual(dnsRecords("docs.example.org", "plan.example.org", record("docs.example.org")), [
    { purpose: "verify", type: "TXT", name: "_flowplan-verify.docs.example.org", short: "_flowplan-verify.docs", value: "flowplan-verify-abc" },
    { purpose: "point", type: "CNAME", name: "docs.example.org", short: "docs", value: "plan.example.org." },
  ]);
  assert.deepEqual(dnsRecords("example.org", "plan.example.org", record("example.org")), [
    { purpose: "verify", type: "TXT", name: "_flowplan-verify.example.org", short: "_flowplan-verify", value: "flowplan-verify-abc" },
    { purpose: "point", type: "A/AAAA", name: "example.org", short: "@", value: "plan.example.org" },
  ]);
  assert.equal(domainProblem(null), "none");
  assert.equal(domainProblem("Kein passender TXT-Eintrag gefunden."), "missing");
  assert.equal(domainProblem("DNS: queryTxt ETIMEOUT"), "dns");
  assert.equal(domainStage(null), "none");
  assert.equal(domainStage({ verified: false, checkedAt: null, lastError: null }), "pending");
  assert.equal(domainStage({ verified: false, checkedAt: 1, lastError: "Kein passender TXT-Eintrag gefunden." }), "failed");
  assert.equal(domainStage({ verified: true, checkedAt: 1, lastError: null }), "verified");
});
