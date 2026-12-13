// The person's settings level (#294, modules/settings-kit/settings-level.ts), kept in
// users.settings_level (NULL: none of their own – the instance's default,
// settingsLevelDefault). The person changes it at the top of Settings
// (profile.settingsLevel); administrators set it per person or back to the
// instance's default (admin.settingsLevel, Administration → Benutzer).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, isNull } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { isSettingsLevel, settingsLevelSchema, type SettingsLevelBoot } from "@/modules/settings-kit/settings-level";
import type { Identity } from "@/modules/shared/types";

// The level that applies: the own one, without one the instance's default.
async function resolveSettingsLevel(stored: string | null | undefined): Promise<SettingsLevelBoot> {
  if (isSettingsLevel(stored)) return { level: stored, own: true };
  return { level: (await instanceSettings()).settingsLevelDefault, own: false };
}

export async function userSettingsLevel(userId: string): Promise<SettingsLevelBoot> {
  const [row] = await orm.select({ settings_level: usersTable.settings_level }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return resolveSettingsLevel(row?.settings_level);
}

// profile.settingsLevel: the person's own level (one of the three).
export async function setUserSettingsLevel(user: Identity, input: Parameters<typeof settingsLevelSchema.parse>[0]) {
  const level = settingsLevelSchema.parse(input);
  await orm.update(usersTable).set({ settings_level: level }).where(eq(usersTable.id, user.id));
  return { settingsLevel: { level, own: true } satisfies SettingsLevelBoot };
}

// admin.settingsLevel: an administrator sets a person's level, null for the
// instance's default (no own value). Where the person's own choice lives,
// so they see it and can change it again.
export const adminSettingsLevelSchema = z.object({ userId: z.uuid(), level: settingsLevelSchema.nullable() });
export async function adminSetSettingsLevel(input: Parameters<typeof adminSettingsLevelSchema.parse>[0]) {
  const b = adminSettingsLevelSchema.parse(input);
  if (!(await changes(orm.update(usersTable).set({ settings_level: b.level }).where(and(eq(usersTable.id, b.userId), isNull(usersTable.demo_until))))))
    throw new HttpError(404, "Benutzer nicht gefunden.");
  return { level: b.level, effective: (await resolveSettingsLevel(b.level)).level };
}
