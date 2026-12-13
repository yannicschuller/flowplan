// The person's folded due groups in My tasks (#961, modules/shared/my-tasks-folded.ts),
// kept in users.my_tasks_folded (NULL: none folded).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { foldedGroupsOf, foldedGroupsSchema } from "@/modules/shared/my-tasks-folded";
import type { Identity } from "@/modules/shared/types";

export async function userFoldedGroups(userId: string) {
  const [user] = await orm.select({ my_tasks_folded: usersTable.my_tasks_folded }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return foldedGroupsOf(user?.my_tasks_folded);
}
// The command `tasks.folded`: the whole list (each group once, in order).
export async function setUserFoldedGroups(user: Identity, input: Parameters<typeof foldedGroupsSchema.parse>[0]) {
  const folded = foldedGroupsOf(foldedGroupsSchema.parse(input));
  await orm.update(usersTable).set({ my_tasks_folded: folded.length ? JSON.stringify(folded) : null }).where(eq(usersTable.id, user.id));
  return { folded };
}
