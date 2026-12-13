// The recommendations of the administration (modules/admin/recommendations.ts): the
// snapshot of numbers the rules read, gathered at most every 15 minutes
// and cached in memory (the strip polls every 15 s – it reads the cache),
// and what administrators chose, stored per instance in instance_settings
// ("recommendations", both databases):
// - thresholds and the rules switched off (Überwachung → Empfehlungen);
// - hidden: "Ausblenden" – hidden while the situation lasts; once a rule
//   no longer applies its entry goes, so it shows again when it returns;
// - snoozed: "Erinnere mich in 30 Tagen" – hidden until then.
// Gathering reads rows the monitoring keeps anyway (a week of server
// samples, the hourly request rows, 30 days of storage rows, 14 days of AI
// counts) – a few milliseconds every 15 minutes.
import { z } from "zod";
import { count, desc, eq, gte, like, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { metricsDayTable } from "@/modules/platform/db-schema/metrics-day";
import { metricsHourTable } from "@/modules/platform/db-schema/metrics-hour";
import { database } from "@/modules/platform/db-driver";
import { COMMAND_ROUTE, activeRecently, decodeHist, errorsDay, metricsSetting, percentile, routeStats } from "@/modules/platform/metrics";
import { serverDays, serverNow } from "@/modules/platform/server-metrics";
import { aiLatency, aiStatistics } from "@/modules/ai/ai-statistics";
import { instanceAiSettings } from "@/modules/ai/settings";
import { AI_FEATURES } from "@/modules/shared/features";
import { scheduledBackupStatus } from "@/modules/admin/scheduled-backup";
import { mailStatus } from "@/modules/notifications/mail";
import { buildInfo } from "@/modules/platform/build-info";
import { knownUpdate } from "@/modules/admin/update-check";
import { plainHttpInstance } from "@/modules/platform/instance-https";
import { transactionTimes } from "@/modules/platform/runtime-metrics";
import { instanceMetrics } from "@/modules/admin/instance-ops";
import { callFailures } from "@/modules/instance/call-failures";
import { googleStunUsed, iceConfig } from "@/modules/instance/turn";
import { mediaServerConfig } from "@/modules/instance/media-config";
import { modulesOff } from "@/modules/feature-modules/instance-modules";
import { AI_LATENCY_FEATURES, cleanThresholds, dataGrowthPerDay, evaluate, RECOMMENDATION_IDS, type Recommendation, type RecommendationId, type RecommendationInput, type Thresholds } from "@/modules/admin/recommendations";

const MINUTE = 60_000,
  DAY = 86_400_000;
export const EVALUATE_EVERY_MS = 15 * MINUTE;
export const SNOOZE_DAYS = 30;
const KEY = "recommendations";

/* ---------- Choices of the administrators ---------- */

const idSchema = z.enum(RECOMMENDATION_IDS);
type SavedPreferences = { thresholds?: unknown; off?: unknown; hidden?: unknown; snoozed?: unknown };
type Stored = { thresholds: Thresholds; off: RecommendationId[]; hidden: Partial<Record<RecommendationId, number>>; snoozed: Partial<Record<RecommendationId, number>> };
const holder: typeof globalThis & { flowplanRecommendations?: { at: number; items: Recommendation[]; input?: RecommendationInput } } = globalThis;

export async function recommendationState(): Promise<Stored> {
  let raw: SavedPreferences = {};
  try {
    const s = instanceSettingsTable;
    raw = JSON.parse((await orm.select({ value: s.value }).from(s).where(eq(s.key, KEY)).limit(1))[0]?.value || "{}") || {};
  } catch {}
  const off = Array.isArray(raw.off) ? raw.off.filter((id): id is RecommendationId => idSchema.safeParse(id).success) : [];
  const times = (value: SavedPreferences["hidden"]) => {
    const valid: Stored["hidden"] = {};
    if (z.util.isObject(value) || Array.isArray(value)) {
      for (const [key, time] of Object.entries(value)) {
        const id = idSchema.safeParse(key);
        if (id.success && z.util.getParsedType(time) === "number") valid[id.data] = time;
      }
    }
    return valid;
  };
  return { thresholds: cleanThresholds(raw.thresholds), off, hidden: times(raw.hidden), snoozed: times(raw.snoozed) };
}
async function saveState(state: Stored) {
  const s = instanceSettingsTable;
  await orm
    .insert(s)
    .values({ key: KEY, value: JSON.stringify(state) })
    .onConflictDoUpdate({ target: s.key, set: { value: sql`excluded.value` } });
}

export const recommendationAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("recommendation.hide"), id: idSchema }),
  z.object({ action: z.literal("recommendation.snooze"), id: idSchema }),
  z.object({ action: z.literal("recommendation.restore"), id: idSchema }),
  z.object({ action: z.literal("recommendations.settings"), thresholds: z.record(z.string(), z.number()).optional(), off: z.array(idSchema).optional() }),
]);
export async function applyRecommendationAction(input: z.infer<typeof recommendationAction>, now = Date.now()) {
  const state = await recommendationState();
  if (input.action === "recommendation.hide") state.hidden[input.id] = now;
  else if (input.action === "recommendation.snooze") state.snoozed[input.id] = now + SNOOZE_DAYS * DAY;
  else if (input.action === "recommendation.restore") {
    delete state.hidden[input.id];
    delete state.snoozed[input.id];
  } else {
    if (input.thresholds) state.thresholds = cleanThresholds({ ...state.thresholds, ...input.thresholds });
    if (input.off) state.off = [...new Set(input.off)];
    // New thresholds: evaluate again on the next read.
    delete holder.flowplanRecommendations;
  }
  await saveState(state);
}

