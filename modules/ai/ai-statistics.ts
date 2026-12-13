// AI statistics for the administration (Administration → KI → Statistik and
// the AI chart of the live strip): per day, model, workspace and person –
// requests, tokens, errors, timeouts, response times and, where an
// administrator entered prices for a model (AI settings), the estimated
// cost. Reads metrics_ai_usage (modules/platform/metrics.ts). Counts only, never a
// prompt or an answer; the per-person numbers are for administrators only
// (the route checks it, app/api/admin/monitoring).
import { and, countDistinct, gte, inArray, ne } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { metricsAiUsageTable } from "@/modules/platform/db-schema/metrics-ai-usage";
import { decodeHist, flushAi, localDay, percentile } from "@/modules/platform/metrics";
import { costOf, instanceAiSettings, type AiPrice } from "./settings";
import { workflowLimits } from "@/modules/platform/limits";
import { instanceLimits, quotaRules, quotaSettings } from "./quota";

const DAY = 86_400_000;

type Row = { day: string; model: string; source: string; workspace_id: string; user_id: string; feature: string; requests: number; tokens_in: number; tokens_out: number; errors: number; timeouts: number; ms_total: number; hist: string };
type Sum = { requests: number; tokensIn: number; tokensOut: number; errors: number; timeouts: number; ms: number; timed: number; hist: number[]; cost: number; priced: boolean };
const empty = (): Sum => ({ requests: 0, tokensIn: 0, tokensOut: 0, errors: 0, timeouts: 0, ms: 0, timed: 0, hist: [], cost: 0, priced: false });

function add(sum: Sum, r: Row, prices: AiPrice[]) {
  sum.requests += r.requests;
  sum.tokensIn += r.tokens_in;
  sum.tokensOut += r.tokens_out;
  sum.errors += r.errors;
  sum.timeouts += r.timeouts;
  const hist = decodeHist(r.hist);
  const timed = hist.reduce((a, b) => a + b, 0);
  sum.ms += r.ms_total;
  sum.timed += timed;
  sum.hist = sum.hist.length ? sum.hist.map((n, i) => n + hist[i]) : hist;
  const cost = costOf(prices, r.model, r.tokens_in, r.tokens_out);
  if (cost !== null) {
    sum.cost += cost;
    sum.priced = true;
  }
}
const view = (s: Sum) => ({
  requests: s.requests,
  tokensIn: s.tokensIn,
  tokensOut: s.tokensOut,
  errors: s.errors,
  timeouts: s.timeouts,
  avgMs: s.timed ? Math.round(s.ms / s.timed) : null,
  p95: s.hist.length ? percentile(s.hist, 0.95) : null,
  cost: s.priced ? Math.round(s.cost * 10_000) / 10_000 : null,
});
const lastDays = (now: number, days: number) => {
  const noon = new Date(now);
  noon.setHours(12, 0, 0, 0);
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) keys.push(localDay(noon.getTime() - i * DAY));
  return keys;
};

