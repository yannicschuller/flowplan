// The person's "Formatierungsleiste" (#235, modules/shared/toolbar-pref.ts), kept in
// users.formatting_toolbar (NULL: never chosen, the default – hidden – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { formattingToolbarOf, formattingToolbarSchema } from "@/modules/shared/toolbar-pref";
import type { Identity } from "@/modules/shared/types";

// Never chosen: the active theme's default (modules/appearance/ui-theme-switches.ts
// formattingToolbar), else hidden.
export async function userFormattingToolbar(userId: string, themeDefault?: "always" | "on-demand") {
  const stored = (await orm.select({ formatting_toolbar: usersTable.formatting_toolbar }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.formatting_toolbar;
  return formattingToolbarOf(stored ?? (themeDefault === "always" ? "show" : null));
}
export async function setUserFormattingToolbar(user: Identity, formattingToolbar: z.output<typeof formattingToolbarSchema>) {
  await orm.update(usersTable).set({ formatting_toolbar: formattingToolbar }).where(eq(usersTable.id, user.id));
  return { formattingToolbar };
}
