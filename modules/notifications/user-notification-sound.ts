// The person's "Ton bei neuen Benachrichtigungen" (#401,
// modules/shared/notification-sound.ts), kept in users.notification_sound (NULL: never
// chosen, the default – "soft" – applies).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { notificationSoundOf, notificationSoundSchema } from "@/modules/shared/notification-sound";
import type { Identity } from "@/modules/shared/types";

export async function userNotificationSound(userId: string) {
  return notificationSoundOf((await orm.select({ notification_sound: usersTable.notification_sound }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.notification_sound);
}
export async function setUserNotificationSound(user: Identity, input: Parameters<typeof notificationSoundSchema.parse>[0]) {
  const notificationSound = notificationSoundSchema.parse(input);
  await orm.update(usersTable).set({ notification_sound: notificationSound }).where(eq(usersTable.id, user.id));
  return { notificationSound };
}
