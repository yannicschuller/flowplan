// The person's folded due groups in My tasks (#961, lib/my-tasks-folded.ts),
// kept in users.my_tasks_folded (NULL: none folded).
import { one, run } from "./db";
import { foldedGroupsOf, foldedGroupsSchema } from "./my-tasks-folded";
import type { Identity } from "./types";

export async function userFoldedGroups(userId: string) {
  return foldedGroupsOf((await one<{ my_tasks_folded: string | null }>("SELECT my_tasks_folded FROM users WHERE id=?", userId))?.my_tasks_folded);
}
// The command `tasks.folded`: the whole list (each group once, in order).
export async function setUserFoldedGroups(user: Identity, input: unknown) {
  const folded = foldedGroupsOf(foldedGroupsSchema.parse(input));
  await run("UPDATE users SET my_tasks_folded=? WHERE id=?", folded.length ? JSON.stringify(folded) : null, user.id);
  return { folded };
}
