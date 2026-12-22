// AI quotas (#382): limits for AI through the instance's provider – for the
// whole instance, a default per person, roles, workspace groups and single
// accounts – per calendar day, week, month and year, in tokens or (with
// prices per model) in estimated cost. Everyone sees what is left
// (GET /api/ai/quota); administrators set them under Administration → KI →
// Kontingente.
//
// Counting: modules/ai/run.ts (every chat request of every feature) and
// modules/ai/providers.ts (embeddings) record the tokens of each answered request
// with the instance's provider in ai_quota_usage – per day in the quota's
// time zone, person, model and kind ('person', 'workflow', 'system' for the
// search index). It is written at once into the shared database, so every
// instance of a cluster counts the same, and it is kept for 400 days (a
// year period needs a year). The monitoring's metrics_ai_usage stays what it
// is: buffered per process, optional (Überwachung → Statistik) and kept 90
// days – too loose to refuse a request on.
//
// What counts: the instance's provider only. A person's own provider and the
// on-device model never count and keep working when a quota is used up.
// Workflows keep their own daily budget (modules/platform/limits.ts); their
// usage counts towards the instance ceiling (switchable), never towards the
// person a workflow runs as. Embeddings count towards the instance ceiling.
//
// Checking: before a request is sent (requireQuota in modules/ai/run.ts), its
// estimate – prompt size plus maximum output, priced when the unit is cost –
// plus what is used plus what other running requests of this process
// reserved must fit every period of the person's limits and of the instance
// ceiling. Otherwise it is refused (429) with the reset time and the
// alternatives. Precedence for a person: their own rule → their groups and
// roles (the highest limit per period; a group without a limit for a period
// means none) → the default. The instance ceiling applies on top. Groups:
// workspace groups in every workspace and directory groups by name
// (modules/auth/person-groups.ts).
//
// After the quota: a rule can name a model of the instance's provider to go
// on with once its personal limits are used up ("weiter mit Modell …",
// after_model) – the request is then sent with that model, counted towards
// the person, but not limited by their limits; the instance ceiling still
// applies (and refuses as usual). Among several groups and roles the most
// capable such model wins (the highest price, as for the model rules).
// The continuation may have a limit of its own per period (after_limits,
// in the quota's unit): what was sent with the model after the quota is
// counted in ai_quota_after_usage, and once that limit is used up, AI is
// off until a period resets ("KI aus bis …"). Precedence as for the
// limits: the person's own rule, else the most generous of their groups
// and roles that go on (a period one of them leaves open is open), else
// the default.
import { errorMessage } from "@/modules/platform/error-message";
import { isOneOf } from "@/modules/shared/is-one-of";
import { displayDateTime } from "@/modules/shared/display-date";
import { z } from "zod";
import { and, asc, eq, gte, inArray, lt, notExists, sql } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { aiQuotaAfterUsageTable } from "@/modules/platform/db-schema/ai-quota-after-usage";
import { aiQuotaAlertsTable } from "./db-schema/ai-quota-alerts";
import { aiQuotaUsageTable } from "@/modules/platform/db-schema/ai-quota-usage";
import { aiModelRulesTable } from "@/modules/platform/db-schema/ai-model-rules";
import { aiQuotaRulesTable } from "@/modules/platform/db-schema/ai-quota-rules";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import { Temporal, validZone } from "@/modules/shared/date-values";
import { ct } from "@/modules/platform/content-locale";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { dispatchPushNow } from "@/modules/notifications/push-dispatch";
import { costOf, instanceAiSettings, priceRank, type AiPrice } from "./settings";
import { personGroupKeys, validGroupKey } from "@/modules/auth/person-groups";
import {
  QUOTA_PERIODS,
  type QuotaAfterStatus,
  QUOTA_ROLES,
  QUOTA_SCOPES,
  type QuotaScope,
  type QuotaLimits,
  type QuotaPeriod,
  type QuotaPeriodState,
  type QuotaRole,
  type QuotaRule,
  type QuotaSettings,
  type QuotaStatus,
  type QuotaUnit,
  tightest,
} from "@/modules/shared/quota-shared";

const DAY = 86_400_000;
export const QUOTA_KEEP_DAYS = 400;
const SETTING_KEY = "aiQuota";
const usage = aiQuotaUsageTable;
const afterUsage = aiQuotaAfterUsageTable;
const quotaRulesT = aiQuotaRulesTable;
const excluded = (column: string) => sql.raw(`excluded."${column}"`);

/* ---------- Calendar periods ---------- */

export function serverZone() {
  const env = process.env.TZ?.trim();
  if (env && validZone(env)) return env;
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone && validZone(zone)) return zone;
  } catch {}
  return "UTC";
}
const plainDate = (ms: number, zone: string) => Temporal.Instant.fromEpochMilliseconds(Math.floor(ms)).toZonedDateTimeISO(zone).toPlainDate();
// The calendar day of an instant in the zone ('YYYY-MM-DD').
export const quotaDay = (ms: number, zone: string) => plainDate(ms, zone).toString();
// The period an instant falls in: its first day, the first day after it and
// the instant it ends (midnight in the zone, or the first instant after a
// clock change's gap).
export function periodBounds(period: QuotaPeriod, ms: number, zone: string, weekStart: "monday" | "sunday" = "monday") {
  const date = plainDate(ms, zone);
  let start = date;
  let end: Temporal.PlainDate;
  if (period === "day") end = date.add({ days: 1 });
  else if (period === "week") {
    const first = weekStart === "sunday" ? 7 : 1;
    start = date.subtract({ days: (date.dayOfWeek - first + 7) % 7 });
    end = start.add({ days: 7 });
  } else if (period === "month") {
    start = date.with({ day: 1 });
    end = start.add({ months: 1 });
  } else {
    start = date.with({ month: 1, day: 1 });
    end = start.add({ years: 1 });
  }
  return { start: start.toString(), end: end.toString(), resetAt: end.toZonedDateTime({ timeZone: zone }).epochMilliseconds };
}

