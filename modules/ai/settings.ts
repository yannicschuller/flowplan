// Stored AI settings: the instance's (Administration → KI) and each
// person's (Settings → KI). API keys are kept only sealed (modules/platform/secrets.ts)
// in their own columns, are written but never read back by any view, and
// are deleted whenever the provider's kind or address changes – a stored
// key can never be sent to another host.
//
// Environment variables are the defaults until an administrator saves:
//   FLOWPLAN_AI=on                      master switch
//   FLOWPLAN_AI_PROVIDER=ollama|openai|anthropic|gemini
//   FLOWPLAN_AI_BASE_URL / OLLAMA_URL   address of the provider
//   FLOWPLAN_AI_MODEL, FLOWPLAN_AI_EMBEDDING_MODEL
//   FLOWPLAN_AI_REASONING_EFFORT        OpenAI-compatible only: reasoning_effort
//                                       of every chat request (none, low, …)
//   FLOWPLAN_AI_API_KEY / _FILE         never stored; used only while the
//                                       provider equals the one from the environment
//   FLOWPLAN_AI_ACCESS=everyone|selected, FLOWPLAN_AI_GUESTS=on,
//   FLOWPLAN_AI_USER_PROVIDERS=on, FLOWPLAN_AI_FEATURES=write,summarize,…
//   FLOWPLAN_AI_SEMANTIC_SEARCH=on      semantic search ("ask") with the
//                                       instance's embedding model
//   FLOWPLAN_AI_DEVICE=off              no on-device AI in the apps (Apple's
//                                       model; on unless switched off)
//   FLOWPLAN_AI_TOKENS=off              API tokens never reach AI and
//                                       transcription, even with the
//                                       "KI und Transkription" permission
//   FLOWPLAN_AI_INSTRUCTIONS / _FILE    custom instructions added to every
//                                       request with the instance's provider
//                                       (#1457, modules/ai/instructions.ts)
import { readFileSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiInstanceTable } from "@/modules/platform/db-schema/ai-instance";
import { aiUserPolicyTable } from "./db-schema/ai-user-policy";
import { aiUserSettingsTable } from "@/modules/platform/db-schema/ai-user-settings";
import { usersTable } from "@/modules/platform/db-schema/users";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import { AI_DEFAULTS, DEVICE_AI_MODES, FEATURE_DEFAULTS, withoutDerivedFeatures, type AiFeature, type AiProviderKind } from "@/modules/shared/features";
import { keyHint, openSecret, sealSecret, secretsKeySource } from "@/modules/platform/secrets";
import { userAiKeyAad } from "@/modules/platform/sealed-values";
import { checkAiUrl } from "./transport";
import { aiFeatureFlags, aiProviderSchema, userAiSettings, userRow, userSchema, type AiProviderSettings, type AiUserSettings, type Row } from "@/modules/instance/ai-user-settings";
import { AI_CURRENCIES, aiInstanceSchema, aiInstructionsSchema, aiPriceSchema, envInstructions, envProvider, instanceAiSettings, instanceRow, type AiInstanceSettings, type AiPrice } from "@/modules/instance/ai-instance-settings";

export { aiFeatureFlags, aiProviderSchema, userAiSettings, type AiProviderSettings, type AiUserSettings };
// The instance settings read: modules/instance/ai-instance-settings.ts.
export { AI_CURRENCIES, aiInstanceSchema, aiInstructionsSchema, aiPriceSchema, instanceAiSettings, type AiInstanceSettings, type AiPrice };

