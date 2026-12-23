// Detection rules over the security events (lib/security-events.ts). Each
// rule opens an incident; the same rule and key within a day counts on the
// open incident instead of opening a new one. A new incident is reported to
// the instance administrators (notification kind "incident": inbox, push,
// e-mail and chat apps as each of them chose, from the severity they chose)
// and to the alert webhook of the monitoring (event "security").
//
// Thresholds are deliberately simple and conservative; FLOWPLAN_SECURITY_*
// variables are not needed for normal instances.
import { id, one, run } from "./db";
import { probingDetail, securityDetail, securityRules, type SecurityRule } from "./security-kinds";
import { addressHash, type SecurityEvent } from "./security-events";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
export const SECURITY_THRESHOLDS = {
  window: 15 * MINUTE,
  accountFailures: 10,
  addressFailures: 20,
  stuffingAccounts: 5,
  failuresBeforeSuccess: 5,
  travelWindow: 2 * HOUR,
  exportsPerHour: 20,
  contentAttempts: 5,
  probes: 60,
  probeWindow: 10 * MINUTE,
  // Encryption keys reset by this many accounts within the window.
  e2eeResetAccounts: 3,
  e2eeResetWindow: HOUR,
  // Emergency access (#281): this many requests for one account, or by one
  // contact, within a day.
  emergencyRequests: 3,
  emergencyWindow: DAY,
} as const;
const T = SECURITY_THRESHOLDS;

const count = async (sql: string, ...args: (string | number)[]) => Number((await one<{ n: number }>(sql, ...args))?.n || 0);

export async function detectSecurity(e: SecurityEvent) {
  switch (e.kind) {
    // Refused attempts (over the limit, blocked) are attempts as well.
    case "login.failure":
    case "login.refused":
      return await loginFailure(e);
    case "login.success":
      return await loginSuccess(e);
    // Admin rights given or taken away – by an admin or through the SSO or
    // directory group at sign-in. Taking them away is as critical as giving
    // them: someone who took over an admin account locks the others out.
    case "admin.granted":
    case "admin.revoked":
      return await openIncident("privilege_change", `event:${e.id}`, e, e.kind === "admin.revoked" ? `revoked: ${e.detail}` : e.detail);
    case "account.2fa_off":
      return await adminTwoFactorOff(e, e.actorId, e.detail === "admin account");
    case "admin.user": {
      // An admin turned off the authenticator app of another admin.
      const target = /^two-factor reset ([\w-]+)/.exec(e.detail)?.[1];
      return target ? await adminTwoFactorOff(e, target, false) : undefined;
    }
    case "admin.sso_mapping_changed":
      // Several mappings saved one after the other count on one incident.
      return await openIncident("instance_policy_change", `sso-mapping:${e.actorId ?? ""}`, e, e.detail);
    case "admin.settings": {
      // Who may sign in and with which rights: directory, provisioning,
      // restores, extensions and domains that run in the instance.
      if (/^(ldap|scim|instance\.restore|plugin\.register|domain\.add)/.test(e.detail))
        return await openIncident("privilege_change", `event:${e.id}`, e, e.detail);
      // The door opened wider: sign-up, demo accounts, invitation links or
      // emergency access switched on, two-factor no longer (as) required.
      // Closing it is no incident.
      const opened = OPENED_ACCESS.exec(e.detail);
      if (opened) return await openIncident("instance_policy_change", `setting:${opened[1] ?? opened[2]}`, e, e.detail);
      // Someone started over with their own encryption key (passphrase and
      // recovery key lost): it only takes away their own access to
      // encrypted spaces, so a warning – unless several accounts do it in
      // a short time, which a taken-over admin or a script would.
      if (/^e2ee\.identity\.reset/.test(e.detail)) return await e2eeReset(e);
      return;
    }
    case "data.export":
      return await exports(e);
    case "request.probing":
      return await openIncident("probing", e.addressKey || e.network, e, e.detail, takeProbeEvidence(e.addressKey));
    case "blocked.ssrf":
    case "blocked.content":
      return await attempts(e);
    case "emergency.requested":
      return await emergencyRequests(e);
    // Someone reads another person's content now (the waiting period ran
    // out, or the inactivity message handed it over) – or takes it out of
    // the instance. One incident per holder and contact a day; reading
    // alone (emergency.viewed) adds nothing the grant did not say.
    case "emergency.granted":
    case "emergency.exported": {
      // The incident is the contact's (its steps end their sessions), also
      // when the inactivity message granted it in the holder's name.
      const pair = /holder:[\w-]+ contact:([\w-]+)/.exec(e.detail);
      return pair ? await openIncident("emergency_access", pair[0], { ...e, actorId: pair[1] }, e.detail) : undefined;
    }
  }
}

