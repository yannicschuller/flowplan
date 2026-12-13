// The person's "Symbol bei externen Links" (#217,
// modules/document-model/external-link-icon-pref.ts), kept in users.external_link_icon (NULL:
// never chosen, the default – on – applies).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { externalLinkIconOf, externalLinkIconSchema } from "./external-link-icon-pref";
import type { Identity } from "@/modules/shared/types";

export async function userExternalLinkIcon(userId: string) {
  return externalLinkIconOf((await orm.select({ external_link_icon: usersTable.external_link_icon }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.external_link_icon);
}
export async function setUserExternalLinkIcon(user: Identity, input: Parameters<typeof externalLinkIconSchema.parse>[0]) {
  const externalLinkIcon = externalLinkIconSchema.parse(input);
  await orm.update(usersTable).set({ external_link_icon: externalLinkIcon ? 1 : 0 }).where(eq(usersTable.id, user.id));
  return { externalLinkIcon };
}
