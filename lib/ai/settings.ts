// Stored AI settings: the instance's (Administration → KI) and each
// person's (Settings → KI). API keys are kept only sealed (lib/ai/secrets.ts)
// in their own columns, are written but never read back by any view, and
// are deleted whenever the provider's kind or address changes – a stored
// key can never be sent to another host. Of several saved providers (#1912)
// the active one is here; the others: lib/ai/saved-providers.ts.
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
//                                       (#1457, lib/ai/instructions.ts)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "../auth";
import { all, audit, lockFor, one, run } from "../db";
import { requireAdmin } from "../permissions";
import { memoized } from "../read-memo";
import type { Identity } from "../types";
import { AI_DEFAULTS, AI_FEATURE_IDS, AI_INSTRUCTIONS_MAX, AI_PROVIDER_KINDS, DEVICE_AI_MODES, FEATURE_DEFAULTS, REASONING_EFFORT_MAX, reasoningEffortValue, withFeatureDefaults, withoutDerivedFeatures, type AiFeature, type AiProviderKind } from "./features";
import { keyHint, openSecret, sealSecret, secretsKeySource } from "./secrets";
import { checkAiUrl } from "./transport";

export const aiProviderSchema = z.object({
  kind: z.enum(AI_PROVIDER_KINDS),
  baseUrl: z.string().trim().max(500),
  model: z.string().trim().max(200),
  embeddingModel: z.string().trim().max(200).default(""),
  // OpenAI-compatible only (#1048): `reasoning_effort` of every chat
  // request; empty or absent: not sent, the request stays as before.
  reasoningEffort: z
    .string()
    .trim()
    .toLowerCase()
    .max(REASONING_EFFORT_MAX, "Ungültiger Wert für reasoning_effort.")
    .regex(/^[a-z_-]*$/, "Ungültiger Wert für reasoning_effort.")
    .optional(),
});
export type AiProviderSettings = z.infer<typeof aiProviderSchema>;
// Custom instructions (#1457): plain text, added after Flowplan's own
// system prompt (lib/ai/instructions.ts).
// (The message names AI_INSTRUCTIONS_MAX.)
const INSTRUCTIONS_TOO_LONG = "Die Anweisungen sind zu lang (höchstens 4000 Zeichen).";
export const aiInstructionsSchema = z.string().trim().max(AI_INSTRUCTIONS_MAX, INSTRUCTIONS_TOO_LONG);
export const AI_CURRENCIES = ["EUR", "USD", "CHF", "GBP"] as const;
export const aiPriceSchema = z.object({
  model: z.string().trim().min(1).max(120),
  input: z.number().min(0).max(100_000),
  output: z.number().min(0).max(100_000),
});
export type AiPrice = z.infer<typeof aiPriceSchema>;
export const aiFeatureFlags = z.object(Object.fromEntries(AI_FEATURE_IDS.map((id) => [id, z.boolean().optional()])) as Record<AiFeature, z.ZodOptional<z.ZodBoolean>>);
// Also the shape of the instance settings file's "ai" section (lib/settings-file.ts).
export const aiInstanceSchema = z.object({
  enabled: z.boolean(),
  provider: aiProviderSchema.nullable(),
  access: z.enum(["everyone", "selected"]),
  guests: z.boolean(),
  userProviders: z.boolean(),
  features: aiFeatureFlags,
  // Semantic search for "ask": embeddings of the workspace content with the
  // instance's embedding model (lib/ai/semantic.ts). Off unless switched on.
  semanticSearch: z.boolean().default(false),
  // Apple's on-device model in the apps for the light actions (lib/ai/
  // device.ts): independent of the switch above – nothing reaches this
  // server or a provider. On unless switched off.
  device: z.boolean().default(true),
  // API tokens with the "KI und Transkription" permission (#199,
  // lib/api-tokens.ts) may use AI, transcription and meeting notes. On
  // unless switched off; each token still needs the permission.
  tokens: z.boolean().default(true),
  // Prices per million input and output tokens per model, entered by the
  // administrators (no price list is fetched) – for the estimated costs of
  // the AI statistics (lib/ai-statistics.ts). Without a price: tokens only.
  prices: z.array(aiPriceSchema).max(50).default([]),
  currency: z.enum(AI_CURRENCIES).default("EUR"),
  // Added to every request with the instance's provider (#1457).
  instructions: aiInstructionsSchema.default(""),
});
export type AiInstanceSettings = z.infer<typeof aiInstanceSchema>;
const userSchema = z.object({
  enabled: z.boolean(),
  features: aiFeatureFlags,
  source: z.enum(["instance", "user"]),
  scope: z.enum(["all", "selected"]),
  provider: aiProviderSchema.nullable(),
  // The on-device model (features.ts DEVICE_AI_MODES).
  device: z.enum(DEVICE_AI_MODES).default("prefer"),
  // The model of the instance's provider this person picked among those
  // their groups and roles allow (#538, lib/ai/model-policy.ts); '' = the
  // default (the most capable). Applied only while it is allowed.
  instanceModel: z.string().max(200).catch("").default(""),
  // The person's own instructions (#1457): with whichever provider they use.
  instructions: z.string().max(AI_INSTRUCTIONS_MAX).catch("").default(""),
});
export type AiUserSettings = z.infer<typeof userSchema>;

