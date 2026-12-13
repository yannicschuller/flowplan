// "Auch Aufgaben ohne Person aus meinen Seiten" (#511, the switch in My
// tasks): whether My tasks also lists the open unassigned tasks in pages the
// person created when they have no date – without it only the dated ones
// count as the person's own to-dos (modules/tasks/doc-tasks.ts taskRows). Off by
// default. Stored per person on the server, for every workspace and device
// (users.my_tasks_unassigned: NULL = never chosen, off; 0 = off; 1 = on).
// Everything built on My tasks follows it: the list, the other workspaces,
// the start page's and the phone's task widgets, the weekly digest and MCP.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { Identity } from "@/modules/shared/types";

export const unassignedTasksSchema = z.boolean();

export async function userUnassignedTasks(userId: string) {
  const [user] = await orm.select({ my_tasks_unassigned: usersTable.my_tasks_unassigned }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return Number(user?.my_tasks_unassigned || 0) === 1;
}
// The command `tasks.unassigned`.
export async function setUserUnassignedTasks(user: Identity, input: Parameters<typeof unassignedTasksSchema.parse>[0]) {
  const unassigned = unassignedTasksSchema.parse(input);
  await orm.update(usersTable).set({ my_tasks_unassigned: unassigned ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { unassigned };
}