export async function aiStatistics(now = Date.now(), days = 30, people = true) {
  await flushAi();
  const settings = await instanceAiSettings();
  const prices = settings.prices;
  const keys = lastDays(now, days);
  const m = metricsAiUsageTable;
  const rows: Row[] = await orm
    .select({ day: m.day, model: m.model, source: m.source, workspace_id: m.workspace_id, user_id: m.user_id, feature: m.feature, requests: m.requests, tokens_in: m.tokens_in, tokens_out: m.tokens_out, errors: m.errors, timeouts: m.timeouts, ms_total: m.ms_total, hist: m.hist })
    .from(m)
    .where(gte(m.day, keys[0]));
  const perDay = new Map(keys.map((k) => [k, empty()]));
  const models = new Map<string, Sum & { model: string; source: string }>();
  const workspaces = new Map<string, Sum>();
  const persons = new Map<string, Sum>();
  const features = new Map<string, Sum>();
  const total = empty();
  for (const r of rows) {
    const d = perDay.get(r.day);
    if (!d) continue;
    add(d, r, prices);
    add(total, r, prices);
    const mk = `${r.model}|${r.source}`;
    if (!models.has(mk)) models.set(mk, { ...empty(), model: r.model, source: r.source });
    add(models.get(mk)!, r, prices);
    if (!workspaces.has(r.workspace_id)) workspaces.set(r.workspace_id, empty());
    add(workspaces.get(r.workspace_id)!, r, prices);
    if (people) {
      if (!persons.has(r.user_id)) persons.set(r.user_id, empty());
      add(persons.get(r.user_id)!, r, prices);
    }
    if (!features.has(r.feature)) features.set(r.feature, empty());
    add(features.get(r.feature)!, r, prices);
  }
  const names = async (table: "workspaces" | "users", ids: string[]) => {
    const wanted = ids.filter(Boolean);
    if (!wanted.length) return new Map<string, string>();
    const out = new Map<string, string>();
    for (let i = 0; i < wanted.length; i += 200) {
      const part = wanted.slice(i, i + 200);
      // Raw: the table is chosen at run time.
      for (const r of await all<{ id: string; name: string }>(`SELECT id,name FROM ${table} WHERE id IN (${part.map(() => "?").join(",")})`, ...part)) out.set(r.id, r.name);
    }
    return out;
  };
  const byTokens = <T extends { tokensIn: number; tokensOut: number }>(a: T, b: T) => b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut);
  const workspaceNames = await names("workspaces", [...workspaces.keys()]);
  const personNames = people ? await names("users", [...persons.keys()]) : new Map<string, string>();
  let workflowTokensPerDay: number | null;
  try {
    workflowTokensPerDay = (await workflowLimits()).aiTokensPerDay ?? null;
  } catch {
    workflowTokensPerDay = null;
  }
  // The AI quotas (#382, modules/ai/quota.ts) as lines next to the numbers.
  const quotaUnit = (await quotaSettings()).unit;
  const rules = await quotaRules(quotaUnit).catch(() => []);
  return {
    days,
    currency: settings.currency,
    pricedModels: prices.map((p) => p.model),
    total: view(total),
    perDay: [...perDay].map(([day, s]) => ({ day, ...view(s) })),
    models: [...models.values()].map((m) => ({ model: m.model, source: m.source, ...view(m), priced: costOf(prices, m.model, 0, 0) !== null })).sort(byTokens),
    features: [...features].map(([feature, s]) => ({ feature, ...view(s) })).sort(byTokens),
    // '' = not attributable (embeddings, counted before this version).
    workspaces: [...workspaces].map(([id, s]) => ({ id, name: id ? (workspaceNames.get(id) ?? null) : null, ...view(s) })).sort(byTokens).slice(0, 50),
    people: people ? [...persons].map(([id, s]) => ({ id, name: id ? (personNames.get(id) ?? null) : null, ...view(s) })).sort(byTokens).slice(0, 50) : null,
    // The limits that exist: requests per person and hour (modules/platform/action-limits.ts)
    // and tokens per workflow and day (modules/platform/limits.ts). There is no
    // limit per workspace.
    limits: {
      requestsPerPersonHour: Math.max(1, Number(process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR) || 300),
      workflowTokensPerDay,
      quota: { unit: quotaUnit, instance: instanceLimits(rules), person: rules.find((r) => r.scope === "default")?.limits ?? null, rules: rules.length },
    },
  };
}
export type AiStatistics = Awaited<ReturnType<typeof aiStatistics>>;

// The response times of the requests of some features over the last days
// (the recommendation "KI antwortet langsam", modules/admin-console/recommendations-data.ts):
// the day histograms of those features merged, so the p95 and the count
// cover the same requests of the same days. `requests` counts the timed
// requests – the sample the p95 is taken from.
export async function aiLatency(now = Date.now(), days = 7, features: readonly string[]) {
  await flushAi();
  if (!features.length) return { requests: 0, p95: null };
  const keys = lastDays(now, days);
  const m = metricsAiUsageTable;
  const rows = await orm
    .select({ day: m.day, hist: m.hist })
    .from(m)
    .where(and(gte(m.day, keys[0]), inArray(m.feature, [...features])));
  const wanted = new Set(keys);
  let hist: number[] = [];
  for (const r of rows) {
    if (!wanted.has(r.day)) continue;
    const h = decodeHist(r.hist);
    hist = hist.length ? hist.map((n, i) => n + h[i]) : h;
  }
  return { requests: hist.reduce((a, b) => a + b, 0), p95: hist.length ? percentile(hist, 0.95) : null };
}

// The start page's AI panel: tokens and cost per day (14 days).
// With the features that used the most tokens and how many different people
// used AI in that time – a count, never who.
export async function aiDaily(now = Date.now(), days = 14) {
  const s = await aiStatistics(now, days, false);
  const keys = lastDays(now, days);
  const m = metricsAiUsageTable;
  const people = Number((await orm.select({ n: countDistinct(m.user_id) }).from(m).where(and(gte(m.day, keys[0]), ne(m.user_id, ""))))[0]?.n || 0);
  return {
    currency: s.currency,
    priced: s.pricedModels.length > 0,
    total: s.total,
    perDay: s.perDay.map((d) => ({ day: d.day, tokensIn: d.tokensIn, tokensOut: d.tokensOut, requests: d.requests, errors: d.errors + d.timeouts, cost: d.cost })),
    features: s.features.filter((f) => f.tokensIn + f.tokensOut > 0).slice(0, 4).map((f) => ({ feature: f.feature, tokens: f.tokensIn + f.tokensOut, requests: f.requests })),
    people,
  };
}
export type AiDaily = Awaited<ReturnType<typeof aiDaily>>;