/* ---------- Settings and rules ---------- */

const limitValue = z.number().min(0).max(1e12).nullable().optional();
export const limitsSchema = z.object({ day: limitValue, week: limitValue, month: limitValue, year: limitValue } satisfies Record<QuotaPeriod, typeof limitValue>).strict();
export const quotaSettingsSchema = z.object({
  unit: z.enum(["tokens", "cost"]),
  timeZone: z.string().trim().max(100).refine((zone) => validZone(zone), "Unbekannte Zeitzone."),
  weekStart: z.enum(["monday", "sunday"]),
  warnAt: z.number().int().min(1).max(99),
  workflowsCountInstance: z.boolean(),
});
const defaultSettings = (): QuotaSettings => ({ unit: "tokens", timeZone: serverZone(), weekStart: "monday", warnAt: 80, workflowsCountInstance: true });

export async function quotaSettings(): Promise<QuotaSettings> {
  const defaults = defaultSettings();
  try {
    const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, SETTING_KEY)).limit(1);
    if (!row) return defaults;
    const parsed = quotaSettingsSchema.partial().safeParse(JSON.parse(row.value));
    return parsed.success ? { ...defaults, ...Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) } : defaults;
  } catch {
    return defaults;
  }
}

// Only the periods with a number; tokens are whole.
export function cleanLimits(raw: QuotaLimits | z.JSONType, unit: QuotaUnit): QuotaLimits {
  const parsed = limitsSchema.safeParse(raw ?? {});
  const out: QuotaLimits = {};
  if (!parsed.success) return out;
  for (const p of QUOTA_PERIODS) {
    const v = parsed.data[p];
    if (v != null && Number.isFinite(v)) out[p] = unit === "tokens" ? Math.round(v) : Math.round(v * 100) / 100;
  }
  return out;
}
function storedLimits(text: string | null, unit: QuotaUnit): QuotaLimits {
  if (!text) return {};
  try {
    return cleanLimits(JSON.parse(text), unit);
  } catch {
    return {};
  }
}
export async function quotaRules(unit?: QuotaUnit): Promise<QuotaRule[]> {
  const u = unit ?? (await quotaSettings()).unit;
  try {
    const q = quotaRulesT;
    return (
      await orm
        .select({ scope: q.scope, target: q.target, exempt: q.exempt, limits: q.limits, after_model: q.after_model, after_kind: q.after_kind, after_limits: q.after_limits })
        .from(q)
        .orderBy(asc(q.scope), asc(q.target))
    ).flatMap((r) => {
      if (!isOneOf(QUOTA_SCOPES, r.scope)) return [];
      const limits = storedLimits(r.limits, u);
      const kept = storedLimits(r.after_limits, u);
      const after = r.after_model && !r.exempt && r.scope !== "instance" ? { after: r.after_model, afterKind: r.after_kind || "", ...(hasLimit(kept) && { afterLimits: kept }) } : {};
      return [{ scope: r.scope, target: r.target, exempt: !!r.exempt, limits, ...after }];
    });
  } catch {
    return [];
  }
}
const isLimit = (value: QuotaLimits[QuotaPeriod]): value is number => z.util.getParsedType(value) === "number" || Number.isNaN(value);
export const hasLimit = (limits: QuotaLimits | null | undefined) => !!limits && QUOTA_PERIODS.some((p) => isLimit(limits[p]));

/* ---------- Which limits apply ---------- */

export type QuotaPerson = { userId: string; roles: QuotaRole[]; groups: string[] };
// after: the model to go on with once the limits are used up, and the
// provider kind it was chosen for (null: AI stops).
export type QuotaAfter = { model: string; kind: string };
// afterLimits: the continuation's own limits (null: unlimited).
export type PersonalLimits = { limits: QuotaLimits | null; exempt: boolean; source: "user" | "group" | "default" | "none"; after: QuotaAfter | null; afterLimits?: QuotaLimits | null };

const afterOf = (r: QuotaRule): QuotaAfter | null => (r.after ? { model: r.after, kind: r.afterKind || "" } : null);
// The most capable of several models: priceRank, then A–Z (as
// modules/ai/model-policy.ts mostCapable).
function mostCapableAfter(list: QuotaAfter[], prices: AiPrice[]) {
  return [...list].sort((a, b) => priceRank(prices, b.model) - priceRank(prices, a.model) || a.model.localeCompare(b.model) || a.kind.localeCompare(b.kind))[0] ?? null;
}

