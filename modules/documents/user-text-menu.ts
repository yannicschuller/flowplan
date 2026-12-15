// The person's "Menü bei Textauswahl" (#200, modules/shared/text-menu-pref.ts), kept in
// users.text_menu (NULL: never chosen, the default applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { textMenuPrefOf, textMenuPrefSchema } from "@/modules/shared/text-menu-pref";
import type { Identity } from "@/modules/shared/types";

export async function userTextMenu(userId: string) {
  return textMenuPrefOf((await orm.select({ text_menu: usersTable.text_menu }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.text_menu);
}
export async function setUserTextMenu(user: Identity, textMenu: z.output<typeof textMenuPrefSchema>) {
  await orm.update(usersTable).set({ text_menu: textMenu }).where(eq(usersTable.id, user.id));
  return { textMenu };
}
