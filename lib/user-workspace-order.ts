// The person's own order of their workspaces (#991, lib/workspace-order.ts),
// kept in users.workspace_order (NULL: never arranged – oldest first) and
// changed with the command `profile.workspaceOrder`.
import { all, one, run } from "./db";
import { orderWorkspaces, workspaceOrderInput, workspaceOrderOf } from "./workspace-order";
import type { Identity } from "./types";

export async function userWorkspaceOrder(userId: string): Promise<string[]> {
  return workspaceOrderOf((await one<{ workspace_order: string | null }>("SELECT workspace_order FROM users WHERE id=?", userId))?.workspace_order);
}

// A list of the person's workspaces (as they come, oldest first) in their order.
export async function inWorkspaceOrder<T extends { id: string }>(userId: string, list: T[]): Promise<T[]> {
  return list.length > 1 ? orderWorkspaces(list, await userWorkspaceOrder(userId)) : list;
}

// The new order: the given ids of workspaces the person belongs to, then
// the rest of theirs as before. Returns the whole order now in effect.
export async function setWorkspaceOrder(user: Pick<Identity, "id">, input: unknown) {
  const { workspaceIds } = workspaceOrderInput.parse(input);
  const mine = await all<{ id: string }>(
    "SELECT w.id FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY w.created_at,w.id",
    user.id,
  );
  const member = new Set(mine.map((w) => w.id));
  const given = [...new Set(workspaceIds)].filter((id) => member.has(id));
  const order = orderWorkspaces(orderWorkspaces(mine, await userWorkspaceOrder(user.id)), given).map((w) => w.id);
  await run("UPDATE users SET workspace_order=? WHERE id=?", order.length ? JSON.stringify(order) : null, user.id);
  return { workspaceIds: order };
}