// The person's own rule, else the highest limit of their groups and roles
// per period (a period one of them leaves open is open), else the default.
export function personalLimits(rules: QuotaRule[], who: QuotaPerson, prices: AiPrice[] = []): PersonalLimits {
  const own = rules.find((r) => r.scope === "user" && r.target === who.userId);
  if (own) return own.exempt ? { limits: null, exempt: true, source: "user", after: null } : { limits: own.limits, exempt: false, source: "user", after: afterOf(own), ...(!!own.after && !!own.afterLimits && { afterLimits: own.afterLimits }) };
  const groups = rules.filter((r) => (r.scope === "group" && who.groups.includes(r.target)) || (r.scope === "role" && who.roles.some((role) => role === r.target)));
  if (groups.length) {
    if (groups.some((r) => r.exempt)) return { limits: null, exempt: true, source: "group", after: null };
    const limits: QuotaLimits = {};
    for (const p of QUOTA_PERIODS) {
      const values = groups.map((r) => r.limits[p]);
      if (values.every(isLimit)) limits[p] = Math.max(...values);
    }
    // The continuation's limit: the most generous of those that go on.
    const going = groups.filter((r) => r.after);
    let afterLimits: QuotaLimits | null = null;
    for (const p of QUOTA_PERIODS) {
      const values = going.map((r) => r.afterLimits?.[p]);
      if (going.length && values.every(isLimit)) (afterLimits ??= {})[p] = Math.max(...values);
    }
    return { limits, exempt: false, source: "group", after: mostCapableAfter(groups.flatMap((r) => afterOf(r) ?? []), prices), ...(!!afterLimits && { afterLimits }) };
  }
  const fallback = rules.find((r) => r.scope === "default");
  return fallback ? { limits: fallback.limits, exempt: false, source: "default", after: afterOf(fallback), ...(!!fallback.after && !!fallback.afterLimits && { afterLimits: fallback.afterLimits }) } : { limits: null, exempt: false, source: "none", after: null };
}
// The model after the quota for the instance's provider now (null: none,
// or chosen for another provider kind).
export const activeAfter = (personal: PersonalLimits | null, provider: { kind: string; model: string } | null) =>
  personal?.after && provider?.model.trim() && personal.after.kind === provider.kind ? personal.after.model : null;
export const instanceLimits = (rules: QuotaRule[]) => rules.find((r) => r.scope === "instance")?.limits ?? null;

// Roles and groups of a person (also for the model, modules/ai/model-policy.ts).
export async function quotaPerson(user: Pick<Identity, "id" | "isAdmin">): Promise<QuotaPerson> {
  const groups = await personGroupKeys(user.id);
  const roles: QuotaRole[] = [];
  if (user.isAdmin) roles.push("admin");
  if (!(await fullMember(user.id))) roles.push("guest");
  return { userId: user.id, roles, groups };
}
// A membership in a workspace that is not a guest's.
export const notGuest = () => {
  const m = membersTable,
    g = workspaceGuestsTable;
  return notExists(orm.select({ one: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, m.user_id))));
};
const fullMember = async (userId: string) =>
  (await orm.select({ one: sql`1` }).from(membersTable).where(and(eq(membersTable.user_id, userId), notGuest())).limit(1)).length > 0;

// The target of a rule exists: a role of QUOTA_ROLES, a group, an account.
export async function requireTarget(scope: QuotaScope, id: string) {
  if (scope === "role" && !isOneOf(QUOTA_ROLES, id)) throw new HttpError(400, "Unbekannte Rolle.");
  if (scope === "group" && !(await validGroupKey(id))) throw new HttpError(404, "Gruppe nicht gefunden.");
  if (scope === "user" && !(await orm.select({ one: sql`1` }).from(usersTable).where(eq(usersTable.id, id)).limit(1)).length) throw new HttpError(404, "Benutzer nicht gefunden.");
}

/* ---------- Usage ---------- */

export type UsageKind = "person" | "workflow" | "system";
export type UsageRow = { day: string; model: string; kind: string; user_id: string; tokens_in: number; tokens_out: number };
// Tokens, or the cost with the current prices (models without a price: 0).
export function amountOf(rows: Pick<UsageRow, "model" | "tokens_in" | "tokens_out">[], unit: QuotaUnit, prices: AiPrice[]) {
  let sum = 0;
  for (const r of rows) sum += unit === "tokens" ? Number(r.tokens_in) + Number(r.tokens_out) : (costOf(prices, r.model, Number(r.tokens_in), Number(r.tokens_out)) ?? 0);
  return unit === "cost" ? Math.round(sum * 1e6) / 1e6 : sum;
}

declare global {
  var flowplanQuotaSwept: number | undefined;
  var flowplanQuotaReserved: Map<string, number> | undefined;
}
// One answered request with the instance's provider (modules/ai/run.ts,
// modules/ai/providers.ts). Never throws: counting must not break an answer.
// `after`: sent with the model after the quota – counted for its limit too.
export async function recordQuotaUsage(input: { userId?: string | null; kind: UsageKind; model: string; tokensIn: number; tokensOut: number; after?: boolean }, now = Date.now()) {
  const tokensIn = Math.max(0, Math.round(input.tokensIn) || 0),
    tokensOut = Math.max(0, Math.round(input.tokensOut) || 0);
  if (!tokensIn && !tokensOut) return;
  try {
    const settings = await quotaSettings();
    await orm
      .insert(usage)
      .values({
        day: quotaDay(now, settings.timeZone),
        user_id: input.kind === "system" ? "" : input.userId || "",
        model: String(input.model || "").slice(0, 200),
        kind: input.kind,
        requests: 1,
        tokens_in: tokensIn,
        tokens_out: tokensOut,
      })
      .onConflictDoUpdate({
        target: [usage.day, usage.user_id, usage.model, usage.kind],
        set: { requests: sql`${usage.requests} + 1`, tokens_in: sql`${usage.tokens_in} + ${excluded("tokens_in")}`, tokens_out: sql`${usage.tokens_out} + ${excluded("tokens_out")}` },
      });
    if (input.after && input.userId && input.kind === "person")
      await orm
        .insert(afterUsage)
        .values({ day: quotaDay(now, settings.timeZone), user_id: input.userId, model: String(input.model || "").slice(0, 200), requests: 1, tokens_in: tokensIn, tokens_out: tokensOut })
        .onConflictDoUpdate({
          target: [afterUsage.day, afterUsage.user_id, afterUsage.model],
          set: { requests: sql`${afterUsage.requests} + 1`, tokens_in: sql`${afterUsage.tokens_in} + ${excluded("tokens_in")}`, tokens_out: sql`${afterUsage.tokens_out} + ${excluded("tokens_out")}` },
        });
    if (now - (globalThis.flowplanQuotaSwept ?? 0) > DAY) {
      globalThis.flowplanQuotaSwept = now;
      await orm.delete(usage).where(lt(usage.day, quotaDay(now - QUOTA_KEEP_DAYS * DAY, settings.timeZone)));
      await orm.delete(afterUsage).where(lt(afterUsage.day, quotaDay(now - QUOTA_KEEP_DAYS * DAY, settings.timeZone)));
    }
    await alertInstance(settings, now);
  } catch (error) {
    console.error("KI-Kontingent: Nutzung nicht gezählt", errorMessage(error) || "Unknown error");
  }
}

