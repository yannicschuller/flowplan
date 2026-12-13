// The person's own order of their workspaces (#991, modules/workspaces/workspace-order.ts),
// kept in users.workspace_order (NULL: never arranged – oldest first) and
// changed with the command `profile.workspaceOrder`.
import { asc, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { orderWorkspaces, workspaceOrderInput, workspaceOrderOf } from "./workspace-order";
import type { Identity } from "@/modules/shared/types";

export async function userWorkspaceOrder(userId: string): Promise<string[]> {
  return workspaceOrderOf((await orm.select({ workspace_order: usersTable.workspace_order }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.workspace_order);
}

// A list of the person's workspaces (as they come, oldest first) in their order.
export async function inWorkspaceOrder<T extends { id: string }>(userId: string, list: T[]): Promise<T[]> {
  return list.length > 1 ? orderWorkspaces(list, await userWorkspaceOrder(userId)) : list;
}

// The new order: the given ids of workspaces the person belongs to, then
// the rest of theirs as before. Returns the whole order now in effect.
export async function setWorkspaceOrder(user: Pick<Identity, "id">, input: { workspaceIds?: unknown }) {
  const { workspaceIds } = workspaceOrderInput.parse(input);
  const mine = await orm
    .select({ id: workspacesTable.id })
    .from(workspacesTable)
    .innerJoin(membersTable, eq(membersTable.workspace_id, workspacesTable.id))
    .where(eq(membersTable.user_id, user.id))
    .orderBy(asc(workspacesTable.created_at));
  const member = new Set(mine.map((w) => w.id));
  const given = [...new Set(workspaceIds)].filter((id) => member.has(id));
  const order = orderWorkspaces(orderWorkspaces(mine, await userWorkspaceOrder(user.id)), given).map((w) => w.id);
  await orm.update(usersTable).set({ workspace_order: order.length ? JSON.stringify(order) : null }).where(eq(usersTable.id, user.id));
  return { workspaceIds: order };
}
