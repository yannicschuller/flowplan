// The person's "`>` erzeugt" (#230, modules/shared/quote-shortcut-pref.ts), kept in
// users.quote_shortcut (NULL: never chosen, the default – a toggle – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { quoteShortcutOf, quoteShortcutSchema } from "@/modules/shared/quote-shortcut-pref";
import type { Identity } from "@/modules/shared/types";

export async function userQuoteShortcut(userId: string) {
  return quoteShortcutOf((await orm.select({ quote_shortcut: usersTable.quote_shortcut }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.quote_shortcut);
}
export async function setUserQuoteShortcut(user: Identity, quoteShortcut: z.output<typeof quoteShortcutSchema>) {
  await orm.update(usersTable).set({ quote_shortcut: quoteShortcut }).where(eq(usersTable.id, user.id));
  return { quoteShortcut };
}