// Instance settings (the detail of admin.settings) that let more people in,
// or in with less: the setting's name is the incident's key.
const OPENED_ACCESS = /^(allowSignup|publicDemo|inviteLinks|admin\.emergency) on$|^(twoFactor) (?:all|admins)→(?:admins|off)$/;
// The two-factor sign-in of an administrator ends: by themselves (marked
// when recorded – they were an admin at that moment) or by another admin.
async function adminTwoFactorOff(e: SecurityEvent, account: string | null, marked: boolean) {
  if (!account) return;
  const { adminUserIds } = await import("./auth");
  if (!marked && !(await adminUserIds()).includes(account)) return;
  // The incident is the admin account's (its steps end its sessions), also
  // when another admin reset it.
  return await openIncident("admin_2fa_off", `account:${account}`, { ...e, actorId: account }, e.kind === "admin.user" ? `${e.detail} by ${e.actorId ?? "?"}` : account);
}

// Requests for emergency access (lib/emergency-access.ts; detail
// "holder:<id> contact:<id>"): several for one account – or by one contact
// for several accounts – within a day look like someone trying their luck.
async function emergencyRequests(e: SecurityEvent) {
  const holder = /holder:([\w-]+)/.exec(e.detail)?.[1];
  const since = e.at - T.emergencyWindow;
  if (holder) {
    const n = await count("SELECT COUNT(*) n FROM security_events WHERE kind='emergency.requested' AND detail LIKE ? AND at>=?", `holder:${holder} %`, since);
    if (n >= T.emergencyRequests) await openIncident("emergency_requests", `holder:${holder}`, e, `${n}: ${e.detail}`);
  }
  if (e.actorId) {
    const n = await count("SELECT COUNT(*) n FROM security_events WHERE kind='emergency.requested' AND actor_id=? AND at>=?", e.actorId, since);
    if (n >= T.emergencyRequests) await openIncident("emergency_requests", `contact:${e.actorId}`, e, `${n}: ${e.detail}`);
  }
}

async function e2eeReset(e: SecurityEvent) {
  const opened = await openIncident("e2ee_reset", `account:${e.actorId ?? e.addressKey}`, e, e.detail);
  const accounts = await count(
    "SELECT COUNT(DISTINCT actor_id) n FROM security_events WHERE kind='admin.settings' AND detail LIKE 'e2ee.identity.reset%' AND actor_id IS NOT NULL AND at>=?",
    e.at - T.e2eeResetWindow,
  );
  if (accounts >= T.e2eeResetAccounts) return await openIncident("e2ee_mass_reset", "instance", e, `${accounts}`);
  return opened;
}

const ATTEMPTS = "kind IN ('login.failure','login.refused')";
async function loginFailure(e: SecurityEvent) {
  const since = e.at - T.window;
  if (e.subjectKey) {
    const n = await count(`SELECT COUNT(*) n FROM security_events WHERE ${ATTEMPTS} AND subject_key=? AND at>=?`, e.subjectKey, since);
    if (n >= T.accountFailures) await openIncident("brute_force_account", e.subjectKey, e, `${e.subject}: ${n}`);
  }
  if (!e.addressKey) return;
  const n = await count(`SELECT COUNT(*) n FROM security_events WHERE ${ATTEMPTS} AND address_key=? AND at>=?`, e.addressKey, since);
  if (n >= T.addressFailures) await openIncident("brute_force_address", e.addressKey, e, `${e.network}: ${n}`);
  const accounts = await count(
    `SELECT COUNT(DISTINCT subject_key) n FROM security_events WHERE ${ATTEMPTS} AND address_key=? AND subject_key<>'' AND at>=?`,
    e.addressKey,
    since,
  );
  if (accounts >= T.stuffingAccounts) await openIncident("credential_stuffing", e.addressKey, e, `${e.network}: ${accounts}`);
}