// What a person (kind 'person') or the instance (all counted kinds) used
// since a day, by period start.
async function usageSince(since: string, scope: { userId: string } | { instance: true; workflows: boolean } | { afterOf: string }) {
  if ("afterOf" in scope) {
    const a = afterUsage;
    return await orm
      .select({ day: a.day, model: a.model, kind: sql<string>`'person'`, user_id: a.user_id, tokens_in: sql<number>`sum(${a.tokens_in})`, tokens_out: sql<number>`sum(${a.tokens_out})` })
      .from(a)
      .where(and(gte(a.day, since), eq(a.user_id, scope.afterOf)))
      .groupBy(a.day, a.model, a.user_id);
  }
  if ("userId" in scope)
    return await orm
      .select({ day: usage.day, model: usage.model, kind: usage.kind, user_id: usage.user_id, tokens_in: sql<number>`sum(${usage.tokens_in})`, tokens_out: sql<number>`sum(${usage.tokens_out})` })
      .from(usage)
      .where(and(gte(usage.day, since), eq(usage.user_id, scope.userId), eq(usage.kind, "person")))
      .groupBy(usage.day, usage.model, usage.kind, usage.user_id);
  return await orm
    .select({ day: usage.day, model: usage.model, kind: usage.kind, user_id: sql<string>`''`, tokens_in: sql<number>`sum(${usage.tokens_in})`, tokens_out: sql<number>`sum(${usage.tokens_out})` })
    .from(usage)
    .where(and(gte(usage.day, since), inArray(usage.kind, scope.workflows ? ["person", "workflow", "system"] : ["person", "system"])))
    .groupBy(usage.day, usage.model, usage.kind);
}
async function periodStates(level: "person" | "instance", limits: QuotaLimits, settings: QuotaSettings, prices: AiPrice[], scope: Parameters<typeof usageSince>[1], now: number): Promise<QuotaPeriodState[]> {
  const bounds = QUOTA_PERIODS.flatMap((p) => {
    const limit = limits[p];
    return isLimit(limit) ? [{ p, limit, ...periodBounds(p, now, settings.timeZone, settings.weekStart) }] : [];
  });
  if (!bounds.length) return [];
  const rows = await usageSince(bounds.reduce((a, b) => (b.start < a ? b.start : a), bounds[0].start), scope);
  return bounds.map(({ p, limit, start, resetAt }) => {
    const used = amountOf(rows.filter((r) => r.day >= start), settings.unit, prices);
    return { level, period: p, limit, used, left: Math.max(0, Math.round((limit - used) * 1e6) / 1e6), resetAt };
  });
}

/* ---------- Reservations of running requests (this process) ---------- */

const reserved = (globalThis.flowplanQuotaReserved ??= new Map<string, number>());
function reserve(keys: string[], amount: number) {
  for (const k of keys) reserved.set(k, (reserved.get(k) || 0) + amount);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    for (const k of keys) {
      const next = (reserved.get(k) || 0) - amount;
      if (next > 1e-9) reserved.set(k, next);
      else reserved.delete(k);
    }
  };
}

/* ---------- The refusal ---------- */

