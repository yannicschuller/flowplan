// Administration → Operations: what an operator checks first. Refused
// requests (failed sign-ins, 429s, anonymous uploads over budget – counted in
// lib/ops-events.ts), storage per workspace against its quota, the mail
// queue, failing webhooks, the last run and error of background workers, an
// export of the activity log, health alerts to a webhook of the operator and
// a scheduled maintenance notice shown to everyone. Administrators only;
// API tokens never reach any of it (app/api/admin/operations/handler.ts).
import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, one, run } from "./db";
import { HttpError } from "./auth";
import { CSV_FORMULA } from "./cell-text";
import { contentLocale, ct } from "./content-locale";
import { localeTag } from "./i18n";
import { warningText } from "./ops-warnings";
import { flushOpsEvents, opsEventKinds, type OpsEventKind } from "./ops-events";
import { sweepIdempotencyKeys } from "./idempotency";
import { instanceMetrics, workspaceUsage } from "./instance-ops";
import { mailStatus } from "./mail";
import { scheduledBackupStatus } from "./scheduled-backup";
import { markdownExportStatus } from "./scheduled-markdown-export";
import { ldapStatus } from "./ldap-auth";
import { instanceAiSettings } from "./ai/settings";
import { instanceSettings } from "./instance-settings";
import { anonymousBytesToday } from "./anonymous-budget";
import { safeSend } from "./safe-fetch";
import { openSecret, sealSecret } from "./secret-box";
import { requireAdmin } from "./permissions";
import type { Identity } from "./types";
import { securityDetail, securityRules, type SecurityRule } from "./security-kinds";
import { sweepSecurityEvents } from "./security-events";
import { sweepPendingDomains } from "./custom-domains";
import { opsMessengerAdmins, queueOpsAlert } from "./messengers";
import { openWebhookUrl } from "./sealed-values";
import { mapAsync } from "./each-async";
import { leaderDuty } from "./cluster/leader";
import { instanceNoticesChanged } from "./workspace-live";

const DAY = 86_400_000;

// Administrators in the browser only: API tokens never administer, not even
// those of administrators.
export function requireOpsAdmin(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  requireAdmin(user);
  return user;
}
// Refusal counters are kept this long (the dashboard shows two weeks).
const KEEP_EVENTS_DAYS = 35;
// Failed sign-ins within an hour that raise the alert.
export const LOGIN_ALERT_THRESHOLD = 50;
// Share of the quota from which a workspace counts as nearly full.
const STORAGE_ALERT_SHARE = 0.9;

// The local calendar day (server time zone), as in the time reports.
const localDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ---------- Refused requests ---------- */

export async function opsEventSummary(now = Date.now(), days = 14) {
  await flushOpsEvents();
  const count = async (kind: OpsEventKind, since: number) =>
    Number((await one<{ n: number }>("SELECT COUNT(*) n FROM ops_events WHERE kind=? AND at>=?", kind, since))?.n || 0);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const series = new Map<string, Record<OpsEventKind, number>>();
  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    series.set(localDay(d.getTime()), { login_failure: 0, rate_limited: 0, anonymous_refused: 0, login_success: 0 });
  }
  for (const e of await all<{ kind: OpsEventKind; at: number }>("SELECT kind,at FROM ops_events WHERE at>=?", start.getTime())) {
    const day = series.get(localDay(e.at));
    if (day && e.kind in day) day[e.kind]++;
  }
  return {
    totals: Object.fromEntries(
      await mapAsync(opsEventKinds, async (kind) => [kind, { hour: await count(kind, now - 3600_000), day: await count(kind, now - DAY), week: await count(kind, now - 7 * DAY) }]),
    ) as Record<OpsEventKind, { hour: number; day: number; week: number }>,
    days: [...series].map(([day, counts]) => ({ day, ...counts })),
    anonymousBytesToday: await anonymousBytesToday("*", now),
  };
}