const on = (value: string | undefined) => /^(1|on|true|yes)$/i.test(value?.trim() || "");
// API keys go into HTTP headers: printable ASCII only, no spaces.
export const apiKeySchema = z.string().trim().min(8).max(1000).regex(/^[\x21-\x7e]+$/, "Ungültiger API-Schlüssel.");
export const sameEndpoint = (a: { kind: string; baseUrl: string }, b: { kind: string; baseUrl: string }) =>
  a.kind === b.kind && normalizeUrl(a.kind as AiProviderKind, a.baseUrl) === normalizeUrl(b.kind as AiProviderKind, b.baseUrl);
export const normalizeUrl = (kind: AiProviderKind, url: string) => (url.trim() || AI_DEFAULTS[kind].baseUrl).replace(/\/+$/, "").toLowerCase();

// ---- Environment ----

function envProvider(): AiProviderSettings | null {
  const raw = process.env.FLOWPLAN_AI_PROVIDER?.trim().toLowerCase();
  const kind = (AI_PROVIDER_KINDS as readonly string[]).includes(raw || "") ? (raw as AiProviderKind) : process.env.OLLAMA_URL?.trim() ? "ollama" : null;
  if (!kind) return null;
  return {
    kind,
    baseUrl: process.env.FLOWPLAN_AI_BASE_URL?.trim() || (kind === "ollama" ? process.env.OLLAMA_URL?.trim() : "") || AI_DEFAULTS[kind].baseUrl,
    model: process.env.FLOWPLAN_AI_MODEL?.trim() || AI_DEFAULTS[kind].model,
    embeddingModel: process.env.FLOWPLAN_AI_EMBEDDING_MODEL?.trim() ?? AI_DEFAULTS[kind].embeddingModel,
    ...envReasoningEffort(kind),
  };
}
// FLOWPLAN_AI_REASONING_EFFORT (#1048): only for an OpenAI-compatible
// provider; an invalid value is ignored (and reported once).
let reportedEffort = false;
function envReasoningEffort(kind: AiProviderKind): { reasoningEffort?: string } {
  const raw = process.env.FLOWPLAN_AI_REASONING_EFFORT?.trim();
  if (!raw || kind !== "openai") return {};
  const value = reasoningEffortValue(raw);
  if (!value && !reportedEffort) {
    reportedEffort = true;
    console.error("FLOWPLAN_AI_REASONING_EFFORT ist ungültig (nur a–z, _ und -, höchstens 32 Zeichen) und wird ignoriert.");
  }
  return value ? { reasoningEffort: value } : {};
}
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
// FLOWPLAN_AI_INSTRUCTIONS, else the file FLOWPLAN_AI_INSTRUCTIONS_FILE
// names (#1457); longer than the limit: cut (and reported once).
let reportedInstructions = false;
function envInstructions(): string {
  let text = process.env.FLOWPLAN_AI_INSTRUCTIONS?.trim() || "";
  const file = process.env.FLOWPLAN_AI_INSTRUCTIONS_FILE?.trim();
  if (!text && file)
    try {
      text = readFileSync(file, "utf8").trim();
    } catch {
      if (!reportedInstructions) console.error("FLOWPLAN_AI_INSTRUCTIONS_FILE kann nicht gelesen werden.");
      reportedInstructions = true;
    }
  text = text.replace(/\r\n?/g, "\n");
  if (text.length > AI_INSTRUCTIONS_MAX) {
    if (!reportedInstructions) console.error(`FLOWPLAN_AI_INSTRUCTIONS ist länger als ${AI_INSTRUCTIONS_MAX} Zeichen und wird gekürzt.`);
    reportedInstructions = true;
    text = text.slice(0, AI_INSTRUCTIONS_MAX).trim();
  }
  return text;
}
function envDefaults(): AiInstanceSettings {
  const listed = process.env.FLOWPLAN_AI_FEATURES?.trim();
  const features = listed ? listed.split(",").map((s) => s.trim()) : AI_FEATURE_IDS;
  return {
    enabled: on(process.env.FLOWPLAN_AI),
    provider: envProvider(),
    access: process.env.FLOWPLAN_AI_ACCESS?.trim() === "selected" ? "selected" : "everyone",
    guests: on(process.env.FLOWPLAN_AI_GUESTS),
    userProviders: on(process.env.FLOWPLAN_AI_USER_PROVIDERS),
    semanticSearch: on(process.env.FLOWPLAN_AI_SEMANTIC_SEARCH),
    device: !/^(0|off|false|no)$/i.test(process.env.FLOWPLAN_AI_DEVICE?.trim() || ""),
    tokens: !/^(0|off|false|no)$/i.test(process.env.FLOWPLAN_AI_TOKENS?.trim() || ""),
    // A listed older feature brings its newer ones along (FEATURE_DEFAULTS).
    features: Object.fromEntries(AI_FEATURE_IDS.map((id) => [id, features.includes(id) || (!!FEATURE_DEFAULTS[id] && features.includes(FEATURE_DEFAULTS[id]!))])) as Record<AiFeature, boolean>,
    prices: [],
    currency: "EUR",
    instructions: envInstructions(),
  };
}

