// The facts behind the tiles of the administration's landing page
// (modules/settings/ui/admin/tiles.ts formats them): one small object per
// section, only from data the server already keeps. Numbers and states, no
// texts – the browser words them in its language. Administrators only, never
// with an API token (app/api/admin/summary/handler.ts).
import { and, count, eq, gt, gte, isNotNull, isNull, ne, notLike, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { orm } from "@/modules/platform/orm";
import { auditTable } from "@/modules/platform/db-schema/audit";
import { contentReportsTable } from "@/modules/platform/db-schema/content-reports";
import { customDomainsTable } from "@/modules/platform/db-schema/custom-domains";
import { pluginsTable } from "@/modules/platform/db-schema/plugins";
import { scimTokensTable } from "@/modules/platform/db-schema/scim-tokens";
import { securityBlocksTable } from "@/modules/platform/db-schema/security-blocks";
import { securityEventsTable } from "@/modules/platform/db-schema/security-events";
import { securityIncidentsTable } from "@/modules/platform/db-schema/security-incidents";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { ssoMappingsTable } from "@/modules/platform/db-schema/sso-mappings";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { buildInfo } from "@/modules/platform/build-info";
import { instanceMetrics, workspaceUsage } from "./instance-ops";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { mailStatus } from "@/modules/notifications/mail";
import { scheduledBackupStatus } from "./scheduled-backup";
import { markdownExportStatus } from "./scheduled-markdown-export";
import { encryptionKeyStatus } from "@/modules/platform/encryption";
import { storageStatus } from "@/modules/platform/storage";
import { ldapStatus } from "@/modules/auth/ldap-auth";
import { localLoginEnabled } from "@/modules/auth/local-auth";
import { instanceAiSettings } from "@/modules/instance/ai-instance-settings";
import { activeAlerts, opsEventSummary, requireOpsAdmin, storedMaintenance, workerStatuses } from "./admin-ops";
import { pendingRestore } from "./instance-backup";
import { activeSeries, aiUsage, liveNumbers, requestSeries, storageTrend } from "@/modules/platform/metrics";
import { pushSummary } from "@/modules/notifications/push-status";
import { updateHintFor, type UpdateStatus } from "./update-check";
import { installMethod } from "./diagnostics";
import { httpsInstance, plainHttpInstance } from "@/modules/platform/instance-https";
import type { Identity } from "@/modules/shared/types";

const DAY = 86_400_000;
// From this share of its quota a workspace counts as nearly full (as the
// storage alert in modules/admin/admin-ops.ts).
const NEARLY_FULL = 0.9;
// COUNT(*) of a table's rows that match.
const countOf = async (table: PgTable, where?: SQL) => Number((await orm.select({ n: count() }).from(table).where(where))[0]?.n || 0);
const u = usersTable,
  si = securityIncidentsTable,
  cr = contentReportsTable,
  cd = customDomainsTable;
// Accounts that still exist, without demo guests and deleted accounts.
const realAccounts = () => and(isNull(u.demo_until), notLike(u.subject, "deleted:%"));
// audit.created_at is SQLite's CURRENT_TIMESTAMP: UTC, "YYYY-MM-DD HH:MM:SS".
const sqliteTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

type AiSummary = { enabled: boolean; provider: string | null; access: "everyone" | "selected" };
export async function adminSummary(now = Date.now(), update: UpdateStatus | null = null, userId?: string) {
  const settings = await instanceSettings();
  const metrics = await instanceMetrics();
  const usage = await workspaceUsage();
  const nearlyFull = usage.filter((w) => w.effectiveQuotaMb > 0 && w.bytes >= w.effectiveQuotaMb * 1024 * 1024 * NEARLY_FULL).length;
  const backup = await scheduledBackupStatus();
  const mirror = await storageStatus();
  const mail = await mailStatus();
  const exports = await markdownExportStatus();
  const lastExport = exports.runs.reduce<(typeof exports.runs)[number] | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  const key = encryptionKeyStatus();
  const ldap = await ldapStatus();
  let ai: AiSummary = { enabled: false, provider: null, access: "everyone" };
  try {
    const s = await instanceAiSettings();
    ai = { enabled: s.enabled, provider: s.provider?.kind ?? null, access: s.access };
  } catch {}
  const events = await opsEventSummary(now);
  const workers = (await workerStatuses(now)).filter((w) => w.active && w.error && (w.errorAt ?? 0) >= now - DAY);
  // The fullest workspace with a quota (the tile's meter). Demo workspaces
  // (made by a demo guest, named in the visitor's language and deleted
  // within the hour) don't count, and a workspace that uses nothing of its
  // quota is no "fullest": the tile then shows no name.
  const names = new Map(
    (await orm
      .select({ id: workspacesTable.id, name: workspacesTable.name, demo: sql<number>`case when ${u.demo_until} is not null then 1 else 0 end` })
      .from(workspacesTable)
      .leftJoin(u, eq(u.id, workspacesTable.created_by))).map((w) => [w.id, { name: w.name, demo: !!Number(w.demo) }]),
  );
  const fullest = usage
    .filter((w) => w.effectiveQuotaMb > 0 && !names.get(w.id)?.demo)
    .map((w) => ({ name: names.get(w.id)?.name || "", share: w.bytes / (w.effectiveQuotaMb * 1024 * 1024) }))
    .filter((w) => w.share >= 0.0005)
    .sort((a, b) => b.share - a.share)[0];
  const live = await liveNumbers(now);
  const tokens = (await aiUsage(now, 14)).days;
  const requests = (await requestSeries("24h", now)).points;
  return {
    users: {
      total: await countOf(u, realAccounts()),
      disabled: await countOf(u, and(realAccounts(), eq(u.disabled, 1))),
      sessions: await countOf(sessionsTable, gt(sessionsTable.expires, now)),
      allowSignup: !!settings.allowSignup,
      localLogin: localLoginEnabled(),
      activeNow: live.activeNow,
    },
    signin: {
      oidc: !!process.env.OIDC_ISSUER,
      ssoMappings: await countOf(ssoMappingsTable),
      scimTokens: await countOf(scimTokensTable),
      ldap: ldap.configured,
      ldapError: !!(ldap.lastSync && !ldap.lastSync.ok),
      // Who may create an account (the introduction asks an administrator).
      localLogin: localLoginEnabled(),
      allowSignup: settings.allowSignup,
    },
    workspaces: { total: usage.length, nearlyFull, fullest: fullest ? { name: fullest.name, share: Math.round(fullest.share * 1000) / 1000 } : null },
    storage: {
      bytes: metrics.databaseBytes + metrics.uploadBytes,
      // The two parts, for the stacked bar of the settings' start page (#532).
      databaseBytes: metrics.databaseBytes,
      uploadBytes: metrics.uploadBytes,
      s3: mirror.enabled ? { pending: mirror.pending, failing: mirror.failing } : null,
      backup: { enabled: backup.enabled, lastAt: backup.last?.at ?? null, failed: !!backup.last?.error },
      restorePending: !!pendingRestore(),
    },
    limits: {
      uploadMb: settings.maxUploadMb,
      retentionDays: metrics.retentionDays,
      quotaMb: metrics.defaultQuotaMb,
      // Workspaces with a quota of their own.
      exceptions: await countOf(workspacesTable, isNotNull(workspacesTable.quota_mb)),
    },
    extensions: {
      plugins: await countOf(pluginsTable, or(ne(pluginsTable.kind, "bundle"), isNotNull(pluginsTable.active_version))),
      domains: await countOf(cd),
      domainsVerified: await countOf(cd, isNotNull(cd.verified_at)),
      domainsFailing: await countOf(cd, isNotNull(cd.last_error)),
    },
    maintenance: await (async () => {
      const notice = await storedMaintenance();
      return {
        state: !notice || notice.end <= now ? null : notice.start <= now ? ("active" as const) : ("scheduled" as const),
        start: notice?.start ?? null,
        end: notice?.end ?? null,
        announcement: !!settings.announcement,
      };
    })(),
    // A failed run only counts while the export is on (#73): switched off, its
    // last error is history and never goes away on its own.
    export: { pages: exports.pages.length, lastAt: lastExport?.at ?? null, failed: exports.pages.length > 0 && !!lastExport?.error },
    mail: { configured: mail.configured, pending: mail.pending, failed: mail.failed },
    // The push relay and the deliveries of 24 hours (modules/notifications/push-status.ts);
    // the live check is what the route ran before (warmPushChecks).
    push: await pushSummary(now),
    ai: { ...ai, tokensToday: tokens.length ? tokens[tokens.length - 1].tokensIn + tokens[tokens.length - 1].tokensOut : 0 },
    security: { encrypted: key.enabled, problem: !!key.problem },
    // Administration → Sicherheit (modules/auth/security-admin.ts).
    securityCenter: {
      open: await countOf(si, isNull(si.resolved_at)),
      critical: await countOf(si, and(isNull(si.resolved_at), eq(si.severity, "critical"))),
      failedDay: await countOf(securityEventsTable, and(eq(securityEventsTable.kind, "login.failure"), gte(securityEventsTable.at, now - DAY))),
      blocks: await countOf(securityBlocksTable, or(isNull(securityBlocksTable.until), gt(securityBlocksTable.until, now))),
    },
    audit: { day: await countOf(auditTable, gte(auditTable.created_at, sqliteTime(now - DAY))) },
    // Administration → Meldungen (modules/publishing/content-reports.ts): open reports of
    // public content, and whether visitors may report at all.
    reports: {
      open: await countOf(cr, eq(cr.status, "open")),
      critical: await countOf(cr, and(eq(cr.status, "open"), eq(cr.reason, "csam"))),
      enabled: settings.contentReports,
    },
    monitoring: {
      failingWorkers: workers.map((w) => w.key),
      alerts: (await activeAlerts(now, usage.map((w) => ({ id: w.id, name: names.get(w.id)?.name || "", bytes: w.bytes, quotaMb: w.effectiveQuotaMb })))).map((a) => a.event),
      loginFailures: events.totals.login_failure.day,
      rateLimited: events.totals.rate_limited.day,
      errorsHour: live.errorsHour,
    },
    general: {
      name: settings.name,
      version: buildInfo().version,
      update: update ? update.latest : null,
      // The whole hint for the overview's card (with this administrator's
      // "Später"; modules/settings/ui/admin/update-hint.tsx).
      updateHint: userId ? await updateHintFor(userId, update) : update ? { ...update, later: false } : null,
      // How the instance is installed: the hint's update command (modules/admin/update-howto.ts).
      installMethod: installMethod().method,
      // APP_URL is plain http on another machine (modules/platform/instance-https.ts).
      plainHttp: plainHttpInstance(),
      // The setup path of the introduction (modules/admin/admin-setup-status.ts):
      // whether APP_URL is set at all, and whether it is https.
      appUrlSet: !!process.env.APP_URL,
      https: httpsInstance(),
      announcement: !!settings.announcement,
      uptimeSeconds: metrics.uptimeSeconds,
    },
    // Small series for the tiles' sparklines, oldest first; null: nothing
    // collected yet (modules/platform/metrics.ts).
    charts: {
      active24h: (await activeSeries(now, 24)).map((p) => p.people),
      requests24h: hourly(requests.map((p) => p.requests)),
      errors24h: hourly(requests.map((p) => p.errors)),
      storage30d: (await storageTrend(now, 30)).map((d, i, list) => (i === list.length - 1 ? metrics.databaseBytes + metrics.uploadBytes : d.bytes)),
      aiTokens14d: tokens.map((d) => d.tokensIn + d.tokensOut),
      audit14d: await auditDays(now, 14),
    },
  };
}
export type AdminSummary = Awaited<ReturnType<typeof adminSummary>>;

// 5-minute buckets of a day, summed per hour (null while nothing was collected).
export function hourly(values: (number | null)[]) {
  const out: (number | null)[] = [];
  for (let i = 0; i < values.length; i += 12) {
    const part = values.slice(i, i + 12);
    out.push(part.every((v) => v === null) ? null : part.reduce<number>((a, v) => a + (v || 0), 0));
  }
  return out;
}
// The UTC day of an audit entry (no parameter: it is repeated in GROUP BY).
const auditDay = sql<string>`substr(${auditTable.created_at}, 1, 10)`;
// Changes in the activity log per UTC day (audit.created_at is UTC).
async function auditDays(now: number, days: number) {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) keys.push(new Date(now - i * DAY).toISOString().slice(0, 10));
  const rows = new Map(
    (await orm
      .select({ day: auditDay, n: count() })
      .from(auditTable)
      .where(gte(auditTable.created_at, `${keys[0]} 00:00:00`))
      .groupBy(auditDay)).map((r) => [r.day, Number(r.n)]),
  );
  return keys.map((k) => rows.get(k) || 0);
}

// For the route: checks the person first.
export async function adminSummaryFor(user: Identity, now = Date.now(), update: UpdateStatus | null = null) {
  requireOpsAdmin(user);
  return await adminSummary(now, update, user.id);
}
