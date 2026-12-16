import { useState, useEffectEvent, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { showToast } from "@/modules/ui/ui/toast";
import { ancestorIds, spaceFoldChanges } from "@/modules/ui/sidebar-folds";
import { leavesBranch, readBranch, writeBranch } from "@/modules/app-shell/sidebar-branch";
import { spaceAncestors } from "@/modules/workspaces/subspace-tree";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { PreloadOpening } from "../shell-data/use-preload-opening";
import type { SpaceOrder } from "./use-space-order";
import type { TreeFolds } from "./use-tree-folds";
import type { TreeUi } from "./use-tree-ui";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useTreeBranch({ core, env, preload, spaceOrder, treeFolds, treeUi, view }: { core: PageDataState; env: ShellEnvironment; preload: PreloadOpening; spaceOrder: SpaceOrder; treeFolds: TreeFolds; treeUi: TreeUi; view: WorkspaceView }) {
  "use no memo";
  const { boot, pageId, screen } = core;
  const { t } = env;
  const { openingPage } = preload;
  const { setSpaceMoveNote } = spaceOrder;
  const { foldSpace, folds, setRevealed } = treeFolds;
  const { setBranchNote, setTreeFocus, treeRoot } = treeUi;
  const { activePages } = view;
  // A branch of the tree focused in the sidebar (#318, modules/app-shell/sidebar-branch.ts):
  // the tree shows that page as its root, with "←", the path and "×" above.
  // Per workspace on this device; a page opened outside the branch shows the
  // whole tree again (with a hint), so the open page is always in the tree.
  const [treeBranch, setTreeBranchState] = useState<string | null>(null);
  const branchPage = treeBranch ? activePages.find((p) => p.id === treeBranch) : undefined;
  const branchRef = useRef<string | null>(null);
  const branchWorkspace = useRef<string | null>(null);
  useLayoutSync(() => {
    if (branchWorkspace.current !== boot.workspace.id) {
      branchWorkspace.current = boot.workspace.id;
      setTreeBranchState(readBranch(window.localStorage, boot.workspace.id, boot.pages));
    } else if (treeBranch && !branchPage) {
      setTreeBranchState(null);
      writeBranch(window.localStorage, boot.workspace.id, null);
    }
  }, [treeBranch, branchPage, boot.workspace.id, boot.pages]);
  const setTreeBranch = (id: string | null, { moveFocus = false } = {}) => {
    const before = branchRef.current;
    if (id === before) return;
    const page = id ? activePages.find((p) => p.id === id) : undefined;
    setTreeBranchState(page ? page.id : null);
    branchRef.current = page ? page.id : null;
    writeBranch(localStorage, boot.workspace.id, page ? page.id : null);
    const untitled = t("Ohne Titel", "Untitled");
    setSpaceMoveNote("");
    setBranchNote(
      page
        ? t(`Seitenbaum auf „${page.title || untitled}“ fokussiert`, `Page tree focused on “${page.title || untitled}”`)
        : t("Ganzer Seitenbaum", "Whole page tree"),
    );
    // Back in the whole tree: the way to the branch stays unfolded, so it
    // is found where it was.
    if (!page && before) {
      setRevealed((current) => new Set([...current, before, ...ancestorIds(boot.pages, before)]));
      const space = activePages.find((p) => p.id === before)?.space_id;
      if (space && folds.has(`s:${space}`)) foldSpace(space, false);
    }
    if (page || before) setTreeFocus(page ? page.id : before);
    // A header button that went away (a crumb, "×"): the focus goes to the
    // root of the tree shown now, or the page focused before.
    if (moveFocus)
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        treeRoot.current?.querySelector<HTMLElement>(`[role="tree"] [data-tree-id="${page ? page.id : before}"]`)?.focus();
      });
  };
  const hasSubPages = (id: string) => activePages.some((p) => p.parent_id === id);
  // Opening a page outside the branch leaves it. Not for the page the app
  // opens with (the address after a reload): only changes after that.
  const branchSeen = useRef<{ armed: boolean; page: string | null }>({ armed: false, page: null });
  const leaveBranchFor = useEffectEvent((openedPageId: string) => {
    const seen = branchSeen.current;
    const branch = branchRef.current;
    if (seen.armed && branch && leavesBranch(activePages, branch, seen.page, openedPageId)) {
      const from = activePages.find((p) => p.id === branch),
        to = activePages.find((p) => p.id === openedPageId);
      const untitled = t("Ohne Titel", "Untitled");
      setTreeBranch(null);
      showToast({
        text: t(
          `„${to?.title || untitled}“ liegt nicht unter „${from?.title || untitled}“ – der Seitenbaum zeigt wieder alles.`,
          `“${to?.title || untitled}” is not below “${from?.title || untitled}” – the page tree shows everything again.`,
        ),
        action: { label: t("Wieder fokussieren", "Focus again"), run: () => setTreeBranch(branch) },
      });
    }
  });
  useLayoutSync(() => {
    if (screen === "page" && pageId) {
      leaveBranchFor(pageId);
      branchSeen.current = { armed: true, page: pageId };
    } else if (!location.hash.startsWith("#page=")) branchSeen.current = { armed: true, page: null };
  }, [screen, pageId]);
  // "Alle aufklappen" / "Alle zuklappen" in a space's menu.
  const foldAll = (spaceId: string, open: boolean) => {
    if (!open) {
      const inSpace = new Set(boot.pages.filter((p) => p.space_id === spaceId).map((p) => p.id));
      setRevealed((current) => new Set([...current].filter((id) => !inSpace.has(id))));
    }
    folds.change(spaceFoldChanges(boot.pages, spaceId, open));
    if (open) foldSpace(spaceId, false);
  };
  // Opening a page unfolds its space.
  const openSpaceId = openingPage?.space_id;
  const unfoldOpenSpace = useEffectEvent(() => {
    // Not a library (#329): its book navigation leads on, the tree stays folded.
    if (openSpaceId && !boot.spaces.find((sp) => sp.id === openSpaceId)?.library) foldSpace(openSpaceId, false);
    // In a sub-space (#818): its folders and the space it sits in open too.
    const open = boot.spaces.find((sp) => sp.id === openSpaceId);
    if (open?.parent_id) {
      const chain = [open, ...spaceAncestors(boot.spaces, open)];
      const top = chain[chain.length - 1];
      folds.change(Object.fromEntries([...chain.filter((sp) => sp.parent_id).map((sp) => [`so:${sp.id}`, true]), [`s:${top.id}`, false]]));
    }
  });
  const unfoldedSpace = useRef<typeof openSpaceId>(undefined);
  useLayoutSync(() => {
    if (unfoldedSpace.current === openSpaceId) return;
    unfoldedSpace.current = openSpaceId;
    unfoldOpenSpace();
  }, [openSpaceId]);
  return { treeBranch, branchPage, branchRef, setTreeBranch, hasSubPages, foldAll, openSpaceId };
}
export type TreeBranch = ReturnType<typeof useTreeBranch>;
