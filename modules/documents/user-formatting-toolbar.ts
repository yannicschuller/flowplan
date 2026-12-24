// The person's "Formatierungsleiste" (#235, modules/shared/toolbar-pref.ts), kept in
// users.formatting_toolbar (NULL or "theme": never chosen).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { formattingToolbarSchema, storedFormattingToolbar } from "@/modules/shared/toolbar-pref";
import type { Identity } from "@/modules/shared/types";

// `themeDefault`: the active theme's switch, for people who never chose.
export async function userFormattingToolbar(userId: string, themeDefault?: "always" | "on-demand") {
  const stored = (await orm.select({ formatting_toolbar: usersTable.formatting_toolbar }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.formatting_toolbar;
  return storedFormattingToolbar(stored, themeDefault);
}
export async function setUserFormattingToolbar(user: Identity, formattingToolbar: z.output<typeof formattingToolbarSchema>) {
  await orm.update(usersTable).set({ formatting_toolbar: formattingToolbar }).where(eq(usersTable.id, user.id));
  return { formattingToolbar };
}
