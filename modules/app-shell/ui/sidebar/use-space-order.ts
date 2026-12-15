import { useState, useRef } from "react";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { TreeUi } from "./use-tree-ui";
export function useSpaceOrder({ core, env, treeUi }: { core: PageDataState; env: ShellEnvironment; treeUi: TreeUi }) {
  "use no memo";
  const { act, boot } = core;
  const { t } = env;
  const { setBranchNote } = treeUi;
  // The order of the spaces (issue #48, modules/workspaces/space-order.ts): workspace
  // owners drag a space by its header or use "Nach oben"/"Nach unten" in its
  // "…" menu. Only the spaces shown here are sent; the others keep their place.
  const canReorderSpaces = boot.workspace.role === "owner" && !boot.workspace.guest && boot.spaces.length > 1;
  const [spaceDrop, setSpaceDrop] = useState<{ id: string; placement: "before" | "after" } | null>(null);
  const [spaceMoveNote, setSpaceMoveNote] = useState("");
  async function reorderSpaces(order: string[] | null, moved: string) {
    if (!order) return;
    const space = boot.spaces.find((s) => s.id === moved);
    const result = await act({ action: "space.reorder", workspaceId: boot.workspace.id, order });
    if (!result || !space) return;
    // Screen readers hear where the space went (the menu closes on select).
    const at = order.indexOf(moved) + 1;
    setBranchNote("");
    setSpaceMoveNote(
      t(`„${space.name}“ steht jetzt an Position ${at} von ${order.length}.`, `“${space.name}” is now at position ${at} of ${order.length}.`),
    );
  }
  // The order of the sub-spaces of one space (#909, modules/workspaces/space-order.ts
  // "space.reorderChildren"): who may write in the space drags a sub-space
  // among its siblings or uses "Nach oben"/"Nach unten" in its menu. Reorder
  // only – a drop never moves it into another space.
  const [subspaceDrop, setSubspaceDrop] = useState<{ id: string; placement: "before" | "after" } | null>(null);
  const subspaceDragSource = useRef<{ id: string; parent: string } | null>(null);
  async function reorderSubspaces(parentId: string, order: string[] | null, moved: string) {
    if (!order) return;
    const space = boot.spaces.find((s) => s.id === moved);
    const result = await act({ action: "space.reorderChildren", parentId, order });
    if (!result || !space) return;
    const at = order.indexOf(moved) + 1;
    setBranchNote("");
    setSpaceMoveNote(
      t(`„${space.name}“ steht jetzt an Position ${at} von ${order.length}.`, `“${space.name}” is now at position ${at} of ${order.length}.`),
    );
  }
  return { canReorderSpaces, spaceDrop, setSpaceDrop, spaceMoveNote, setSpaceMoveNote, reorderSpaces, subspaceDrop, setSubspaceDrop, subspaceDragSource, reorderSubspaces };
}
export type SpaceOrder = ReturnType<typeof useSpaceOrder>;
