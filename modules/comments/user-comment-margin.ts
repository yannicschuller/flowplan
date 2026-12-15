// The person's "Textkommentare: am Rand / unter dem Dokument" (#387,
// modules/comments/comment-margin-pref.ts), kept in users.comment_margin (NULL: never
// chosen, the default – the margin – applies).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { commentMarginOf, commentMarginSchema } from "./comment-margin-pref";
import type { Identity } from "@/modules/shared/types";

export async function userCommentMargin(userId: string) {
  const [user] = await orm.select({ comment_margin: usersTable.comment_margin }).from(usersTable).where(eq(usersTable.id, userId));
  return commentMarginOf(user?.comment_margin);
}
export async function setUserCommentMargin(user: Identity, commentMargin: z.output<typeof commentMarginSchema>) {
  await orm.update(usersTable).set({ comment_margin: commentMargin ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { commentMargin };
}
