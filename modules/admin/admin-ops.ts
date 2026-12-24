// Administration → Operations: what an operator checks first. Refused
// requests (failed sign-ins, 429s, anonymous uploads over budget – counted in
// modules/platform/ops-events.ts), storage per workspace against its quota, the mail
// queue, failing webhooks, the last run and error of background workers, an
// export of the activity log, health alerts to a webhook of the operator and
// a scheduled maintenance notice shown to everyone. Administrators only;
// API tokens never reach any of it (app/api/admin/operations/handler.ts).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, count as countRows, desc, eq, gt, gte, isNotNull, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { auditTable } from "@/modules/platform/db-schema/audit";
import { calendarSyncMappingsTable } from "@/modules/platform/db-schema/calendar-sync-mappings";
import { issueSyncMapsTable } from "@/modules/platform/db-schema/issue-sync-maps";
import { opsEventsTable } from "@/modules/platform/db-schema/ops-events";
import { opsWorkersTable } from "@/modules/platform/db-schema/ops-workers";
import { usersTable } from "@/modules/platform/db-schema/users";
import { webhookDeliveriesTable } from "@/modules/platform/db-schema/webhook-deliveries";
import { webhooksTable } from "@/modules/platform/db-schema/webhooks";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { opsAlertsTable } from "@/modules/platform/db-schema/ops-alerts";
import { HttpError } from "@/modules/platform/http-error";
import { CSV_FORMULA } from "@/modules/shared/cell-text";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { warningText } from "@/modules/shared/ops-warnings";
import { flushOpsEvents, opsEventKinds, type OpsEventKind } from "@/modules/platform/ops-events";
import { sweepIdempotencyKeys } from "@/modules/platform/idempotency";
import { instanceMetrics, workspaceUsage } from "./instance-ops";
import { mailStatus } from "@/modules/notifications/mail";
import { scheduledBackupStatus } from "./scheduled-backup";
import { markdownExportStatus } from "./scheduled-markdown-export";
import { ldapStatus } from "@/modules/auth/ldap-auth";
import { instanceAiSettings } from "@/modules/instance/ai-instance-settings";
import { anonymousBytesToday } from "@/modules/platform/anonymous-budget";
import { sealSecret } from "@/modules/platform/secret-box";
import { sweepSecurityEvents } from "@/modules/auth/security-events";
import { openWebhookUrl } from "@/modules/platform/sealed-values";
import { mapAsync } from "@/modules/shared/each-async";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { ALERTS_KEY, activeWarnings, alertEvents, alertSettingsForAdmin, allowPrivate, deliver, readSetting, sendSecurityAlert, storedAlerts, writeSetting, type AlertEvent, type StoredAlerts } from "@/modules/instance/ops-alerts";
import { alertResult, claimAlert, hasOpsMessengerAdmins, queueOpsAlertForEvent } from "./incident-alert";
import { maintenanceNotice, maintenanceSchema, saveMaintenance, storedMaintenance, type MaintenanceNotice } from "./maintenance-notice";

// The alert webhook settings, the delivery and the security-incident
// alert (modules/instance/ops-alerts.ts): cut out so the security
// detection rules can send their alert without importing all of this
// file; imported back here and re-exported for the remaining callers.
export { alertEvents, alertSettingsForAdmin, sendSecurityAlert, type AlertEvent };

// The browser-admin check (modules/workspaces/ops-admin.ts), the incident
// alert (modules/admin/incident-alert.ts) and the maintenance notice
// (modules/admin/maintenance-notice.ts): cut verbatim out of this file
// so comms-stats.ts, litestream-health.ts, restarts/history.ts and
// settings-file.ts need not load all of it; re-exported here for the
// remaining callers.
export { requireOpsAdmin } from "@/modules/workspaces/ops-admin";
export { sendIncidentAlert } from "./incident-alert";
export { maintenanceNotice, maintenanceSchema, saveMaintenance, storedMaintenance, type MaintenanceNotice };

const DAY = 86_400_000;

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

// The number of rows of a table that match.
const countOf = async (table: PgTable, where?: SQL) => Number((await orm.select({ n: countRows() }).from(table).where(where))[0]?.n || 0);
const oe = opsEventsTable,
  alerts = opsAlertsTable;

/* ---------- Refused requests ---------- */