export async function sweepOpsEvents(now = Date.now()) {
  await flushOpsEvents();
  await run("DELETE FROM ops_events WHERE at<?", now - KEEP_EVENTS_DAYS * DAY);
  await run("DELETE FROM ops_alerts WHERE sent_at<?", now - 90 * DAY);
  // The restart history after 30 days, and the log files of containers
  // that are long gone (lib/restarts/history.ts).
  await (await import("./restarts/history")).sweepRestartEvents(now);
}

/* ---------- Background workers ---------- */

export type WorkerStatus = {
  key: "backup" | "markdown-export" | "ai" | "calendar-sync" | "issue-sync" | "ldap-sync";
  active: boolean;
  lastRun: number | null;
  error: string | null;
  errorAt: number | null;
  detail?: string;
};

const workerRow = async (name: string) =>
  await one<{ last_run: number; last_error: string | null; error_at: number | null }>("SELECT last_run,last_error,error_at FROM ops_workers WHERE name=?", name);

export async function workerStatuses(now = Date.now()): Promise<WorkerStatus[]> {
  const result: WorkerStatus[] = [];
  const backup = await scheduledBackupStatus();
  result.push({
    key: "backup",
    active: backup.enabled,
    lastRun: backup.last?.at ?? null,
    error: backup.last?.error ?? null,
    errorAt: backup.last?.error ? backup.last.at : null,
    detail: backup.target,
  });
  const exports = await markdownExportStatus();
  const latest = Math.max(0, ...exports.runs.map((r) => r.at));
  const failed = exports.runs.filter((r) => r.error && r.at >= latest - 3600_000);
  result.push({
    key: "markdown-export",
    active: exports.pages.length > 0,
    lastRun: latest || null,
    error: failed[0]?.error ?? null,
    errorAt: failed[0]?.at ?? null,
  });
  const ai = await workerRow("ai");
  let aiOn = false;
  try {
    aiOn = (await instanceAiSettings()).enabled;
  } catch {}
  result.push({ key: "ai", active: aiOn, lastRun: ai?.last_run ?? null, error: ai?.last_error ?? null, errorAt: ai?.error_at ?? null });
  const calendar = await one<{ n: number; last: number | null; failing: number }>(
    "SELECT COUNT(*) n,MAX(last_sync_at) last,SUM(CASE WHEN last_error IS NOT NULL AND failures>0 THEN 1 ELSE 0 END) failing FROM calendar_sync_mappings",
  );
  const calendarError = calendar?.failing
    ? (await one<{ last_error: string }>("SELECT last_error FROM calendar_sync_mappings WHERE last_error IS NOT NULL AND failures>0 ORDER BY next_at DESC LIMIT 1"))?.last_error ?? null
    : null;
  result.push({
    key: "calendar-sync",
    active: !!calendar?.n,
    lastRun: calendar?.last ?? null,
    // A mapping that fails right now: its error counts as current.
    error: calendarError,
    errorAt: calendarError ? now : null,
    detail: calendar?.n ? `${calendar.failing || 0}/${calendar.n}` : undefined,
  });
  const issues = await workerRow("issue-sync");
  const maps = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM issue_sync_maps"))?.n || 0);
  result.push({ key: "issue-sync", active: maps > 0, lastRun: issues?.last_run ?? null, error: issues?.last_error ?? null, errorAt: issues?.error_at ?? null });
  const ldap = await ldapStatus();
  result.push({
    key: "ldap-sync",
    active: ldap.configured,
    lastRun: ldap.lastSync?.at ?? null,
    error: ldap.lastSync && !ldap.lastSync.ok ? ldap.lastSync.error || "LDAP" : null,
    errorAt: ldap.lastSync && !ldap.lastSync.ok ? ldap.lastSync.at : null,
  });
  return result;
}

/* ---------- Webhooks, storage, overview ---------- */

