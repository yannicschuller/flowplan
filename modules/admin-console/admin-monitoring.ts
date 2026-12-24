// Administration → Überwachung: everything the monitoring dashboard shows,
// in one answer (app/api/admin/monitoring/handler.ts), polled every few
// seconds while the page is open. Health of the parts of the instance,
// the live numbers, the charts (requests, people, sign-ins, refusals,
// storage, deliveries, AI tokens), the queues and recent events.
// Numbers, states and codes only – the browser words them.
//
// Data sources: modules/platform/metrics.ts (requests, people, tokens, storage per day –
// collected since this version), modules/platform/ops-events.ts (sign-ins and refusals),
// and tables the instance keeps anyway (mail, push, webhooks, workers …).
// Expensive parts (sizes per workspace, uploads by type) are cached for a
// minute.
import { accessSync, constants, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { and, count, desc, eq, exists, gt, gte, inArray, isNull, like, lt, ne, notLike, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { one, STORED_CONTENTS } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiCellJobsTable } from "@/modules/platform/db-schema/ai-cell-jobs";
import { aiEmbedDirtyTable } from "@/modules/platform/db-schema/ai-embed-dirty";
import { auditTable } from "@/modules/platform/db-schema/audit";
import { filesTable } from "@/modules/platform/db-schema/files";
import { mailQueueTable } from "@/modules/platform/db-schema/mail-queue";
import { opsEventsTable } from "@/modules/platform/db-schema/ops-events";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { webhookDeliveriesTable } from "@/modules/platform/db-schema/webhook-deliveries";
import { opsAlertsTable } from "@/modules/platform/db-schema/ops-alerts";
import { restartEventsTable } from "@/modules/admin/db-schema/restart-events";
import { activeWarnings, warningsForAdmin } from "./ops-warnings-server";
import { buildInfo } from "@/modules/platform/build-info";
import { instanceMetrics, fileVersionUsage } from "@/modules/admin/instance-ops";
import { MAIL_ATTEMPTS, mailStatus } from "@/modules/notifications/mail";
import { backupRuns, scheduledBackupStatus } from "@/modules/admin/scheduled-backup";
import { markdownExportStatus } from "@/modules/admin/scheduled-markdown-export";
import { storageStatus } from "@/modules/platform/storage";
import { instanceAiSettings } from "@/modules/ai/settings";
import { instanceProviderConfig } from "@/modules/ai/resolve";
import { listModels } from "@/modules/ai/providers";
import { pendingRestore } from "@/modules/admin/instance-backup";
import { activeAlerts, alertsConfigured, opsEventSummary, requireOpsAdmin, storageByWorkspace, storedMaintenance, webhookFailures, workerStatuses, LOGIN_ALERT_THRESHOLD } from "@/modules/admin/admin-ops";
import {
  activeSeries,
  aiProviderPing,
  aiUsage,
  collectingSince,
  dataDir,
  diskUsage,
  errorsDay,
  liveNumbers,
  localDay,
  metricsSetting,
  METRICS_KEEP,
  requestSeries,
  routeStats,
  storageTrend,
  type RequestRange,
} from "@/modules/platform/metrics";
import { pushSummary } from "@/modules/notifications/push-status";
import { cpuByArea, serverNow, serverSeries } from "@/modules/platform/server-metrics";
import { nativeGrowthTop } from "@/modules/platform/native-memory";
import { aiDaily } from "@/modules/ai/ai-statistics";
import { recommendations } from "./recommendations-data";
import type { UpdateStatus } from "@/modules/admin/update-check";
import type { Identity } from "@/modules/shared/types";
import { systemOverview } from "@/modules/admin/cluster/system";
import { mediaServerHealth } from "@/modules/instance/media-status";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { flushOpsEvents } from "@/modules/platform/ops-events";

const MINUTE = 60_000,
  HOUR = 3_600_000,
  DAY = 86_400_000;

/* ---------- Health ---------- */

function uploadsWritable() {
  try {
    const uploads = resolve(dataDir(), "uploads");
    mkdirSync(uploads, { recursive: true });
    accessSync(uploads, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
async function databaseReachable() {
  try {
    // A connection check on no table: raw.
    await one("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

// The instance provider: switched on, which kind, and whether it answers
// (checked in the background, at most every five minutes).
async function aiHealth(now: number) {
  let enabled = false,
    provider: string | null = null;
  try {
    const s = await instanceAiSettings();
    enabled = s.enabled;
    provider = s.provider?.kind ?? null;
  } catch {}
  const config = enabled ? (await instanceProviderConfig()) : null;
  const ping =
    config?.ok === true
      ? aiProviderPing(() => listModels(config.config, AbortSignal.timeout(10_000)), now)
      : null;
  return { enabled, provider, configured: config?.ok === true, ping };
}

export async function monitoringHealth(now = Date.now(), update: UpdateStatus | null = null) {
  const metrics = await instanceMetrics();
  const mirror = await storageStatus();
  const backup = await scheduledBackupStatus();
  const mail = await mailStatus();
  const workers = await workerStatuses(now);
  const failing = workers.filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - DAY);
  return {
    database: { ok: await databaseReachable(), bytes: metrics.databaseBytes },
    uploads: { ok: uploadsWritable(), bytes: metrics.uploadBytes, files: metrics.files, disk: diskUsage() },
    s3: mirror.enabled ? { pending: mirror.pending, failing: !!mirror.failing } : null,
    backup: { enabled: backup.enabled, hourly: backup.hourly, target: backup.target, lastAt: backup.last?.at ?? null, error: backup.last?.error ?? null },
    mail: { configured: mail.configured, pending: mail.pending, failed: mail.failed, lastError: mail.lastError },
    ai: await aiHealth(now),
    // The push relay (modules/notifications/push-status.ts), as last checked.
    push: await pushSummary(now),
    // The media server of calls (#954, modules/instance/media-status.ts): added
    // field – flowplan-admin reads it when present.
    mediaServer: await mediaServerHealth((await instanceSettings()).callTranscription, now),
    workers: { active: workers.filter((w) => w.active).length, failing: failing.map((w) => w.key) },
    update: { version: buildInfo().version, latest: update?.latest ?? null, url: update?.url ?? null },
    restorePending: !!pendingRestore(),
    uptimeSeconds: metrics.uptimeSeconds,
  };
}

/* ---------- Live numbers ---------- */

const u = usersTable,
  oe = opsEventsTable,
  wd = webhookDeliveriesTable,
  pd = pushDeliveriesTable,
  mq = mailQueueTable;
// The hour an ops event fell in (no parameter: it is repeated in GROUP BY and ORDER BY).
const eventHour = sql<number>`(${oe.at}/3600000)*3600000`;
// Accounts that still exist, without demo guests and deleted accounts.
const realAccounts = () => and(isNull(u.demo_until), notLike(u.subject, "deleted:%"));
const midnight = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
// Different people who used Flowplan since `since`: the app's pings
// (modules/admin/user-activity.ts), else a request of one of their sessions.
export const activeSince = async (since: number) =>
  Number(
    (await orm
      .select({ n: count() })
      .from(u)
      .where(
        and(
          eq(u.disabled, 0),
          or(
            gte(u.last_active_at, since),
            exists(orm.select({ one: sql`1` }).from(sessionsTable).where(and(eq(sessionsTable.user_id, u.id), gte(sessionsTable.last_seen, since)))),
          ),
        ),
      ))[0]?.n || 0,
  );
const events = async (kind: string, since: number) => Number((await orm.select({ n: count() }).from(oe).where(and(eq(oe.kind, kind), gte(oe.at, since))))[0]?.n || 0);

// Whether AI is set up at all (switched on with a provider of the instance,
// or own providers allowed) – the start page shows its AI panel only then.
async function aiConfigured() {
  try {
    const s = await instanceAiSettings();
    return s.enabled && (!!s.provider || s.userProviders);
  } catch {
    return false;
  }
}

export async function monitoringLive(now = Date.now(), range: RequestRange = "24h") {
  const setting = await metricsSetting();
  const live = await liveNumbers(now);
  const ai = setting.enabled && (await aiConfigured());
  return {
    at: now,
    collecting: { enabled: setting.enabled, locked: setting.locked, since: await collectingSince() },
    kpis: {
      ...live,
      signinsToday: await events("login_success", midnight(now)),
      activeToday: await activeSince(midnight(now)),
      // Different people of the last 24 hours (the KPI row of the monitoring).
      active24h: await activeSince(now - DAY),
      failedSigninsToday: await events("login_failure", midnight(now)),
    },
    requests: await requestSeries(range, now),
    // The other charts of the strip's carousel: the server (always), AI
    // tokens (when AI is set up) and the slowest routes (with the statistics).
    server: await serverSeries("24h", now),
    ai: ai ? await aiDaily(now, 14) : null,
    // What the measurements suggest (modules/admin/recommendations.ts; cached 15 min):
    // notices of the strip's state block.
    recommendations: (await recommendations(now).catch(() => ({ items: [] })))?.items ?? [],
    slowRoutes: setting.enabled
      ? (await routeStats(now, 24, 30))
          .filter((r) => r.p95 !== null && r.requests >= 3)
          .sort((a, b) => (b.p95 ?? 0) - (a.p95 ?? 0))
          .slice(0, 5)
      : [],
  };
}

const RANGE_HOURS = { "1h": 1, "24h": 24, "7d": 168 } satisfies Record<RequestRange, number>;
// Administration → Überwachung → Server: CPU, memory and disk over the
// range, what uses the memory now, the CPU per area, the routes that take
// the most time and the work that grew native memory.
export async function monitoringServer(now = Date.now(), range: RequestRange = "24h") {
  const hours = RANGE_HOURS[range];
  return {
    series: await serverSeries(range, now),
    now: await serverNow(now),
    areas: await cpuByArea(now - hours * HOUR),
    routes: await routeStats(now, hours, 12),
    // The work that grew native memory most in the last day, of every
    // process of this host (#1054, modules/platform/native-memory.ts).
    nativeGrowth: await nativeGrowthTop(now),
  };
}
export type MonitoringServer = Awaited<ReturnType<typeof monitoringServer>>;

/* ---------- Storage (cached a minute) ---------- */

const mime = filesTable.mime;
const MEDIA: [string, SQL][] = [
  ["images", sql`${mime} like 'image/%'`],
  ["video", sql`${mime} like 'video/%'`],
  ["audio", sql`${mime} like 'audio/%'`],
  [
    "documents",
    sql`(${mime} = 'application/pdf' or ${mime} like 'text/%' or ${mime} like '%officedocument%' or ${mime} like '%msword%' or ${mime} like '%ms-excel%' or ${mime} like '%ms-powerpoint%' or ${mime} like '%opendocument%' or ${mime} like '%rtf%')`,
  ],
];
const cache: typeof globalThis & { flowplanMonitoringStorage?: { at: number; value: Awaited<ReturnType<typeof storageBlockUncached>> } } = globalThis;
async function storageBlockUncached(now: number) {
  const metrics = await instanceMetrics();
  const byType: { key: string; bytes: number; files?: number }[] = [{ key: "database", bytes: metrics.databaseBytes }];
  let counted = 0,
    countedFiles = 0;
  for (const [key, where] of MEDIA) {
    const [row] = await orm
      .select({ bytes: sql<number>`coalesce(sum(${filesTable.size}), 0)`, n: count() })
      .from(sql`${sql.raw(STORED_CONTENTS)} files`)
      .where(where);
    const bytes = Number(row?.bytes || 0);
    counted += bytes;
    countedFiles += Number(row?.n || 0);
    byType.push({ key, bytes, files: Number(row?.n || 0) });
  }
  byType.push({ key: "other", bytes: Math.max(0, metrics.uploadBytes - counted), files: Math.max(0, metrics.files + (await fileVersionUsage()).files - countedFiles) });
  const trend = await storageTrend(now, 30);
  const total = metrics.databaseBytes + metrics.uploadBytes;
  // The value of a week ago (or the oldest within the week).
  const weekAgo = trend.slice(-8, -1).find((d) => d.bytes !== null)?.bytes ?? null;
  return {
    total,
    byType: byType.filter((b) => b.bytes > 0),
    workspaces: (await storageByWorkspace()).slice(0, 6),
    trend: trend.map((d, i) => (i === trend.length - 1 ? { ...d, bytes: total } : d)),
    weekDelta: weekAgo === null ? null : total - weekAgo,
    disk: diskUsage(),
  };
}
export async function monitoringStorage(now = Date.now()) {
  const c = cache.flowplanMonitoringStorage;
  if (c && now - c.at < MINUTE && now >= c.at) return c.value;
  const value = await storageBlockUncached(now);
  cache.flowplanMonitoringStorage = { at: now, value };
  return value;
}

/* ---------- Deliveries and queues ---------- */

function lastDays(now: number, days: number) {
  const noon = new Date(now);
  noon.setHours(12, 0, 0, 0);
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(noon);
    d.setDate(d.getDate() - i);
    keys.push(localDay(d.getTime()));
  }
  return keys;
}
// Successful deliveries per day (7 days) and what failed in that time.
export async function deliveries(now = Date.now(), days = 7) {
  const keys = lastDays(now, days);
  const since = midnight(now) - (days - 1) * DAY;
  const out = new Map(keys.map((day) => [day, { day, webhooks: 0, push: 0, mail: 0 }]));
  const add = (kind: "webhooks" | "push" | "mail", times: { at: number | null }[]) => {
    for (const t of times) {
      const d = out.get(localDay(Number(t.at)));
      if (d) d[kind]++;
    }
  };
  add("webhooks", await orm.select({ at: wd.delivered_at }).from(wd).where(gte(wd.delivered_at, since)));
  add("push", await orm.select({ at: pd.delivered_at }).from(pd).where(gte(pd.delivered_at, since)));
  add("mail", await orm.select({ at: mq.sent_at }).from(mq).where(gte(mq.sent_at, since)));
  const n = async (table: PgTable, where: SQL | undefined) => Number((await orm.select({ n: count() }).from(table).where(where))[0]?.n || 0);
  const failed =
    (await n(wd, and(isNull(wd.delivered_at), gte(wd.attempts, 6), gte(wd.created_at, since)))) +
    (await n(pd, and(isNull(pd.delivered_at), gte(pd.attempts, 5)))) +
    (await n(mq, and(isNull(mq.sent_at), gte(mq.attempts, MAIL_ATTEMPTS), isNull(mq.acked_at))));
  return { days: [...out.values()], failed };
}

// COUNT(*) of a table's rows that match; 0 when the table cannot be read.
const countOf = async (table: PgTable, where?: SQL) => {
  try {
    return Number((await orm.select({ n: count() }).from(table).where(where))[0]?.n || 0);
  } catch {
    return 0;
  }
};
// What waits to be done right now.
export async function queues() {
  const mirror = await storageStatus();
  const webhooks = await webhookFailures();
  const mail = await mailStatus();
  return {
    search: await countOf(searchDirtyTable),
    mail: mail.configured ? mail.pending : null,
    push: await countOf(pd, and(isNull(pd.delivered_at), lt(pd.attempts, 5))),
    aiFields: await countOf(aiCellJobsTable),
    aiIndex: await countOf(aiEmbedDirtyTable),
    s3: mirror.enabled ? mirror.pending : null,
    webhooksRetrying: webhooks.retrying,
    webhooksGivenUp: webhooks.givenUp,
  };
}

/* ---------- Events ---------- */

export type MonitoringEvent = {
  kind:
    | "worker_error"
    | "backup_ok"
    | "backup_failed"
    | "export_ok"
    | "export_failed"
    | "alert_sent"
    | "login_spike"
    | "rate_limit_spike"
    | "update"
    | "mail_failed"
    | "webhook_failed"
    | "maintenance"
    | "restore_pending"
    | "started"
    | "restart"
    | "admin";
  level: "error" | "warn" | "info" | "ok";
  at: number;
  // A key or name the text names (worker, alert event, host, version, action).
  subject?: string;
  detail?: string;
  count?: number;
};

// Problems and noteworthy things of the last two weeks, newest first.
export async function monitoringEvents(now = Date.now(), update: UpdateStatus | null = null, limit = 40): Promise<MonitoringEvent[]> {
  const since = now - 14 * DAY;
  const out: MonitoringEvent[] = [];
  for (const w of await workerStatuses(now))
    if (w.active && w.error && w.errorAt && w.errorAt >= since) out.push({ kind: "worker_error", level: "error", at: w.errorAt, subject: w.key, detail: w.error });
  const backup = await scheduledBackupStatus();
  if (backup.last && backup.last.at >= since)
    out.push(
      backup.last.error
        ? { kind: "backup_failed", level: "error", at: backup.last.at, detail: backup.last.error }
        : { kind: "backup_ok", level: "ok", at: backup.last.at, subject: backup.last.name, count: backup.last.bytes },
    );
  for (const r of (await markdownExportStatus()).runs.filter((r) => r.at >= since).slice(-5))
    out.push(r.error ? { kind: "export_failed", level: "error", at: r.at, detail: r.error } : { kind: "export_ok", level: "ok", at: r.at });
  const oa = opsAlertsTable;
  for (const a of await orm.select({ event: oa.event, sent_at: oa.sent_at, status: oa.status, error: oa.error }).from(oa).where(gte(oa.sent_at, since)).orderBy(desc(oa.sent_at)).limit(10))
    out.push({ kind: "alert_sent", level: "warn", at: a.sent_at, subject: a.event, detail: a.error || (a.status ? `HTTP ${a.status}` : undefined) });
  // Hours with many failed sign-ins or refusals (a fifth of the alert threshold).
  const spike = Math.max(5, Math.round(LOGIN_ALERT_THRESHOLD / 5));
  for (const [kind, event] of [
    ["login_failure", "login_spike"],
    ["rate_limited", "rate_limit_spike"],
  ] as const)
    for (const h of await orm
      .select({ hour: eventHour, n: count() })
      .from(oe)
      .where(and(eq(oe.kind, kind), gte(oe.at, since)))
      .groupBy(eventHour)
      .having(sql`count(*) >= ${spike}`)
      .orderBy(desc(eventHour))
      .limit(5))
      out.push({ kind: event, level: "warn", at: Number(h.hour) + HOUR - 1, count: Number(h.n) });
  if (update) out.push({ kind: "update", level: "info", at: now, subject: update.latest });
  // Given up and not acknowledged (#1208, modules/notifications/mail-failures.ts).
  const [mail] = await orm
    .select({ n: count(), at: sql<number | null>`max(coalesce(${mq.failed_at}, ${mq.next_at}))` })
    .from(mq)
    .where(and(isNull(mq.sent_at), gte(mq.attempts, MAIL_ATTEMPTS), isNull(mq.acked_at)));
  if (mail?.n) out.push({ kind: "mail_failed", level: "warn", at: Number(mail.at || now), count: Number(mail.n) });
  for (const w of (await webhookFailures()).recent.filter((w) => w.attempts >= 6))
    out.push({ kind: "webhook_failed", level: "warn", at: w.at, subject: w.host, detail: w.error, count: w.attempts });
  const maintenance = await storedMaintenance();
  if (maintenance && maintenance.end > now) out.push({ kind: "maintenance", level: "info", at: maintenance.start, count: maintenance.end, detail: maintenance.message });
  if (pendingRestore()) out.push({ kind: "restore_pending", level: "warn", at: now });
  out.push({ kind: "started", level: "info", at: now - Math.round(process.uptime() * 1000), subject: buildInfo().version });
  // Unexpected restarts (modules/admin/restarts/history.ts): the reason as subject.
  const re = restartEventsTable;
  for (const r of await orm.select({ at: re.at, reason: re.reason, instance: re.instance, error: re.error }).from(re).where(and(ne(re.reason, "clean"), gte(re.at, since))).orderBy(desc(re.at)).limit(5))
    out.push({ kind: "restart", level: r.reason === "crash" ? "error" : "warn", at: Number(r.at), subject: r.reason, detail: r.error ? r.error.split("\n")[0].slice(0, 200) : r.instance || undefined });
  const au = auditTable;
  for (const a of await orm
    .select({ action: au.action, created_at: au.created_at, name: u.name })
    .from(au)
    .leftJoin(u, eq(u.id, au.actor_id))
    .where(and(like(au.action, "admin.%"), gte(au.created_at, new Date(since).toISOString().replace("T", " ").slice(0, 19))))
    .orderBy(desc(au.created_at))
    .limit(10)) {
    if (a.created_at === null || a.action === null) continue;
    out.push({ kind: "admin", level: "info", at: Date.parse(a.created_at.replace(" ", "T") + "Z"), subject: a.action, detail: a.name || undefined });
  }
  return out.filter((e) => Number.isFinite(e.at)).sort((a, b) => b.at - a.at).slice(0, limit);
}

/* ---------- The settings' start page (cached a minute) ---------- */

// SQLite's CURRENT_TIMESTAMP (UTC, "YYYY-MM-DD HH:MM:SS") and back.
const sqliteTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const fromSqlite = (value: string | Date | null) => {
  if (value instanceof Date) return value.getTime();
  const text = String(value ?? "");
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text.replace(" ", "T") : `${text.replace(" ", "T")}Z`);
};

// Accounts: how many there are and the new ones per day (30 days) – the
// accounts that still exist, without demo guests and deleted accounts.
export async function accountsGlance(now = Date.now(), days = 30) {
  const keys = lastDays(now, days);
  const since = midnight(now) - (days - 1) * DAY;
  const perDay = new Map(keys.map((day) => [day, 0]));
  for (const r of await orm.select({ created_at: u.created_at }).from(u).where(and(realAccounts(), gte(u.created_at, sqliteTime(since))))) {
    const at = fromSqlite(r.created_at);
    if (!Number.isFinite(at)) continue;
    const day = localDay(at);
    if (perDay.has(day)) perDay.set(day, perDay.get(day)! + 1);
  }
  return {
    total: await countOf(u, realAccounts()),
    disabled: await countOf(u, and(realAccounts(), eq(u.disabled, 1))),
    sessions: await countOf(sessionsTable, gt(sessionsTable.expires, now)),
    perDay: [...perDay].map(([day, created]) => ({ day, created })),
  };
}

// Sign-ins per hour, the last 24 hours (modules/platform/ops-events.ts): failed ones
// always, successful ones only with the statistics on (null otherwise).
export async function signinsGlance(now = Date.now(), withSuccess = true) {
  await flushOpsEvents();
  const end = Math.floor(now / HOUR) * HOUR;
  const start = end - 23 * HOUR;
  const hours = new Map<number, { at: number; ok: number; failed: number }>();
  for (let at = start; at <= end; at += HOUR) hours.set(at, { at, ok: 0, failed: 0 });
  for (const r of await orm
    .select({ hour: eventHour, kind: oe.kind, n: count() })
    .from(oe)
    .where(and(gte(oe.at, start), inArray(oe.kind, ["login_success", "login_failure"])))
    .groupBy(eventHour, oe.kind)) {
    const h = hours.get(Number(r.hour));
    if (!h) continue;
    if (r.kind === "login_success") h.ok += Number(r.n);
    else h.failed += Number(r.n);
  }
  const points = [...hours.values()];
  return {
    points: points.map((p) => ({ at: p.at, ok: withSuccess ? p.ok : null, failed: p.failed })),
    ok: withSuccess ? points.reduce((a, p) => a + p.ok, 0) : null,
    failed: points.reduce((a, p) => a + p.failed, 0),
  };
}

// The scheduled backup: switched on, how often, where, and its last runs
// (outcome and size; modules/admin/scheduled-backup.ts keeps 30).
export async function backupsGlance() {
  const status = await scheduledBackupStatus();
  const runs = (await backupRuns()).slice(-14);
  return { enabled: status.enabled, hourly: status.hourly, target: status.target, runs: runs.map((r) => ({ at: r.at, bytes: r.bytes, failed: !!r.error })) };
}

async function glanceUncached(now: number, statistics: boolean) {
  const storage = await monitoringStorage(now);
  const workers = await workerStatuses(now);
  return {
    accounts: await accountsGlance(now),
    signins: await signinsGlance(now, statistics),
    // Database and files now, the total per day (30 days, from the
    // statistics' daily snapshot) and the largest workspaces.
    storage: {
      total: storage.total,
      databaseBytes: storage.byType.find((b) => b.key === "database")?.bytes ?? 0,
      uploadBytes: storage.byType.filter((b) => b.key !== "database").reduce((a, b) => a + b.bytes, 0),
      trend: storage.trend,
      weekDelta: storage.weekDelta,
      workspaces: storage.workspaces.slice(0, 3).map((w) => ({ name: w.name, bytes: w.bytes })),
      // The data folder's disk now (the start page's disk panel).
      disk: storage.disk,
    },
    backups: await backupsGlance(),
    // Deliveries per day (7 days), what waits and the background services.
    background: {
      deliveries: await deliveries(now, 7),
      queues: await queues(),
      workers: { active: workers.filter((w) => w.active).length, failing: workers.filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - DAY).map((w) => w.key) },
    },
  };
}
const glanceCache: typeof globalThis & { flowplanMonitoringGlance?: { at: number; statistics: boolean; value: Awaited<ReturnType<typeof glanceUncached>> } } = globalThis;
export async function monitoringGlance(now = Date.now(), statistics = true) {
  const c = glanceCache.flowplanMonitoringGlance;
  if (c && c.statistics === statistics && now - c.at < MINUTE && now >= c.at) return c.value;
  const value = await glanceUncached(now, statistics);
  glanceCache.flowplanMonitoringGlance = { at: now, statistics, value };
  return value;
}
export function forgetMonitoringGlance() {
  delete glanceCache.flowplanMonitoringGlance;
}

// The start page's live panels (?view=live): the live answer and the
// slower facts of the instance (cached a minute).
export async function monitoringStart(now = Date.now(), range: RequestRange = "24h") {
  const live = await monitoringLive(now, range);
  return { ...live, glance: await monitoringGlance(now, live.collecting.enabled) };
}
export type MonitoringStart = Awaited<ReturnType<typeof monitoringStart>>;

/* ---------- The whole dashboard ---------- */

export async function monitoringOverview(now = Date.now(), range: RequestRange = "24h", update: UpdateStatus | null = null) {
  const refusals = await opsEventSummary(now, 14);
  const live = await monitoringLive(now, range);
  return {
    ...live,
    keep: { minuteHours: METRICS_KEEP.minutesMs / HOUR, hourDays: METRICS_KEEP.hoursMs / DAY, days: METRICS_KEEP.days },
    health: await monitoringHealth(now, update),
    alerts: (await activeAlerts(now)).map((a) => a.event),
    active: await activeSeries(now, 168),
    signins: refusals.days.map((d) => ({ day: d.day, ok: d.login_success, failed: d.login_failure })),
    refused: {
      days: refusals.days.map((d) => ({ day: d.day, login_failure: d.login_failure, rate_limited: d.rate_limited, anonymous_refused: d.anonymous_refused })),
      totals: refusals.totals,
      anonymousBytesToday: refusals.anonymousBytesToday,
    },
    // 5xx of the last 24 hours and the 24 before (the error KPI).
    errorsDay: await errorsDay(now),
    storage: await monitoringStorage(now),
    deliveries: await deliveries(now, 7),
    ai: await aiUsage(now, 14),
    queues: await queues(),
    events: await monitoringEvents(now, update),
    // Single container or cluster, database, Redis, object storage,
    // instances and leader (modules/admin/cluster/system.ts).
    system: await systemOverview(now),
    server: await monitoringServer(now, range),
    advice: await recommendations(now),
  };
}
export type MonitoringOverview = Awaited<ReturnType<typeof monitoringOverview>>;
export type MonitoringLive = Awaited<ReturnType<typeof monitoringLive>>;

/* ---------- One tab of the dashboard (?view=overview|usage|security|operations) ---------- */

// The monitoring page has tabs; each asks only for what it shows, with the
// field names of the whole answer above (flowplan-admin keeps reading that
// one, without `view`). Chat & calls has its own view (`comms`).
export const MONITORING_VIEWS = ["overview", "usage", "security", "operations"] as const;
export type MonitoringView = (typeof MONITORING_VIEWS)[number];

// The figures of the live numbers the tabs use (modules/platform/metrics.ts liveNumbers
// plus today's sign-ins and active people) – without the start page's
// charts, recommendations and slowest routes of monitoringLive.
async function monitoringKpis(now: number) {
  const setting = await metricsSetting();
  const live = await liveNumbers(now);
  return {
    at: now,
    collecting: { enabled: setting.enabled, locked: setting.locked, since: await collectingSince() },
    kpis: {
      ...live,
      signinsToday: await events("login_success", midnight(now)),
      activeToday: await activeSince(midnight(now)),
      active24h: await activeSince(now - DAY),
      failedSigninsToday: await events("login_failure", midnight(now)),
    },
  };
}
const collectingOnly = async (now: number) => {
  const setting = await metricsSetting();
  return { at: now, collecting: { enabled: setting.enabled, locked: setting.locked, since: await collectingSince() } };
};

// Übersicht: health, key figures (with the small trends they draw), the
// recommendations, the latest events and what the warnings above need.
export async function monitoringOverviewTab(now = Date.now(), update: UpdateStatus | null = null) {
  return {
    ...(await monitoringKpis(now)),
    health: await monitoringHealth(now, update),
    // The last 24 hours only: the key figure's trend.
    active: await activeSeries(now, 24),
    errorsDay: await errorsDay(now),
    storage: await monitoringStorage(now),
    deliveries: await deliveries(now, 7),
    ai: await aiUsage(now, 14),
    advice: await recommendations(now),
    events: await monitoringEvents(now, update, 6),
    // The second-instance and Litestream warnings (modules/admin/cluster/system.ts).
    system: await systemOverview(now),
    alertsConfigured: await alertsConfigured(),
    // Warnings that hold now (#1558).
    warnings: await activeWarnings(),
  };
}
// Nutzung: requests and errors over the range, people, sign-ins, AI, storage.
export async function monitoringUsageTab(now = Date.now(), range: RequestRange = "24h") {
  const refusals = await opsEventSummary(now, 14);
  let aiEnabled = false;
  try {
    aiEnabled = (await instanceAiSettings()).enabled;
  } catch {}
  return {
    ...(await monitoringKpis(now)),
    requests: await requestSeries(range, now),
    active: await activeSeries(now, 168),
    signins: refusals.days.map((d) => ({ day: d.day, ok: d.login_success, failed: d.login_failure })),
    ai: await aiUsage(now, 14),
    aiEnabled,
    storage: await monitoringStorage(now),
  };
}
// Fehler & Sicherheit: the error count (the details load themselves),
// refused requests and the events of 14 days.
export async function monitoringSecurityTab(now = Date.now(), update: UpdateStatus | null = null) {
  const refusals = await opsEventSummary(now, 14);
  return {
    ...(await collectingOnly(now)),
    errorsDay: await errorsDay(now),
    refused: {
      days: refusals.days.map((d) => ({ day: d.day, login_failure: d.login_failure, rate_limited: d.rate_limited, anonymous_refused: d.anonymous_refused })),
      totals: refusals.totals,
      anonymousBytesToday: refusals.anonymousBytesToday,
    },
    events: await monitoringEvents(now, update),
  };
}
// Betrieb: the server over the range, the system, queues, deliveries and
// what the statistics switch says (workers and alerts: /api/admin/operations).
export async function monitoringOperationsTab(now = Date.now(), range: RequestRange = "24h") {
  return {
    ...(await collectingOnly(now)),
    keep: { minuteHours: METRICS_KEEP.minutesMs / HOUR, hourDays: METRICS_KEEP.hoursMs / DAY, days: METRICS_KEEP.days },
    server: await monitoringServer(now, range),
    system: await systemOverview(now),
    queues: await queues(),
    deliveries: await deliveries(now, 7),
    // The proactive warnings: thresholds and what holds now (#1558).
    warnings: await warningsForAdmin(),
  };
}
export type MonitoringOverviewTab = Awaited<ReturnType<typeof monitoringOverviewTab>>;
export type MonitoringUsageTab = Awaited<ReturnType<typeof monitoringUsageTab>>;
export type MonitoringSecurityTab = Awaited<ReturnType<typeof monitoringSecurityTab>>;
export type MonitoringOperationsTab = Awaited<ReturnType<typeof monitoringOperationsTab>>;

export async function monitoringViewFor(user: Identity, view: MonitoringView, now = Date.now(), range: RequestRange = "24h", update: UpdateStatus | null = null) {
  requireOpsAdmin(user);
  switch (view) {
    case "overview":
      return await monitoringOverviewTab(now, update);
    case "usage":
      return await monitoringUsageTab(now, range);
    case "security":
      return await monitoringSecurityTab(now, update);
    case "operations":
      return await monitoringOperationsTab(now, range);
  }
}

export async function monitoringFor(user: Identity, now = Date.now(), range: RequestRange = "24h", update: UpdateStatus | null = null) {
  requireOpsAdmin(user);
  return await monitoringOverview(now, range, update);
}