async function loginSuccess(e: SecurityEvent) {
  if (!e.actorId) return;
  // Guessed right after many tries: the strongest sign of a taken account.
  if (e.subjectKey) {
    const failures = await count(
      "SELECT COUNT(*) n FROM security_events WHERE kind='login.failure' AND subject_key=? AND at>=? AND at<=?",
      e.subjectKey,
      e.at - T.window,
      e.at,
    );
    if (failures >= T.failuresBeforeSuccess) await openIncident("login_after_failures", e.actorId, e, `${e.subject}: ${failures}`);
  }
  if (e.country) {
    const last = await one<{ country: string; at: number }>(
      "SELECT country,at FROM security_events WHERE kind='login.success' AND actor_id=? AND country<>'' AND id<? ORDER BY id DESC LIMIT 1",
      e.actorId,
      e.id,
    );
    if (last && last.country !== e.country && e.at - last.at <= T.travelWindow)
      await openIncident("impossible_travel", e.actorId, e, `${last.country} → ${e.country}`);
  }
  if (!e.device) return;
  const earlier = await count("SELECT COUNT(*) n FROM security_events WHERE kind='login.success' AND actor_id=? AND id<? AND at>=?", e.actorId, e.id, e.at - 90 * DAY);
  if (!earlier) return;
  const known = await count(
    "SELECT COUNT(*) n FROM security_events WHERE kind='login.success' AND actor_id=? AND device=? AND id<? AND at>=?",
    e.actorId,
    e.device,
    e.id,
    e.at - 90 * DAY,
  );
  if (known) return;
  void newDevice(e);
}

// The person learns about a sign-in from a device they have not used in 90
// days; for administrators it is an incident too.
async function newDevice(e: SecurityEvent) {
  const where = [e.device, e.network, e.country].filter(Boolean).join(", ");
  await run(
    "INSERT INTO notifications(id,user_id,body,kind,link) VALUES(?,?,?,'security',?)",
    id(),
    e.actorId,
    `Neue Anmeldung bei deinem Konto: ${where}. Warst du das nicht? Ändere dein Passwort und melde unter Einstellungen → Konto → Geräte alle anderen Geräte ab.`,
    // Leads to the signed-in devices.
    "#settings/account/sessions",
  );
  const { securityEvent } = await import("./security-events");
  securityEvent("login.new_device", { actorId: e.actorId, detail: where, address: "", at: e.at });
  const { adminUserIds } = await import("./auth");
  if ((await adminUserIds()).includes(e.actorId!)) await openIncident("admin_new_device", `${e.actorId}:${e.device}`, e, where);
  else void dispatch();
}

async function exports(e: SecurityEvent) {
  if (!e.actorId) return;
  const lastHour = await count("SELECT COUNT(*) n FROM security_events WHERE kind='data.export' AND actor_id=? AND at>=?", e.actorId, e.at - HOUR);
  if (lastHour < T.exportsPerHour) return;
  // Compared with the person's usual hour of the last 30 days.
  const month = await count("SELECT COUNT(*) n FROM security_events WHERE kind='data.export' AND actor_id=? AND at>=? AND at<?", e.actorId, e.at - 30 * DAY, e.at - HOUR);
  if (lastHour >= Math.max(T.exportsPerHour, (month / (30 * 24)) * 10)) await openIncident("mass_export", e.actorId, e, String(lastHour));
}

async function attempts(e: SecurityEvent) {
  const key = e.actorId || e.addressKey;
  if (!key) return;
  const n = await count(
    `SELECT COUNT(*) n FROM security_events WHERE kind IN ('blocked.ssrf','blocked.content') AND ${e.actorId ? "actor_id" : "address_key"}=? AND at>=?`,
    key,
    e.at - HOUR,
  );
  if (n >= T.contentAttempts) await openIncident("injection_attempts", key, e, `${n}: ${e.detail}`);
}

/* ---------- Incidents ---------- */

export async function openIncident(
  rule: SecurityRule,
  key: string,
  e: Pick<SecurityEvent, "at" | "actorId" | "network" | "addressKey">,
  detail: string,
  evidence?: ProbeEvidence | null,
) {
  const open = await one<{ id: string }>(
    "SELECT id FROM security_incidents WHERE rule=? AND key=? AND resolved_at IS NULL AND last_at>=?",
    rule,
    key,
    e.at - DAY,
  );
  if (open) {
    await run("UPDATE security_incidents SET count=count+1,last_at=?,detail=? WHERE id=?", e.at, detail.slice(0, 500), open.id);
    if (evidence) await mergeEvidence(open.id, evidence);
    return open.id;
  }
  const incident = id();
  await run(
    "INSERT INTO security_incidents(id,rule,key,severity,actor_id,network,address_key,detail,first_at,last_at,evidence) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    incident,
    rule,
    key,
    securityRules[rule].severity,
    e.actorId,
    e.network,
    e.addressKey,
    detail.slice(0, 500),
    e.at,
    e.at,
    evidence ? JSON.stringify(evidence) : "",
  );
  void report(incident, rule, detail, e.at);
  return incident;
}