export async function webhookFailures() {
  const count = async (sql: string) => Number((await one<{ n: number }>(sql))?.n || 0);
  const recent = await all<{ id: string; url: string; workspace: string | null; error: string | null; status: number | null; attempts: number; at: number }>(
    `SELECT w.id,w.url,ws.name workspace,d.error,d.status,d.attempts,d.next_at at FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id
     LEFT JOIN workspaces ws ON ws.id=w.workspace_id WHERE d.delivered_at IS NULL AND d.attempts>0 ORDER BY d.next_at DESC LIMIT 8`,
  );
  return {
    retrying: await count("SELECT COUNT(*) n FROM webhook_deliveries WHERE delivered_at IS NULL AND attempts>0 AND attempts<6"),
    givenUp: await count("SELECT COUNT(*) n FROM webhook_deliveries WHERE delivered_at IS NULL AND attempts>=6"),
    // The host only: paths and queries of webhook addresses may hold secrets.
    recent: recent.map((r) => {
      let host = "";
      try {
        host = new URL(openWebhookUrl(r)).host;
      } catch {}
      return { host, workspace: r.workspace || "", error: r.error || (r.status ? `HTTP ${r.status}` : ""), attempts: r.attempts, at: r.at };
    }),
  };
}

export async function storageByWorkspace() {
  const names = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM workspaces")).map((w) => [w.id, w.name]));
  return (await workspaceUsage())
    .map((w) => ({ id: w.id, name: names.get(w.id) || "", bytes: w.bytes, quotaMb: w.effectiveQuotaMb }))
    .sort((a, b) => b.bytes - a.bytes);
}

export async function opsOverview(now = Date.now()) {
  const metrics = await instanceMetrics();
  return {
    events: await opsEventSummary(now),
    storage: { databaseBytes: metrics.databaseBytes, uploadBytes: metrics.uploadBytes, workspaces: await storageByWorkspace() },
    mail: await mailStatus(),
    webhooks: await webhookFailures(),
    workers: await workerStatuses(now),
    alerts: await alertSettingsForAdmin(),
    maintenance: await storedMaintenance(),
  };
}
export type OpsOverview = Awaited<ReturnType<typeof opsOverview>>;

/* ---------- Activity log export ---------- */

const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const auditExportSchema = z.object({
  from: dateParam.optional(),
  to: dateParam.optional(),
  format: z.enum(["csv", "json"]).default("csv"),
});
// The activity log between two days (UTC, as stored), newest first.
export async function auditExport(input: unknown) {
  const { from, to, format } = auditExportSchema.parse(input);
  if (from && to && from > to) throw new HttpError(400, "Das Startdatum liegt nach dem Enddatum.");
  const where: string[] = [],
    args: string[] = [];
  if (from) {
    where.push("a.created_at>=?");
    args.push(`${from} 00:00:00`);
  }
  if (to) {
    where.push("a.created_at<=?");
    args.push(`${to} 23:59:59`);
  }
  const rows = await all<{ created_at: string; name: string | null; email: string | null; action: string; resource_id: string; detail: string }>(
    `SELECT a.created_at,u.name,u.email,a.action,a.resource_id,a.detail FROM audit a LEFT JOIN users u ON u.id=a.actor_id ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.created_at DESC LIMIT 200000`,
    ...args,
  );
  const name = `flowplan-audit-${from || "start"}-${to || localDay(Date.now())}`;
  if (format === "json")
    return {
      name: `${name}.json`,
      type: "application/json; charset=utf-8",
      body: JSON.stringify(
        rows.map((r) => ({ at: r.created_at.replace(" ", "T") + "Z", person: r.name, email: r.email, action: r.action, resource: r.resource_id, detail: r.detail })),
        null,
        1,
      ),
    };
  const cell = (v: unknown) => {
    const text = String(v ?? "");
    // Spreadsheet programs must not run formulas from the log.
    const safe = CSV_FORMULA.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = [
    [ct("Zeitpunkt (UTC)", "Time (UTC)"), ct("Person", "Person"), ct("E-Mail", "Email"), ct("Aktion", "Action"), ct("Ressource", "Resource"), ct("Details", "Details")]
      .map(cell)
      .join(";"),
    ...rows.map((r) => [r.created_at, r.name, r.email, r.action, r.resource_id, r.detail].map(cell).join(";")),
  ].join("\r\n");
  return { name: `${name}.csv`, type: "text/csv; charset=utf-8", body: "﻿" + csv };
}

/* ---------- Settings stored next to the instance settings ---------- */

async function readSetting<T>(key: string): Promise<T | null> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", key);
  try {
    return row ? (JSON.parse(row.value) as T) : null;
  } catch {
    return null;
  }
}
async function writeSetting(key: string, value: unknown) {
  if (value === null) await run("DELETE FROM instance_settings WHERE key=?", key);
  else
    await run(
      "INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key,
      JSON.stringify(value),
    );
}

