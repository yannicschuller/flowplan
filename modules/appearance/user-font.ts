// The person's "Schriftart" (#512, modules/appearance/personal-font.ts), kept in
// users.ui_font (NULL: never chosen or "Standard" – the workspace's
// interface font or Flowplan's own applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { personalFontOf, personalFontSchema } from "@/modules/appearance/personal-font";
import type { Identity } from "@/modules/shared/types";

export async function userFont(userId: string) {
  const [user] = await orm.select({ ui_font: usersTable.ui_font }).from(usersTable).where(eq(usersTable.id, userId));
  return personalFontOf(user?.ui_font);
}
export async function setUserFont(user: Identity, font: z.output<typeof personalFontSchema>) {
  await orm.update(usersTable).set({ ui_font: font }).where(eq(usersTable.id, user.id));
  return { font };
}
