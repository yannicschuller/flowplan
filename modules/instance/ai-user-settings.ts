// One person's AI settings as stored (their scope above all: whether the
// AI may read everything or only what they selected), and the provider
// shape they are written with. Cut out of modules/ai/settings.ts so the AI
// access check (modules/ai/access-read.ts) reads the scope without loading
// the key handling and the provider transport; settings imports the block
// back and re-exports it. In instance, with the instance settings
// (./ai-instance-settings.ts, which needs the provider shape), so the
// administration below the AI module reads them too.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { aiUserSettingsTable } from "@/modules/platform/db-schema/ai-user-settings";
import { AI_INSTRUCTIONS_MAX, AI_PROVIDER_KINDS, DEVICE_AI_MODES, REASONING_EFFORT_MAX, withFeatureDefaults, type AiFeature } from "@/modules/shared/features";

export type StoredAiConfig = { features?: object | null };
export type Row = { config: string; key_cipher: string | null; key_hint: string };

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

const featureFlag = z.boolean().optional();
export const aiFeatureFlags = z.object({
  write: featureFlag,
  summarize: featureFlag,
  titles: featureFlag,
  links: featureFlag,
  ask: featureFlag,
  database: featureFlag,
  dashboards: featureFlag,
  actions: featureFlag,
  whiteboard: featureFlag,
  handwriting: featureFlag,
  images: featureFlag,
  flashcards: featureFlag,
  workflows: featureFlag,
  assistant: featureFlag,
  flowlets: featureFlag,
} satisfies Record<AiFeature, typeof featureFlag>);

export const userSchema = z.object({
  enabled: z.boolean(),
  features: aiFeatureFlags,
  source: z.enum(["instance", "user"]),
  scope: z.enum(["all", "selected"]),
  provider: aiProviderSchema.nullable(),
  // The on-device model (features.ts DEVICE_AI_MODES).
  device: z.enum(DEVICE_AI_MODES).default("prefer"),
  // The model of the instance's provider this person picked among those
  // their groups and roles allow (#538, modules/ai/model-policy.ts); '' = the
  // default (the most capable). Applied only while it is allowed.
  instanceModel: z.string().max(200).catch("").default(""),
  // The person's own instructions (#1457): with whichever provider they use.
  instructions: z.string().max(AI_INSTRUCTIONS_MAX).catch("").default(""),
});
export type AiUserSettings = z.infer<typeof userSchema>;

const defaultUser = (): AiUserSettings => ({
  enabled: true,
  features: {},
  source: "instance",
  scope: "all",
  provider: null,
  device: "prefer",
  instanceModel: "",
  instructions: "",
});
type UserRow = Row & { user_id: string };
const us = aiUserSettingsTable;
export const userRow = async (userId: string): Promise<UserRow | undefined> =>
  (await orm.select({ user_id: us.user_id, config: us.config, key_cipher: us.key_cipher, key_hint: us.key_hint }).from(us).where(eq(us.user_id, userId)).limit(1))[0];
export async function userAiSettings(userId: string): Promise<AiUserSettings> {
  let stored: StoredAiConfig = {};
  try {
    stored = JSON.parse((await userRow(userId))?.config || "{}");
  } catch {}
  const parsed = userSchema.safeParse({ ...defaultUser(), ...stored, features: withFeatureDefaults({ ...stored.features }, stored.features) });
  return parsed.success ? parsed.data : defaultUser();
}
