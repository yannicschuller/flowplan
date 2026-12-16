import { useState, useRef } from "react";
import { treeDropStore } from "../page-tree-row";
import type { Page } from "@/modules/shared/types";
export function useTreeUi() {
  "use no memo";
  // The page that is the Tab stop of its space's tree (roving tabindex).
  const [treeFocus, setTreeFocus] = useState<string | null>(null);
  // "Alle Tage …" in the tree: the journal to show at its list of days.
  const [revealJournalDays, setRevealJournalDays] = useState<string | null>(null);
  // Quick filter above the page tree.
  const [treeFilter, setTreeFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  // Right click on a page in the sidebar: its actions at the pointer.
  // `today`: the menu of a journal's "Heute" favourite (#537).
  const [pageMenu, setPageMenu] = useState<{ page: Page; x: number; y: number; today?: boolean; focusBack?: HTMLElement } | null>(null);
  // The same for a sub-space's row (#909, modules/workspaces/ui/subspace-menu.tsx).
  const [subspaceMenu, setSubspaceMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  // The drop target of a page or record dragged over the tree: in a store
  // the rows read themselves, so a new target re-renders two rows, not the
  // workspace (#777, modules/app-shell/ui/page-tree-row.tsx).
  const [treeDrops] = useState(treeDropStore);
  const setTreeDrop = treeDrops.set;
  const treeRoot = useRef<HTMLDivElement>(null);
  const [branchNote, setBranchNote] = useState("");
  return { treeFocus, setTreeFocus, revealJournalDays, setRevealJournalDays, treeFilter, setTreeFilter, filterOpen, setFilterOpen, pageMenu, setPageMenu, subspaceMenu, setSubspaceMenu, filterToggle, treeDrops, setTreeDrop, treeRoot, branchNote, setBranchNote };
}
export type TreeUi = ReturnType<typeof useTreeUi>;
