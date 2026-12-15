// The person's "Uhrzeit" (#986, modules/shared/clock-pref.ts), kept in users.clock (NULL:
// never chosen – automatic).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { clockPrefOf, clockPrefSchema } from "@/modules/shared/clock-pref";
import type { Identity } from "@/modules/shared/types";

export async function userClock(userId: string) {
  const [user] = await orm.select({ clock: usersTable.clock }).from(usersTable).where(eq(usersTable.id, userId));
  return clockPrefOf(user?.clock);
}
export async function setUserClock(user: Identity, clock: z.output<typeof clockPrefSchema>) {
  await orm.update(usersTable).set({ clock: clock === "auto" ? null : clock }).where(eq(usersTable.id, user.id));
  return { clock };
}