function isEventKind(kind: string, counts: Record<OpsEventKind, number>): kind is OpsEventKind {
  return kind in counts;
}
export async function opsEventSummary(now = Date.now(), days = 14) {
  await flushOpsEvents();
  const count = async (kind: OpsEventKind, since: number) => await countOf(oe, and(eq(oe.kind, kind), gte(oe.at, since)));
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const series = new Map<string, Record<OpsEventKind, number>>();
  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    series.set(localDay(d.getTime()), { login_failure: 0, rate_limited: 0, anonymous_refused: 0, login_success: 0 });
  }
  for (const e of await orm.select({ kind: oe.kind, at: oe.at }).from(oe).where(gte(oe.at, start.getTime()))) {
    const day = series.get(localDay(e.at));
    if (day && isEventKind(e.kind, day)) day[e.kind]++;
  }
  return {
    totals: Object.fromEntries(
      await mapAsync(opsEventKinds, async (kind) => [kind, { hour: await count(kind, now - 3600_000), day: await count(kind, now - DAY), week: await count(kind, now - 7 * DAY) }] as const),
    ),
    days: [...series].map(([day, counts]) => ({ day, ...counts })),
    anonymousBytesToday: await anonymousBytesToday("*", now),
  };
}

export async function sweepOpsEvents(now = Date.now()) {
  await flushOpsEvents();
  await orm.delete(oe).where(lt(oe.at, now - KEEP_EVENTS_DAYS * DAY));
  await orm.delete(alerts).where(lt(alerts.sent_at, now - 90 * DAY));
  // The restart history after 30 days, and the log files of containers
  // that are long gone (modules/admin/restarts/history.ts).
  await (await import("@/modules/admin/restarts/history")).sweepRestartEvents(now);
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
  (await orm.select({ last_run: opsWorkersTable.last_run, last_error: opsWorkersTable.last_error, error_at: opsWorkersTable.error_at }).from(opsWorkersTable).where(eq(opsWorkersTable.name, name)).limit(1))[0];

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
  const cs = calendarSyncMappingsTable;
  const failingMapping = and(isNotNull(cs.last_error), gt(cs.failures, 0));
  const [calendar] = await orm
    .select({ n: countRows(), last: sql<number | null>`max(${cs.last_sync_at})`, failing: sql<number>`sum(case when ${failingMapping} then 1 else 0 end)` })
    .from(cs);
  const calendarError = calendar?.failing
    ? (await orm.select({ last_error: cs.last_error }).from(cs).where(failingMapping).orderBy(desc(cs.next_at)).limit(1))[0]?.last_error ?? null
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
  const maps = await countOf(issueSyncMapsTable);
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
  const d = webhookDeliveriesTable,
    w = webhooksTable,
    ws = workspacesTable;
  const recent = await orm
    .select({ id: w.id, url: w.url, workspace: ws.name, error: d.error, status: d.status, attempts: d.attempts, at: d.next_at })
    .from(d)
    .innerJoin(w, eq(w.id, d.webhook_id))
    .leftJoin(ws, eq(ws.id, w.workspace_id))
    .where(and(isNull(d.delivered_at), gt(d.attempts, 0)))
    .orderBy(desc(d.next_at))
    .limit(8);
  return {
    retrying: await countOf(d, and(isNull(d.delivered_at), gt(d.attempts, 0), lt(d.attempts, 6))),
    givenUp: await countOf(d, and(isNull(d.delivered_at), gte(d.attempts, 6))),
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
  const names = new Map((await orm.select({ id: workspacesTable.id, name: workspacesTable.name }).from(workspacesTable)).map((w) => [w.id, w.name]));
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
export async function auditExport(input: Parameters<typeof auditExportSchema.parse>[0]) {
  const { from, to, format } = auditExportSchema.parse(input);
  if (from && to && from > to) throw new HttpError(400, "Das Startdatum liegt nach dem Enddatum.");
  const a = auditTable,
    u = usersTable;
  const rows = await orm
    .select({ created_at: a.created_at, name: u.name, email: u.email, action: a.action, resource_id: a.resource_id, detail: a.detail })
    .from(a)
    .leftJoin(u, eq(u.id, a.actor_id))
    .where(and(from ? gte(a.created_at, `${from} 00:00:00`) : undefined, to ? lte(a.created_at, `${to} 23:59:59`) : undefined))
    .orderBy(desc(a.created_at))
    .limit(200000);
  const name = `flowplan-audit-${from || "start"}-${to || localDay(Date.now())}`;
  if (format === "json")
    return {
      name: `${name}.json`,
      type: "application/json; charset=utf-8",
      body: JSON.stringify(
        rows.map((r) => {
          if (r.created_at === null) throw new TypeError("Missing audit timestamp");
          return { at: r.created_at.replace(" ", "T") + "Z", person: r.name, email: r.email, action: r.action, resource: r.resource_id, detail: r.detail };
        }),
        null,
        1,
      ),
    };
  const cell = (v: string | null) => {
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

/* ---------- Health alerts ---------- */
// Whether alerts go to a webhook at all (the monitoring overview's quick
// actions offer "Check alerts" only then) – without opening the secret.
export async function alertsConfigured() {
  return !!(await readSetting<StoredAlerts>(ALERTS_KEY))?.url;
}
const alertsSchema = z.object({
  url: z.string().trim().max(500),
  events: z.array(z.enum(alertEvents)).max(alertEvents.length),
  newSecret: z.boolean().optional(),
});
export async function saveAlertSettings(actorId: string, input: Parameters<typeof alertsSchema.parse>[0]) {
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
// apps' admin widgets keep it for a minute, modules/mobile/mobile-admin.ts, #1055).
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
  const logins = await countOf(oe, and(eq(oe.kind, "login_failure"), gte(oe.at, now - 3600_000)));
  if (logins >= LOGIN_ALERT_THRESHOLD) result.push({ event: "login_failures", detail: String(logins) });
  const { openLitestreamIncident } = await import("./litestream-health");
  let replica;
  try {
    replica = await openLitestreamIncident();
  } catch {
    replica = null;
  }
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
  const { openRestartIncident } = await import("@/modules/admin/restarts/history");
  let restarts;
  try {
    restarts = await openRestartIncident(now);
  } catch {
    restarts = null;
  }
  if (restarts) result.push({ event: "unexpected_restart", detail: String(restarts.restarts) });
  const warnings = await activeWarnings().catch(() => []);
  if (warnings.length)
    result.push({ event: "server_warning", detail: warnings.map((w) => warningText(w.params, ct, localeTag(contentLocale()))?.title).filter(Boolean).join(", ") });
  return result;
}

// Sends each configured alert that holds now, once per event and day: to
// the operator's webhook (its chosen events) and to the chat apps of
// administrators who want operations alerts there (modules/notifications/messengers.ts).
export async function checkHealthAlerts(now = Date.now()) {
  const config = await storedAlerts();
  const webhook = config?.plainSecret ? config : null;
  const admins = await hasOpsMessengerAdmins();
  if (!webhook && !admins) return [];
  const day = localDay(now);
  const sent: { event: AlertEvent; status: number | null; error: string | null }[] = [];
  for (const alert of await activeAlerts(now)) {
    // Sent once per incident when it is found (sendIncidentAlert).
    if (alert.event === "litestream_stuck" || alert.event === "unexpected_restart" || alert.event === "server_warning") continue;
    const toWebhook = !!webhook && webhook.events.includes(alert.event);
    if (!toWebhook && !admins) continue;
    // Claimed before sending, so two runs at once do not both send.
    if (!(await claimAlert(alert.event, day, now))) continue;
    if (admins) await queueOpsAlertForEvent(alert.event, alert.detail, now);
    if (!toWebhook) continue;
    const result = await deliver(webhook, alert.event, alert.detail, now);
    await alertResult(alert.event, day, result);
    sent.push({ event: alert.event, ...result });
  }
  return sent;
}

export async function sendTestAlert(actorId: string) {
  const config = await storedAlerts();
  if (!config?.plainSecret) throw new HttpError(400, "Zuerst eine Webhook-Adresse speichern.");
  const result = await deliver(config, "test", ct("Die Benachrichtigungen kommen an.", "Notifications arrive."), Date.now());
  await audit(actorId, "admin.ops.alerts.test", "instance", result.error || String(result.status));
  return result;
}

/* ---------- Worker ---------- */

const runtime: typeof globalThis & { flowplanOpsTimer?: ReturnType<typeof setInterval>; flowplanOpsSwept?: number } = globalThis;
// What the features above admin sweep with the leader's duties (custom domains,
// abandoned imports, print views, spam protection of forms): the list is
// modules/api/instance-duties.ts, which instrumentation.ts passes in.
export type OpsSweep = (now: number) => Promise<number | void>;
// Every ten minutes: counters written, health alerts checked; once a day the
// old counters go.
export function startOpsWorker(featureSweeps: readonly OpsSweep[]) {
  if (runtime.flowplanOpsTimer) return;
  const tick = async () => {
    const now = Date.now();
    // Every instance writes its own counters; the sweeps and the alerts
    // are the leader's (cluster mode, modules/platform/cluster/leader.ts).
    await flushOpsEvents().catch((error) => console.error("Operations sweep failed", error));
    await leaderDuty("ops-sweeps", async () => {
      try {
        // Idempotency keys live 24 hours (modules/platform/idempotency.ts).
        await sweepIdempotencyKeys(now);
        // Shared short-lived state: outcomes of background jobs past their
        // hour, expired print views and their staged copies.
        await (await import("@/modules/platform/background-jobs")).sweepBackgroundJobs(now);
        // Requests for someone after 30 days, with their notifications (#528).
        await (await import("@/modules/workspaces/share-requests")).sweepShareRequests(now);
        // The features' own sweeps, in the order of the list (modules/api/instance-duties.ts).
        for (const sweep of featureSweeps) await sweep(now);
        if (now - (runtime.flowplanOpsSwept ?? 0) >= DAY) {
          await sweepOpsEvents(now);
          // Security events after their retention (modules/auth/security-events.ts).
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