// i18n-table: 1 – [German, English] pairs
const HEADS = {
  "person.day.used": ["Dein KI-Kontingent für heute ist aufgebraucht.", "Your AI quota for today is used up."],
  "person.week.used": ["Dein KI-Kontingent für diese Woche ist aufgebraucht.", "Your AI quota for this week is used up."],
  "person.month.used": ["Dein KI-Kontingent für diesen Monat ist aufgebraucht.", "Your AI quota for this month is used up."],
  "person.year.used": ["Dein KI-Kontingent für dieses Jahr ist aufgebraucht.", "Your AI quota for this year is used up."],
  "person.day.cross": ["Für diese Anfrage reicht dein KI-Kontingent für heute nicht mehr.", "Your AI quota for today is not enough for this request."],
  "person.week.cross": ["Für diese Anfrage reicht dein KI-Kontingent für diese Woche nicht mehr.", "Your AI quota for this week is not enough for this request."],
  "person.month.cross": ["Für diese Anfrage reicht dein KI-Kontingent für diesen Monat nicht mehr.", "Your AI quota for this month is not enough for this request."],
  "person.year.cross": ["Für diese Anfrage reicht dein KI-Kontingent für dieses Jahr nicht mehr.", "Your AI quota for this year is not enough for this request."],
  "instance.day.used": ["Das KI-Kontingent dieser Instanz für heute ist aufgebraucht.", "This instance's AI quota for today is used up."],
  "instance.week.used": ["Das KI-Kontingent dieser Instanz für diese Woche ist aufgebraucht.", "This instance's AI quota for this week is used up."],
  "instance.month.used": ["Das KI-Kontingent dieser Instanz für diesen Monat ist aufgebraucht.", "This instance's AI quota for this month is used up."],
  "instance.year.used": ["Das KI-Kontingent dieser Instanz für dieses Jahr ist aufgebraucht.", "This instance's AI quota for this year is used up."],
  "instance.day.cross": ["Für diese Anfrage reicht das KI-Kontingent dieser Instanz für heute nicht mehr.", "This instance's AI quota for today is not enough for this request."],
  "instance.week.cross": ["Für diese Anfrage reicht das KI-Kontingent dieser Instanz für diese Woche nicht mehr.", "This instance's AI quota for this week is not enough for this request."],
  "instance.month.cross": ["Für diese Anfrage reicht das KI-Kontingent dieser Instanz für diesen Monat nicht mehr.", "This instance's AI quota for this month is not enough for this request."],
  "instance.year.cross": ["Für diese Anfrage reicht das KI-Kontingent dieser Instanz für dieses Jahr nicht mehr.", "This instance's AI quota for this year is not enough for this request."],
} as const;
// i18n-table: 1 – [German, English] pairs
const ALTERNATIVES = {
  both: ["Bis dahin kannst du einen eigenen KI-Anbieter (Einstellungen → KI) oder die KI auf dem Gerät nutzen.", "Until then you can use your own AI provider (Settings → AI) or on-device AI."],
  own: ["Bis dahin kannst du einen eigenen KI-Anbieter nutzen (Einstellungen → KI).", "Until then you can use your own AI provider (Settings → AI)."],
  device: ["Bis dahin kannst du die KI auf dem Gerät nutzen.", "Until then you can use on-device AI."],
} as const;

// A refused request: the period that is used up and when it resets.
export class AiQuotaError extends HttpError {
  constructor(
    message: string,
    public quota: { level: "person" | "instance"; period: QuotaPeriod; resetAt: number },
  ) {
    super(429, message);
  }
}
// "Available again from …" (#1276). Upstream writes it in the person's
// clock (`hours`); this UI always shows 24 hours (modules/shared/clock-pref.ts
// clockHours), so callers need not look the person's clock up.
function resetText(resetAt: number, settings: Pick<QuotaSettings, "timeZone">) {
  try {
    return displayDateTime(resetAt, settings.timeZone);
  } catch {
    return new Date(resetAt).toISOString();
  }
}
export function quotaMessage(state: Pick<QuotaPeriodState, "level" | "period" | "used" | "limit" | "resetAt">, settings: Pick<QuotaSettings, "timeZone">, alternatives: { own: boolean; device: boolean }, _hours: ClockHours = null) {
  const [de, en] = HEADS[`${state.level}.${state.period}.${state.used >= state.limit ? "used" : "cross"}`];
  const when = resetText(state.resetAt, settings);
  const alt = alternatives.own && alternatives.device ? ALTERNATIVES.both : alternatives.own ? ALTERNATIVES.own : alternatives.device ? ALTERNATIVES.device : null;
  return [ct(de, en), ct(`Es gilt wieder ab ${when}.`, `It is available again from ${when}.`), alt ? ct(alt[0], alt[1]) : ""].filter(Boolean).join(" ");
}

// The continuation's limit is used up too: AI is off until `resetAt`.
export function afterQuotaMessage(period: QuotaPeriod, model: string, resetAt: number, settings: Pick<QuotaSettings, "timeZone">, alternatives: { own: boolean; device: boolean }, _hours: ClockHours = null) {
  const when = resetText(resetAt, settings);
  const head =
    period === "day"
      ? ct(`Dein KI-Kontingent und die Fortsetzung mit ${model} sind für heute aufgebraucht.`, `Your AI quota and the continuation with ${model} are used up for today.`)
      : period === "week"
        ? ct(`Dein KI-Kontingent und die Fortsetzung mit ${model} sind für diese Woche aufgebraucht.`, `Your AI quota and the continuation with ${model} are used up for this week.`)
        : period === "year"
          ? ct(`Dein KI-Kontingent und die Fortsetzung mit ${model} sind für dieses Jahr aufgebraucht.`, `Your AI quota and the continuation with ${model} are used up for this year.`)
          : ct(`Dein KI-Kontingent und die Fortsetzung mit ${model} sind für diesen Monat aufgebraucht.`, `Your AI quota and the continuation with ${model} are used up for this month.`);
  const alt = alternatives.own && alternatives.device ? ALTERNATIVES.both : alternatives.own ? ALTERNATIVES.own : alternatives.device ? ALTERNATIVES.device : null;
  return [head, ct(`KI ist aus bis ${when}.`, `AI is off until ${when}.`), alt ? ct(alt[0], alt[1]) : ""].filter(Boolean).join(" ");
}

/* ---------- Checking before a request ---------- */

