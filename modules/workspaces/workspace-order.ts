// The person's own order of their workspaces (#991): arranged in the
// workspace menu (drag, Alt/⌥ + ↑/↓, "Anordnen" on phones), stored per
// person on the server (users.workspace_order, modules/workspaces/user-workspace-order.ts)
// and delivered in that order wherever the workspaces are listed for them
// (the bootstrap, so the apps and the desktop app follow; MCP's
// list_workspaces). Ctrl/⌘ + Shift + 1 … 9 open the 1st … 9th in it
// (modules/app-shell/workspace-shortcuts.ts).
//
// The stored order is a list of workspace ids. Workspaces not in it – new
// ones, joined later, or all of them for someone who never arranged – follow
// in the order they come (oldest first), so a new workspace goes to the end.
// Ids of workspaces the person no longer belongs to are ignored.

import { z } from "zod";

// At most this many ids are kept.
export const WORKSPACE_ORDER_MAX = 1000;

// What the command `profile.workspaceOrder` takes.
export const workspaceOrderInput = z.object({
  workspaceIds: z.array(z.string().uuid()).max(WORKSPACE_ORDER_MAX),
});

// The stored value as a list of ids: anything unreadable is no order.
const workspaceId = z.string().min(1).max(64);
export function workspaceOrderOf(value: string | readonly unknown[] | null | undefined): string[] {
  let list = value;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      list = JSON.parse(text.data);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  for (const id of list) {
    const parsed = workspaceId.safeParse(id);
    if (parsed.success) seen.add(parsed.data);
  }
  return [...seen].slice(0, WORKSPACE_ORDER_MAX);
}

// The workspaces in the person's order: those in `order` first, as there,
// the rest after them in the order they came.
export function orderWorkspaces<T extends { id: string }>(list: T[], order: readonly string[] | null | undefined): T[] {
  if (!order?.length) return list;
  const rank = new Map(order.map((id, i) => [id, i]));
  return list
    .map((item, i) => ({ item, i, r: rank.get(item.id) ?? Infinity }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}

// A list of ids with one moved to `to` (its index after the move, clamped).
export function moveWorkspaceTo(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

// One step up (-1) or down (+1), as Alt/⌥ + ↑/↓ does; at an end nothing moves.
export function stepWorkspace(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  return moveWorkspaceTo(ids, id, from + delta);
}

export const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
