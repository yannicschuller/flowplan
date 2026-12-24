import { pageLocationHash } from "@/modules/ui/page-location";
import { SpaceIcon, SubspaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { Plus, DotsThree, X, Lock, CalendarBlank, CalendarCheck, CalendarDots, FolderSimple, ArrowLeft } from "@phosphor-icons/react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { dropSpace, moveSpaceBy } from "@/modules/workspaces/space-moves";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { journalFoldKey } from "@/modules/ui/sidebar-folds";
import { branchPath, branchUp } from "@/modules/app-shell/sidebar-branch";
import { flipList, sameRelativeOrder } from "@/modules/ui/motion";
import { Collapse } from "@/modules/ui/ui/motion";
import type { Bootstrap, Page } from "@/modules/shared/types";
import { deviceOffline } from "@/modules/ui/ui/ui";
import { localDay } from "@/modules/journal/ui/journal-view";
import { JournalTreeItem, monthLabel } from "@/modules/journal/ui/journal-nav";
import { childSpaces, spaceAncestors, spaceDescendants, subspaceHash, SUBSPACE_DEPTH } from "@/modules/workspaces/subspace-tree";
import { RecordTreeItem } from "../record-tree-item";
import { PageTreeRow, treeHaptic, useStableActions } from "../page-tree-row";
import { allDaysKey, DEFAULT_SIDEBAR_MODE, isFolderKey, journalSidebar, shownTreeIds, todayKey, type SidebarEntry } from "@/modules/shared/journal-nav";
import { carriesFiles } from "@/modules/files/file-page-uploads";
import { takeDropped } from "@/modules/files/dropped-files";
import { draggedFiles, FOLDER_FILES_TYPE } from "@/modules/folders/folder-client";
import { SubspaceMenu } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import type { AddPage } from "../new-page/use-add-page";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { JournalOpeners } from "../journal/use-journal-openers";
import type { OfflineSetup } from "../shell-data/use-offline-setup";
import type { PageOpening } from "../navigation/use-open-page";
import type { PageSelection } from "../page-selection/use-page-selection";
import type { Places } from "../navigation/use-places";
import type { SelectionState } from "../page-selection/use-selection-state";
import type { SidebarTabsState } from "./use-sidebar-tabs";
import type { SpaceOrder } from "./use-space-order";
import type { TreeBranch } from "./use-tree-branch";
import type { TreeDrag } from "./use-tree-drag";
import type { TreeFolds } from "./use-tree-folds";
import type { TreeHandle } from "./use-tree-handle";
import type { TreeUi } from "./use-tree-ui";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
import { indexById } from "@/modules/document-model/page-path";
import { useDeferredValue, useMemo, useRef } from "react";
import { levelItemOf, VIRTUAL_LEVEL_MIN, VirtualTreeLevel, virtualStep } from "./virtual-tree-level";
export function useSpaceTree({ addPageFlow, core, dialogs, env, frames, journalOpeners, offlineSetup, pageOpening, pageSelection, places, prefs, selection, sidebarTabState, spaceOrder, treeBranchState, treeDrag, treeFolds, treeHandle, treeUi, view }: { addPageFlow: AddPage; core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; journalOpeners: JournalOpeners; offlineSetup: OfflineSetup; pageOpening: PageOpening; pageSelection: PageSelection; places: Places; prefs: ShellPreferences; selection: SelectionState; sidebarTabState: SidebarTabsState; spaceOrder: SpaceOrder; treeBranchState: TreeBranch; treeDrag: TreeDrag; treeFolds: TreeFolds; treeHandle: TreeHandle; treeUi: TreeUi; view: WorkspaceView }) {
  "use no memo";
  const { addPage, fileDrop, setFileDrop, setFolderDrop, subPageCreator, uploadFilePages } = addPageFlow;
  const { act, boot, notify, notifyError, pageId, screen } = core;
  const { setSpaceExport, setSpacePublish, setSpaceManager } = dialogs;
  const { featureShown } = prefs;
  const { coarsePointer, phone, t } = env;
  const { pageDrag, pageDragEnded: pageDragEndedRef, setMobile, setPageDrag, tabs, treeDragSource: treeDragSourceRef } = frames;
  const { openJournalToday } = journalOpeners;
  const { offlineKeep } = offlineSetup;
  const { openPage } = pageOpening;
  const { bulkPages, movingChecked, toggleSelected } = pageSelection;
  const { setNewSubspace, subspaceId } = places;
  const { selectedPages, selecting } = selection;
  const { setTouchHandles, touchHandles } = sidebarTabState;
  const { reorderSubspaces, setSubspaceDrop, subspaceDragSource, subspaceDrop } = spaceOrder;
  const { setTreeBranch } = treeBranchState;
  const { draggedPages, dropOnDatabase, markTreeMove, markTreeRow, moveInTree, pressOpen, startTreeHandleDrag, treeItems, treeLayout, treeMove: treeMoveRef } = treeDrag;
  const { foldPage, foldRecord, folds, journalFolders, pageOpen, recordDrop, recordOpen, setRecordDrop } = treeFolds;
  const { rowPressedByTouch: rowPressedByTouchRef } = treeHandle;
  const { setPageMenu, setRevealJournalDays, setSubspaceMenu, setTreeDrop, setTreeFocus, treeDrops, treeFilter, treeFocus, treeRoot } = treeUi;
  const { activePages, canCreate, manageableSpaces, recordFull, recordItems, recordView, treeIndex, writesIn } = view;
  // What a page's row in the tree does (modules/app-shell/ui/page-tree-row.tsx): one
  // stable object, so the memoized rows skip the workspace's renders.
  const treeRowActions = useStableActions({
    focus: (id) => setTreeFocus(id),
    key: (e, p, children, closed, parentTree, root) => treeKey(e, p, children, closed, parentTree, root),
    menu: (page, x, y, focusBack) => setPageMenu({ page, x, y, focusBack }),
    // On a touch screen – a phone (#1082) or a tablet (#1607) – a held row
    // also shows its handle and "+", hidden until then for longer titles.
    press: (p) =>
      pressOpen((x, y) => {
        setPageMenu({ page: p, x, y });
        if (coarsePointer) setTouchHandles(p.id);
      }),
    pointerDownCapture: (e) => {
      rowPressedByTouchRef.current = e.pointerType === "touch";
    },
    dragStart: (e, p) => {
      // On phones a held row opens its menu and pages move by the handle
      // alone: the browser's own drag of the row (iOS lifts it after a long
      // press) would mark rows it never unmarks (#618).
      if (e.target instanceof Element && e.target.closest(".nav-drag") || (phone && rowPressedByTouchRef.current)) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData("application/x-flowplan-page", p.id);
      treeDragSourceRef.current = p.id;
      // Dropped into a document: a link to the page.
      const href = `/${pageLocationHash({ pageId: p.id })}`;
      const title = (p.title || t("Ohne Titel", "Untitled")).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      e.dataTransfer.setData("text/html", `<a href="${href}">${title}</a>`);
      e.dataTransfer.setData("text/uri-list", `${location.origin}${href}`);
      e.dataTransfer.effectAllowed = "copyMove";
      // After the drag has begun: changing the page during dragstart can
      // cancel it – and not when a short drag has already ended by then.
      pageDragEndedRef.current = false;
      setTimeout(() => {
        if (!pageDragEndedRef.current) setPageDrag(true);
      });
    },
    dragEnd: () => {
      pageDragEndedRef.current = true;
      treeDragSourceRef.current = null;
      setTreeDrop(null);
      markTreeRow(null);
      setPageDrag(false);
    },
    dragOver: (e, p) => {
      // Files from the computer (#569): pages below this one.
      if (carriesFiles(e.dataTransfer.types)) {
        if (!canCreate) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        if (fileDrop !== `p:${p.id}`) setFileDrop(`p:${p.id}`);
        return;
      }
      // Files of a folder (#1658): onto another folder.
      if (e.dataTransfer.types.includes(FOLDER_FILES_TYPE)) {
        if (p.kind !== "folder") return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (fileDrop !== `p:${p.id}`) setFileDrop(`p:${p.id}`);
        return;
      }
      if (!canCreate || !e.dataTransfer.types.includes("application/x-flowplan-page")) return;
      // Over its own row a page has nowhere to go.
      if (treeDragSourceRef.current === p.id) {
        setTreeDrop(null);
        return;
      }
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect(),
        ratio = (e.clientY - rect.top) / rect.height,
        placement = ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
      // dragover comes many times a second: the store changes (and two rows
      // render) only when the target or the placement changes (#637, #777).
      if (setTreeDrop({ id: p.id, placement })) treeHaptic("light");
    },
    dragLeave: (e, p) => {
      // Chromium often leaves relatedTarget empty when the pointer only
      // passes onto a button of the row: still over the row, it stays marked.
      const box = e.currentTarget.getBoundingClientRect(),
        over = e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom;
      if (!over && !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
        // Only this row's mark: the next row may hold it already.
        setTreeDrop((current) => (current?.id === p.id ? null : current));
        setFileDrop((d) => (d === `p:${p.id}` ? null : d));
      }
    },
    drop: (e, p) => {
      if (carriesFiles(e.dataTransfer.types)) {
        e.preventDefault();
        e.stopPropagation();
        setFileDrop(null);
        uploadFilePages(takeDropped(e.dataTransfer), p.space_id, p.id);
        return;
      }
      if (e.dataTransfer.types.includes(FOLDER_FILES_TYPE)) {
        setFileDrop(null);
        const files = draggedFiles(e.dataTransfer.getData(FOLDER_FILES_TYPE));
        if (p.kind !== "folder" || !files) return;
        e.preventDefault();
        e.stopPropagation();
        if (files.fromId !== p.id) setFolderDrop({ files, targetId: p.id });
        return;
      }
      // A space dropped onto one of its pages: its section handles it.
      if (e.dataTransfer.types.includes("application/x-flowplan-space")) return;
      e.preventDefault();
      e.stopPropagation();
      const source = e.dataTransfer.getData("application/x-flowplan-page");
      if (source && source !== p.id) {
        const placement = treeDrops.get()?.placement;
        // Into a database (#905): the page becomes a record, after asking.
        // Several selected pages go together (#926).
        if (p.kind === "database" && placement !== "before" && placement !== "after" && (draggedPages(source).length > 1 || activePages.find((x) => x.id === source)?.kind !== "database"))
          dropOnDatabase(source, p.id);
        else moveInTree(source, p.id, placement === "before" || placement === "after" ? placement : "inside");
      }
      setTreeDrop(null);
    },
    fold: (id, fold) => foldPage(id, fold),
    select: (id) => toggleSelected(id, false),
    open: (e, p) => {
      // Ctrl/⌘-click opens the page in a new tab, with Shift in the other
      // frame (#279) – unless pages are being selected (Shift-click starts a
      // selection; on phones Ctrl/⌘-click).
      if ((e.metaKey || e.ctrlKey) && tabs.on && !selecting && !selectedPages.length) {
        e.preventDefault();
        tabs.openPlace(`page=${p.id}`, openModeOf(e));
        return;
      }
      if (selecting || e.metaKey || e.ctrlKey || e.shiftKey) {
        e.preventDefault();
        toggleSelected(p.id, e.shiftKey);
        return;
      }
      setTouchHandles(null);
      // In the frame worked in (the right one shows it there).
      if (tabs.on && tabs.openPlace(`page=${p.id}`, "here")) return;
      runWorkspaceAction(openPage(p.id));
    },
    auxOpen: (e, p) => {
      if (e.button !== 1 || !tabs.on) return;
      e.preventDefault();
      tabs.openPlace(`page=${p.id}`, openModeOf(e));
    },
    handleDown: (e, id) => startTreeHandleDrag(e, id),
    // A journal's "+" offline opens today's entry (#333); other pages get a
    // sub-page made on the device (#370).
    // A click makes an untitled sub-page at once and opens it with its title
    // focused; Alt+click asks for the kind first.
    add: (p, choose) => {
      if (p.kind === "journal" && deviceOffline()) return runWorkspaceAction(openJournalToday(p.id));
      if (choose || p.kind === "journal") return addPage("document", p.id, p.space_id);
      runWorkspaceAction(
        subPageCreator.create(p.id, null).then((made) => {
          if (made) subPageCreator.open(made.id, null);
        }),
      );
    },
  });
  // Pages whose title matches the filter, plus all their parent pages.
  // Once per filter text and page list, not per render, and behind the
  // typing: one letter can match thousands of pages, and the next one need
  // not wait until all their rows were drawn.
  const treeQuery = useDeferredValue(treeFilter);
  const untitledLabel = t("Ohne Titel", "Untitled");
  const filterMatches = useMemo(() => {
    const query = treeQuery.trim().toLocaleLowerCase("de");
    if (!query) return null;
    const byId = indexById(activePages);
    const shown = new Set<string>();
    for (const p of activePages)
      if ((p.title || untitledLabel).toLocaleLowerCase("de").includes(query))
        for (
          let at: Page | undefined = p;
          at && !shown.has(at.id);
          at = at.parent_id ? byId.get(at.parent_id) : undefined
        )
          shown.add(at.id);
    return shown;
  }, [treeQuery, activePages, untitledLabel]);
  const selectedSet = useMemo(() => new Set(selectedPages), [selectedPages]);
  // Pages per space, for the sub-spaces' counts.
  const spacePageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of activePages) counts.set(p.space_id, (counts.get(p.space_id) ?? 0) + 1);
    return counts;
  }, [activePages]);
  useLayoutSync(() => {
    const move = treeMoveRef.current,
      root = treeRoot.current;
    if (!move || !root || move.layout === treeLayout) return;
    if (Date.now() - move.time > 4000) {
      treeMoveRef.current = null;
      return;
    }
    const items = treeItems(),
      order = items.map((el) => el.dataset.pageId!);
    if (sameRelativeOrder(move.order, order) && order.length === move.order.length) return;
    treeMoveRef.current = null;
    flipList(root, items, (el) => el.getAttribute("data-page-id") ?? undefined, move.at, { duration: 220 });
  }, [treeItems, treeLayout, treeMoveRef, treeRoot]);
  // The pages of a level of the tree, in order. The same array from render
  // to render while the pages and the filter stay (a virtualized level
  // indexes it once).
  const levelCache = useRef<{ index: typeof treeIndex; filter: typeof filterMatches; levels: Map<string, Page[]> } | null>(null);
  if (levelCache.current?.index !== treeIndex || levelCache.current.filter !== filterMatches)
    levelCache.current = { index: treeIndex, filter: filterMatches, levels: new Map() };
  const treeLevel = (parentId: string | null, sid: string): Page[] => {
    const key = `${parentId ?? ""}|${sid}`,
      levels = levelCache.current!.levels;
    let level = levels.get(key);
    if (!level) {
      level = (treeIndex.get(parentId ?? `space:${sid}`) || []).filter(
        (p) => p.space_id === sid && (!filterMatches || filterMatches.has(p.id)),
      );
      levels.set(key, level);
    }
    return level;
  };
  // Below a journal the days do not all show (#49): today, the last days and
  // folders per year and month, as the journal's setting says
  // (modules/shared/journal-nav.ts). Computed once per journal and render; hidden days
  // are never rendered. While filtering, matching days show as they are.
  const journalTrees = new Map<string, { entries: SidebarEntry<Page>[]; others: Page[]; shown: Set<string> }>();
  const journalTree = (journal: Page) => {
    let found = journalTrees.get(journal.id);
    if (!found) {
      const kids = treeIndex.get(journal.id) || [];
      const entries = journalSidebar(
        kids.filter((x) => x.journal_date),
        {
          journalId: journal.id,
          mode: boot.journalSidebar?.[journal.id] || DEFAULT_SIDEBAR_MODE,
          today: localDay(),
          openId: screen === "page" ? pageId : null,
          expanded: journalFolders.open,
          collapsed: journalFolders.closed,
        },
      );
      found = { entries, others: kids.filter((x) => !x.journal_date), shown: shownTreeIds(entries, journal.id) };
      journalTrees.set(journal.id, found);
    }
    return found;
  };
  const toggleJournalFolder = (key: string, open: boolean) =>
    folds.change({ [journalFoldKey(key, open)]: true, [journalFoldKey(key, !open)]: false });
  // Each space's tree has one Tab stop: the item focused last, else the open
  // page, else the first page – as long as it is shown (parents unfolded).
  // With a focused branch (#318) only its pages, the root always unfolded.
  function treeStop(sid: string, root?: string): string | null {
    const byId = indexById(activePages);
    const shownPage = (page: Page | undefined): boolean => {
      if (!page || page.space_id !== sid || (filterMatches && !filterMatches.has(page.id))) return false;
      if (root && !branchPath(activePages, page.id).includes(root)) return false;
      for (let child = page, parent = page.parent_id ? byId.get(page.parent_id) : undefined; parent && child.id !== root; child = parent, parent = parent.parent_id ? byId.get(parent.parent_id) : undefined) {
        if (!filterMatches && parent.id !== root && !pageOpen(parent.id)) return false;
        // A day of a journal: only while the journal shows it.
        if (!filterMatches && parent.kind === "journal" && child.journal_date && !journalTree(parent).shown.has(child.id)) return false;
      }
      return true;
    };
    const shown = (id: string | null) => {
      if (id && isFolderKey(id)) {
        // A virtual item of a journal (today, a folder, "Alle Tage").
        const journal = byId.get(id.split(":")[1]);
        return !filterMatches && !!journal && shownPage(journal) && (journal.id === root || pageOpen(journal.id)) && journalTree(journal).shown.has(id);
      }
      return shownPage(id ? byId.get(id) : undefined);
    };
    if (shown(treeFocus)) return treeFocus;
    if (screen === "page" && shown(pageId)) return pageId;
    return root ?? treeLevel(null, sid)[0]?.id ?? null;
  }
  // Arrow keys in the tree (WAI-ARIA tree pattern): up and down move, right
  // unfolds or enters, left folds or goes to the parent, Enter opens.
  function treeKey(e: React.KeyboardEvent<HTMLDivElement>, p: Page, children: boolean, closed: boolean, parentTree = p.parent_id, root = false) {
    treeNavKey(e, {
      children,
      closed,
      parentTree,
      // The root of a focused branch stays unfolded.
      fold: (fold) => !root && foldPage(p.id, fold),
      activate: () => runWorkspaceAction(openPage(p.id)),
    });
  }
  function treeNavKey(
    e: React.KeyboardEvent<HTMLElement>,
    item: { children: boolean; closed: boolean; parentTree?: string | null; fold: (fold: boolean) => void; activate: () => void },
  ) {
    const row = e.currentTarget,
      items = [...(row.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') || [])],
      at = items.indexOf(row);
    const focusItem = (el?: HTMLElement) => el?.focus();
    // In a large level not every row is rendered (virtual-tree-level.tsx).
    const step = (el: HTMLElement | undefined, key: "ArrowDown" | "ArrowUp" | "Home" | "End") => {
      if (!virtualStep(row, el, key)) focusItem(el);
    };
    switch (e.key) {
      case "ArrowDown":
        step(items[at + 1], e.key);
        break;
      case "ArrowUp":
        step(items[at - 1], e.key);
        break;
      case "Home":
        step(items[0], e.key);
        break;
      case "End":
        step(items[items.length - 1], e.key);
        break;
      case "ArrowRight":
        if (!item.children) return;
        if (item.closed) item.fold(false);
        else focusItem(items[at + 1]);
        break;
      case "ArrowLeft":
        if (item.children && !item.closed) item.fold(true);
        else focusItem(items.find((el) => el.dataset.treeId === item.parentTree));
        break;
      case "Enter":
        // A button inside the row (title, chevron, +) handles its own Enter.
        if (e.target !== row) return;
        item.activate();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  // A space's top level as its section previews it (Show N, sidebar-spaces.tsx):
  // the first `limit` pages and, past them in their place, the branches that
  // hold the Tab stop, the focused row, the open page and a page being
  // dragged – so the open page stays reachable. null: every page (no limit,
  // few pages, or the filter holds text: all its matches show).
  function previewLevel(sid: string, limit: number | undefined, stop: string | null): Page[] | null {
    if (limit === undefined || filterMatches) return null;
    const pages = treeLevel(null, sid);
    if (pages.length <= limit) return null;
    const byId = indexById(activePages);
    const keep = new Set([stop, treeFocus, screen === "page" ? pageId : null, pageDrag ? treeDragSourceRef.current : null].map((id) => levelItemOf(id, pages, byId)));
    return pages.filter((p, index) => index < limit || keep.has(p.id));
  }
  // Whether a space's preview leaves pages out ("View all").
  const previewCut = (sid: string, limit: number | undefined, stop: string | null) => {
    const shown = previewLevel(sid, limit, stop);
    return !!shown && shown.length < treeLevel(null, sid).length;
  };
  function tree(
    parentId: string | null,
    sid: string,
    level = 0,
    stop: string | null = null,
    // The tree items before the pages at this level (a database's records).
    before = 0,
    // Show N of the space's section: its top level only (`previewLevel`).
    limit?: number,
  ): React.ReactNode {
    if (level > 20) return null;
    const preview = parentId === null ? previewLevel(sid, limit, stop) : null;
    if (preview) return preview.map((p) => treeRow(p, sid, level, stop));
    const pages = treeLevel(parentId, sid);
    if (pages.length < VIRTUAL_LEVEL_MIN) return pages.map((p) => treeRow(p, sid, level, stop));
    // A large level (a Notion import): only the rows near the
    // window, plus the branches that hold the Tab stop, the focused row,
    // the open page and a page being dragged.
    const byId = indexById(activePages);
    const keep = [stop, treeFocus, screen === "page" ? pageId : null, pageDrag ? treeDragSourceRef.current : null].map((id) => levelItemOf(id, pages, byId));
    // A space's sub-spaces and "Unterbereich hinzufügen" follow its pages
    // at the same level (`subspaceRows`).
    const after = parentId === null ? subspaceSiblings(sid, level).count : 0;
    return (
      <VirtualTreeLevel
        key={`${parentId ?? ""}|${sid}`}
        items={pages}
        keep={keep}
        scroller={treeRoot}
        render={(p, at) => treeRow(p, sid, level, stop, { setSize: before + at.count + after, posInSet: before + at.index + 1 })}
      />
    );
  }
  // The tree items after a space's pages: its sub-spaces, then at the top
  // level "Unterbereich hinzufügen".
  function subspaceSiblings(parentId: string, level: number) {
    if (level > SUBSPACE_DEPTH + 1) return { subs: [], add: false, count: 0 };
    const depth = spaceAncestors(boot.spaces, { id: parentId, parent_id: boot.spaces.find((sp) => sp.id === parentId)?.parent_id }).length;
    const subs = childSpaces(boot.spaces, parentId).filter((sub) => spaceMatches(sub.id));
    // Only once, at the end of a space: deeper sub-spaces are added from a
    // sub-space's overview ("Unterbereich hinzufügen" there).
    const add = level === 0 && writesIn(parentId) && !filterMatches && depth < SUBSPACE_DEPTH && !boot.spaces.find((sp) => sp.id === parentId)?.encrypted;
    return { subs, add, count: subs.length + (add ? 1 : 0) };
  }
  // Sub-spaces (#818): a folder row per sub-space of `parentId` with its
  // pages and sub-spaces below, then "Unterbereich hinzufügen". Open by
  // hand (so:<id>), while filtering when something below matches.
  // `limit`: Show N of the space's section, as `tree` got it.
  function subspaceRows(parentId: string, level: number, stop: string | null, limit?: number): React.ReactNode {
    if (level > SUBSPACE_DEPTH + 1) return null;
    const { subs, add, count: rows } = subspaceSiblings(parentId, level);
    // After a virtualized level of pages not all siblings are rendered:
    // each row says its place among them (`tree`). A preview renders all
    // its pages (`previewLevel`): the rows count themselves.
    const virtual = level === 0 && previewLevel(parentId, limit, stop) ? false : treeLevel(null, parentId).length >= VIRTUAL_LEVEL_MIN;
    const pages = treeLevel(null, parentId).length;
    const place = (at: number) => (!virtual ? {} : { "aria-setsize": pages + rows, "aria-posinset": pages + at + 1 });
    return (
      <>
        {subs.map((sub, at, shown) => {
            const open = !!filterMatches || folds.has(`so:${sub.id}`);
            const count = spacePageCounts.get(sub.id) ?? 0;
            const order = shown.map((s) => s.id),
              reorderable = writesIn(parentId) && !filterMatches && order.length > 1;
            const menuAt = (x: number, y: number) => setSubspaceMenu({ id: sub.id, x, y });
            return (
              <JournalTreeItem
                key={sub.id}
                id={`space:${sub.id}`}
                parentTree={level ? `space:${parentId}` : ""}
                level={level}
                stop={stop}
                icon={<SubspaceIcon space={sub} />}
                label={sub.name}
                open={open}
                onToggle={(next) => folds.change({ [`so:${sub.id}`]: next })}
                onOpen={() => openSubspace(sub.id)}
                selected={screen === "subspace" && subspaceId === sub.id}
                className="subspace-row"
                badge={
                  <>
                    {sub.visibility === "private" && <Lock size={12} className="subspace-lock" aria-label={t("Eigene Rechte", "Own access")} />}
                    {count > 0 && <span className="nav-count flex-none pr-fixed-8 text-muted-foreground [font-size:var(--text-fixed-xs-plus)] [font-variant-numeric:tabular-nums]" aria-hidden="true">{count}</span>}
                  </>
                }
                onFocus={setTreeFocus}
                onKey={treeNavKey}
                rowProps={{
                  ...place(at),
                  "data-drop-space": sub.id,
                  ...(subspaceDrop?.id === sub.id && { "data-drop": subspaceDrop.placement }),
                  onContextMenu: (e) => {
                    e.preventDefault();
                    // From the keyboard (menu key, Shift+F10) at the row.
                    const r = e.currentTarget.getBoundingClientRect();
                    if (!e.clientX && !e.clientY) menuAt(r.left + 24, r.bottom);
                    else menuAt(e.clientX, e.clientY);
                  },
                  ...pressOpen(menuAt),
                  draggable: reorderable && !coarsePointer,
                  onDragStart: (e) => {
                    if (!reorderable || e.target instanceof Element && e.target.closest(".tree-toggle, .subspace-more")) {
                      e.preventDefault();
                      return;
                    }
                    e.stopPropagation();
                    e.dataTransfer.setData("application/x-flowplan-subspace", sub.id);
                    e.dataTransfer.effectAllowed = "move";
                    subspaceDragSource.current = { id: sub.id, parent: parentId };
                  },
                  onDragEnd: () => {
                    subspaceDragSource.current = null;
                    setSubspaceDrop(null);
                  },
                  onDragOver: (e) => {
                    const source = subspaceDragSource.current;
                    // Only among its siblings: no drop into another space.
                    if (!source || source.parent !== parentId || !e.dataTransfer.types.includes("application/x-flowplan-subspace")) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    if (source.id === sub.id) return setSubspaceDrop(null);
                    const rect = e.currentTarget.getBoundingClientRect();
                    const placement = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                    if (subspaceDrop?.id !== sub.id || subspaceDrop.placement !== placement) setSubspaceDrop({ id: sub.id, placement });
                  },
                  onDragLeave: (e) => {
                    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setSubspaceDrop((d) => (d?.id === sub.id ? null : d));
                  },
                  onDrop: (e) => {
                    const source = subspaceDragSource.current;
                    if (!source || source.parent !== parentId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const placement = subspaceDrop?.id === sub.id ? subspaceDrop.placement : "before";
                    subspaceDragSource.current = null;
                    setSubspaceDrop(null);
                    runWorkspaceAction(reorderSubspaces(parentId, dropSpace(order, source.id, sub.id, placement), source.id));
                  },
                }}
                tools={
                  <button
                    type="button"
                    className="nav-add subspace-more"
                    tabIndex={-1}
                    aria-label={t(`Aktionen für ${sub.name}`, `Actions for ${sub.name}`)}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      menuAt(r.left, r.bottom);
                    }}
                  >
                    <DotsThree size={14} />
                  </button>
                }
              >
                {tree(null, sub.id, level + 1, stop)}
                {subspaceRows(sub.id, level + 1, stop)}
              </JournalTreeItem>
            );
          })}
        {add && (
          <button
            type="button"
            role="treeitem"
            aria-selected={false}
            {...place(subs.length)}
            className="page-nav add-subspace"
            onClick={() => setNewSubspace({ id: parentId, name: boot.spaces.find((sp) => sp.id === parentId)?.name ?? "" })}
            // The tree's keys from its last item too (End lands here).
            onKeyDown={(e) => treeNavKey(e, { children: false, closed: true, fold: () => {}, activate: () => e.currentTarget.click() })}
          >
            <span className="tree-toggle" aria-hidden="true" />
            <Plus size={15} aria-hidden />
            <span>{t("Unterbereich hinzufügen", "Add sub-space")}</span>
          </button>
        )}
      </>
    );
  }
  // The menu of a sub-space's row (#909): what the person may do with it.
  function subspaceMenuView(menu: { id: string; x: number; y: number }): React.ReactNode {
    const sub = boot.spaces.find((sp) => sp.id === menu.id && !sp.deleted_at);
    if (!sub?.parent_id) return null;
    const parentId = sub.parent_id;
    const close = () => setSubspaceMenu(null);
    const order = childSpaces(boot.spaces, parentId).map((s) => s.id);
    const chain = [sub, ...spaceAncestors(boot.spaces, sub)];
    const encrypted = chain.some((s) => s.encrypted);
    const manage = manageableSpaces.has(sub.id);
    const item = { kind: "space" as const, id: sub.id };
    return (
      <SubspaceMenu
        key={`${menu.id}:${menu.x}:${menu.y}`}
        id={sub.id}
        name={sub.name}
        x={menu.x}
        y={menu.y}
        place={writesIn(parentId) && !filterMatches && order.length > 1 ? { at: order.indexOf(sub.id), of: order.length } : null}
        offline={offlineKeep.enabled ? { kept: offlineKeep.kept(item), encrypted } : undefined}
        onOpen={() => {
          setMobile(false);
          openSubspace(sub.id);
        }}
        onSettings={manage || writesIn(sub.id) ? () => setSpaceManager({ space: sub }) : undefined}
        onNewPage={writesIn(sub.id) ? () => addPage("document", null, sub.id) : undefined}
        onNewSubspace={writesIn(sub.id) && !encrypted && chain.length - 1 < SUBSPACE_DEPTH ? () => setNewSubspace({ id: sub.id, name: sub.name }) : undefined}
        onMove={(delta) => runWorkspaceAction(reorderSubspaces(parentId, moveSpaceBy(order, sub.id, delta), sub.id))}
        tree={{ pages: boot.pages, spaces: boot.spaces }}
        onFold={(changes) => folds.change(changes)}
        onCopyLink={async () => {
          try {
            await navigator.clipboard.writeText(`${location.origin}${location.pathname}#${subspaceHash(sub.id)}`);
            notify(t("Link kopiert", "Link copied"));
          } catch {
            notifyError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
          }
        }}
        onOffline={(keep) => runWorkspaceAction(offlineKeep.toggle(item, keep))}
        onExport={encrypted ? undefined : () => setSpaceExport(sub.id)}
        onPublish={!encrypted && writesIn(sub.id) && featureShown("publishing") ? () => setSpacePublish(sub.id) : undefined}
        onDelete={manage ? () => setSpaceManager({ space: sub, remove: true }) : undefined}
        onClose={close}
        onRestoreFocus={() =>
          requestAnimationFrame(() => {
            if (document.activeElement && document.activeElement !== document.body) return;
            document.querySelector<HTMLElement>(`[data-tree-id="space:${sub.id}"]`)?.focus();
          })
        }
      />
    );
  }
  // Whether a space shows while the sidebar is filtered: a match in it or below.
  function spaceMatches(id: string) {
    if (!filterMatches) return true;
    const ids = new Set([id, ...spaceDescendants(boot.spaces, id).map((sp) => sp.id)]);
    return activePages.some((p) => ids.has(p.space_id) && filterMatches.has(p.id));
  }
  // The spaces above a page or sub-space in the breadcrumb (#818): only for
  // sub-spaces, each opening its overview; `current` marks the last.
  function spaceCrumbs(id: string, current = false) {
    const space = boot.spaces.find((sp) => sp.id === id);
    if (!space?.parent_id) return [];
    return [...spaceAncestors(boot.spaces, space).reverse(), space].map((sp, i, all) => ({
      kind: "document",
      key: `space:${sp.id}`,
      title: sp.name,
      icon: "folder",
      hash: `#${subspaceHash(sp.id)}`,
      current: current && i === all.length - 1,
    }));
  }
  // Opening a sub-space: its overview, or the page chosen as overview.
  function openSubspace(id: string) {
    const sub = boot.spaces.find((sp) => sp.id === id);
    if (sub?.overview === "page" && sub.overview_page && activePages.some((p) => p.id === sub.overview_page)) {
      runWorkspaceAction(openPage(sub.overview_page));
      return;
    }
    location.hash = subspaceHash(id);
  }
  // The entries below a journal: its days as page rows (dragging, menus and
  // keys as everywhere) and virtual items – "Heute" while today has no page,
  // folders per year and month, "Alle Tage …" – then its other sub pages.
  function journalBranch(journal: Page, sid: string, level: number, stop: string | null): React.ReactNode {
    if (level > 20) return null;
    const { entries, others } = journalTree(journal);
    const dayRow = (day: Page, at: number, parentTree: string, today = false) => treeRow(day, sid, at, stop, { parentTree, today });
    return (
      <>
        {entries.map((entry) => {
          if (entry.kind === "today")
            return entry.day ? (
              dayRow(entry.day, level, journal.id, true)
            ) : (
              <JournalTreeItem
                key={todayKey(journal.id)}
                id={todayKey(journal.id)}
                parentTree={journal.id}
                level={level}
                stop={stop}
                icon={<CalendarCheck size={17} />}
                label={t("Heute", "Today")}
                onFocus={setTreeFocus}
                onKey={treeNavKey}
                onActivate={() => runWorkspaceAction(openJournalToday(journal.id))}
              />
            );
          if (entry.kind === "day") return dayRow(entry.day, level, journal.id);
          if (entry.kind === "all")
            return (
              <JournalTreeItem
                key={allDaysKey(journal.id)}
                id={allDaysKey(journal.id)}
                parentTree={journal.id}
                level={level}
                stop={stop}
                icon={<CalendarDots size={17} />}
                label={t("Alle Tage …", "All days …")}
                count={entry.count}
                muted
                onFocus={setTreeFocus}
                onKey={treeNavKey}
                onActivate={() => {
                  setRevealJournalDays(journal.id);
                  runWorkspaceAction(openPage(journal.id));
                }}
              />
            );
          return (
            <JournalTreeItem
              key={entry.key}
              id={entry.key}
              parentTree={journal.id}
              level={level}
              stop={stop}
              icon={<FolderSimple size={17} />}
              label={entry.year}
              count={entry.count}
              open={entry.open}
              onToggle={(open) => toggleJournalFolder(entry.key, open)}
              onFocus={setTreeFocus}
              onKey={treeNavKey}
            >
              {entry.months.map((month) => (
                <JournalTreeItem
                  key={month.key}
                  id={month.key}
                  parentTree={entry.key}
                  level={level + 1}
                  stop={stop}
                  icon={<CalendarBlank size={17} />}
                  label={monthLabel.format(new Date(`${month.month}-01T00:00:00Z`))}
                  count={month.count}
                  open={month.open}
                  onToggle={(open) => toggleJournalFolder(month.key, open)}
                  onFocus={setTreeFocus}
                  onKey={treeNavKey}
                >
                  {month.days.map((day) => dayRow(day, level + 2, month.key))}
                </JournalTreeItem>
              ))}
            </JournalTreeItem>
          );
        })}
        {others.filter((x) => x.space_id === sid).map((p) => treeRow(p, sid, level, stop))}
      </>
    );
  }
  // The records of a database shown in the tree (#231): those with
  // sub-pages in this space (while filtering, with a match below).
  const recordsShown = (databaseId: string, sid: string) =>
    (recordItems.get(databaseId) || []).filter((r) => treeLevel(`row:${databaseId}:${r.rowId}`, sid).length > 0);
  function recordRow(
    database: Page,
    r: NonNullable<Bootstrap["recordParents"]>[number],
    sid: string,
    level: number,
    stop: string | null,
    // Its place among the database's tree items when its pages are a
    // virtualized level (`tree`).
    place: { setSize?: number; posInSet?: number } = {},
  ): React.ReactNode {
    const key = `${database.id}:${r.rowId}`;
    const open = !!filterMatches || recordOpen(key);
    const moveHere = (source: string) =>
      // Several selected pages: all below the record (#926).
      draggedPages(source).length > 1
        ? runWorkspaceAction(bulkPages("move", `record:${database.id}:${r.rowId}`))
        : runWorkspaceAction(movingChecked([source], { pageId: database.id }, (meta) => {
            markTreeMove();
            return act({ action: "page.move", pageId: source, targetId: database.id, placement: "inside", parentRowId: r.rowId, ...(!!meta && { meta }) });
          }));
    return (
      <RecordTreeItem
        key={`record:${key}`}
        id={`record:${key}`}
        parentTree={database.id}
        level={level}
        stop={stop}
        setSize={place.setSize}
        posInSet={place.posInSet}
        icon={shownPageIcon(r.icon, "document")}
        label={r.title}
        href={pageLocationHash({ pageId: database.id, rowId: r.rowId, full: true })}
        selected={recordFull && pageId === database.id && recordView?.rowId === r.rowId}
        open={open}
        dropping={recordDrop === key}
        onToggle={(next) => foldRecord(key, !next)}
        onOpen={() => setMobile(false)}
        onFocus={setTreeFocus}
        onKey={treeNavKey}
        onDragOver={(e) => {
          if (!canCreate || !e.dataTransfer.types.includes("application/x-flowplan-page")) return;
          e.preventDefault();
          setRecordDrop(key);
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setRecordDrop(null);
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes("application/x-flowplan-space")) return;
          e.preventDefault();
          e.stopPropagation();
          setRecordDrop(null);
          const source = e.dataTransfer.getData("application/x-flowplan-page");
          if (source && source !== database.id) moveHere(source);
        }}
        onAdd={canCreate ? () => addPage("document", database.id, database.space_id, r.rowId) : undefined}
      >
        {treeLevel(`row:${database.id}:${r.rowId}`, sid).map((x) => treeRow(x, sid, level + 1, stop, { parentTree: `record:${key}` }))}
      </RecordTreeItem>
    );
  }
  function treeRow(
    p: Page,
    sid: string,
    level: number,
    stop: string | null,
    // root: the page of a focused branch (#318), always unfolded.
    // setSize/posInSet: its place in a virtualized level (not all rows exist).
    place: { parentTree?: string; today?: boolean; root?: boolean; setSize?: number; posInSet?: number } = {},
  ): React.ReactNode {
        const journal = p.kind === "journal" && !filterMatches ? journalTree(p) : null;
        const records = p.kind === "database" ? recordsShown(p.id, sid) : [];
        const children = journal
            ? journal.entries.length > 0 || journal.others.some((x) => x.space_id === sid)
            : records.length > 0 || (treeIndex.get(p.id) || []).some((x) => !filterMatches || filterMatches.has(x.id)),
          // While filtering, the way to every match stays open.
          closed = !place.root && !filterMatches && !pageOpen(p.id);
        // A record opened as a page whose row shows below its database
        // (#231): the record is the active entry, the database an ancestor.
        const recordActive = recordFull && pageId === p.id && !closed && records.some((r) => r.rowId === recordView?.rowId);
        const active = screen === "page" && pageId === p.id && !recordActive;
        return (
          <div key={p.id}>
            <PageTreeRow
              page={p}
              level={level}
              active={active}
              multiSelected={selectedSet.has(p.id)}
              selectMode={selecting || selectedPages.length > 0}
              selecting={selecting}
              fileDrop={fileDrop === `p:${p.id}`}
              tabStop={stop === p.id}
              hasChildren={children}
              allowEmpty={!filterMatches && writesIn(sid)}
              closed={closed}
              root={!!place.root}
              today={!!place.today}
              unsorted={boot.captureInbox?.pageId === p.id ? boot.captureInbox.unsorted : undefined}
              parentTree={place.parentTree}
              setSize={place.setSize}
              posInSet={place.posInSet}
              canCreate={canCreate}
              handles={touchHandles === p.id}
              draggable={canCreate && !coarsePointer}
              drops={treeDrops}
              actions={treeRowActions}
            />
            {/* Sub-pages unfold and fold instead of popping in and out. */}
            <Collapse open={children && !closed} className="nav-children">
              {children && !closed ? (
                <div role="group" id={`tree-group-${p.id}`}>
                  {journal ? (
                    journalBranch(p, sid, level + 1, stop)
                  ) : (
                    <>
                      {records.map((r, at, all) => {
                        // Before a virtualized level of pages: its records count with them.
                        const pages = treeLevel(p.id, sid).length;
                        return recordRow(p, r, sid, level + 1, stop, pages < VIRTUAL_LEVEL_MIN ? {} : { setSize: all.length + pages, posInSet: at + 1 });
                      })}
                      {tree(p.id, sid, level + 1, stop, records.length)}
                    </>
                  )}
                </div>
              ) : null}
            </Collapse>
          </div>
        );
  }
  // The sidebar's tree while a branch is focused (#318): "←" to the level
  // above, the path (each step focuses that page, the space the whole
  // tree), "×"; below, the page as the root of the tree. Esc in the tree
  // shows the whole tree again.
  function treeBranchView(root: Page): React.ReactNode {
    const untitled = t("Ohne Titel", "Untitled");
    const space = boot.spaces.find((sp) => sp.id === root.space_id);
    const byId = indexById(activePages);
    const above = branchPath(activePages, root.id)
      .slice(0, -1)
      .flatMap((id) => byId.get(id) || []);
    const up = branchUp(activePages, root.id);
    const upTitle = up ? byId.get(up)?.title || untitled : "";
    const upLabel = up ? t(`Zurück zu „${upTitle}“`, `Back to “${upTitle}”`) : t("Zurück zum ganzen Seitenbaum", "Back to the whole page tree");
    const endLabel = t("Fokus beenden – ganzen Seitenbaum zeigen", "End focus – show whole page tree");
    const shown = !filterMatches || filterMatches.has(root.id);
    return (
      <section className="nav-section tree-branch" aria-label={t(`Fokussiert: ${root.title || untitled}`, `Focused: ${root.title || untitled}`)}>
        <div className="tree-branch-bar flex items-start gap-fixed-2 m-[0_theme(--spacing-fixed-10)_theme(--spacing-fixed-6)_theme(--spacing-fixed-7)] p-fixed-3 rounded-[theme(--spacing-fixed-7)] [background:var(--hover)]">
          <button type="button" className="icon-button tree-branch-up" title={upLabel} aria-label={upLabel} onClick={() => setTreeBranch(up, { moveFocus: true })}>
            <ArrowLeft size={14} />
          </button>
          <nav className="tree-branch-path flex-1 min-w-[0] self-center" aria-label={t("Pfad im Seitenbaum", "Path in the page tree")}>
            <ol>
              <li>
                <button type="button" title={t("Ganzen Seitenbaum zeigen", "Show whole page tree")} onClick={() => setTreeBranch(null, { moveFocus: true })}>
                  {space && <SpaceIcon icon={space.icon} color={space.icon_color} />}
                  <span>{space?.name || t("Bereich", "Space")}</span>
                </button>
              </li>
              {above.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    title={t(`Auf „${p.title || untitled}“ fokussieren`, `Focus on “${p.title || untitled}”`)}
                    onClick={() => setTreeBranch(p.id, { moveFocus: true })}
                  >
                    <span>{p.title || untitled}</span>
                  </button>
                </li>
              ))}
              <li aria-current="location">
                <span>{root.title || untitled}</span>
              </li>
            </ol>
          </nav>
          <button type="button" className="icon-button tree-branch-close" title={endLabel} aria-label={endLabel} onClick={() => setTreeBranch(null, { moveFocus: true })}>
            <X size={14} />
          </button>
        </div>
        <div
          role="tree"
          aria-label={t(`Seiten unter ${root.title || untitled}`, `Pages under ${root.title || untitled}`)}
          onKeyDown={(e) => {
            // Rows handle arrows and Enter; an Esc no row, menu or field
            // handled shows the whole tree, the focus on the same page.
            if (e.key !== "Escape" || e.defaultPrevented) return;
            e.preventDefault();
            setTreeBranch(null, { moveFocus: true });
          }}
        >
          {shown ? treeRow(root, root.space_id, 0, treeStop(root.space_id, root.id), { root: true }) : null}
        </div>
        {!shown && <p className="sidebar-empty pl-fixed-25 tree-filter-empty block m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-10)]">{t("Keine Seite heißt so.", "No page has that name.")}</p>}
      </section>
    );
  }
  return { filterMatches, treeStop, tree, previewLevel, previewCut, subspaceRows, subspaceMenuView, spaceMatches, spaceCrumbs, openSubspace, treeBranchView };
}
export type SpaceTree = ReturnType<typeof useSpaceTree>;
