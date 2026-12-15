// The person's "Seiten öffnen zum" (#938, modules/shared/page-mode.ts), kept in
// users.page_mode (NULL: never chosen or the default – "edit").
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { DEFAULT_PAGE_MODE, pageModeOf, pageModeSchema } from "@/modules/shared/page-mode";
import type { Identity } from "@/modules/shared/types";

export async function userPageMode(userId: string) {
  return pageModeOf((await orm.select({ page_mode: usersTable.page_mode }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.page_mode);
}
export async function setUserPageMode(user: Identity, pageMode: z.output<typeof pageModeSchema>) {
  await orm.update(usersTable).set({ page_mode: pageMode === DEFAULT_PAGE_MODE ? null : pageMode }).where(eq(usersTable.id, user.id));
  return { pageMode };
}
