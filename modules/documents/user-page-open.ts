// The person's "Seiten öffnen" (#859, modules/database-model/page-open-pref.ts), kept in
// users.page_open (NULL: never chosen or the default – "full").
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { DEFAULT_PAGE_OPEN, pageOpenOf, pageOpenSchema } from "@/modules/database-model/page-open-pref";
import type { Identity } from "@/modules/shared/types";

export async function userPageOpen(userId: string) {
  return pageOpenOf((await orm.select({ page_open: usersTable.page_open }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.page_open);
}
export async function setUserPageOpen(user: Identity, pageOpen: z.output<typeof pageOpenSchema>) {
  await orm.update(usersTable).set({ page_open: pageOpen === DEFAULT_PAGE_OPEN ? null : pageOpen }).where(eq(usersTable.id, user.id));
  return { pageOpen };
}
