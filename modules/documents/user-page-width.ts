// The person's "Seiten in voller Breite anzeigen" (#257,
// modules/document-model/page-width-pref.ts), kept in users.full_width_pages (NULL: never
// chosen, the default – off – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { fullWidthPagesOf, fullWidthPagesSchema } from "@/modules/document-model/page-width-pref";
import type { Identity } from "@/modules/shared/types";

export async function userFullWidthPages(userId: string) {
  return fullWidthPagesOf((await orm.select({ full_width_pages: usersTable.full_width_pages }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.full_width_pages);
}
export async function setUserFullWidthPages(user: Identity, fullWidthPages: z.output<typeof fullWidthPagesSchema>) {
  await orm.update(usersTable).set({ full_width_pages: fullWidthPages ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { fullWidthPages };
}