// The cost of tokens of a model with its price per million tokens; null
// without a price. Model names compare ignoring case and the "models/" prefix.
export const priceKey = (model: string) => model.trim().toLowerCase().replace(/^models\//, "");
export function costOf(prices: AiPrice[], model: string, tokensIn: number, tokensOut: number): number | null {
  const key = priceKey(model);
  const price = key ? prices.find((p) => priceKey(p.model) === key) : undefined;
  return price ? (tokensIn / 1e6) * price.input + (tokensOut / 1e6) * price.output : null;
}
// How capable a model counts: its price for a million tokens in and out,
// -1 without one (unpriced below priced).
export const priceRank = (prices: AiPrice[], model: string) => costOf(prices, model, 1e6, 1e6) ?? -1;

// API keys go into HTTP headers: printable ASCII only, no spaces.
const apiKeySchema = z.string().trim().min(8).max(1000).regex(/^[\x21-\x7e]+$/, "Ungültiger API-Schlüssel.");
const sameEndpoint = (a: AiProviderSettings, b: AiProviderSettings) =>
  a.kind === b.kind && normalizeUrl(a.kind, a.baseUrl) === normalizeUrl(b.kind, b.baseUrl);
export const normalizeUrl = (kind: AiProviderKind, url: string) => (url.trim() || AI_DEFAULTS[kind].baseUrl).replace(/\/+$/, "").toLowerCase();

// ---- Environment ----

function envKey(): string {
  let key = process.env.FLOWPLAN_AI_API_KEY?.trim() || "";
  const file = process.env.FLOWPLAN_AI_API_KEY_FILE?.trim();
  if (!key && file)
    try {
      key = readFileSync(file, "utf8").trim();
    } catch {
      console.error("FLOWPLAN_AI_API_KEY_FILE kann nicht gelesen werden.");
    }
  return key;
}

// ---- Instance ----

const INSTANCE_KEY_AAD = "ai-key:instance";
const ai = aiInstanceTable;
export const featureAllowed = (settings: AiInstanceSettings, feature: AiFeature) => settings.features[feature] !== false;
// The feature switches as saved (without those that only follow another).
function storedFeatures(config: string | undefined): object | undefined {
  try {
    const saved: z.JSONType = JSON.parse(config || "{}");
    if (!z.util.isObject(saved)) return undefined;
    const features = saved.features;
    return z.util.isObject(features) || Array.isArray(features) ? features : undefined;
  } catch {
    return undefined;
  }
}

// The instance key: stored (sealed) or from the environment while the
// provider is the environment's one.
export async function instanceKey(): Promise<{ key: string; source: "stored" | "env" | null; unreadable: boolean }> {
  const row = await instanceRow();
  if (row?.key_cipher) {
    try {
      return { key: openSecret(row.key_cipher, INSTANCE_KEY_AAD), source: "stored", unreadable: false };
    } catch {
      return { key: "", source: "stored", unreadable: true };
    }
  }
  const provider = (await instanceAiSettings()).provider,
    env = envProvider(),
    key = envKey();
  if (key && provider && env && sameEndpoint(provider, env)) return { key, source: "env", unreadable: false };
  return { key: "", source: null, unreadable: false };
}

// The key after a save: a new one sealed (only with a provider), null
// removes it, absent keeps it; another kind or address drops the stored key,
// so a key never goes to another host.
function nextKey(row: Pick<Row, "key_cipher" | "key_hint"> | undefined, apiKey: string | null | undefined, before: AiProviderSettings | null, after: AiProviderSettings | null, aad: string) {
  if (apiKey != null) {
    if (!after) throw new HttpError(400, "Bitte zuerst einen KI-Anbieter wählen.");
    return { cipher: sealSecret(apiKey, aad), hint: keyHint(apiKey), change: "replaced" as const };
  }
  const moved = !!row?.key_cipher && (!after || !before || !sameEndpoint(after, before));
  if (moved || apiKey === null) return { cipher: null, hint: "", change: "removed" as const };
  return { cipher: row?.key_cipher ?? null, hint: row?.key_hint ?? "", change: "kept" as const };
}

async function saveInstanceRow(config: AiInstanceSettings, keyCipher: string | null, hint: string) {
  await orm
    .insert(ai)
    .values({ id: 1, config: JSON.stringify(config), key_cipher: keyCipher, key_hint: hint, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: ai.id,
      set: { config: sql`excluded.config`, key_cipher: sql`excluded.key_cipher`, key_hint: sql`excluded.key_hint`, updated_at: sql`excluded.updated_at` },
    });
}

const adminInput = z.object({
  settings: z.unknown().optional(),
  // A new key, null to remove it, absent to keep it.
  apiKey: apiKeySchema.nullable().optional(),
});
export async function saveInstanceAi(user: Identity, raw: z.input<typeof adminInput>) {
  assertSettingsCaller(user);
  requireAdmin(user);
  const b = adminInput.parse(raw);
  const current = await instanceAiSettings();
  const incoming = z.util.isObject(b.settings) ? b.settings : {};
  const flags = incoming.features;
  const explicit = z.util.isObject(flags) || Array.isArray(flags) ? flags : undefined;
  const row = await instanceRow();
  const stored = storedFeatures(row?.config);
  if (flags && !explicit) {
    const missing = Object.keys(FEATURE_DEFAULTS).find((id) => !stored || !(id in stored));
    if (missing) throw new TypeError(`Cannot use 'in' operator to search for '${missing}' in ${String(flags)}`);
  }
  const next = aiInstanceSchema.parse({
    ...current,
    ...incoming,
    features: withoutDerivedFeatures({ ...current.features, ...explicit }, stored, explicit),
  });
  if (next.provider?.baseUrl) checkAiUrl(next.provider.baseUrl, true);
  const key = nextKey(row, b.apiKey, current.provider, next.provider, INSTANCE_KEY_AAD);
  await saveInstanceRow(next, key.cipher, key.hint);
  await audit(user.id, "admin.ai", "instance", JSON.stringify({ enabled: next.enabled, device: next.device, provider: next.provider?.kind || null, instructions: next.instructions === current.instructions ? "kept" : next.instructions ? "changed" : "removed", key: key.change }));
  return await adminAiView();
}

// Who may use AI when access is "selected".
export async function setUserAiPolicy(user: Identity, raw: { userId?: string; allowed?: boolean }) {
  assertSettingsCaller(user);
  requireAdmin(user);
  const b = z.object({ userId: z.uuid().or(z.string().min(1).max(100)), allowed: z.boolean() }).parse(raw);
  if (!(await orm.select({ one: sql`1` }).from(usersTable).where(eq(usersTable.id, b.userId)).limit(1)).length) throw new HttpError(404, "Benutzer nicht gefunden.");
  await orm
    .insert(aiUserPolicyTable)
    .values({ user_id: b.userId, allowed: b.allowed ? 1 : 0 })
    .onConflictDoUpdate({ target: aiUserPolicyTable.user_id, set: { allowed: sql`excluded.allowed` } });
  await audit(user.id, "admin.aiUser", b.userId, b.allowed ? "allowed" : "denied");
  return { ok: true, allowed: await aiAllowedUsers() };
}
export const aiAllowedUsers = async () => (await orm.select({ user_id: aiUserPolicyTable.user_id }).from(aiUserPolicyTable).where(eq(aiUserPolicyTable.allowed, 1))).map((r) => r.user_id);
export async function userAllowedByPolicy(userId: string, settings?: Awaited<ReturnType<typeof instanceAiSettings>>) {
  if (settings === undefined) settings = await instanceAiSettings();
  if (settings.access === "everyone") return true;
  return (await orm.select({ one: sql`1` }).from(aiUserPolicyTable).where(and(eq(aiUserPolicyTable.user_id, userId), eq(aiUserPolicyTable.allowed, 1))).limit(1)).length > 0;
}

// What the administration sees: never the key, only whether one is there.
export async function adminAiView() {
  const settings = await instanceAiSettings();
  const row = await instanceRow();
  const key = await instanceKey();
  const env = envProvider();
  let secrets: string = "file";
  try {
    secrets = secretsKeySource();
  } catch {}
  return {
    settings,
    key: { stored: !!row?.key_cipher, hint: row?.key_cipher ? row.key_hint : "", fromEnv: key.source === "env", unreadable: key.unreadable },
    env: { provider: env ? { kind: env.kind, baseUrl: env.baseUrl } : null, key: !!envKey(), instructions: !!envInstructions() },
    secretsKey: secrets,
    allowedUsers: await aiAllowedUsers(),
  };
}

// ---- Per person ----

const us = aiUserSettingsTable;
export async function userKey(userId: string): Promise<{ key: string; stored: boolean; unreadable: boolean }> {
  const row = await userRow(userId);
  if (!row?.key_cipher) return { key: "", stored: false, unreadable: false };
  try {
    return { key: openSecret(row.key_cipher, userAiKeyAad(userId)), stored: true, unreadable: false };
  } catch {
    return { key: "", stored: true, unreadable: true };
  }
}
async function saveUserRow(userId: string, settings: AiUserSettings, cipher: string | null, hint: string) {
  await orm
    .insert(us)
    .values({ user_id: userId, config: JSON.stringify(settings), key_cipher: cipher, key_hint: hint, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: us.user_id,
      set: { config: sql`excluded.config`, key_cipher: sql`excluded.key_cipher`, key_hint: sql`excluded.key_hint`, updated_at: sql`excluded.updated_at` },
    });
}

// AI settings are changed only in a signed-in browser session: never with
// an API token, never in a demo.
export function assertSettingsCaller(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
}

export const userAiPrefsInput = z.object({
  enabled: z.boolean().optional(),
  features: aiFeatureFlags.optional(),
  source: z.enum(["instance", "user"]).optional(),
  scope: z.enum(["all", "selected"]).optional(),
  device: z.enum(DEVICE_AI_MODES).optional(),
  // The personal model choice (#538): one of the allowed models; '' or
  // null: the default again.
  instanceModel: z.string().trim().max(200).nullable().optional(),
  // The person's own instructions (#1457); '' removes them.
  instructions: aiInstructionsSchema.optional(),
});
// The person's preferences over what is stored; fields left out keep their value.
export async function storeUserAiPrefs(userId: string, prefs: z.infer<typeof userAiPrefsInput>) {
  const current = await userAiSettings(userId);
  const row = await userRow(userId);
  const next = userSchema.parse({
    ...current,
    ...Object.fromEntries(Object.entries(prefs).filter(([, v]) => v !== undefined)),
    features: withoutDerivedFeatures({ ...current.features, ...prefs.features }, storedFeatures(row?.config), prefs.features),
  });
  await saveUserRow(userId, next, row?.key_cipher ?? null, row?.key_hint ?? "");
}

const providerInput = z.object({
  provider: aiProviderSchema.nullable(),
  apiKey: apiKeySchema.nullable().optional(),
});
// The person's own provider (only when the administration allows it).
// Removing it is always possible.
export async function saveUserAiProvider(user: Identity, raw: Partial<z.input<typeof providerInput>>) {
  assertSettingsCaller(user);
  const b = providerInput.parse(raw);
  const current = await userAiSettings(user.id);
  const row = await userRow(user.id);
  if (b.provider && !(await instanceAiSettings()).userProviders)
    throw new HttpError(403, "Eigene KI-Anbieter sind auf dieser Instanz nicht erlaubt.");
  // Own providers are only reached through public https addresses.
  if (b.provider) checkAiUrl(b.provider.baseUrl || AI_DEFAULTS[b.provider.kind].baseUrl, false);
  const key = nextKey(row, b.apiKey, current.provider, b.provider, userAiKeyAad(user.id));
  const next = { ...current, provider: b.provider, ...(!b.provider && { source: "instance" as const }) };
  await saveUserRow(user.id, next, key.cipher, key.hint);
  await audit(user.id, "ai.provider", user.id, JSON.stringify({ provider: b.provider?.kind || null, key: key.change }));
  return { ok: true };
}

export async function userKeyInfo(userId: string) {
  const row = await userRow(userId);
  const key = await userKey(userId);
  return { stored: !!row?.key_cipher, hint: row?.key_cipher ? row.key_hint : "", unreadable: key.unreadable };
}
