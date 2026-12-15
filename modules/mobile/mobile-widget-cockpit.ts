// "Cockpit" (#1158): the instance's state on one widget, for its
// administrators – what the "status" widget shows one view at a time
// (modules/mobile/mobile-admin.ts mobileAdminSummary) and a little more: storage
// apart, the S3 mirror, mail and push, AI today, security, the server's
// CPU and memory and the restarts of the last 24 hours.
//
// Same rules as "status": everyone but the instance's administrators gets
// 403, decided anew on every refresh (isInstanceAdmin); numbers, states and
// codes only – never names, e-mail addresses or workspace names; the
// update check answers from its stored result (a refresh never reaches
// GitHub); with the statistics switched off the usage numbers are null and
// the series empty. Each part that fails is left empty (null) rather than
// failing the widget.
import { one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { isInstanceAdmin } from "./widget-admin";
import type { Context } from "./widget-data";

const DAY = 86_400_000;
const share = (part: number, whole: number | null | undefined) => (whole && whole > 0 ? Math.round(Math.min(1, Math.max(0, part / whole)) * 1000) / 1000 : null);
const count = async (sql: string, ...args: (string | number)[]) => Number((await one<{ n: number }>(sql, ...args))?.n || 0);
const safely = async <T>(work: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await work();
  } catch {
    return fallback;
  }
};

export async function cockpitData(ctx: Context) {
  if (!(await isInstanceAdmin(ctx.user))) throw new HttpError(403, ct("Nur für die Administration.", "Administrators only."));
  const now = ctx.now;
  const [{ mobileAdminSummary, storageSizes }, { knownUpdate }] = await Promise.all([import("./mobile-admin"), import("@/modules/admin/update-check")]);
  const s = await mobileAdminSummary(
    now,
    await knownUpdate().catch((error: unknown) => {
      console.warn("Cockpit widget: update check", error);
      return null;
    }),
  );
  const [sizes, s3, mail, push, ai, security, server, restarts] = await Promise.all([
    safely(() => storageSizes(now), { database: 0, uploads: 0 }),
    safely(async () => {
      const mirror = await (await import("@/modules/platform/storage")).storageStatus();
      if (!mirror.enabled) return null;
      return mirror.failing ? ("failing" as const) : mirror.pending > 0 ? ("pending" as const) : ("ok" as const);
    }, null),
    safely(async () => {
      const m = await (await import("@/modules/notifications/mail")).mailStatus();
      return m.configured ? { pending: m.pending, failed: m.failed } : null;
    }, null),
    // Not set up (no relay): null; a warning or an error: "problem".
    safely(async () => {
      const tone = (await (await import("@/modules/notifications/push-status")).pushSummary(now)).tone;
      return tone === "off" ? null : tone === "error" || tone === "warn" ? ("problem" as const) : ("ok" as const);
    }, null),
    // No AI provider for the instance: null.
    safely(async () => {
      if (!(await (await import("@/modules/ai/settings")).instanceAiSettings()).provider) return null;
      return await (await import("@/modules/ai/quota")).instanceQuotaToday(now);
    }, null),
    safely(
      async () => ({
        failedSignins: await count("SELECT COUNT(*) n FROM security_events WHERE kind='login.failure' AND at>=?", now - DAY),
        openIncidents: await count("SELECT COUNT(*) n FROM security_incidents WHERE resolved_at IS NULL"),
        reports: await count("SELECT COUNT(*) n FROM content_reports WHERE status='open'"),
      }),
      { failedSignins: 0, openIncidents: 0, reports: 0 },
    ),
    safely(async () => {
      const x = await (await import("@/modules/platform/server-metrics")).serverNow(now);
      return { cpu: share(x.cpu.cores, x.cpu.limit), memory: share(x.memory.containerAnon ?? x.memory.processesRss, x.memory.limit) };
    }, { cpu: null, memory: null }),
    // Restarts of the last 24 hours; "crashes": every one that was not clean.
    safely(async () => {
      const r = await one<{ n: number; crashes: number }>(
        "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN reason<>'clean' THEN 1 ELSE 0 END),0) AS crashes FROM restart_events WHERE at>=?",
        now - DAY,
      );
      return { total: Number(r?.n || 0), crashes: Number(r?.crashes || 0) };
    }, { total: 0, crashes: 0 }),
  ]);
  const disk = s.storage.disk;
  return {
    title: ct("Cockpit", "Cockpit"),
    at: s.at,
    state: s.health.state,
    problems: s.health.problems,
    notices: s.health.notices,
    metrics: !!s.live,
    activeNow: s.live?.activeNow ?? null,
    signinsToday: s.live?.signinsToday ?? null,
    requestsPerMinute: s.live?.requestsPerMinute ?? null,
    errorRate: s.live?.errorRate ?? null,
    errorsHour: s.live?.errorsHour ?? null,
    // Requests per hour, the last 24 hours, oldest first (an hour not
    // collected counts 0).
    series: s.live ? s.live.requests24h.slice(-24).map((v) => v ?? 0) : [],
    disk: disk ? { used: disk.total - disk.free, total: disk.total } : null,
    database: sizes.database,
    uploads: sizes.uploads,
    s3,
    backup: s.backup,
    // The fullest workspace with a quota: its share only, never its name.
    quota: { share: s.storage.fullestQuota ?? 0, nearlyFull: s.storage.nearlyFull, workspaces: s.storage.workspaces },
    version: s.version,
    update: s.update,
    mail,
    push,
    ai,
    security,
    server,
    restarts,
    url: "/#settings/instance",
  };
}