// ---- Instance ----

export type AiRow = { config: string; key_cipher: string | null; key_hint: string; provider_id: string | null; provider_name: string };
const ROW = "config,key_cipher,key_hint,provider_id,provider_name";
export const instanceRow = async () => await memoized("ai-instance", () => one<AiRow>(`SELECT ${ROW} FROM ai_instance WHERE id=1`));
// The active provider's address and its key must come from one read: another
// provider may become the active one between two (#1912).
export async function instanceAi() {
  const row = (await instanceRow()) ?? null;
  const settings = parseInstance(row);
  return { row, settings, key: keyOfInstance(row, settings.provider) };
}
// Read again for every request (route handlers run as separate module
// instances), within one once until the next write (lib/read-memo.ts).
export const instanceAiSettings = async (): Promise<AiInstanceSettings> => parseInstance((await instanceRow()) ?? null);
function parseInstance(row: AiRow | null): AiInstanceSettings {
  const defaults = envDefaults();
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(row?.config || "{}");
  } catch {}
  // Features the environment lists count as set (FLOWPLAN_AI_FEATURES).
  const listed = process.env.FLOWPLAN_AI_FEATURES?.trim() ? defaults.features : {};
  const features = withFeatureDefaults({ ...defaults.features, ...((stored.features as object) || {}) }, { ...listed, ...((stored.features as object) || {}) });
  const parsed = aiInstanceSchema.safeParse({ ...defaults, ...stored, features });
  return parsed.success ? parsed.data : defaults;
}
export const featureAllowed = (settings: AiInstanceSettings, feature: AiFeature) => settings.features[feature] !== false;
// The feature switches as saved (without those that only follow another).
function storedFeatures(config: string | undefined): object | undefined {
  try {
    const features = JSON.parse(config || "{}").features;
    return features && typeof features === "object" ? features : undefined;
  } catch {
    return undefined;
  }
}

