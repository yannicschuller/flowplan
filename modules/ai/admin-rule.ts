// The AI of one person, workspace group or role as the administration edits
// it in place – the "KI" part of a person's details (Administration →
// Benutzer), of a workspace's group dialog and of a row of the limits table
// (Administration → KI → Kontingente): the model (modules/ai/model-policy.ts)
// and the quota limits. The limits are the rules of the quota table
// (ai_quota_rules, modules/ai/quota.ts) – the same rows, no second store.
//
// GET /api/ai/admin/rule?scope=user&target=… (aiRuleView) and the command
// admin.aiRule (saveAiRule); administrators only, every change audited.
import { z } from "zod";
import { and, asc, eq, gte, inArray, isNull, like, lt, not, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiQuotaUsageTable } from "@/modules/platform/db-schema/ai-quota-usage";
import { aiModelRulesTable } from "@/modules/platform/db-schema/ai-model-rules";
import { aiQuotaRulesTable } from "@/modules/platform/db-schema/ai-quota-rules";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import { costOf, instanceAiSettings } from "./settings";
import { activeAfter, afterSchema, amountOf, checkedAfter, cleanLimits, instanceLimits, instanceModelOptions, limitsSchema, MODEL_NAME, notGuest, requireTarget, periodBounds, personalLimits, quotaPerson, quotaRules, quotaSettings, storeQuotaConfig, type PersonalLimits, type UsageRow } from "./quota";
import { allGroupKeys, groupChoices } from "@/modules/auth/person-groups";
import { directoryName, isDirectoryKey } from "@/modules/instance/group-keys";
import { allowedByRule, chooseModel, choiceRanges, modelRules } from "./model-policy";
import { MODEL_DEFAULTS, MODEL_RULE_SCOPES, QUOTA_PERIODS, type ModelPolicy, type ModelRule, type QuotaPeriod, type QuotaRole, type QuotaLimits } from "@/modules/shared/quota-shared";

const target = z.string().trim().min(1).max(210);
const scopeInput = z.object({ scope: z.enum(MODEL_RULE_SCOPES), target });
const excluded = (column: string) => sql.raw(`excluded."${column}"`);
// A group's name with its workspace's (null: a group of no workspace).
const groupNames = () =>
  orm.select({ id: groupsTable.id, name: groupsTable.name, workspace: workspacesTable.name }).from(groupsTable).leftJoin(workspacesTable, eq(workspacesTable.id, groupsTable.workspace_id));


// Models to offer: the instance's default, the models of the price list and
// of the rules for the instance's provider kind (the provider's own list is
// fetched in the browser on demand: POST /api/ai/admin/models).
export async function modelOptions(kind: string | null, rules?: ModelRule[]) {
  return await instanceModelOptions(kind, rules ?? (await modelRules()));
}
// A group's or role's own rule as it applies to its members (#538): its
// model, and with "Bis … – frei wählbar" the models they may pick.
function rulePolicy(rule: ModelRule | null, scope: "group" | "role", id: string, provider: { kind: string; model: string }, options: string[], prices: Parameters<typeof allowedByRule>[2]): ModelPolicy {
  if (!rule || rule.kind !== provider.kind || !rule.model) return { model: provider.model, source: "instance", target: null, default: provider.model };
  const allowed = allowedByRule(rule, options, prices);
  if (allowed.length < 2) return { model: rule.model, source: scope, target: id, default: provider.model };
  // "Standard: kleinstes Modell": the cheapest of the set is the default.
  const smallest = rule.defaultModel === "smallest";
  const standard = smallest ? allowed[allowed.length - 1] : rule.model;
  return { model: standard, source: scope, target: id, default: provider.model, allowed, standard, ...(smallest && { smallest: true }) };
}

export type AiRuleUsage = { period: QuotaPeriod; used: number; limit: number | null; resetAt: number };

