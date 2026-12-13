// The administration's Pexels key (modules/files/image-library.ts shows the
// photos): stored sealed like the AI keys, or PEXELS_API_KEY. Cut out of
// image-library.ts so the command that saves the key (modules/api/api.ts)
// need not load the photo search and import machinery to save it.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { keyHint, openSecret, sealSecret } from "@/modules/platform/secrets";
import { eq, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";

const KEY_SETTING = "imageLibraryKey";
const KEY_AAD = "pexels-key:instance";

const savedCipher = z.object({ cipher: z.string().min(1) });
type StoredKey = { cipher: string; hint: string };
async function storedKey(): Promise<StoredKey | null> {
  const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, KEY_SETTING)).limit(1);
  try {
    const value = row ? JSON.parse(row.value) : null;
    return savedCipher.safeParse(value).success ? value : null;
  } catch {
    return null;
  }
}
const envKey = () => (process.env.PEXELS_API_KEY || "").trim();
// The key: one saved in the administration wins over PEXELS_API_KEY.
export async function libraryKey(): Promise<{ key: string; source: "stored" | "env" | null; hint: string; unreadable: boolean }> {
  const stored = await storedKey();
  if (stored) {
    try {
      return { key: openSecret(stored.cipher, KEY_AAD), source: "stored", hint: stored.hint, unreadable: false };
    } catch {
      // Sealed with another key (a restore elsewhere): entered again.
      return { key: "", source: "stored", hint: stored.hint, unreadable: true };
    }
  }
  const env = envKey();
  return env ? { key: env, source: "env", hint: keyHint(env), unreadable: false } : { key: "", source: null, hint: "", unreadable: false };
}
// For the administration: never the key, only where it comes from.
export async function imageLibraryAdminView() {
  const { source, hint, unreadable } = await libraryKey();
  return { enabled: (await instanceSettings()).imageLibrary, source, hint, unreadable, envKey: !!envKey() };
}
// Pexels keys are letters and digits (56 today); a little room either way.
const keySchema = z.string().trim().min(20).max(200).regex(/^[A-Za-z0-9]+$/, "Ungültiger API-Schlüssel.");
const keyInput = z.object({ apiKey: z.unknown() });
export async function saveImageLibraryKey(user: Identity, raw: Partial<z.input<typeof keyInput>>) {
  requireAdmin(user);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const parsed = keyInput.parse(raw ?? {});
  if (parsed.apiKey === null) {
    await orm.delete(instanceSettingsTable).where(eq(instanceSettingsTable.key, KEY_SETTING));
    await audit(user.id, "admin.imageLibrary", "instance", "key removed");
    return await imageLibraryAdminView();
  }
  const key = keySchema.safeParse(parsed.apiKey);
  if (!key.success) throw new HttpError(400, "Bitte einen gültigen Pexels-API-Schlüssel eingeben.");
  const value: StoredKey = { cipher: sealSecret(key.data, KEY_AAD), hint: keyHint(key.data) };
  await orm
    .insert(instanceSettingsTable)
    .values({ key: KEY_SETTING, value: JSON.stringify(value) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });
  await audit(user.id, "admin.imageLibrary", "instance", "key replaced");
  return await imageLibraryAdminView();
}