// The instance key: stored (sealed) or from the environment while the
// provider is the environment's one.
export type AiKey = { key: string; source: "stored" | "env" | null; unreadable: boolean };
export const instanceKey = async (): Promise<AiKey> => (await instanceAi()).key;
export const INSTANCE_KEY_AAD = "ai-key:instance";
function keyOfInstance(row: AiRow | null, provider: AiProviderSettings | null): AiKey {
  if (row?.key_cipher) {
    try {
      return { key: openSecret(row.key_cipher, INSTANCE_KEY_AAD), source: "stored", unreadable: false };
    } catch {
      return { key: "", source: "stored", unreadable: true };
    }
  }
  const key = provider ? envKeyFor(provider) : "";
  return { key, source: key ? "env" : null, unreadable: false };
}
// The key from the environment, for exactly the environment's provider.
export function envKeyFor(provider: { kind: string; baseUrl: string }): string {
  const env = envProvider();
  return env && sameEndpoint(provider, env) ? envKey() : "";
}

// `entry`: the active provider's id and name among the saved ones.
export type ActiveEntry = { id: string | null; name: string };
export const entryOf = (row: AiRow | null | undefined): ActiveEntry => ({ id: row?.provider_id ?? null, name: row?.provider_name ?? "" });
export async function saveInstanceRow(config: object, keyCipher: string | null, hint: string, entry: ActiveEntry) {
  await run(
    "INSERT INTO ai_instance(id,config,key_cipher,key_hint,provider_id,provider_name,updated_at) VALUES(1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,provider_id=excluded.provider_id,provider_name=excluded.provider_name,updated_at=excluded.updated_at",
    JSON.stringify(config),
    keyCipher,
    hint,
    entry.id,
    entry.name,
    Date.now(),
  );
}

// ---- The active provider among the saved ones (#1912) ----

// (The message of tooManyProviders names it.)
export const MAX_AI_PROVIDERS = 10;
export const aiProviderName = z.string().trim().max(80);
// A provider's state as a short hash: a form sends back the one it was
// loaded with, so saving after somebody else changed or switched the
// provider is refused instead of overwriting it.
export const providerRev = (id: string | null, name: string, provider: AiProviderSettings | null, cipher: string | null | undefined) =>
  createHash("sha256").update(JSON.stringify([id, name, provider, cipher ?? null])).digest("hex").slice(0, 16);
export const activeRev = (row: AiRow | null | undefined, provider: AiProviderSettings | null) => providerRev(row?.provider_id ?? null, row?.provider_name ?? "", provider, row?.key_cipher);
export const AI_PROVIDER_CHANGED = "Der KI-Anbieter wurde inzwischen geändert. Bitte lade die Einstellungen neu und versuche es noch einmal.";
// Every change of a person's (or the instance's) providers and of the row the
// active one is in: one after the other. Inside the command's transaction.
export const lockAiProviders = (userId: string | null) => lockFor(`ai-providers:${userId ?? "instance"}`);
export async function savedCount(userId: string | null) {
  const row = userId === null ? await one<{ n: number }>("SELECT COUNT(*) n FROM ai_saved_providers WHERE user_id IS NULL") : await one<{ n: number }>("SELECT COUNT(*) n FROM ai_saved_providers WHERE user_id=?", userId);
  return Number(row?.n ?? 0);
}
export const tooManyProviders = () => new HttpError(400, "Es lassen sich höchstens 10 KI-Anbieter speichern.");
// The key and the name after a change of the active provider: the key stays
// only for exactly its kind and address; so does a name nobody gave anew.
async function changeActive(userId: string | null, row: AiRow | null, current: AiProviderSettings | null, next: AiProviderSettings | null, change: { apiKey?: string | null; name?: string }, aad: string) {
  if (!current && next && (await savedCount(userId)) >= MAX_AI_PROVIDERS) throw tooManyProviders();
  const same = !!next && !!current && sameEndpoint(next, current);
  const moved = !!row?.key_cipher && !same;
  let cipher = row?.key_cipher ?? null,
    hint = row?.key_hint ?? "";
  if (moved || change.apiKey === null) {
    cipher = null;
    hint = "";
  }
  if (typeof change.apiKey === "string") {
    if (!next) throw new HttpError(400, "Bitte zuerst einen KI-Anbieter wählen.");
    cipher = sealSecret(change.apiKey, aad);
    hint = keyHint(change.apiKey);
  }
  const entry: ActiveEntry = !next ? { id: null, name: "" } : { id: current ? (row?.provider_id ?? null) : null, name: change.name ?? (same ? (row?.provider_name ?? "") : "") };
  return { cipher, hint, entry, key: typeof change.apiKey === "string" ? "replaced" : moved || change.apiKey === null ? "removed" : "kept" };
}

