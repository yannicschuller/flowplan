// The person's "Ton beim Abhaken von Aufgaben" (#960,
// modules/notifications/task-done-sound.ts), kept in users.task_done_sound (NULL: never
// chosen, the default – on – applies).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { taskDoneSoundOf, taskDoneSoundSchema } from "./task-done-sound";
import type { Identity } from "@/modules/shared/types";

export async function userTaskDoneSound(userId: string) {
  return taskDoneSoundOf((await orm.select({ task_done_sound: usersTable.task_done_sound }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.task_done_sound);
}
export async function setUserTaskDoneSound(user: Identity, input: Parameters<typeof taskDoneSoundSchema.parse>[0]) {
  const taskDoneSound = taskDoneSoundSchema.parse(input);
  await orm.update(usersTable).set({ task_done_sound: taskDoneSound ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { taskDoneSound };
}