export async function aiRuleView(user: Identity, raw: { scope: string | null; target: string | null }, now = Date.now()) {
  requireAdmin(user);
  const { scope, target: id } = scopeInput.parse(raw);
  await requireTarget(scope, id);
  const settings = await quotaSettings();
  const ai = await instanceAiSettings();
  const rules = await quotaRules(settings.unit);
  const models = await modelRules();
  const provider = ai.provider?.model.trim() ? { kind: ai.provider.kind, model: ai.provider.model } : null;
  const ownQuota = rules.find((r) => r.scope === scope && r.target === id) ?? null;
  const ownModel = models.find((r) => r.scope === scope && r.target === id) ?? null;
  const options = await modelOptions(provider?.kind ?? null, models);
  // Whose usage: the person, or the members of a group (the role: nobody –
  // a role has no fixed member list here).
  let people: string[] = [];
  let members: number | null = null;
  let inheritedQuota: PersonalLimits | null = null,
    effectiveQuota: PersonalLimits | null = null;
  let inheritedModel: ModelPolicy | null = null,
    effectiveModel: ModelPolicy | null = null;
  const names = new Map<string, string>();
  if (scope === "user") {
    const { adminUserIds } = await import("@/modules/auth/auth");
    const who = await quotaPerson({ id, isAdmin: (await adminUserIds()).includes(id) });
    people = [id];
    inheritedQuota = personalLimits(
      rules.filter((r) => !(r.scope === "user" && r.target === id)),
      who,
      ai.prices,
    );
    effectiveQuota = personalLimits(rules, who, ai.prices);
    if (provider) {
      inheritedModel = chooseModel(
        models.filter((r) => !(r.scope === "user" && r.target === id)),
        who,
        provider,
        ai.prices,
        options,
      );
      effectiveModel = chooseModel(models, who, provider, ai.prices, options);
    }
    for (const g of await groupNames().where(inArray(groupsTable.id, orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, id)))))
      names.set(g.id, `${g.workspace ?? "–"} · ${g.name}`);
    for (const key of who.groups) if (isDirectoryKey(key)) names.set(key, directoryName(key));
  } else if (scope === "group") {
    people = isDirectoryKey(id)
      ? [...(await allGroupKeys())].filter(([, keys]) => keys.includes(id)).map(([userId]) => userId)
      : (await orm.select({ user_id: groupMembersTable.user_id }).from(groupMembersTable).where(eq(groupMembersTable.group_id, id))).map((m) => m.user_id);
    members = people.length;
    if (provider) effectiveModel = rulePolicy(ownModel, "group", id, provider, options, ai.prices);
  } else if (provider) effectiveModel = rulePolicy(ownModel, "role", id, provider, options, ai.prices);
  // Usage of every period (also without a limit), in the quota's unit.
  const bounds = QUOTA_PERIODS.map((p) => ({ p, ...periodBounds(p, now, settings.timeZone, settings.weekStart) }));
  const since = bounds.reduce((a, b) => (b.start < a ? b.start : a), bounds[0].start);
  const rows: Pick<UsageRow, "day" | "model" | "tokens_in" | "tokens_out">[] = [];
  for (let i = 0; i < people.length; i += 500) {
    const slice = people.slice(i, i + 500);
    const u = aiQuotaUsageTable;
    rows.push(
      ...(await orm
        .select({ day: u.day, model: u.model, tokens_in: sql<number>`sum(${u.tokens_in})`, tokens_out: sql<number>`sum(${u.tokens_out})` })
        .from(u)
        .where(and(gte(u.day, since), eq(u.kind, "person"), inArray(u.user_id, slice)))
        .groupBy(u.day, u.model)),
    );
  }
  const limitsNow = scope === "user" ? (effectiveQuota?.exempt ? null : effectiveQuota?.limits) : ownQuota && !ownQuota.exempt ? ownQuota.limits : null;
  const usage: AiRuleUsage[] = bounds.map(({ p, start, resetAt }) => ({
    period: p,
    used: amountOf(
      rows.filter((r) => r.day >= start),
      settings.unit,
      ai.prices,
    ),
    limit: limitsNow?.[p] ?? null,
    resetAt,
  }));
  for (const source of [effectiveModel, inheritedModel])
    if (source?.source === "group" && source.target && !names.has(source.target)) {
      if (isDirectoryKey(source.target)) names.set(source.target, directoryName(source.target));
      else {
        const [g] = await groupNames().where(eq(groupsTable.id, source.target)).limit(1);
        if (g) names.set(source.target, `${g.workspace ?? "–"} · ${g.name}`);
      }
    }
  return {
    scope,
    target: id,
    provider,
    unit: settings.unit,
    currency: ai.currency,
    priced: ai.prices.length > 0,
    members,
    quota: { own: ownQuota, inherited: inheritedQuota, effective: effectiveQuota, after: scope === "user" ? activeAfter(effectiveQuota, provider) : null },
    usage,
    model: {
      own: ownModel,
      // A rule for another provider kind than the instance's: inactive.
      active: !!ownModel && !!provider && ownModel.kind === provider.kind,
      inherited: inheritedModel,
      effective: effectiveModel,
      options,
      // Per model: what "Bis … – frei wählbar" allows (#538).
      ranges: choiceRanges(options, ai.prices),
    },
    groupNames: Object.fromEntries(names),
  };
}
export type AiRuleView = Awaited<ReturnType<typeof aiRuleView>>;