/* ---------- The snapshot ---------- */

export async function recommendationInput(now = Date.now()): Promise<RecommendationInput> {
  const days = await serverDays(now, 7);
  // p95 and the most people per (UTC) day, from the hourly rows.
  const mh = metricsHourTable;
  const hours = await orm.select({ at: mh.at, hist: mh.hist, active: mh.active }).from(mh).where(gte(mh.at, Math.floor(now / DAY) * DAY - 6 * DAY));
  const perDay = new Map<number, { hist: number[]; active: number }>();
  for (const h of hours) {
    const day = Math.floor(h.at / DAY) * DAY;
    const d = perDay.get(day) || { hist: [], active: 0 };
    const hist = decodeHist(h.hist);
    d.hist = d.hist.length ? d.hist.map((v, i) => v + hist[i]) : hist;
    d.active = Math.max(d.active, h.active || 0);
    perDay.set(day, d);
  }
  const current = await serverNow(now);
  // Growth per day of Flowplan's own data (database and uploads) over the
  // storage rows of up to 30 days – not the disk's free space, which also
  // falls with Docker images, build caches and other apps on the same disk
  // (a day with several deployments looked like 15 GB a day).
  const md = metricsDayTable;
  const storage = await orm.select({ database_bytes: md.database_bytes, upload_bytes: md.upload_bytes, at: md.at }).from(md).orderBy(desc(md.day)).limit(30);
  const growthPerDay = dataGrowthPerDay(storage.map((r) => ({ at: Number(r.at), bytes: Number(r.database_bytes) + Number(r.upload_bytes) })));
  const metrics = await instanceMetrics().catch(() => ({ uploadBytes: current.disk.uploads, databaseBytes: current.disk.database, trashedPages: 0, snapshots: 0 }));
  const routes = await routeStats(now, 24, 50).catch(() => []);
  const weekRoutes = await routeStats(now, 7 * 24, 200).catch(() => []);
  const commands = weekRoutes.filter((r) => r.route.startsWith(`${COMMAND_ROUTE} · `) && r.requests >= 50 && r.p95 !== null);
  const backup = await scheduledBackupStatus().catch(() => ({ enabled: false, last: null }));
  const mail = await mailStatus().catch(() => ({ configured: false }));
  const ai = await instanceAiSettings().catch(() => ({ enabled: false, provider: null, userProviders: false }));
  const aiOn = !!ai?.enabled && (!!ai.provider || ai.userProviders);
  let stats = null;
  if (aiOn) {
    try {
      stats = await aiStatistics(now, 14, false);
    } catch {}
  }
  // Response times: only the comparable features, p95 and count over the
  // same 7 days (#516).
  const latency = aiOn ? await aiLatency(now, 7, AI_LATENCY_FEATURES).catch(() => ({ p95: null, requests: 0 })) : null;
  const week = (from: number, to: number) => stats?.perDay.slice(from, to) ?? [];
  const sum = (rows: { cost: number | null }[]) => (rows.some((r) => r.cost !== null) ? rows.reduce((a, r) => a + (r.cost || 0), 0) : null);
  const tokens = (rows: { tokensIn: number; tokensOut: number }[]) => rows.reduce((a, r) => a + r.tokensIn + r.tokensOut, 0);
  const totalTokens = stats ? stats.total.tokensIn + stats.total.tokensOut : 0;
  const top = stats?.features[0];
  const featureLabel = (id: string) => (id === "embeddings" ? "Embeddings" : AI_FEATURES.find((f) => f.id === id)?.label[0] || id);
  const errors = await errorsDay(now).catch(() => ({ requests: 0, errors: 0, previous: null }));
  let searchBacklog = 0;
  try {
    searchBacklog = Number((await orm.select({ n: count() }).from(searchDirtyTable))[0]?.n || 0);
  } catch {}
  const tx = transactionTimes();
  return {
    now,
    days: days.map((d) => {
      const h = perDay.get(d.day);
      return {
        day: d.day,
        cpuPeak: d.cpuPeak,
        memPeak: d.memPeak,
        cpuMean: d.cpuMean,
        memMean: d.memMean,
        rssFirst: d.rssFirst,
        rssLast: d.rssLast,
        activePeak: d.activePeak ?? (h ? h.active : null),
        p95: h && h.hist.length ? percentile(h.hist, 0.95) : null,
        gaps: d.gaps,
        minutes: d.minutes,
      };
    }),
    limits: { cpu: current.cpu.limit, cpuLimited: current.cpu.limited, memory: current.memory.limit, memoryLimited: current.memory.limited },
    disk: {
      total: current.disk.total,
      free: current.disk.free,
      growthPerDay,
      uploads: metrics?.uploadBytes ?? current.disk.uploads,
      database: metrics?.databaseBytes ?? current.disk.database,
      trashedPages: metrics?.trashedPages ?? 0,
      versions: metrics?.snapshots ?? 0,
    },
    database: { backend: database().backend === "postgres" ? "postgres" : "sqlite", commandP95: commands.length ? Math.max(...commands.map((c) => c.p95!)) : null, transactionMaxSeconds: tx?.maxSeconds ?? null },
    setup: {
      backup: { enabled: !!backup?.enabled, lastAt: backup?.last?.at ?? null, error: backup?.last?.error ?? null },
      litestream: process.env.FLOWPLAN_LITESTREAM_ACTIVE === "1",
      mail: !!mail?.configured,
      version: buildInfo().version || null,
      latest: (await knownUpdate().catch(() => ({ latest: null })))?.latest ?? null,
      plainHttp: plainHttpInstance(),
      metricsToken: process.env.FLOWPLAN_METRICS_TOKEN?.trim() || null,
    },
    calls: { turn: iceConfig().turn, failed: await callFailures(now).catch(() => 0), googleStun: googleStunUsed(!!mediaServerConfig()), on: await callsSwitchedOn().catch(() => false) },
    routes,
    searchBacklog,
    live: { documents: current.live.documents, connections: current.live.connections, activeNow: activeRecently(now) ?? 0 },
    ai: {
      enabled: aiOn,
      p95: latency?.p95 ?? null,
      requests: latency?.requests ?? 0,
      cost: [sum(week(7, 14)), sum(week(0, 7))],
      tokens: [tokens(week(7, 14)), tokens(week(0, 7))],
      currency: stats?.currency || "EUR",
      topFeature: top && totalTokens ? { feature: featureLabel(top.feature), share: (top.tokensIn + top.tokensOut) / totalTokens } : null,
    },
    errors,
    statisticsOn: (await metricsSetting()).enabled,
  };
}