const adminInput = z.object({
  settings: z.unknown().optional(),
  // A new key, null to remove it, absent to keep it.
  apiKey: apiKeySchema.nullable().optional(),
  // The active provider's name in the list, and its state as the form was
  // loaded (providerRev; absent: not checked).
  name: aiProviderName.optional(),
  rev: z.string().max(40).optional(),
});
export async function saveInstanceAi(user: Identity, raw: unknown) {
  assertSettingsCaller(user);
  requireAdmin(user);
  const b = adminInput.parse(raw);
  await lockAiProviders(null);
  const row = (await instanceRow()) ?? null;
  const current = parseInstance(row);
  if (b.rev !== undefined && b.rev !== activeRev(row, current.provider)) throw new HttpError(409, AI_PROVIDER_CHANGED);
  const incoming = (b.settings && typeof b.settings === "object" ? b.settings : {}) as Record<string, unknown>;
  const next = aiInstanceSchema.parse({
    ...current,
    ...incoming,
    features: withoutDerivedFeatures({ ...current.features, ...((incoming.features as object) || {}) }, storedFeatures(row?.config), incoming.features as object | undefined),
  });
  if (next.provider?.baseUrl) checkAiUrl(next.provider.baseUrl, true);
  // Another kind or address: the stored key is gone.
  const { cipher, hint, entry, key } = await changeActive(null, row, current.provider, next.provider, b, INSTANCE_KEY_AAD);
  await saveInstanceRow(next, cipher, hint, entry);
  await audit(user.id, "admin.ai", "instance", JSON.stringify({ enabled: next.enabled, device: next.device, provider: next.provider?.kind || null, instructions: next.instructions === current.instructions ? "kept" : next.instructions ? "changed" : "removed", key }));
  return await adminAiView();
}

// Who may use AI when access is "selected".
export async function setUserAiPolicy(user: Identity, raw: unknown) {
  assertSettingsCaller(user);
  requireAdmin(user);
  const b = z.object({ userId: z.uuid().or(z.string().min(1).max(100)), allowed: z.boolean() }).parse(raw);
  if (!(await one("SELECT 1 FROM users WHERE id=?", b.userId))) throw new HttpError(404, "Benutzer nicht gefunden.");
  await run("INSERT INTO ai_user_policy(user_id,allowed) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET allowed=excluded.allowed", b.userId, b.allowed ? 1 : 0);
  await audit(user.id, "admin.aiUser", b.userId, b.allowed ? "allowed" : "denied");
  return { ok: true, allowed: await aiAllowedUsers() };
}
export const aiAllowedUsers = async () => (await all<{ user_id: string }>("SELECT user_id FROM ai_user_policy WHERE allowed=1")).map((r) => r.user_id);
export async function userAllowedByPolicy(userId: string, settings?: Awaited<ReturnType<typeof instanceAiSettings>>) {
  if (settings === undefined) settings = await instanceAiSettings();
  if (settings.access === "everyone") return true;
  return !!(await one("SELECT 1 FROM ai_user_policy WHERE user_id=? AND allowed=1", userId));
}

