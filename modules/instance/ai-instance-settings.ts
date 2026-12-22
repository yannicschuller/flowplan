// The instance's stored AI settings (Administration → KI) and what the
// environment sets until an administrator saves (FLOWPLAN_AI*, see
// modules/ai/settings.ts for the list): read by the administration's
// overview and workers, which sit below the AI module, and by every AI
// file. Writing them, the sealed key and the person's settings stay in
// modules/ai/settings.ts. The key columns are sealed (modules/platform/secrets.ts)
// and not read here.
import { readFileSync } from "node:fs";
import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { aiInstanceTable } from "@/modules/platform/db-schema/ai-instance";
import { AI_DEFAULTS, AI_FEATURE_IDS, AI_INSTRUCTIONS_MAX, AI_PROVIDER_KINDS, FEATURE_DEFAULTS, reasoningEffortValue, withFeatureDefaults, type AiProviderKind } from "@/modules/shared/features";
import { aiFeatureFlags, aiProviderSchema, type AiProviderSettings, type Row, type StoredAiConfig } from "./ai-user-settings";

// Custom instructions (#1457): plain text, added after K-Note's own
// system prompt (modules/ai/instructions.ts).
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
// Also the shape of the instance settings file's "ai" section (modules/admin-console/settings-file.ts).
export const aiInstanceSchema = z.object({
  enabled: z.boolean(),
  provider: aiProviderSchema.nullable(),
  access: z.enum(["everyone", "selected"]),
  guests: z.boolean(),
  userProviders: z.boolean(),
  features: aiFeatureFlags,
  // Semantic search for "ask": embeddings of the workspace content with the
  // instance's embedding model (modules/ai/semantic.ts). Off unless switched on.
  semanticSearch: z.boolean().default(false),
  // Apple's on-device model in the apps for the light actions (modules/ai/
  // device.ts): independent of the switch above – nothing reaches this
  // server or a provider. On unless switched off.
  device: z.boolean().default(true),
  // API tokens with the "KI und Transkription" permission (#199,
  // modules/auth/api-tokens.ts) may use AI, transcription and meeting notes. On
  // unless switched off; each token still needs the permission.
  tokens: z.boolean().default(true),
  // Prices per million input and output tokens per model, entered by the
  // administrators (no price list is fetched) – for the estimated costs of
  // the AI statistics (modules/ai/ai-statistics.ts). Without a price: tokens only.
  prices: z.array(aiPriceSchema).max(50).default([]),
  currency: z.enum(AI_CURRENCIES).default("EUR"),
  // Added to every request with the instance's provider (#1457).
  instructions: aiInstructionsSchema.default(""),
});
export type AiInstanceSettings = z.infer<typeof aiInstanceSchema>;

const on = (value: string | undefined) => /^(1|on|true|yes)$/i.test(value?.trim() || "");

// ---- Environment ----

export function envProvider(): AiProviderSettings | null {
  const raw = process.env.FLOWPLAN_AI_PROVIDER?.trim().toLowerCase();
  const kind = isOneOf(AI_PROVIDER_KINDS, raw) ? raw : process.env.OLLAMA_URL?.trim() ? "ollama" : null;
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
function envReasoningEffort(kind: AiProviderKind): Pick<AiProviderSettings, "reasoningEffort"> {
  const raw = process.env.FLOWPLAN_AI_REASONING_EFFORT?.trim();
  if (!raw || kind !== "openai") return {};
  const value = reasoningEffortValue(raw);
  if (!value && !reportedEffort) {
    reportedEffort = true;
    console.error("FLOWPLAN_AI_REASONING_EFFORT ist ungültig (nur a–z, _ und -, höchstens 32 Zeichen) und wird ignoriert.");
  }
  return value ? { reasoningEffort: value } : {};
}
// FLOWPLAN_AI_INSTRUCTIONS, else the file FLOWPLAN_AI_INSTRUCTIONS_FILE
// names (#1457); longer than the limit: cut (and reported once).
let reportedInstructions = false;
export function envInstructions(): string {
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
    features: Object.fromEntries(AI_FEATURE_IDS.map((id) => [id, features.includes(id) || (!!FEATURE_DEFAULTS[id] && features.includes(FEATURE_DEFAULTS[id]!))] as const)),
    prices: [],
    currency: "EUR",
    instructions: envInstructions(),
  };
}

// ---- Instance ----

const ai = aiInstanceTable;
export const instanceRow = async (): Promise<Row | undefined> =>
  (await orm.select({ config: ai.config, key_cipher: ai.key_cipher, key_hint: ai.key_hint }).from(ai).where(eq(ai.id, 1)).limit(1))[0];
// Read on every use (route handlers run as separate module instances).
export async function instanceAiSettings(): Promise<AiInstanceSettings> {
  const defaults = envDefaults();
  let stored: StoredAiConfig = {};
  try {
    stored = JSON.parse((await instanceRow())?.config || "{}");
  } catch {}
  // Features the environment lists count as set (FLOWPLAN_AI_FEATURES).
  const listed = process.env.FLOWPLAN_AI_FEATURES?.trim() ? defaults.features : {};
  const features = withFeatureDefaults({ ...defaults.features, ...stored.features }, { ...listed, ...stored.features });
  const parsed = aiInstanceSchema.safeParse({ ...defaults, ...stored, features });
  return parsed.success ? parsed.data : defaults;
}