/* ---------- Reading ---------- */

// What applies now (cached up to 15 minutes), and the choices.
export async function recommendations(now = Date.now(), force = false) {
  const state = await recommendationState();
  let cached = holder.flowplanRecommendations;
  if (force || !cached || now - cached.at >= EVALUATE_EVERY_MS || now < cached.at) {
    const input = await recommendationInput(now);
    cached = { at: now, items: evaluate(input, state.thresholds, state.off), input };
    holder.flowplanRecommendations = cached;
    // "Ausblenden" lasts while the situation does.
    const applying = new Set(cached.items.map((r) => r.id));
    const gone = RECOMMENDATION_IDS.filter((id) => Object.hasOwn(state.hidden, id) && !applying.has(id));
    const expired = RECOMMENDATION_IDS.filter((id) => Object.hasOwn(state.snoozed, id) && (state.snoozed[id] ?? 0) <= now);
    if (gone.length || expired.length) {
      for (const id of gone) delete state.hidden[id];
      for (const id of expired) delete state.snoozed[id];
      try {
        await saveState(state);
      } catch {}
    }
  }
  const quiet = (id: RecommendationId) => state.hidden[id] !== undefined || (state.snoozed[id] ?? 0) > now;
  return {
    at: cached.at,
    items: cached.items.filter((r) => !quiet(r.id) && !state.off.includes(r.id)),
    // Hidden or postponed ones that still apply (to bring them back).
    quiet: cached.items.filter((r) => quiet(r.id)).map((r) => ({ id: r.id, title: r.title, until: state.snoozed[r.id] ?? null })),
    thresholds: state.thresholds,
    off: state.off,
  };
}
// Calls are on somewhere: not off for the instance, and switched on in a
// workspace (an opt-in feature, workspaces.modules_on).
async function callsSwitchedOn() {
  if ((await modulesOff()).includes("calls")) return false;
  const w = workspacesTable;
  return !!(await orm.select({ x: sql`1` }).from(w).where(like(w.modules_on, '%"calls"%')).limit(1))[0];
}

export type Recommendations = Awaited<ReturnType<typeof recommendations>>;

