// The person's "Ton beim Abhaken von Aufgaben" (#960,
// lib/task-done-sound.ts), kept in users.task_done_sound (NULL: never
// chosen, the default – on – applies).
import { one, run } from "./db";
import { taskDoneSoundOf, taskDoneSoundSchema } from "./task-done-sound";
import type { Identity } from "./types";

export async function userTaskDoneSound(userId: string) {
  return taskDoneSoundOf((await one<{ task_done_sound: number | null }>("SELECT task_done_sound FROM users WHERE id=?", userId))?.task_done_sound);
}
export async function setUserTaskDoneSound(user: Identity, input: unknown) {
  const taskDoneSound = taskDoneSoundSchema.parse(input);
  await run("UPDATE users SET task_done_sound=? WHERE id=?", taskDoneSound ? 1 : 0, user.id);
  return { taskDoneSound };
}