const saveInput = scopeInput.extend({
  // Absent: unchanged; null: no own model (inherited); '' (people only):
  // the instance's default whatever their groups say.
  model: z.string().trim().max(200).regex(MODEL_NAME, "Ungültiger Modellname.").or(z.literal("")).nullable().optional(),
  // With a model of a group or role: "up to this model, your choice"
  // (#538); absent or false: exactly this model. Never for a person.
  choice: z.boolean().optional(),
  // With the choice: the members' default until they pick a model –
  // "smallest" or "largest" (the most capable). Absent: as the rule had it
  // (a new rule: "largest").
  defaultModel: z.enum(MODEL_DEFAULTS).optional(),
  // Absent: unchanged; null: no own limits (inherited); else the rule of
  // the quota table for this target.
  // afterLimits: the continuation's limit (absent: kept as it is).
  quota: z.object({ exempt: z.boolean().default(false), limits: limitsSchema.default({}), after: afterSchema, afterLimits: limitsSchema.nullable().optional() }).nullable().optional(),
});

type RuleAudit = {
  scope: ModelRule["scope"];
  choice?: boolean;
  defaultModel?: ModelRule["defaultModel"];
  model?: string;
  after?: string;
  quota?: "inherited" | "exempt" | QuotaLimits;
};

// admin.aiRule: the model and/or the limits of one person, group or role.
export async function saveAiRule(user: Identity, raw: Partial<z.input<typeof saveInput>>) {
  requireAdmin(user);
  const b = saveInput.parse(raw);
  await requireTarget(b.scope, b.target);
  const detail: RuleAudit = { scope: b.scope };
  if (b.model !== undefined) {
    const m = aiModelRulesTable;
    if (b.model === null) await orm.delete(m).where(and(eq(m.scope, b.scope), eq(m.target, b.target)));
    else {
      if (b.model === "" && b.scope !== "user") throw new HttpError(400, "Für Gruppen und Rollen gibt es kein eigenes „Standard der Instanz“ – entferne das Modell stattdessen.");
      const provider = (await instanceAiSettings()).provider;
      if (!provider?.model.trim()) throw new HttpError(409, "Bitte zuerst einen KI-Anbieter der Instanz einrichten (Einstellungen → Instanz → KI).");
      const choice = !!b.choice && b.scope !== "user" && !!b.model;
      // The default of the choice: given, else as the rule had it. Stored
      // as 'smallest' or NULL (the most capable, as every older rule).
      const before = choice && !b.defaultModel ? (await orm.select({ choice: m.choice, default_model: m.default_model }).from(m).where(and(eq(m.scope, b.scope), eq(m.target, b.target))).limit(1))[0] : null;
      const defaultModel = choice && (b.defaultModel ? b.defaultModel === "smallest" : !!before?.choice && before.default_model === "smallest") ? "smallest" : null;
      await orm
        .insert(m)
        .values({ scope: b.scope, target: b.target, model: b.model, kind: provider.kind, choice: choice ? 1 : 0, default_model: defaultModel, updated_at: Date.now() })
        .onConflictDoUpdate({
          target: [m.scope, m.target],
          set: { model: excluded("model"), kind: excluded("kind"), choice: excluded("choice"), default_model: excluded("default_model"), updated_at: excluded("updated_at") },
        });
      if (choice) detail.choice = true;
      if (defaultModel) detail.defaultModel = defaultModel;
    }
    detail.model = b.model === null ? "inherited" : b.model || "instance-default";
  }
  if (b.quota !== undefined) {
    const q = aiQuotaRulesTable;
    if (b.quota === null) await orm.delete(q).where(and(eq(q.scope, b.scope), eq(q.target, b.target)));
    else {
      const { unit } = await quotaSettings();
      const limits = cleanLimits(b.quota.exempt ? {} : b.quota.limits, unit);
      const after = b.quota.exempt ? null : await checkedAfter(b.quota.after);
      // The continuation's limit: given, or kept – gone without a model.
      const given = b.quota.afterLimits === undefined ? undefined : cleanLimits(b.quota.afterLimits ?? {}, unit);
      const afterLimits = after ? (given === undefined ? undefined : Object.keys(given).length ? JSON.stringify(given) : null) : null;
      await orm
        .insert(q)
        .values({
          scope: b.scope,
          target: b.target,
          exempt: b.quota.exempt ? 1 : 0,
          limits: JSON.stringify(limits),
          after_model: after?.model ?? null,
          after_kind: after?.kind ?? null,
          after_limits: afterLimits ?? null,
          updated_at: Date.now(),
        })
        .onConflictDoUpdate({
          target: [q.scope, q.target],
          set: {
            exempt: excluded("exempt"),
            limits: excluded("limits"),
            after_model: excluded("after_model"),
            after_kind: excluded("after_kind"),
            ...(afterLimits !== undefined && { after_limits: excluded("after_limits") }),
            updated_at: excluded("updated_at"),
          },
        });
      if (after) detail.after = after.model;
    }
    detail.quota = b.quota === null ? "inherited" : b.quota.exempt ? "exempt" : cleanLimits(b.quota.limits, (await quotaSettings()).unit);
  }
  await audit(user.id, "admin.aiRule", b.target, JSON.stringify(detail));
  return await aiRuleView(user, { scope: b.scope, target: b.target });
}

