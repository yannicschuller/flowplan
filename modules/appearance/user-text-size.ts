// The person's "Textgröße" (#857, modules/shared/text-size-pref.ts), kept in
// users.text_size (NULL: never chosen, the default – normal – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { DEFAULT_TEXT_SIZE, textSizeOf, textSizeSchema } from "@/modules/shared/text-size-pref";
import type { Identity } from "@/modules/shared/types";

export async function userTextSize(userId: string) {
  const [user] = await orm.select({ text_size: usersTable.text_size }).from(usersTable).where(eq(usersTable.id, userId));
  return textSizeOf(user?.text_size);
}
export async function setUserTextSize(user: Identity, textSize: z.output<typeof textSizeSchema>) {
  await orm.update(usersTable).set({ text_size: textSize === DEFAULT_TEXT_SIZE ? null : textSize }).where(eq(usersTable.id, user.id));
  return { textSize };
}