/* ---------- Health alerts ---------- */

// litestream_stuck: the Litestream replica in the bucket is stuck
// (lib/litestream-health.ts) – sent once per incident, not once a day.
// unexpected_restart: a crash, or two unexpected restarts within an hour
// (lib/restarts/history.ts) – also once per incident.
// server_warning: memory, disk, CPU, server errors, queues or services
// (#1558, lib/ops-warnings-server.ts) – at the start, when it becomes
// critical, once a day while it lasts, and at the end.
export const alertEvents = ["backup_failed", "storage_high", "worker_error", "login_failures", "security", "litestream_stuck", "unexpected_restart", "server_warning"] as const;
export type AlertEvent = (typeof alertEvents)[number];
type StoredAlerts = { url: string; events: AlertEvent[]; secret: string; version?: number };
const ALERTS_KEY = "opsAlerts";
const allowPrivate = () => process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE === "true";

async function storedAlerts(): Promise<(StoredAlerts & { plainSecret: string }) | null> {
  const stored = await readSetting<StoredAlerts>(ALERTS_KEY);
  if (!stored?.url) return null;
  let plainSecret = "";
  try {
    plainSecret = openSecret(stored.secret, "ops-alerts");
  } catch {}
  const events = (stored.events || []).filter((e) => alertEvents.includes(e));
  // Saved before security incidents existed: they are reported as well.
  if (!stored.version && !events.includes("security")) events.push("security");
  // … and before the stuck Litestream replica (version 3).
  if ((stored.version ?? 0) < 3 && !events.includes("litestream_stuck")) events.push("litestream_stuck");
  // … and before unexpected restarts (version 4).
  if ((stored.version ?? 0) < 4 && !events.includes("unexpected_restart")) events.push("unexpected_restart");
  // … and before the server's own warnings (version 5).
  if ((stored.version ?? 0) < 5 && !events.includes("server_warning")) events.push("server_warning");
  return { ...stored, events, plainSecret };
}
// Whether alerts go to a webhook at all (the monitoring overview's quick
// actions offer "Check alerts" only then) – without opening the secret.
export async function alertsConfigured() {
  return !!(await readSetting<StoredAlerts>(ALERTS_KEY))?.url;
}
export async function alertSettingsForAdmin() {
  const stored = await storedAlerts();
  return {
    url: stored?.url || "",
    events: stored?.events || [...alertEvents],
    // Shown to administrators to verify the X-Flowplan-Signature header.
    secret: stored?.plainSecret || "",
    sent: await all<{ event: string; day: string; sent_at: number; status: number | null; error: string | null }>(
      "SELECT event,day,sent_at,status,error FROM ops_alerts ORDER BY sent_at DESC LIMIT 10",
    ),
  };
}
const alertsSchema = z.object({
  url: z.string().trim().max(500),
  events: z.array(z.enum(alertEvents)).max(alertEvents.length),
  newSecret: z.boolean().optional(),
});
export async function saveAlertSettings(actorId: string, input: unknown) {
  const { url, events, newSecret } = alertsSchema.parse(input);
  if (!url) {
    await writeSetting(ALERTS_KEY, null);
    await audit(actorId, "admin.ops.alerts", "instance", "off");
    return await alertSettingsForAdmin();
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(400, "Ungültige Webhook-Adresse.");
  }
  if (parsed.protocol !== "https:" && !(allowPrivate() && parsed.protocol === "http:"))
    throw new HttpError(400, "Die Webhook-Adresse muss mit https:// beginnen.");
  const previous = await storedAlerts();
  const secret = !newSecret && previous?.plainSecret ? previous.plainSecret : randomBytes(24).toString("base64url");
  await writeSetting(ALERTS_KEY, { url: parsed.toString(), events: [...new Set(events)], secret: sealSecret(secret, "ops-alerts"), version: 5 });
  await audit(actorId, "admin.ops.alerts", "instance", parsed.host);
  return await alertSettingsForAdmin();
}