// What a request may do: `release` frees its reservation (call it once the
// usage is recorded); `model`, when set, is the model to send it with
// instead – the person's limit is used up and a rule says to go on with it
// (its usage is recorded with `after: true`).
export type QuotaGrant = { release: () => void; model: string | null };
const free: QuotaGrant = { release: () => {}, model: null };
// Refuses the request when it would cross a limit; else reserves its
// estimate until `release`.
export async function requireQuota(
  user: Pick<Identity, "id" | "isAdmin" | "workflowRun">,
  input: { feature: string; model: string; tokensIn: number; tokensOut: number },
  now = Date.now(),
): Promise<QuotaGrant> {
  const settings = await quotaSettings();
  const rules = await quotaRules(settings.unit);
  if (!rules.length) return free;
  // A workflow run only when the server runs one (modules/workflows/runner.ts),
  // never by the feature name a request carries.
  const workflow = !!user.workflowRun;
  const instance = instanceLimits(rules);
  const checkInstance = hasLimit(instance) && (!workflow || settings.workflowsCountInstance);
  const ai = await instanceAiSettings();
  const personal = workflow ? null : personalLimits(rules, await quotaPerson(user), ai.prices);
  const checkPerson = !!personal && hasLimit(personal.limits);
  if (!checkInstance && !checkPerson) return free;
  const cost = (model: string) => (settings.unit === "tokens" ? input.tokensIn + input.tokensOut : (costOf(ai.prices, model, input.tokensIn, input.tokensOut) ?? 0));
  const estimate = cost(input.model);
  const keys: string[] = [];
  const states: QuotaPeriodState[] = [];
  if (checkPerson) {
    keys.push(`user:${user.id}`);
    states.push(...(await periodStates("person", personal!.limits!, settings, ai.prices, { userId: user.id }, now)).map((s) => ({ ...s, used: s.used + (reserved.get(`user:${user.id}`) || 0) })));
  }
  if (checkInstance) {
    keys.push("instance");
    states.push(...(await periodStates("instance", instance!, settings, ai.prices, { instance: true, workflows: settings.workflowsCountInstance }, now)).map((s) => ({ ...s, used: s.used + (reserved.get("instance") || 0) })));
  }
  // The instance's ceiling first: when both are used up, it is the one that
  // says when AI works again for everyone.
  let refused = states.sort((a, b) => (a.level === b.level ? 0 : a.level === "instance" ? -1 : 1)).find((s) => s.used >= s.limit || s.used + estimate > s.limit);
  // The person's limit is used up, a rule says to go on with another model:
  // only the instance ceiling is checked, with that model's estimate.
  const after = refused?.level === "person" ? activeAfter(personal, ai.provider ? { kind: ai.provider.kind, model: ai.provider.model } : null) : null;
  if (after) {
    const afterEstimate = cost(after);
    const personRefusal = refused!;
    refused = states.find((s) => s.level === "instance" && (s.used >= s.limit || s.used + afterEstimate > s.limit));
    // The continuation's own limit (after the instance: that one says when
    // AI works again for everyone).
    const afterKey = `after:${user.id}`;
    const limited = !refused && hasLimit(personal!.afterLimits);
    if (limited) {
      const spent = (await periodStates("person", personal!.afterLimits!, settings, ai.prices, { afterOf: user.id }, now))
        .map((s) => ({ ...s, used: s.used + (reserved.get(afterKey) || 0) }))
        .find((s) => s.used >= s.limit || s.used + afterEstimate > s.limit);
      if (spent) {
        // AI is back when either the quota or the continuation resets.
        const resetAt = Math.min(spent.resetAt, personRefusal.resetAt);
        throw new AiQuotaError(afterQuotaMessage(spent.period, after, resetAt, settings, { own: ai.userProviders, device: ai.device }), { level: "person", period: spent.period, resetAt });
      }
    }
    if (!refused) return { release: reserve([...(checkInstance ? ["instance"] : []), ...(limited ? [afterKey] : [])], afterEstimate), model: after };
  }
  if (refused) {
    const own = ai.userProviders;
    throw new AiQuotaError(quotaMessage(refused, settings, { own, device: ai.device }), { level: refused.level, period: refused.period, resetAt: refused.resetAt });
  }
  return { release: reserve(keys, estimate), model: null };
}

// The search index (embeddings, modules/ai/providers.ts): only the instance
// ceiling – it belongs to nobody.
export async function requireInstanceQuota(input: { model: string; tokensIn: number }, now = Date.now()): Promise<() => void> {
  const settings = await quotaSettings();
  const limits = instanceLimits(await quotaRules(settings.unit));
  if (!hasLimit(limits)) return () => {};
  const ai = await instanceAiSettings();
  const estimate = settings.unit === "tokens" ? input.tokensIn : (costOf(ai.prices, input.model, input.tokensIn, 0) ?? 0);
  const states = await periodStates("instance", limits!, settings, ai.prices, { instance: true, workflows: settings.workflowsCountInstance }, now);
  const refused = states.find((s) => s.used + (reserved.get("instance") || 0) >= s.limit || s.used + (reserved.get("instance") || 0) + estimate > s.limit);
  if (refused) throw new AiQuotaError(quotaMessage(refused, settings, { own: false, device: false }), { level: "instance", period: refused.period, resetAt: refused.resetAt });
  return reserve(["instance"], estimate);
}

/* ---------- What people see ---------- */