// The model column of the limits table and the person table (Administration
// → KI → Kontingente): the rules, the instance's default, the options and,
// per person, what applies.
async function quotaModelView(people: { id: string; roles: QuotaRole[]; groups: string[] }[]) {
  const ai = await instanceAiSettings();
  const models = await modelRules();
  const provider = ai.provider?.model.trim() ? { kind: ai.provider.kind, model: ai.provider.model } : null;
  const options = await modelOptions(provider?.kind ?? null, models);
  return {
    provider,
    modelRules: models.map((r) => ({ ...r, active: !!provider && r.kind === provider.kind })),
    modelOptions: options,
    modelRanges: choiceRanges(options, ai.prices),
    effective: new Map(people.map((p) => [p.id, provider ? chooseModel(models, { userId: p.id, roles: p.roles, groups: p.groups }, provider, ai.prices, options) : null])),
  };
}

type PersonRow = { id: string; name: string; email: string };
// Administration → KI → Kontingente: settings, rules, and the usage of the
// chosen period per person (with their limits), group and model.
export async function adminQuotaView(period: QuotaPeriod = "month", now = Date.now()) {
  const settings = await quotaSettings();
  const ai = await instanceAiSettings();
  const rules = await quotaRules(settings.unit);
  const { start, end, resetAt } = periodBounds(period, now, settings.timeZone, settings.weekStart);
  const usage = aiQuotaUsageTable;
  const rows: UsageRow[] = await orm
    .select({ day: usage.day, model: usage.model, kind: usage.kind, user_id: usage.user_id, tokens_in: sql<number>`sum(${usage.tokens_in})`, tokens_out: sql<number>`sum(${usage.tokens_out})` })
    .from(usage)
    .where(and(gte(usage.day, start), lt(usage.day, end)))
    .groupBy(usage.day, usage.model, usage.kind, usage.user_id);
  const u = usersTable;
  const people: PersonRow[] = await orm
    .select({ id: u.id, name: u.name, email: u.email })
    .from(u)
    .where(and(eq(u.disabled, 0), isNull(u.demo_until), not(like(u.subject, "deleted:%"))))
    .orderBy(asc(u.name))
    .limit(5000);
  const { adminUserIds } = await import("@/modules/auth/auth");
  const admins = new Set(await adminUserIds());
  const groupsOf = await allGroupKeys();
  const full = new Set((await orm.selectDistinct({ user_id: membersTable.user_id }).from(membersTable).where(notGuest())).map((r) => r.user_id));
  const groups = await groupChoices(rules.filter((r) => r.scope === "group").map((r) => r.target));
  const membersOf = new Map<string, string[]>();
  for (const [userId, keys] of groupsOf) for (const key of keys) membersOf.set(key, [...(membersOf.get(key) || []), userId]);
  const personal = rows.filter((r) => r.kind === "person");
  const usedBy = new Map<string, typeof rows>();
  for (const r of personal) usedBy.set(r.user_id, [...(usedBy.get(r.user_id) || []), r]);
  const tokens = (list: UsageRow[]) => list.reduce((n, r) => n + Number(r.tokens_in) + Number(r.tokens_out), 0);
  const priced = (list: UsageRow[]) => (ai.prices.length ? amountOf(list, "cost", ai.prices) : null);
  const personView = people.map((p) => {
    const roles: QuotaRole[] = [...(admins.has(p.id) ? (["admin"] as const) : []), ...(!full.has(p.id) ? (["guest"] as const) : [])];
    const limits = personalLimits(rules, { userId: p.id, roles, groups: groupsOf.get(p.id) || [] }, ai.prices);
    const mine = usedBy.get(p.id) || [];
    return { ...p, groups: groupsOf.get(p.id) || [], roles, limits: limits.limits, exempt: limits.exempt, source: limits.source, after: activeAfter(limits, ai.provider ? { kind: ai.provider.kind, model: ai.provider.model } : null), used: amountOf(mine, settings.unit, ai.prices), tokens: tokens(mine), cost: priced(mine), limit: limits.limits?.[period] ?? null };
  });
  const instanceRows = rows.filter((r) => r.kind !== "workflow" || settings.workflowsCountInstance);
  const models = new Map<string, UsageRow[]>();
  for (const r of rows) models.set(r.model, [...(models.get(r.model) || []), r]);
  const usedModels = [...models.keys()].filter(Boolean);
  // The model per person, group and role (modules/ai/model-policy.ts) beside the limits.
  const model = await quotaModelView(personView);
  return {
    model: { provider: model.provider, rules: model.modelRules, options: model.modelOptions, ranges: model.modelRanges },
    settings,
    currency: ai.currency,
    priced: ai.prices.length > 0,
    // Used models without a price: they count 0 towards cost limits.
    missingPrices: settings.unit === "cost" ? usedModels.filter((m) => costOf(ai.prices, m, 0, 0) === null) : [],
    rules,
    period,
    start,
    resetAt,
    instance: { limit: instanceLimits(rules)?.[period] ?? null, used: amountOf(instanceRows, settings.unit, ai.prices), tokens: tokens(instanceRows), cost: priced(instanceRows) },
    workflows: { tokens: tokens(rows.filter((r) => r.kind === "workflow")) },
    people: personView.map((p) => ({ ...p, model: model.effective.get(p.id) ?? null })),
    groups: groups.map((g) => {
      const members = new Set(membersOf.get(g.id) || []);
      const list = personal.filter((r) => members.has(r.user_id));
      return { ...g, members: Math.max(members.size, g.members), used: amountOf(list, settings.unit, ai.prices), tokens: tokens(list), cost: priced(list) };
    }),
    models: [...models].map(([model, list]) => ({ model, used: amountOf(list, settings.unit, ai.prices), tokens: tokens(list), cost: priced(list), priced: costOf(ai.prices, model, 0, 0) !== null })),
  };
}
export async function saveQuotaConfig(user: Identity, raw: Parameters<typeof storeQuotaConfig>[1]) {
  await storeQuotaConfig(user, raw);
  return await adminQuotaView();
}

export type AdminQuotaView = Awaited<ReturnType<typeof adminQuotaView>>;
// GET /api/ai/admin/quotas: administrators only.
export async function adminQuotas(user: Identity, period: QuotaPeriod) {
  requireAdmin(user);
  return await adminQuotaView(period);
}