// The conditions that hold right now, with a short description each.
// `storage`: the workspaces' usage when the caller already has it (the
// apps' admin widgets keep it for a minute, lib/mobile-admin.ts, #1055).
export async function activeAlerts(
  now = Date.now(),
  storage?: { id: string; name: string; bytes: number; quotaMb: number }[],
): Promise<{ event: AlertEvent; detail: string }[]> {
  const result: { event: AlertEvent; detail: string }[] = [];
  const backup = await scheduledBackupStatus();
  if (backup.enabled && backup.last?.error) result.push({ event: "backup_failed", detail: backup.last.error });
  const full = (storage ?? (await storageByWorkspace())).filter((w) => w.quotaMb > 0 && w.bytes >= w.quotaMb * 1024 * 1024 * STORAGE_ALERT_SHARE);
  if (full.length)
    result.push({
      event: "storage_high",
      detail: full.map((w) => `${w.name || w.id}: ${Math.round((w.bytes / (w.quotaMb * 1024 * 1024)) * 100)} %`).join(", "),
    });
  const failing = (await workerStatuses(now)).filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - DAY);
  if (failing.length) result.push({ event: "worker_error", detail: failing.map((w) => `${w.key}: ${w.error}`).join("; ").slice(0, 500) });
  await flushOpsEvents();
  const logins = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM ops_events WHERE kind='login_failure' AND at>=?", now - 3600_000))?.n || 0);
  if (logins >= LOGIN_ALERT_THRESHOLD) result.push({ event: "login_failures", detail: String(logins) });
  const replica = await (await import("./litestream-health")).openLitestreamIncident().catch(() => null);
  if (replica)
    result.push({
      event: "litestream_stuck",
      detail: [
        replica.files !== null && replica.oldestAt !== null ? `${replica.files}${replica.truncated ? "+" : ""} L0` : null,
        replica.memory ? `Litestream ${Math.round(replica.memory.rss / 1024 / 1024)} MB` : null,
        replica.repair,
      ]
        .filter(Boolean)
        .join(", "),
    });
  const restarts = await (await import("./restarts/history")).openRestartIncident(now).catch(() => null);
  if (restarts) result.push({ event: "unexpected_restart", detail: String(restarts.restarts) });
  const warnings = await (await import("./ops-warnings-server")).activeWarnings().catch(() => []);
  if (warnings.length)
    result.push({ event: "server_warning", detail: warnings.map((w) => warningText(w.params, ct, localeTag(contentLocale()))?.title).filter(Boolean).join(", ") });
  return result;
}

const alertTitle = (event: AlertEvent | "test") =>
  ({
    backup_failed: ct("Sicherung fehlgeschlagen", "Backup failed"),
    storage_high: ct("Speicher > 90 %", "Storage > 90 %"),
    worker_error: ct("Worker-Fehler", "Worker error"),
    login_failures: ct("Viele fehlgeschlagene Anmeldungen", "Many failed sign-ins"),
    security: ct("Sicherheitsvorfall", "Security incident"),
    litestream_stuck: ct("Litestream-Replik hängt", "Litestream replica stuck"),
    unexpected_restart: ct("Unerwartete Neustarts", "Unexpected restarts"),
    server_warning: ct("Warnung zum Server", "Server warning"),
    test: ct("Test-Benachrichtigung", "Test notification"),
  })[event];