export async function quotaStatus(user: Pick<Identity, "id" | "isAdmin">, source: "instance" | "user" | null, now = Date.now()): Promise<QuotaStatus> {
  const settings = await quotaSettings();
  const ai = await instanceAiSettings();
  const base: QuotaStatus = { applies: false, unit: settings.unit, currency: ai.currency, warnAt: settings.warnAt, timeZone: settings.timeZone, exempt: false, periods: [], low: false, blocked: false };
  const rules = await quotaRules(settings.unit);
  if (!rules.length || source !== "instance") return base;
  const personal = personalLimits(rules, await quotaPerson(user), ai.prices);
  const after = activeAfter(personal, ai.provider ? { kind: ai.provider.kind, model: ai.provider.model } : null);
  const periods = [
    ...(hasLimit(personal.limits) ? await periodStates("person", personal.limits!, settings, ai.prices, { userId: user.id }, now) : []),
    ...(hasLimit(instanceLimits(rules)) ? await periodStates("instance", instanceLimits(rules)!, settings, ai.prices, { instance: true, workflows: settings.workflowsCountInstance }, now) : []),
  ];
  // The continuation and its own limit.
  let afterStatus: QuotaAfterStatus | null = null;
  if (after) {
    const states = hasLimit(personal.afterLimits) ? await periodStates("person", personal.afterLimits!, settings, ai.prices, { afterOf: user.id }, now) : [];
    const tight = tightest(states);
    const used = tight ? tight.used : amountOf(await usageSince(periodBounds("month", now, settings.timeZone, settings.weekStart).start, { afterOf: user.id }), settings.unit, ai.prices);
    afterStatus = { model: after, limit: tight?.limit ?? null, used, left: tight?.left ?? null, period: tight?.period ?? null, resetAt: tight?.resetAt ?? null, periods: states };
  }
  // A personal period that is used up only stops AI when there is no
  // continuation, or when the continuation's limit is used up as well.
  const personSpent = periods.some((p) => p.level === "person" && p.used >= p.limit);
  const afterSpent = !!afterStatus?.periods.some((p) => p.used >= p.limit);
  const afterLow = !!afterStatus?.periods.some((p) => p.limit <= 0 || p.used / p.limit >= settings.warnAt / 100);
  return {
    ...base,
    applies: periods.length > 0,
    exempt: personal.exempt,
    periods,
    low: periods.some((p) => (p.level === "instance" || !after) && (p.limit <= 0 || p.used / p.limit >= settings.warnAt / 100)) || (personSpent && afterLow),
    blocked: periods.some((p) => (p.level === "instance" || !after) && p.used >= p.limit) || (personSpent && afterSpent),
    after: afterStatus,
  };
}

// The instance's AI today, for the administrators' cockpit widget
// (modules/mobile/mobile-widget-cockpit.ts): the tokens of every kind counted today
// (the quota's day and zone) and how much of the instance ceiling's
// tightest period is used (0..1; null without an instance limit). Numbers
// only, nobody's name.
export async function instanceQuotaToday(now = Date.now()) {
  const settings = await quotaSettings();
  const ai = await instanceAiSettings();
  const rules = await quotaRules(settings.unit).catch((): QuotaRule[] => []);
  const day = quotaDay(now, settings.timeZone);
  const u = aiQuotaUsageTable;
  const [row] = await orm
    .select({ n: sql<number>`coalesce(sum(${u.tokens_in}+${u.tokens_out}),0)` })
    .from(u)
    .where(eq(u.day, day));
  const limits = instanceLimits(rules);
  const states = hasLimit(limits) ? await periodStates("instance", limits!, settings, ai.prices, { instance: true, workflows: settings.workflowsCountInstance }, now) : [];
  const share = states.length ? Math.max(...states.map((s) => (s.limit > 0 ? s.used / s.limit : 1))) : null;
  return { tokensToday: Number(row?.n || 0), budgetShare: share === null ? null : Math.round(share * 1000) / 1000 };
}

/* ---------- Notifications for administrators ---------- */

// Stored in German like every notification; modules/i18n/i18n-errors.ts has the
// other languages.
const PERIOD_WORDS = { day: "heute", week: "diese Woche", month: "diesen Monat", year: "dieses Jahr" } satisfies Record<QuotaPeriod, string>;
export const instanceAlertText = (period: QuotaPeriod, level: number, resetDay: string) =>
  level >= 100
    ? `Das KI-Kontingent der Instanz für ${PERIOD_WORDS[period]} ist aufgebraucht – bis ${resetDay} ist KI über den Anbieter der Instanz gesperrt.`
    : `Das KI-Kontingent der Instanz für ${PERIOD_WORDS[period]} ist zu ${level} % verbraucht.`;

// Once per period and level (warnAt, then 100 %) – across instances too:
// the row only moves up.
async function alertInstance(settings: QuotaSettings, now: number) {
  const rules = await quotaRules(settings.unit);
  const limits = instanceLimits(rules);
  if (!hasLimit(limits)) return;
  const ai = await instanceAiSettings();
  for (const state of await periodStates("instance", limits!, settings, ai.prices, { instance: true, workflows: settings.workflowsCountInstance }, now)) {
    const share = state.limit > 0 ? state.used / state.limit : 1;
    const level = share >= 1 ? 100 : share >= settings.warnAt / 100 ? settings.warnAt : 0;
    if (!level) continue;
    const { start, end } = periodBounds(state.period, now, settings.timeZone, settings.weekStart);
    const key = `${state.period}:${start}`;
    const al = aiQuotaAlertsTable;
    const moved = await changes(
      orm
        .insert(al)
        .values({ period_key: key, level, at: now })
        .onConflictDoUpdate({ target: al.period_key, set: { level: excluded("level"), at: excluded("at") }, setWhere: sql`${al.level} < ${excluded("level")}` }),
    );
    if (!moved) continue;
    const { adminUserIds } = await import("@/modules/auth/auth");
    for (const admin of await adminUserIds())
      await orm.insert(notificationsTable).values({ id: id(), user_id: admin, body: instanceAlertText(state.period, level, end), kind: "ai_quota", link: "#settings/instance/ai/quotas" });
    try {
      await dispatchPushNow();
    } catch {}
  }
  // Old periods' rows go.
  await orm.delete(aiQuotaAlertsTable).where(lt(aiQuotaAlertsTable.at, now - QUOTA_KEEP_DAYS * DAY));
}

