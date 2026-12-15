// The administrators' widgets of the apps (flowplan-app): the state of the
// instance, live numbers and storage, read in the background with the
// app's device token (GET /api/mobile/admin-summary, modules/mobile/mobile-devices.ts).
// The administration itself (modules/admin/admin-summary.ts, modules/admin-console/admin-monitoring.ts)
// refuses every token; this is a small, read-only extract of it:
//
// - only for a device whose person is an instance administrator right now –
//   checked on every call against the session the device is bound to, so
//   leaving the admin group, signing out or removing the device ends it;
// - numbers, states and codes only (the app words them): no names, e-mail
//   addresses or workspace names;
// - with the statistics switched off (FLOWPLAN_METRICS=off or in the
//   administration) the live numbers and the chart are left out.
//
// Fast (#1055): only what the widgets show, independent parts at once, the
// workspaces' storage (a pass over every file) kept for a minute per
// process and refreshed in the background, and the update check answered
// from its stored result – the request never waits on GitHub.

import { adminGroup } from "@/modules/auth/auth";
import { and, count, eq, gte, isNotNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { opsEventsTable } from "@/modules/platform/db-schema/ops-events";
import { customDomainsTable } from "@/modules/platform/db-schema/custom-domains";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { databaseBytes } from "@/modules/platform/db";
import { hourly } from "@/modules/admin/admin-summary";
import { activeAlerts, storedMaintenance, workerStatuses } from "@/modules/admin/admin-ops";
import { buildInfo } from "@/modules/platform/build-info";
import { encryptionKeyStatus } from "@/modules/platform/encryption";
import { pendingRestore } from "@/modules/admin/instance-backup";
import { uploadBytes, workspaceUsage } from "@/modules/admin/instance-ops";
import { ldapStatus } from "@/modules/auth/ldap-auth";
import { mailStatus } from "@/modules/notifications/mail";
import { diskUsage, liveNumbers, metricsSetting, requestSeries } from "@/modules/platform/metrics";
import { scheduledBackupStatus } from "@/modules/admin/scheduled-backup";
import { markdownExportStatus } from "@/modules/admin/scheduled-markdown-export";
import { storageStatus } from "@/modules/platform/storage";
import { knownUpdate, updateStatus, type UpdateStatus } from "@/modules/admin/update-check";
import type { Identity } from "@/modules/shared/types";

// The person behind a device token administers the instance (the same rule
// as for the browser: the admin group of the session, never a demo).
export function isInstanceAdmin(user: Identity) {
  return !user.demo && user.groups.includes(adminGroup());
}

// Problems (something is broken) and notices (something wants attention),
// most important first, as codes.
export const ADMIN_PROBLEMS = ["workers", "alerts", "backup", "s3", "key", "mail", "export", "ldap"] as const;
export const ADMIN_NOTICES = ["restore", "quota", "backupOff", "mailOff", "domains", "maintenance"] as const;
export type AdminProblem = (typeof ADMIN_PROBLEMS)[number];
export type AdminNotice = (typeof ADMIN_NOTICES)[number];

const DAY = 86_400_000;
// As modules/admin/admin-summary.ts: from this share of its quota a workspace counts
// as nearly full.
const NEARLY_FULL = 0.9;
// How long the storage figures are reused before a refresh starts.
export const STORAGE_MAX_AGE_MS = 60_000;

const midnight = (now: number) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
async function failingDomains() {
  const [row] = await orm.select({ n: count() }).from(customDomainsTable).where(isNotNull(customDomainsTable.last_error));
  return row?.n ?? 0;
}

// The storage figures of the widgets, measured together: the sizes, the
// workspaces' usage against their quotas (also for the storage alert) and
// the fullest one's share.
async function measureStorage(now: number) {
  const [usage, demos, database, uploads] = await Promise.all([
    workspaceUsage(),
    orm.select({ id: workspacesTable.id }).from(workspacesTable)
      .innerJoin(usersTable, eq(usersTable.id, workspacesTable.created_by))
      .where(isNotNull(usersTable.demo_until)),
    databaseBytes(),
    uploadBytes(),
  ]);
  const demo = new Set(demos.map((w) => w.id));
  const limit = (w: (typeof usage)[number]) => w.effectiveQuotaMb * 1024 * 1024;
  // Demo workspaces don't count, nor one that uses nothing of its quota
  // (as the tile of modules/admin/admin-summary.ts).
  const fullest = usage
    .filter((w) => w.effectiveQuotaMb > 0 && !demo.has(w.id))
    .map((w) => w.bytes / limit(w))
    .filter((share) => share >= 0.0005)
    .sort((a, b) => b - a)[0];
  return {
    at: now,
    bytes: database + uploads,
    // Apart for the cockpit widget (storageSizes).
    database,
    uploads,
    workspaces: usage.length,
    nearlyFull: usage.filter((w) => w.effectiveQuotaMb > 0 && w.bytes >= limit(w) * NEARLY_FULL).length,
    fullest: fullest === undefined ? null : Math.round(fullest * 1000) / 1000,
    // For activeAlerts (names only go into the alert's detail, not here).
    usage: usage.map((w) => ({ id: w.id, name: "", bytes: w.bytes, quotaMb: w.effectiveQuotaMb })),
  };
}
type StorageFacts = Awaited<ReturnType<typeof measureStorage>>;
type StorageCache = { value: StorageFacts | null; pending: Promise<StorageFacts> | null };
const cache: typeof globalThis & { flowplanMobileAdminStorage?: StorageCache } = globalThis;
const storageCache = () => (cache.flowplanMobileAdminStorage ??= { value: null, pending: null });

// Younger than a minute: as it is. Older: the last figures now and a new
// measurement in the background (after this answer has gone). None yet
// (the first call of a process): measured now.
async function storageFacts(now: number): Promise<StorageFacts> {
  const c = storageCache();
  if (c.value && now - c.value.at < STORAGE_MAX_AGE_MS && now >= c.value.at) return c.value;
  if (!c.pending) {
    const stale = !!c.value;
    c.pending = (async () => {
      if (stale) await new Promise((resolve) => setTimeout(resolve, 0));
      return (c.value = await measureStorage(now));
    })().finally(() => {
      c.pending = null;
    });
  }
  if (c.value) {
    c.pending.catch(() => c.value);
    return c.value;
  }
  return await c.pending;
}
// The database's and the files' sizes apart (the cockpit widget,
// modules/mobile/mobile-widget-cockpit.ts), from the same figures kept a minute.
export async function storageSizes(now = Date.now()) {
  const facts = await storageFacts(now);
  return { database: facts.database, uploads: facts.uploads };
}
// For tests: the running refresh, and forgetting the figures.
export const storageRefresh = () => storageCache().pending;
export function resetMobileAdminCache() {
  cache.flowplanMobileAdminStorage = { value: null, pending: null };
}

// The newer release as the last check found it; when that answer is older
// than a day, the check runs in the background (with its own timeout) and
// the next call shows its result.
export async function widgetUpdate(fetcher: typeof fetch = fetch): Promise<UpdateStatus | null> {
  const unavailable = () => null;
  updateStatus(fetcher).catch(unavailable);
  return await knownUpdate().catch(unavailable);
}

// Successful sign-ins since `at`.
async function signinsSince(at: number) {
  const e = opsEventsTable;
  const [row] = await orm
    .select({ n: sql<number>`count(*)` })
    .from(e)
    .where(and(eq(e.kind, "login_success"), gte(e.at, at)));
  return Number(row?.n || 0);
}

export async function mobileAdminSummary(now = Date.now(), update: UpdateStatus | null = null) {
  const [storage, workers, backup, mirror, mail, exports, ldap, domainsFailing, maintenance, metrics] = await Promise.all([
    storageFacts(now),
    workerStatuses(now),
    scheduledBackupStatus(),
    storageStatus(),
    mailStatus(),
    markdownExportStatus(),
    ldapStatus(),
    failingDomains(),
    storedMaintenance(),
    metricsSetting(),
  ]);
  const [alerts, live] = await Promise.all([
    activeAlerts(now, storage.usage),
    metrics.enabled
      ? Promise.all([liveNumbers(now), requestSeries("24h", now), signinsSince(midnight(now))])
      : null,
  ]);
  const failingWorkers = workers.filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - DAY).length;
  const lastExport = exports.runs.reduce<(typeof exports.runs)[number] | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  const problems: AdminProblem[] = [];
  const notices: AdminNotice[] = [];
  if (failingWorkers) problems.push("workers");
  if (alerts.length) problems.push("alerts");
  if (backup.last?.error) problems.push("backup");
  if (mirror.enabled && mirror.failing) problems.push("s3");
  if (encryptionKeyStatus().problem) problems.push("key");
  if (mail.configured && mail.failed) problems.push("mail");
  // A failed run only counts while the export is on (#73).
  if (exports.pages.length > 0 && lastExport?.error) problems.push("export");
  if (ldap.lastSync && !ldap.lastSync.ok) problems.push("ldap");
  if (pendingRestore()) notices.push("restore");
  if (storage.nearlyFull) notices.push("quota");
  if (!backup.enabled) notices.push("backupOff");
  if (!mail.configured) notices.push("mailOff");
  if (domainsFailing) notices.push("domains");
  if (maintenance && maintenance.end > now) notices.push("maintenance");
  const disk = diskUsage();
  return {
    at: now,
    health: {
      state: problems.length ? ("problem" as const) : notices.length ? ("notice" as const) : ("ok" as const),
      problems,
      notices,
      // For the badges: how many workers fail, how many workspaces are nearly full.
      failingWorkers,
      nearlyFull: storage.nearlyFull,
    },
    version: buildInfo().version,
    update: update ? update.latest : null,
    uptimeSeconds: Math.round(process.uptime()),
    backup: { enabled: backup.enabled, lastAt: backup.last?.at ?? null, failed: !!backup.last?.error },
    // null: statistics switched off.
    live: live
      ? {
          activeNow: live[0].activeNow,
          requestsPerMinute: live[0].requestsPerMinute,
          errorRate: Math.round(live[0].errorRate * 10_000) / 10_000,
          errorsHour: live[0].errorsHour,
          signinsToday: live[2],
          // Requests per hour, the last 24 hours, oldest first (null: not collected).
          requests24h: hourly(live[1].points.map((p) => p.requests)),
        }
      : null,
    storage: {
      bytes: storage.bytes,
      disk: disk ? { total: disk.total, free: disk.free } : null,
      // The fullest workspace with a quota: its share only, not its name.
      fullestQuota: storage.fullest,
      nearlyFull: storage.nearlyFull,
      workspaces: storage.workspaces,
      // When these figures were measured (kept up to a minute, a little
      // longer between rare calls).
      measuredAt: storage.at,
    },
  };
}