const state = globalThis as unknown as { flowplanSecurityReports?: number[] };
// At most 30 reports an hour: an attack must not flood the administrators.
function mayReport(now: number) {
  const recent = (state.flowplanSecurityReports ?? []).filter((at) => at > now - HOUR);
  state.flowplanSecurityReports = recent;
  if (recent.length >= 30) return false;
  recent.push(now);
  return true;
}
// People's names in place of their account ids, for the administrators'
// notification and the list of incidents (#1586). The event log and the
// alert webhook keep the ids.
export async function withAccountNames(recorded: string[]): Promise<string[]> {
  // What an emergency-access entry notes after the two people ("waited 7d",
  // lib/emergency-access.ts) stays in the event log.
  const details = recorded.map((d) => d.replace(/^((?:\d+: )?holder:[\w-]+ contact:[\w-]+) .*$/s, "$1"));
  const uuid = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
  const ids = [...new Set(details.flatMap((d) => d.match(uuid) ?? []))];
  const names = new Map<string, string>();
  for (const id of ids) {
    const user = await one<{ name: string; email: string }>("SELECT name,email FROM users WHERE id=?", id);
    const name = user && (user.name.trim() || user.email);
    if (name) names.set(id, name);
  }
  return names.size ? details.map((d) => d.replace(uuid, (id) => names.get(id) ?? id)) : details;
}
async function report(incident: string, rule: SecurityRule, detail: string, now: number) {
  if (!mayReport(now)) return;
  try {
    const [named] = await withAccountNames([detail]);
    const { adminUserIds } = await import("./auth");
    const { incidentThreshold } = await import("./notification-prefs");
    const { incidentPasses } = await import("./notification-kinds");
    const { de: title, severity } = securityRules[rule];
    // Each administrator chose the channels (notification kind "incident")
    // and from which severity on; the incident shows under Administration →
    // Sicherheit either way. The notification leads to the incident's page.
    for (const admin of await adminUserIds())
      if (incidentPasses(await incidentThreshold(admin), severity))
        await run(
          `INSERT INTO notifications(id,user_id,body,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,'incident',?,${NOTIFICATION_FIELD_VALUES})`,
          id(),
          admin,
          // The German source; lib/i18n-errors.ts words it in the
          // recipient's language (rule title and detail included).
          `${severity === "critical" ? "Kritischer Sicherheitsvorfall" : "Sicherheitsvorfall"}: ${title}${named ? ` – ${securityDetail(named, (de) => de)}` : ""}. Details unter Einstellungen → Instanz → Sicherheit.`,
          `#settings/instance/threats/incident/${incident}`,
          ...notificationFields({ subtype: "incident", severity: severity === "critical" ? "critical" : "warn", params: { rule, detail: named } }),
        );
    await dispatch();
    const { sendSecurityAlert } = await import("./admin-ops");
    await sendSecurityAlert(rule, detail, now);
  } catch (error) {
    console.error("Security report failed", error);
  }
}
async function dispatch() {
  try {
    const { dispatchPush } = await import("./push");
    await dispatchPush();
  } catch {}
}

/* ---------- Probing: refused requests per address ---------- */

// What probing asked for: the refused paths (IDs replaced by ":id") with
// their answers, kept with the incident.
export type ProbeEvidence = {
  since: number;
  until: number;
  statuses: Record<string, number>;
  paths: { path: string; status: number; count: number }[];
};
const MAX_PATHS = 40;
const pathShape = (path: string) =>
  path
    .split("?")[0]
    .slice(0, 120)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:n")
    .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:token");

// `count`: the different refused requests (answer and path without the
// query) – what probing is about; `requests`: all of them.
type Probe = {
  since: number;
  last: number;
  count: number;
  requests: number;
  reported: boolean;
  sample: string;
  statuses: Map<number, number>;
  paths: Map<string, number>;
  seen: Set<string>;
};
const probes = new Map<string, Probe>();
// Evidence waiting for its incident, by address key (the event is written
// asynchronously; detectSecurity picks it up).
const probeEvidence = new Map<string, ProbeEvidence>();

