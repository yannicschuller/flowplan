// The person's "Beim Öffnen auf dem Handy" (modules/shared/start-screen.ts), kept in
// users.start_screen (NULL: never chosen, the default – the app – applies).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { startScreenOf, startScreenSchema } from "@/modules/shared/start-screen";
import type { Identity } from "@/modules/shared/types";

export async function userStartScreen(userId: string) {
  const [row] = await orm.select({ start_screen: usersTable.start_screen }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return startScreenOf(row?.start_screen);
}
export async function setUserStartScreen(user: Identity, input: Parameters<typeof startScreenSchema.parse>[0]) {
  const startScreen = startScreenSchema.parse(input);
  await orm.update(usersTable).set({ start_screen: startScreen }).where(eq(usersTable.id, user.id));
  return { startScreen };
}