/* ---------- Administration ---------- */

// A model to go on with after the quota (null: AI stops).
// A model name as providers spell them (also Ollama's "name:tag" and
// OpenRouter's "vendor/model").
export const MODEL_NAME = /^[\w.\-:/@]+$/;
export const afterSchema = z.string().trim().max(200).regex(MODEL_NAME, "Ungültiger Modellname.").nullable().optional();
// The models of the instance's provider to choose from: its default, the
// price list and the models of the model rules for this provider kind.
export async function instanceModelOptions(kind: string | null, ruleModels?: { kind: string; model: string }[]) {
  const ai = await instanceAiSettings();
  const rules = ruleModels ?? (await orm.select({ kind: aiModelRulesTable.kind, model: aiModelRulesTable.model }).from(aiModelRulesTable));
  const list = [ai.provider?.model || "", ...ai.prices.map((p) => p.model), ...rules.filter((r) => r.kind === kind).map((r) => r.model)];
  return [...new Set(list.map((m) => m.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
// The model after the quota as stored: one of the options, with the kind.
export async function checkedAfter(model: string | null | undefined): Promise<QuotaAfter | null> {
  if (!model) return null;
  const provider = (await instanceAiSettings()).provider;
  if (!provider?.model.trim()) throw new HttpError(409, "Bitte zuerst einen KI-Anbieter der Instanz einrichten (Einstellungen → Instanz → KI).");
  if (!(await instanceModelOptions(provider.kind)).includes(model)) throw new HttpError(400, "Dieses Modell ist für die Instanz nicht vorgesehen.");
  return { model, kind: provider.kind };
}
const saveInput = z.object({
  settings: quotaSettingsSchema.partial().optional(),
  rules: z
    .array(z.object({ scope: z.enum(QUOTA_SCOPES), target: z.string().trim().max(210).default(""), exempt: z.boolean().default(false), limits: limitsSchema.default({}), after: afterSchema, afterLimits: limitsSchema.nullable().optional() }))
    .max(5000)
    .optional(),
});
export async function storeQuotaConfig(user: Identity, raw: z.input<typeof saveInput>) {
  requireAdmin(user);
  const b = saveInput.parse(raw);
  const current = await quotaSettings();
  const next: QuotaSettings = { ...current, ...Object.fromEntries(Object.entries(b.settings || {}).filter(([, v]) => v !== undefined)) };
  const ai = await instanceAiSettings();
  if (next.unit === "cost" && !ai.prices.length) throw new HttpError(400, "Kostengrenzen brauchen Preise je Modell (Einstellungen → Instanz → KI → Preise).");
  let rules = b.rules ?? null;
  // Another unit: numbers of the old one mean nothing – limits start empty
  // (exemptions stay), unless new rules come along.
  if (next.unit !== current.unit && !rules) rules = (await quotaRules(current.unit)).map((r) => ({ ...r, limits: {} }));
  const afters = new Map<string, QuotaAfter | null>();
  if (rules) {
    const seen = new Set<string>();
    for (const r of rules) {
      if (r.scope === "instance" || r.scope === "default") {
        r.target = "";
        r.exempt = false;
      }
      if (r.scope === "instance" || r.exempt) r.after = null;
      await requireTarget(r.scope, r.target);
      const key = `${r.scope}|${r.target}`;
      if (seen.has(key)) throw new HttpError(400, "Eine Grenze ist doppelt eingetragen.");
      seen.add(key);
      afters.set(key, await checkedAfter(r.after));
    }
  }
  await orm
    .insert(instanceSettingsTable)
    .values({ key: SETTING_KEY, value: JSON.stringify(next) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: excluded("value") } });
  if (rules) {
    await orm.delete(quotaRulesT);
    for (const r of rules) {
      const limits = cleanLimits(r.limits, next.unit);
      // Nothing to say: no row (instance and default without numbers).
      if (!r.exempt && !hasLimit(limits) && (r.scope === "instance" || r.scope === "default")) continue;
      const after = afters.get(`${r.scope}|${r.target}`) ?? null;
      // Only with a model to go on with; after a unit change it starts
      // empty (unless the rules came along in the new unit).
      const afterLimits = after && (next.unit === current.unit || b.rules) ? cleanLimits(r.afterLimits ?? {}, next.unit) : {};
      await orm.insert(quotaRulesT).values({
        scope: r.scope,
        target: r.target,
        exempt: r.exempt ? 1 : 0,
        limits: JSON.stringify(limits),
        after_model: after?.model ?? null,
        after_kind: after?.kind ?? null,
        after_limits: hasLimit(afterLimits) ? JSON.stringify(afterLimits) : null,
        updated_at: Date.now(),
      });
    }
  }
  await audit(user.id, "admin.aiQuotas", "instance", JSON.stringify({ unit: next.unit, rules: rules ? rules.length : undefined }));
}
