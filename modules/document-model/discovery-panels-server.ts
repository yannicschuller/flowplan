// The panels below pages and records on the server (#1015,
// modules/shared/discovery-panels.ts): the person's own choice in
// users.discovery_panels (profile.discoveryPanels, null: back to the
// workspace's default), the workspace's default in
// workspaces.discovery_panels (workspace.discoveryPanels, owners only).
// Both come with the bootstrap.
import { audit, one, run } from "@/modules/platform/db";
import { allPanelsOn, discoveryPanelsBootOf, discoveryPanelsSchema, DISCOVERY_PANELS, panelChoiceOf, resolveDiscoveryPanels, type DiscoveryPanelsBoot } from "@/modules/shared/discovery-panels";
import { requireMember } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";

export async function discoveryPanelsBoot(userId: string, workspaceId: string): Promise<DiscoveryPanelsBoot> {
  const own = (await one<{ discovery_panels: string | null }>("SELECT discovery_panels FROM users WHERE id=?", userId))?.discovery_panels;
  const workspace = (await one<{ discovery_panels: string | null }>("SELECT discovery_panels FROM workspaces WHERE id=?", workspaceId))?.discovery_panels;
  return discoveryPanelsBootOf(own, workspace);
}

const userPanels = discoveryPanelsSchema.nullable();

// profile.discoveryPanels: all three, or null for the workspace's default.
export async function setUserDiscoveryPanels(user: Identity, input: Parameters<typeof userPanels.parse>[0]) {
  const panels = userPanels.parse(input);
  await run("UPDATE users SET discovery_panels=? WHERE id=?", panels ? JSON.stringify(panels) : null, user.id);
  return { discoveryPanels: panels };
}

// workspace.discoveryPanels: the default for everyone in the workspace
// without a choice of their own. All on is stored as NULL. In the activity
// log.
export async function setWorkspaceDiscoveryPanels(user: Identity, workspaceId: string, input: Parameters<typeof discoveryPanelsSchema.parse>[0]) {
  await requireMember(user, workspaceId, "owner");
  const panels = discoveryPanelsSchema.parse(input);
  const before = resolveDiscoveryPanels(null, panelChoiceOf((await one<{ discovery_panels: string | null }>("SELECT discovery_panels FROM workspaces WHERE id=?", workspaceId))?.discovery_panels));
  await run("UPDATE workspaces SET discovery_panels=? WHERE id=?", allPanelsOn(panels) ? null : JSON.stringify(panels), workspaceId);
  const change = DISCOVERY_PANELS.filter((p) => before[p] !== panels[p])
    .map((p) => `${p}: ${panels[p] ? "on" : "off"}`)
    .join("; ");
  if (change) await audit(user.id, "workspace.discoveryPanels", workspaceId, change);
  return { discoveryPanels: panels };
}