async function deliver(config: { url: string; plainSecret: string; instance?: string }, event: AlertEvent | "test", detail: string, now: number, extra: Record<string, string> = {}) {
  const body = JSON.stringify({
    event: `ops.${event}`,
    title: alertTitle(event),
    detail,
    ...extra,
    instance: config.instance ?? ((await instanceSettings()).name || "Flowplan"),
    url: process.env.APP_URL || "",
    at: new Date(now).toISOString(),
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Flowplan-Alerts",
    "X-Flowplan-Event": `ops.${event}`,
    "X-Flowplan-Signature": `sha256=${createHmac("sha256", config.plainSecret).update(body).digest("hex")}`,
  };
  try {
    const answer = await safeSend(config.url, body, headers, { allowPrivate: allowPrivate() });
    return { status: answer.status, error: answer.status >= 200 && answer.status < 300 ? null : `HTTP ${answer.status}` };
  } catch (error) {
    return { status: null, error: String((error as Error)?.message || error).slice(0, 300) };
  }
}

// The title of an alert in a given language (chat apps of administrators).
const alertTitleIn = (event: AlertEvent) => (say: (de: string, en: string) => string) =>
  ({
    backup_failed: say("Sicherung fehlgeschlagen", "Backup failed"),
    storage_high: say("Speicher > 90 %", "Storage > 90 %"),
    worker_error: say("Worker-Fehler", "Worker error"),
    login_failures: say("Viele fehlgeschlagene Anmeldungen", "Many failed sign-ins"),
    security: say("Sicherheitsvorfall", "Security incident"),
    litestream_stuck: say("Litestream-Replik hängt", "Litestream replica stuck"),
    unexpected_restart: say("Unerwartete Neustarts", "Unexpected restarts"),
    server_warning: say("Warnung zum Server", "Server warning"),
  })[event];

// Sends each configured alert that holds now, once per event and day: to
// the operator's webhook (its chosen events) and to the chat apps of
// administrators who want operations alerts there (lib/messengers.ts).
export async function checkHealthAlerts(now = Date.now()) {
  const config = await storedAlerts();
  const webhook = config?.plainSecret ? config : null;
  const admins = (await opsMessengerAdmins()).length > 0;
  if (!webhook && !admins) return [];
  const day = localDay(now);
  const sent: { event: AlertEvent; status: number | null; error: string | null }[] = [];
  for (const alert of await activeAlerts(now)) {
    // Sent once per incident when it is found (sendIncidentAlert).
    if (alert.event === "litestream_stuck" || alert.event === "unexpected_restart" || alert.event === "server_warning") continue;
    const toWebhook = !!webhook && webhook.events.includes(alert.event);
    if (!toWebhook && !admins) continue;
    // Claimed before sending, so two runs at once do not both send.
    if (!(await run("INSERT INTO ops_alerts(event,day,sent_at) VALUES(?,?,?) ON CONFLICT DO NOTHING", alert.event, day, now)).changes) continue;
    if (admins) await queueOpsAlert(alertTitleIn(alert.event), alert.detail, now);
    if (!toWebhook) continue;
    const result = await deliver(webhook, alert.event, alert.detail, now);
    await run("UPDATE ops_alerts SET status=?,error=? WHERE event=? AND day=?", result.status, result.error, alert.event, day);
    sent.push({ event: alert.event, ...result });
  }
  return sent;
}

// An alert once per incident, right away (`key` names the incident; the
// stuck Litestream replica, lib/litestream-health.ts; unexpected restarts,
// lib/restarts/history.ts): to the operator's
// webhook when it chose the event, and to the administrators' chat apps.
export async function sendIncidentAlert(event: AlertEvent, key: string, detail: string, now = Date.now()) {
  const config = await storedAlerts();
  const webhook = config?.plainSecret && config.events.includes(event) ? config : null;
  const admins = (await opsMessengerAdmins()).length > 0;
  if (!webhook && !admins) return null;
  if (!(await run("INSERT INTO ops_alerts(event,day,sent_at) VALUES(?,?,?) ON CONFLICT DO NOTHING", event, key.slice(0, 80), now)).changes) return null;
  if (admins) await queueOpsAlert(alertTitleIn(event), detail, now);
  if (!webhook) return { status: null, error: null };
  const result = await deliver(webhook, event, detail, now);
  await run("UPDATE ops_alerts SET status=?,error=? WHERE event=? AND day=?", result.status, result.error, event, key.slice(0, 80));
  return result;
}

// A new security incident (lib/security-detect.ts), right away – not once
// a day like the health alerts. Not to the administrators' chat apps: the
// incident is also a notification of the kind "incident" for each of them
// (lib/security-detect.ts), which reaches their chat apps by that kind.
export async function sendSecurityAlert(rule: SecurityRule, detail: string, now = Date.now()) {
  const config = await storedAlerts();
  if (!config?.plainSecret || !config.events.includes("security")) return null;
  const title = securityRules[rule];
  return deliver(config, "security", `${ct(title.de, title.en)}${detail ? ` – ${securityDetail(detail, ct)}` : ""}`, now, { rule, severity: title.severity });
}

// The server's own warnings (#1558, lib/ops-warnings-server.ts), each step
// once (`key`). Not to the administrators' chat apps from here either: the
// warning is a notification for each of them (kinds "ops_warning" and
// "ops_critical"), which reaches their chat apps by that kind.
export async function sendWarningAlert(key: string, detail: string, extra: Record<string, string>, now = Date.now()) {
  const webhook = await alertWebhook("server_warning");
  if (!webhook) return null;
  if (!(await run("INSERT INTO ops_alerts(event,day,sent_at) VALUES('server_warning',?,?) ON CONFLICT DO NOTHING", key.slice(0, 80), now)).changes) return null;
  const result = await deliver(webhook, "server_warning", detail, now, extra);
  await run("UPDATE ops_alerts SET status=?,error=? WHERE event='server_warning' AND day=?", result.status, result.error, key.slice(0, 80));
  return result;
}
// The webhook with all it takes to call it without the database (kept in
// memory, for when the database itself is away); null: not wanted.
export type AlertWebhook = { url: string; plainSecret: string; instance: string };
export async function alertWebhook(event: AlertEvent): Promise<AlertWebhook | null> {
  const config = await storedAlerts();
  if (!config?.plainSecret || !config.events.includes(event)) return null;
  return { url: config.url, plainSecret: config.plainSecret, instance: (await instanceSettings()).name || "Flowplan" };
}
export const sendWarningDirectly = (webhook: AlertWebhook, detail: string, extra: Record<string, string>, now = Date.now()) => deliver(webhook, "server_warning", detail, now, extra);

export async function sendTestAlert(actorId: string) {
  const config = await storedAlerts();
  if (!config?.plainSecret) throw new HttpError(400, "Zuerst eine Webhook-Adresse speichern.");
  const result = await deliver(config, "test", ct("Die Benachrichtigungen kommen an.", "Notifications arrive."), Date.now());
  await audit(actorId, "admin.ops.alerts.test", "instance", result.error || String(result.status));
  return result;
}

/* ---------- Maintenance notice ---------- */

export type MaintenanceNotice = { message: string; start: number; end: number };
const MAINTENANCE_KEY = "maintenance";
export const maintenanceSchema = z
  .object({
    message: z.string().trim().min(1).max(300),
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  })
  .nullable();

export async function storedMaintenance(): Promise<MaintenanceNotice | null> {
  return await readSetting<MaintenanceNotice>(MAINTENANCE_KEY);
}
// Shown to everyone from when it is saved until its end.
export async function maintenanceNotice(now = Date.now()): Promise<MaintenanceNotice | null> {
  const notice = await storedMaintenance();
  return notice && notice.end > now ? notice : null;
}
export async function saveMaintenance(actorId: string, input: unknown, now = Date.now()) {
  const notice = maintenanceSchema.parse(input);
  if (notice) {
    if (notice.end <= notice.start) throw new HttpError(400, "Das Ende der Wartung muss nach dem Beginn liegen.");
    if (notice.end <= now) throw new HttpError(400, "Das Ende der Wartung liegt in der Vergangenheit.");
  }
  await writeSetting(MAINTENANCE_KEY, notice);
  // Open tabs show or hide the banner now (#515).
  instanceNoticesChanged();
  await audit(actorId, "admin.ops.maintenance", "instance", notice ? `${new Date(notice.start).toISOString()} – ${new Date(notice.end).toISOString()}` : "off");
  return await storedMaintenance();
}

/* ---------- Worker ---------- */

const runtime = globalThis as unknown as { flowplanOpsTimer?: ReturnType<typeof setInterval>; flowplanOpsSwept?: number; flowplanSmallPicturesTidied?: number };
// Every ten minutes: counters written, health alerts checked; once a day the
// old counters go.
export function startOpsWorker() {
  if (runtime.flowplanOpsTimer) return;
  const tick = async () => {
    const now = Date.now();
    // Every instance writes its own counters; the sweeps and the alerts
    // are the leader's (cluster mode, lib/cluster/leader.ts).
    await flushOpsEvents().catch((error) => console.error("Operations sweep failed", error));
    // … and so is its folder of small pictures (lib/small-pictures.ts).
    if (now - (runtime.flowplanSmallPicturesTidied ?? 0) >= DAY) {
      runtime.flowplanSmallPicturesTidied = now;
      await (await import("./small-pictures")).tidySmallPictures({ now, orphans: true }).catch((error) => console.error("Small pictures not tidied:", (error as Error).message));
    }
    await leaderDuty("ops-sweeps", async () => {
      try {
        // Idempotency keys live 24 hours (lib/idempotency.ts).
        await sweepIdempotencyKeys(now);
        // The watch's action log (7 days) and voice notes never captured (a day, #1471).
        await (await import("./watch-audio")).sweepWatch(now);
        // Codes and sealed tokens of displays, tokens unused for 90 days (#1473).
        const displays = await import("./displays/share");
        await displays.sweepDisplays(now);
        await displays.sweepShares(now);
        // Custom domains left unverified for a week (lib/custom-domains.ts).
        await sweepPendingDomains(now);
        // Shared short-lived state: outcomes of background jobs past their
        // hour, expired print views and their staged copies.
        await (await import("./background-jobs")).sweepBackgroundJobs(now);
        // Exports nobody fetched.
        await (await import("./stored-exports")).sweepStoredExports(now);
        // What imports interrupted by the end of their process made
        // (lib/importers/batches.ts).
        await (await import("./importers/batches")).sweepAbandonedImports(now);
        (await import("./importers/notion-kept")).sweepNotionKept(now);
        await (await import("./print-snapshots")).sweepPrintSnapshots(now, { orphans: true });
        // Requests for someone after 30 days, with their notifications (#528).
        await (await import("./share-requests")).sweepShareRequests(now);
        // Spam protection of anonymous forms (#847): used challenges,
        // senders past their ten minutes, counters past their week.
        await (await import("./form-protection")).sweepFormProtection(now);
        if (now - (runtime.flowplanOpsSwept ?? 0) >= DAY) {
          await sweepOpsEvents(now);
          // Security events after their retention (lib/security-events.ts).
          await sweepSecurityEvents(now);
          runtime.flowplanOpsSwept = now;
        }
      } catch (error) {
        console.error("Operations sweep failed", error);
      }
      await checkHealthAlerts(now).catch((error) => console.error("Health alerts failed", error));
    });
  };
  setTimeout(tick, 120_000).unref?.();
  runtime.flowplanOpsTimer = setInterval(tick, 10 * 60_000);
  runtime.flowplanOpsTimer.unref?.();
}
