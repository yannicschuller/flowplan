import { elementOf } from "@/modules/ui/dom-target";
import { RECORD_DROP_EVENT, RECORD_OVER_EVENT, startPointerDrag, type RecordDropDetail, type RecordOverDetail } from "@/modules/ui/ui/pointer-drag";
import { useCallback, useMemo, useRef } from "react";
import { haptic } from "@/modules/ui/haptics";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { flipList, type Point } from "@/modules/ui/motion";
import type { Page } from "@/modules/shared/types";
import { treeHaptic } from "../page-tree-row";
import { runWorkspaceAction } from "../background-tasks";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { PageSelection } from "../page-selection/use-page-selection";
import type { SelectionState } from "../page-selection/use-selection-state";
import type { TreeBranch } from "./use-tree-branch";
import type { TreeFolds } from "./use-tree-folds";
import type { TreeHandle } from "./use-tree-handle";
import type { TreeUi } from "./use-tree-ui";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useTreeDrag({ core, dialogs, env, pageSelection, selection, treeBranchState, treeFolds, treeHandle, treeUi, view }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; pageSelection: PageSelection; selection: SelectionState; treeBranchState: TreeBranch; treeFolds: TreeFolds; treeHandle: TreeHandle; treeUi: TreeUi; view: WorkspaceView }) {
  "use no memo";
  const { act, boot, notify } = core;
  const { setToRecord, setToRecords } = dialogs;
  const { t } = env;
  const { bulkPages, movingChecked } = pageSelection;
  const { selectedPages } = selection;
  const { treeBranch } = treeBranchState;
  const { folds, recordFolds, revealed } = treeFolds;
  const { treeHandleDropRef, treeHandleEnd: treeHandleEndRef, treeMark: treeMarkRef } = treeHandle;
  const { setPageMenu, setTreeDrop, treeFilter, treeRoot } = treeUi;
  const { activePages, titledPages, treeIndex, writesIn } = view;
  // After a page is dropped elsewhere in the tree, the other pages move up
  // or down to make room smoothly instead of jumping (FLIP from the
  // positions measured at the drop).
  const treeLayout = useMemo(
    () => ({ treeIndex, treeFilter, treeBranch, keys: folds.keys, revealed, recordFolds, spaces: boot.spaces }),
    [treeIndex, treeFilter, treeBranch, folds.keys, revealed, recordFolds, boot.spaces],
  );
  const treeMove = useRef<{ at: Map<string, Point>; order: string[]; time: number; layout: typeof treeLayout } | null>(null);
  const treeItems = useCallback(() =>
    [...(treeRoot.current?.querySelectorAll<HTMLElement>(".page-nav[data-page-id]") || [])], [treeRoot]);
  function markTreeMove() {
    const root = treeRoot.current;
    if (!root) return;
    const items = treeItems();
    treeMove.current = {
      layout: treeLayout,
      at: flipList(root, items, (el) => el.getAttribute("data-page-id") ?? undefined, null),
      order: items.map((el) => el.dataset.pageId!),
      time: Date.now(),
    };
  }
  // Touch devices drag pages with a handle; the drop target is found under
  // the finger. The top and bottom 35 % of a row reorder, the middle 30 %
  // nests (#637): a finger moving along the list mostly reorders.
  function touchTarget(x: number, y: number): { row: HTMLElement; id: string; placement: "before" | "after" | "inside" } | null {
    const row = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>(".page-nav[data-page-id]");
    if (!row) return null;
    const rect = row.getBoundingClientRect(),
      ratio = (y - rect.top) / rect.height;
    return {
      row,
      id: row.dataset.pageId!,
      placement: (ratio < 0.35
        ? "before"
        : ratio > 0.65
          ? "after"
          : "inside"),
    };
  }
  // Marks one row (or none) as the drop target, on the element itself.
  function markTreeRow(row: HTMLElement | null, placement?: string) {
    const mark = row && placement ? `drop-${placement}` : "",
      was = treeMarkRef.current;
    if (was?.row === row && was?.mark === mark) return;
    if (was) was.row.classList.remove(was.mark);
    treeMarkRef.current = row && mark ? { row, mark } : null;
    if (row && mark) {
      row.classList.add(mark);
      // One tick per new target (#777).
      treeHaptic("light");
    }
  }
  // A dragged page that is part of the selection takes every selected page
  // along (#926); any other page goes alone.
  const draggedPages = (source: string) => (selectedPages.length > 1 && selectedPages.includes(source) ? selectedPages : [source]);
  // Several pages dropped onto a database: they become records, after one
  // confirmation for all (the database itself stays out).
  function dropOnDatabase(source: string, databaseId: string) {
    const pages = draggedPages(source).filter((id) => id !== databaseId);
    if (pages.length > 1) setToRecords({ pageIds: pages, databaseId });
    else if (pages.length) setToRecord({ pageId: pages[0], databaseId });
  }
  // Moves a page dropped onto a row of the tree (by the handle or the
  // browser's drag); "success" in the app once it has moved (#777).
  function moveInTree(source: string, targetId: string, placement: "before" | "after" | "inside") {
    // Several selected pages: as the bulk move, inside or beside the target.
    if (draggedPages(source).length > 1) {
      if (selectedPages.includes(targetId)) return;
      runWorkspaceAction(bulkPages("move", placement === "inside" ? `page:${targetId}` : `beside:${placement}:${targetId}`));
      return;
    }
    runWorkspaceAction(movingChecked([source], { pageId: targetId }, async (meta) => {
      markTreeMove();
      const result = await act({ action: "page.move", pageId: source, targetId, placement, ...(!!meta && { meta }) });
      if (result) treeHaptic("success");
      return result;
    }));
  }
  // The heading of a space, the row of a sub-space or "Noch keine Seiten"
  // take pages too (#1534): an empty one has no page to drop beside. null
  // where the page may not go or already is.
  function spaceTarget(at: Element | null | undefined, source: string | null) {
    const row = at?.closest<HTMLElement>("[data-drop-space]");
    const id = row?.dataset.dropSpace;
    if (!row || !id || !source || !writesIn(id)) return null;
    const p = activePages.find((x) => x.id === source);
    if (draggedPages(source).length < 2 && p?.space_id === id && !p.parent_id) return null;
    return { row, id };
  }
  // At the end of the space's top level, as with "Verschieben nach …".
  function moveToSpace(source: string, sid: string) {
    if (draggedPages(source).length > 1) {
      runWorkspaceAction(bulkPages("move", `space:${sid}`));
      return;
    }
    runWorkspaceAction(movingChecked([source], { spaceId: sid }, async (meta) => {
      markTreeMove();
      const result = await act({ action: "page.move", pageId: source, spaceId: sid, parentId: null, ...(!!meta && { meta }) });
      if (result) treeHaptic("success");
      return result;
    }));
  }
  // Moves a page dropped by the handle onto a row of the tree.
  const dropTreeHandle: typeof treeHandleDropRef.current = (source, x, y) => {
    const target = touchTarget(x, y);
    if (!target) {
      const space = spaceTarget(document.elementFromPoint(x, y), source);
      if (space) moveToSpace(source, space.id);
      return;
    }
    if (target.id === source) return;
    moveInTree(source, target.id, target.placement);
  };
  // A page lifted by its handle (touch after the hold, pen and mouse once
  // they move) follows the finger as a light copy while its row fades in
  // place (modules/ui/ui/pointer-drag.ts). The window follows the pointer, not
  // the handle (#618), the drop target is looked up once per frame and
  // marked on its row without a render (#637), and every end – let go,
  // cancelled by the browser, Esc, the window losing the focus, the drawer
  // closing, the tree going away – clears the mark.
  function startTreeHandleDrag(event: React.PointerEvent<HTMLElement>, source: string) {
    treeHandleEndRef.current?.();
    const row = event.currentTarget.closest<HTMLElement>(".page-nav");
    const done = () => {
      if (treeHandleEndRef.current === quit) treeHandleEndRef.current = null;
      markTreeRow(null);
    };
    const stop = startPointerDrag(event, {
      touch: "hold",
      preview: row,
      source: row,
      perFrame: true,
      // The list scrolls with the finger anywhere below or above it (over
      // the phone's bottom bar too), as before.
      scrollReach: Infinity,
      // …but not past the pages: with the tabs (#1082) the list below the
      // navigation is short, and "Mehr" and "Erste Schritte" after the
      // tree could fill it.
      scrollTargets: () => treeRoot.current?.querySelectorAll(".page-nav[data-page-id], [data-drop-space]"),
      onMove: (point) => {
        const target = touchTarget(point.x, point.y);
        const space = target ? null : spaceTarget(document.elementFromPoint(point.x, point.y), source);
        if (target && target.id !== source) markTreeRow(target.row, target.placement);
        else markTreeRow(space?.row ?? null, "inside");
      },
      onDrop: (point) => {
        done();
        treeHandleDropRef.current(source, point.x, point.y);
      },
      onCancel: done,
    });
    const quit = () => {
      stop?.();
      done();
    };
    treeHandleEndRef.current = stop ? quit : null;
  }
  // A record dragged out of a database (modules/screens/ui/database-view.tsx, with
  // pointer events since #100) onto another database in the sidebar moves
  // there; with Alt (⌥) held it is copied.
  const recordDropRef = useRef((_detail: RecordDropDetail) => {});
  const dropRecord: typeof recordDropRef.current = (from) => {
    const target = titledPages.find((p) => p.id === from.targetPageId);
    if (!target || target.kind !== "database" || !from.pageId || !from.rowId || from.pageId === target.id) return;
    const mode = from.copy ? "copy" : "move";
    runWorkspaceAction(act({ action: "rows.transfer", pageId: from.pageId, rowIds: [from.rowId], targetPageId: target.id, mode }).then((result) => {
      if (result)
        notify(mode === "move" ? t(`Eintrag nach „${target.title}“ verschoben.`, `Record moved to “${target.title}”.`) : t(`Eintrag nach „${target.title}“ kopiert.`, `Record copied to “${target.title}”.`));
    }));
  };
  useWindowListener(RECORD_OVER_EVENT, (e) => {
    const id = e.detail.targetPageId;
    setTreeDrop((current) =>
      id ? { id, placement: "records" } : current?.placement === "records" ? null : current,
    );
  });
  useWindowListener(RECORD_DROP_EVENT, (e) => {
    setTreeDrop(null);
    recordDropRef.current(e.detail);
  });
  // Touch: holding a page for half a second opens its menu (phones have no
  // right click); moving the finger scrolls instead.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; opened: boolean } | null>(null);
  const pressMenu = (p: Page, today?: boolean) => pressOpen((x, y) => setPageMenu({ page: p, x, y, today }));
  // The same long press for any row: `open` shows its menu at the finger.
  const pressOpen = (open: (x: number, y: number) => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      // A new touch or click is no longer the end of an earlier long press:
      // its click goes through (the "+" tapped right after the hold that
      // showed it did nothing, #1082).
      clearTimeout(press.current?.timer);
      press.current = null;
      if (e.pointerType !== "touch" || elementOf(e.target)?.closest(".nav-drag, .nav-add, .nav-more, .tree-toggle")) return;
      const { clientX: x, clientY: y } = e;
      press.current = {
        x,
        y,
        opened: false,
        timer: setTimeout(() => {
          if (!press.current) return;
          press.current.opened = true;
          haptic("light");
          open(x, y);
        }, 480),
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const state = press.current;
      if (state && !state.opened && Math.hypot(e.clientX - state.x, e.clientY - state.y) > 8) {
        clearTimeout(state.timer);
        press.current = null;
      }
    },
    onPointerUp: () => {
      if (press.current && !press.current.opened) {
        clearTimeout(press.current.timer);
        press.current = null;
      }
    },
    onPointerCancel: () => {
      clearTimeout(press.current?.timer);
      press.current = null;
    },
    // The lift that ends a long press sends no mouse events: on phones the
    // menu is a sheet over the row (#1354), where they would land on its
    // scrim and take the focus out of the menu.
    onTouchEnd: (e: React.TouchEvent) => {
      if (press.current?.opened && e.cancelable) e.preventDefault();
    },
    // Nor may its mousedown move the focus to the entry: the menu would
    // close again (focus outside).
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (press.current?.opened) e.preventDefault();
    },
    // The tap that ends a long press must not also open the page.
    onClickCapture: (e: React.MouseEvent) => {
      if (press.current?.opened) {
        e.preventDefault();
        e.stopPropagation();
        press.current = null;
      }
    },
  });
  return { treeLayout, treeMove, treeItems, markTreeMove, draggedPages, dropOnDatabase, moveInTree, markTreeRow, spaceTarget, moveToSpace, dropTreeHandle, startTreeHandleDrag, recordDropRef, dropRecord, pressMenu, pressOpen };
}
export type TreeDrag = ReturnType<typeof useTreeDrag>;

declare global {
  interface WindowEventMap {
    [RECORD_OVER_EVENT]: CustomEvent<RecordOverDetail>;
    [RECORD_DROP_EVENT]: CustomEvent<RecordDropDetail>;
  }
}
