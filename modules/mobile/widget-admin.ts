// Whether a widget's person administers the instance (the cockpit and
// status widgets), checked against the database on every request.
import { and, eq, sql as dsql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { usersTable } from "@/modules/platform/db-schema/users";
import { adminGroup } from "@/modules/auth/auth";
import type { Identity } from "@/modules/shared/types";

// Whether this device's person administers the instance – decided anew on
// every request: the groups come fresh from the session behind this device
// token (widgetUser, modules/mobile/mobile-devices.ts) – removing the right ends that
// session –, the account must be active and a local account still an admin.
export async function isInstanceAdmin(user: Identity) {
  if (user.demo || !user.groups.includes(adminGroup())) return false;
  if (!(await orm.select({ one: dsql`1` }).from(usersTable).where(and(eq(usersTable.id, user.id), eq(usersTable.disabled, 0))).limit(1)).length) return false;
  const [local] = await orm.select({ is_admin: localAccountsTable.is_admin }).from(localAccountsTable).where(eq(localAccountsTable.user_id, user.id)).limit(1);
  return !local || !!local.is_admin;
}
