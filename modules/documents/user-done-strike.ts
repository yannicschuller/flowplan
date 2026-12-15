// The person's "Erledigte Aufgaben durchstreichen" (#458,
// modules/ui/done-strike-pref.ts), kept in users.strike_done_tasks (NULL: never
// chosen, the default – struck through – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { strikeDoneTasksOf, strikeDoneTasksSchema } from "@/modules/ui/done-strike-pref";
import type { Identity } from "@/modules/shared/types";

export async function userStrikeDoneTasks(userId: string) {
  return strikeDoneTasksOf((await orm.select({ strike_done_tasks: usersTable.strike_done_tasks }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.strike_done_tasks);
}
export async function setUserStrikeDoneTasks(user: Identity, strikeDoneTasks: z.output<typeof strikeDoneTasksSchema>) {
  await orm.update(usersTable).set({ strike_done_tasks: strikeDoneTasks ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { strikeDoneTasks };
}
