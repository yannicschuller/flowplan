// The person's "Seitensymbol" (#214, modules/shared/page-icon-pref.ts), kept in
// users.page_icon (NULL: never chosen, the default applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pageIconPrefOf, pageIconPrefSchema } from "@/modules/shared/page-icon-pref";
import type { Identity } from "@/modules/shared/types";

export async function userPageIcon(userId: string) {
  return pageIconPrefOf((await orm.select({ page_icon: usersTable.page_icon }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.page_icon);
}
export async function setUserPageIcon(user: Identity, pageIcon: z.output<typeof pageIconPrefSchema>) {
  await orm.update(usersTable).set({ page_icon: pageIcon }).where(eq(usersTable.id, user.id));
  return { pageIcon };
}