// What the administration sees: never the key, only whether one is there.
export async function adminAiView() {
  const { settings, row, key } = await instanceAi();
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

const defaultUser = (): AiUserSettings => ({
  enabled: true,
  features: {} as Record<AiFeature, boolean>,
  source: "instance",
  scope: "all",
  provider: null,
  device: "prefer",
  instanceModel: "",
  instructions: "",
});
export const userRow = async (userId: string) => await memoized(`ai-user:${userId}`, () => one<AiRow>(`SELECT ${ROW} FROM ai_user_settings WHERE user_id=?`, userId));
// The person's settings with the key of their active provider, from one read
// (see instanceAi).
export async function userAi(userId: string) {
  const row = (await userRow(userId)) ?? null;
  return { row, settings: parseUser(row), key: keyOfUser(row, userId) };
}
export const userAiSettings = async (userId: string): Promise<AiUserSettings> => parseUser((await userRow(userId)) ?? null);
function parseUser(row: AiRow | null): AiUserSettings {
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(row?.config || "{}");
  } catch {}
  const parsed = userSchema.safeParse({ ...defaultUser(), ...stored, features: withFeatureDefaults({ ...((stored.features as object) || {}) }, stored.features as object | undefined) });
  return parsed.success ? parsed.data : defaultUser();
}
export const userAiKeyAad = (userId: string) => `ai-key:user:${userId}`;
function keyOfUser(row: AiRow | null, userId: string): { key: string; stored: boolean; unreadable: boolean } {
  if (!row?.key_cipher) return { key: "", stored: false, unreadable: false };
  try {
    return { key: openSecret(row.key_cipher, userAiKeyAad(userId)), stored: true, unreadable: false };
  } catch {
    return { key: "", stored: true, unreadable: true };
  }
}
export async function saveUserRow(userId: string, settings: object, cipher: string | null, hint: string, entry: ActiveEntry) {
  await run(
    "INSERT INTO ai_user_settings(user_id,config,key_cipher,key_hint,provider_id,provider_name,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET config=excluded.config,key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,provider_id=excluded.provider_id,provider_name=excluded.provider_name,updated_at=excluded.updated_at",
    userId,
    JSON.stringify(settings),
    cipher,
    hint,
    entry.id,
    entry.name,
    Date.now(),
  );
}

// AI settings are changed only in a signed-in browser session: never with
// an API token, never in a demo.
export function assertSettingsCaller(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
}

const prefsInput = z.object({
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
export async function saveUserAiPrefs(user: Identity, raw: unknown) {
  assertSettingsCaller(user);
  const b = prefsInput.parse(raw);
  if (b.instanceModel === null) b.instanceModel = "";
  if (b.instanceModel) {
    // Only what the person's rules allow; the default is stored as ''.
    const { modelPolicyFor } = await import("./model-policy");
    const policy = await modelPolicyFor(user);
    if (!policy.allowed?.includes(b.instanceModel)) throw new HttpError(400, "Dieses Modell ist für dich nicht freigegeben.");
    if (b.instanceModel === policy.model) b.instanceModel = "";
  }
  await lockAiProviders(user.id);
  const row = (await userRow(user.id)) ?? null;
  const current = parseUser(row);
  const next = userSchema.parse({
    ...current,
    ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)),
    features: withoutDerivedFeatures({ ...current.features, ...(b.features || {}) }, storedFeatures(row?.config), b.features),
  });
  await saveUserRow(user.id, next, row?.key_cipher ?? null, row?.key_hint ?? "", entryOf(row));
  return { ok: true };
}

const providerInput = z.object({
  provider: aiProviderSchema.nullable(),
  apiKey: apiKeySchema.nullable().optional(),
  // As in adminInput.
  name: aiProviderName.optional(),
  rev: z.string().max(40).optional(),
});
// The person's own provider (only when the administration allows it).
// Removing it is always possible.
export async function saveUserAiProvider(user: Identity, raw: unknown) {
  assertSettingsCaller(user);
  const b = providerInput.parse(raw);
  await lockAiProviders(user.id);
  const row = (await userRow(user.id)) ?? null;
  const current = parseUser(row);
  if (b.rev !== undefined && b.rev !== activeRev(row, current.provider)) throw new HttpError(409, AI_PROVIDER_CHANGED);
  if (b.provider && !(await instanceAiSettings()).userProviders)
    throw new HttpError(403, "Eigene KI-Anbieter sind auf dieser Instanz nicht erlaubt.");
  // Own providers are only reached through public https addresses.
  if (b.provider) checkAiUrl(b.provider.baseUrl || AI_DEFAULTS[b.provider.kind].baseUrl, false);
  const { cipher, hint, entry, key } = await changeActive(user.id, row, current.provider, b.provider, b, userAiKeyAad(user.id));
  const next = { ...current, provider: b.provider, ...(b.provider ? {} : { source: "instance" as const }) };
  await saveUserRow(user.id, next, cipher, hint, entry);
  await audit(user.id, "ai.provider", user.id, JSON.stringify({ provider: b.provider?.kind || null, key }));
  return { ok: true };
}

export async function userKeyInfo(userId: string) {
  const { row, key } = await userAi(userId);
  return { stored: !!row?.key_cipher, hint: row?.key_cipher ? row.key_hint : "", unreadable: key.unreadable };
}
