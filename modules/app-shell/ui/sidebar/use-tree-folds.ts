import { useState, useMemo } from "react";
import { useSidebarFolds } from "../sidebar-folds-state";
import { ancestorIds, journalFolds } from "@/modules/ui/sidebar-folds";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useTreeFolds({ core, env, view, revealedRecords }: { core: PageDataState; env: ShellEnvironment; view: WorkspaceView; revealedRecords: Set<string> }) {
  "use no memo";
  const { boot, pageId, screen } = core;
  const { phone } = env;
  const { recordFull, recordView } = view;
  // What is folded in the sidebar, stored in the account and the same on
  // every device (#97, modules/app-shell/ui/sidebar-folds-state.ts): pages start
  // folded (p:<id> unfolds one), spaces and groups open (s:<id>, g:<name>
  // fold them), journal folders follow modules/shared/journal-nav.ts (jo:/jc:).
  const folds = useSidebarFolds(boot.workspace.id, boot.sidebar);
  // Favoriten and Sammlungen: open on wider screens until folded (g:), on
  // phones folded until opened (go:, #616) – there the spaces come first.
  // Either choice is stored for every device, as before.
  const groupFolded = (group: "favorites" | "collections" | "chat") =>
    folds.has(`g:${group}`) || (phone && !folds.has(`go:${group}`));
  const foldGroup = (group: "favorites" | "collections" | "chat", fold: boolean) =>
    folds.change({ [`g:${group}`]: fold, [`go:${group}`]: !fold });
  // A library (#329) starts folded: its tree opens by hand (so:<space>).
  const foldSpace = (id: string, fold: boolean) =>
    folds.change(boot.spaces.find((sp) => sp.id === id)?.library ? { [`so:${id}`]: !fold } : { [`s:${id}`]: fold });
  const journalFolders = useMemo(() => journalFolds(folds.keys), [folds.keys]);
  // The way to the open page unfolds, for this visit only (not stored):
  // nothing else folds. Folding one of those pages by hand closes it.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  // A record opened as a page with sub-pages (#231) is listed below its
  // database: the database unfolds like the parent of an open page.
  const recordRowId = recordFull ? recordView?.rowId : undefined;
  const recordInTree = useMemo(
    () => !!recordRowId && boot.pages.some((p) => p.parent_id === pageId && p.parent_row_id === recordRowId && !p.deleted_at),
    [recordRowId, pageId, boot.pages],
  );
  const openPath = useMemo(
    () => (screen === "page" && pageId ? [...(recordInTree ? [pageId] : []), ...ancestorIds(boot.pages, pageId)].join(",") : ""),
    [screen, pageId, recordInTree, boot.pages],
  );
  // Updated while rendering (not in an effect): the tree never shows the
  // open page folded away first.
  const [revealedPath, setRevealedPath] = useState("");
  if (revealedPath !== openPath) {
    setRevealedPath(openPath);
    const missing = openPath ? openPath.split(",").filter((id) => !revealed.has(id)) : [];
    if (missing.length) setRevealed(new Set([...revealed, ...missing]));
  }
  const pageOpen = (id: string) => folds.has(`p:${id}`) || revealed.has(id);
  // Records in the tree (#231, "<database>:<record>"): folded until
  // unfolded, for this visit; the way to the open page unfolds its record.
  const [recordFolds, setRecordFolds] = useState<{ open: ReadonlySet<string>; closed: ReadonlySet<string> }>(() => ({ open: new Set(), closed: new Set() }));
  const [recordDrop, setRecordDrop] = useState<string | null>(null);
  const recordOpen = (key: string) => recordFolds.open.has(key) || (revealedRecords.has(key) && !recordFolds.closed.has(key));
  const foldRecord = (key: string, fold: boolean) =>
    setRecordFolds((current) => {
      const open = new Set(current.open),
        closed = new Set(current.closed);
      if (fold) {
        open.delete(key);
        closed.add(key);
      } else {
        open.add(key);
        closed.delete(key);
      }
      return { open, closed };
    });
  const foldPage = (id: string, fold: boolean) => {
    if (fold)
      setRevealed((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    folds.change({ [`p:${id}`]: !fold });
  };
  return { folds, groupFolded, foldGroup, foldSpace, journalFolders, revealed, setRevealed, pageOpen, recordFolds, recordDrop, setRecordDrop, recordOpen, foldRecord, foldPage };
}
export type TreeFolds = ReturnType<typeof useTreeFolds>;
