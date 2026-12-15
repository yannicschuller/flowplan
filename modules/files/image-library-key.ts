// The image library's keys and provider (modules/files/image-library.ts
// shows the photos): Pexels' and Pixabay's keys are the administration's,
// stored sealed like the AI keys, or PEXELS_API_KEY / PIXABAY_API_KEY;
// Openverse needs none. Cut out of image-library.ts so the command that
// saves a key (modules/api/api.ts) need not load the photo search and import
// machinery to save it.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { keyHint, openSecret, sealSecret } from "@/modules/platform/secrets";
import { eq, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { instanceSettings, type InstanceSettings } from "@/modules/instance/instance-settings";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import type { ProviderId } from "./image-provider";
import { openverseCredentials } from "./image-provider-openverse";
import { clearImageLibraryCache } from "./image-library-cache";

type KeyedProvider = "pexels" | "pixabay";
const keyStore = {
  pexels: { setting: "imageLibraryKey", aad: "pexels-key:instance", env: "PEXELS_API_KEY" },
  pixabay: { setting: "imageLibraryPixabayKey", aad: "pixabay-key:instance", env: "PIXABAY_API_KEY" },
} satisfies Record<KeyedProvider, { setting: string; aad: string; env: string }>;

const savedCipher = z.object({ cipher: z.string().min(1) });
type StoredKey = { cipher: string; hint: string };
async function storedKey(provider: KeyedProvider): Promise<StoredKey | null> {
  const [row] = await orm
    .select({ value: instanceSettingsTable.value })
    .from(instanceSettingsTable)
    .where(eq(instanceSettingsTable.key, keyStore[provider].setting))
    .limit(1);
  try {
    const value = row ? JSON.parse(row.value) : null;
    return savedCipher.safeParse(value).success ? value : null;
  } catch {
    return null;
  }
}
const envKey = (provider: KeyedProvider) => (process.env[keyStore[provider].env] || "").trim();
type KeyState = { key: string; source: "stored" | "env" | null; hint: string; unreadable: boolean };
// A provider's key: one saved in the administration wins over the environment's.
export async function providerKey(provider: KeyedProvider): Promise<KeyState> {
  const stored = await storedKey(provider);
  if (stored) {
    try {
      return { key: openSecret(stored.cipher, keyStore[provider].aad), source: "stored", hint: stored.hint, unreadable: false };
    } catch {
      // Sealed with another key (a restore elsewhere): entered again.
      return { key: "", source: "stored", hint: stored.hint, unreadable: true };
    }
  }
  const env = envKey(provider);
  return env ? { key: env, source: "env", hint: keyHint(env), unreadable: false } : { key: "", source: null, hint: "", unreadable: false };
}
// The Pexels key (#831).
export const libraryKey = () => providerKey("pexels");

// The provider in use and its key, or null when the chosen one has no key.
// "auto": Pexels while its key is usable, else Openverse.
export async function activeProvider(settings?: InstanceSettings): Promise<{ provider: ProviderId; key: string } | null> {
  const choice = (settings ?? (await instanceSettings())).imageLibraryProvider;
  if (choice === "openverse") return { provider: "openverse", key: "" };
  if (choice === "pexels" || choice === "pixabay") {
    const { key } = await providerKey(choice);
    return key ? { provider: choice, key } : null;
  }
  const { key } = await providerKey("pexels");
  return key ? { provider: "pexels", key } : { provider: "openverse", key: "" };
}

// For the administration: never a key, only where it comes from.
export async function imageLibraryAdminView() {
  const settings = await instanceSettings();
  const view = async (provider: KeyedProvider) => {
    const { source, hint, unreadable } = await providerKey(provider);
    return { source, hint, unreadable, envKey: !!envKey(provider) };
  };
  return {
    enabled: settings.imageLibrary,
    choice: settings.imageLibraryProvider,
    // The provider in use (null: the chosen one has no key).
    provider: (await activeProvider(settings))?.provider ?? null,
    keys: { pexels: await view("pexels"), pixabay: await view("pixabay") },
    openverseCredentials: openverseCredentials(),
  };
}
export type ImageLibraryAdminView = Awaited<ReturnType<typeof imageLibraryAdminView>>;

// Pexels keys are letters and digits (56 today), Pixabay's digits, a dash
// and hex digits (about 34); a little room either way.
const keySchemas = {
  pexels: z.string().trim().min(20).max(200).regex(/^[A-Za-z0-9]+$/),
  pixabay: z.string().trim().min(10).max(200).regex(/^[A-Za-z0-9-]+$/),
} satisfies Record<KeyedProvider, z.ZodString>;
const invalidKey = {
  pexels: "Bitte einen gültigen Pexels-API-Schlüssel eingeben.",
  pixabay: "Bitte einen gültigen Pixabay-API-Schlüssel eingeben.",
} satisfies Record<KeyedProvider, string>;
// { apiKey, keyFor?: "pexels" | "pixabay" } – null removes the key.
const keyInput = z.object({ apiKey: z.unknown(), keyFor: z.enum(["pexels", "pixabay"]).default("pexels") });
export async function saveImageLibraryKey(user: Identity, raw: Partial<z.input<typeof keyInput>>) {
  requireAdmin(user);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const parsed = keyInput.parse(raw ?? {});
  const store = keyStore[parsed.keyFor];
  if (parsed.apiKey === null) {
    await orm.delete(instanceSettingsTable).where(eq(instanceSettingsTable.key, store.setting));
    await audit(user.id, "admin.imageLibrary", "instance", `${parsed.keyFor} key removed`);
    clearImageLibraryCache();
    return await imageLibraryAdminView();
  }
  const key = keySchemas[parsed.keyFor].safeParse(parsed.apiKey);
  if (!key.success) throw new HttpError(400, invalidKey[parsed.keyFor]);
  const value: StoredKey = { cipher: sealSecret(key.data, store.aad), hint: keyHint(key.data) };
  await orm
    .insert(instanceSettingsTable)
    .values({ key: store.setting, value: JSON.stringify(value) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });
  await audit(user.id, "admin.imageLibrary", "instance", `${parsed.keyFor} key replaced`);
  clearImageLibraryCache();
  return await imageLibraryAdminView();
}