function evidenceOf(p: Probe): ProbeEvidence {
  return {
    since: p.since,
    until: p.last,
    statuses: Object.fromEntries([...p.statuses].map(([k, v]) => [String(k), v])),
    paths: [...p.paths]
      .map(([k, count]) => {
        const [status, ...rest] = k.split(" ");
        return { path: rest.join(" "), status: Number(status), count };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_PATHS),
  };
}
function takeProbeEvidence(addressKey: string) {
  const ev = probeEvidence.get(addressKey) ?? null;
  probeEvidence.delete(addressKey);
  return ev;
}
async function mergeEvidence(incidentId: string, add: ProbeEvidence) {
  let old: ProbeEvidence | null = null;
  try {
    old = JSON.parse((await one<{ evidence: string }>("SELECT evidence FROM security_incidents WHERE id=?", incidentId))?.evidence || "null");
  } catch {}
  if (!old) return await run("UPDATE security_incidents SET evidence=? WHERE id=?", JSON.stringify(add), incidentId);
  const statuses = { ...old.statuses };
  for (const [k, v] of Object.entries(add.statuses)) statuses[k] = (statuses[k] ?? 0) + v;
  const paths = new Map(old.paths.map((p) => [`${p.status} ${p.path}`, p]));
  for (const p of add.paths) {
    const k = `${p.status} ${p.path}`;
    const known = paths.get(k);
    paths.set(k, known ? { ...known, count: known.count + p.count } : p);
  }
  const merged: ProbeEvidence = {
    since: Math.min(old.since, add.since),
    until: Math.max(old.until, add.until),
    statuses,
    paths: [...paths.values()].sort((a, b) => b.count - a.count).slice(0, MAX_PATHS),
  };
  await run("UPDATE security_incidents SET evidence=? WHERE id=?", JSON.stringify(merged), incidentId);
}

// What a browser tab asks for by itself, again and again, with its session
// (#535): the live stream (components/workspace-live.ts), the activity ping,
// the maintenance notices, the timed refresh of the sidebar and the AI
// quota. A tab whose session ended (signed out elsewhere, expired) gets a
// 401 for each until it notices – that is no probing. Older tabs (before
// #513) knocked at /api/live every 30 s for ever.
const BACKGROUND_401 = /^\/api\/(?:live|activity|maintenance|bootstrap|ai\/quota)(?:$|[/?])/;
const MAX_SEEN = 500;

// Called for every answered request (lib/request-metrics.ts): many 401, 403
// and 404 answers of the API from one address in ten minutes are recorded
// as one event, which opens an incident. Only *different* requests count:
// a tab polling a record that was deleted meanwhile, or a page it may no
// longer open, asks for the same path every few seconds – probing asks
// for many paths and IDs. The same path with another answer counts again.
export async function noteRefusal(address: string, status: number, path: string, now = Date.now(), record?: (detail: string) => void) {
  if (!address || ![401, 403, 404].includes(status) || !path.startsWith("/api/")) return;
  if (status === 401 && BACKGROUND_401.test(path)) return;
  let entry = probes.get(address);
  if (!entry || now - entry.since > T.probeWindow) {
    if (probes.size > 10_000) probes.clear();
    entry = { since: now, last: now, count: 0, requests: 0, reported: false, sample: "", statuses: new Map(), paths: new Map(), seen: new Set() };
    probes.set(address, entry);
  }
  entry.requests += 1;
  entry.last = now;
  entry.statuses.set(status, (entry.statuses.get(status) ?? 0) + 1);
  const shape = `${status} ${pathShape(path)}`;
  if (entry.paths.has(shape) || entry.paths.size < 200) entry.paths.set(shape, (entry.paths.get(shape) ?? 0) + 1);
  if (!entry.sample) entry.sample = `${status} ${path.split("?")[0].slice(0, 80)}`;
  const request = `${status} ${path.split("?")[0].slice(0, 300)}`;
  if (entry.seen.has(request)) return;
  // Past MAX_SEEN different ones the rule has long fired.
  if (entry.seen.size < MAX_SEEN) entry.seen.add(request);
  entry.count += 1;
  if (entry.count < T.probes || entry.reported) return;
  entry.reported = true;
  if (probeEvidence.size > 1000) probeEvidence.clear();
  probeEvidence.set(await addressHash(address), evidenceOf(entry));
  // The numbers only: the page and the notices word them in the reader's
  // language (lib/security-kinds.ts securityDetail, #1016).
  record?.(probingDetail(entry.count, entry.requests, entry.sample));
}
