import { z } from "zod";
import { useRef, useMemo, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Page, Bootstrap } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import type { ForeignMeta, MetaPlan } from "@/modules/document-model/meta-scope";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { PAGES_BULK_MAX } from "@/modules/shared/bulk-limits";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { runWorkspaceAction } from "../background-tasks";
import { Lock, LockOpen, Star, Archive, Link as LinkIcon } from "@phosphor-icons/react";
import { pageLocationHash } from "@/modules/ui/page-location";
import { api } from "@/modules/ui/ui/ui";
import { moveTargets, withDescendants, rememberMoveTarget } from "@/modules/database-model/move-targets";
import { toastSerial, undoShownSince } from "@/modules/ui/ui/toast";
import type { Command } from "@/modules/app-shell/optimistic-commands";
import type { Screen } from "../screen";
export function usePageSelection({ screen, pageId, treeRoot, treeIndex, setSelectedPages, lastSelected, boot, setSelecting, t, selectedPages, bulkTarget, activePages, canCreate, bulkBusy, notify, notifyError, setMetaMove, bulkDialog, recordItems, setBulkTarget, bulkAsRecords, setBulkDialog, setToRecords, setBulkBusy, act }: {
  screen: Screen;
  pageId: string | null;
  treeRoot: RefObject<HTMLElement | null>;
  treeIndex: Map<string, Page[]>;
  setSelectedPages: Dispatch<SetStateAction<string[]>>;
  lastSelected: RefObject<string | null>;
  boot: Bootstrap;
  setSelecting: Dispatch<SetStateAction<boolean>>;
  t: ReturnType<typeof useT>;
  selectedPages: string[];
  bulkTarget: string;
  activePages: Page[];
  canCreate: boolean;
  bulkBusy: boolean;
  notify: (s: string, error?: boolean) => void;
  notifyError: (cause: unknown, retry?: () => void) => void;
  setMetaMove: Dispatch<SetStateAction<{ items: ForeignMeta[]; target: string; run: (meta: MetaPlan) => Promise<CommandAnswer> } | null>>;
  bulkDialog: "move" | "delete" | null;
  recordItems: Map<string, NonNullable<Bootstrap["recordParents"]>>;
  setBulkTarget: Dispatch<SetStateAction<string>>;
  bulkAsRecords: boolean;
  setBulkDialog: Dispatch<SetStateAction<"move" | "delete" | null>>;
  setToRecords: Dispatch<SetStateAction<{ pageIds: string[]; databaseId?: string } | null>>;
  setBulkBusy: Dispatch<SetStateAction<boolean>>;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
}) {
  // The top pages each space's sidebar preview lists (Show N, written by
  // modules/app-shell/ui/sidebar/sidebar-spaces.tsx while it renders); a space
  // without an entry lists all of them.
  const previewTops = useRef(new Map<string, ReadonlySet<string>>());
  // Pages in sidebar order, e.g. for range selection and move targets.
  // `listed`: only the top pages the sidebar lists, so a range never takes
  // pages a preview leaves out (they could be trashed unseen).
  function flatPages(
    parentId: string | null,
    sid: string,
    level = 0,
    listed = false,
  ): { page: Page; level: number }[] {
    if (level > 20) return [];
    const tops = listed && parentId === null ? previewTops.current.get(sid) : undefined;
    return (treeIndex.get(parentId ?? `space:${sid}`) || [])
      .filter((p) => p.space_id === sid && (!tops || tops.has(p.id)))
      .flatMap((p) => [{ page: p, level }, ...flatPages(p.id, sid, level + 1)]);
  }
  function toggleSelected(pid: string, range: boolean) {
    // Shift-click with nothing selected yet: the range starts at the open
    // page, the one clicked before (#1535) – within one space, and only when
    // its row shows (not below a folded page).
    if (range && !lastSelected.current && !selectedPages.length && screen === "page" && pageId && pageId !== pid) {
      const spaceOf = (id: string) => activePages.find((p) => p.id === id)?.space_id;
      const rows = [...(treeRoot.current?.querySelectorAll<HTMLElement>(".page-nav[data-page-id]") || [])];
      if (spaceOf(pageId) && spaceOf(pageId) === spaceOf(pid) && rows.some((row) => row.dataset.pageId === pageId)) lastSelected.current = pageId;
    }
    setSelectedPages((previous) => {
      if (range && lastSelected.current) {
        const order = boot.spaces.flatMap((sp) =>
          flatPages(null, sp.id, 0, true).map((x) => x.page.id),
        );
        const a = order.indexOf(lastSelected.current),
          b = order.indexOf(pid);
        if (a >= 0 && b >= 0)
          return [
            ...new Set([
              ...previous,
              ...order.slice(Math.min(a, b), Math.max(a, b) + 1),
            ]),
          ];
      }
      lastSelected.current = pid;
      return previous.includes(pid)
        ? previous.filter((x) => x !== pid)
        : [...previous, pid];
    });
  }
  function clearSelection() {
    setSelectedPages([]);
    setSelecting(false);
    lastSelected.current = null;
  }
  const pagesLabel = (n: number) => (n === 1 ? t("1 Seite", "1 page") : t(`${n} Seiten`, `${n} pages`));
  // Bulk actions run all or nothing on the server, up to PAGES_BULK_MAX
  // pages (#675): above it they are disabled instead of failing.
  const tooManyPages = selectedPages.length > PAGES_BULK_MAX;
  // The bulk move's destination when it is a database (#926).
  const bulkIntoDatabase = bulkTarget.startsWith("page:") ? activePages.find((p) => p.id === bulkTarget.slice(5) && p.kind === "database") : undefined;
  // More actions for the selected pages (#275): in the selection bar's
  // "…" menu and in the context menu of a selected page. Locking is offered
  // like the single "Schreibgeschützt" (members who may create pages); the
  // server skips the pages the person may not change.
  function selectionMenuItems() {
    const chosen = selectedPages
      .map((id) => activePages.find((p) => p.id === id))
      .filter((p): p is Page => !!p);
    const n = chosen.length;
    const toLock = chosen.filter((p) => !p.locked).length,
      toStar = chosen.filter((p) => !boot.favorites.includes(p.id)).length;
    const count = (k: number, all: string, some: string) => (k === n ? all : some);
    return (
      <>
        {canCreate && toLock > 0 && (
          <Dropdown.Item className="dropdown-item" disabled={bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("lock"))}>
            <Lock />
            {count(toLock, t("Schreibschützen", "Make read-only"), t(`${pagesLabel(toLock)} schreibschützen`, `Make ${pagesLabel(toLock)} read-only`))}
          </Dropdown.Item>
        )}
        {canCreate && toLock < n && (
          <Dropdown.Item className="dropdown-item" disabled={bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("unlock"))}>
            <LockOpen />
            {count(n - toLock, t("Schreibschutz aufheben", "Allow editing"), t(`Schreibschutz aufheben (${pagesLabel(n - toLock)})`, `Allow editing (${pagesLabel(n - toLock)})`))}
          </Dropdown.Item>
        )}
        {toStar > 0 && (
          <Dropdown.Item className="dropdown-item" disabled={bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("favorite"))}>
            <Star />
            {count(toStar, t("Zu Favoriten", "Add to favourites"), t(`${pagesLabel(toStar)} zu Favoriten`, `Add ${pagesLabel(toStar)} to favourites`))}
          </Dropdown.Item>
        )}
        {toStar < n && (
          <Dropdown.Item className="dropdown-item" disabled={bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("unfavorite"))}>
            <Star />
            {count(n - toStar, t("Aus Favoriten entfernen", "Remove from favourites"), t(`${pagesLabel(n - toStar)} aus Favoriten entfernen`, `Remove ${pagesLabel(n - toStar)} from favourites`))}
          </Dropdown.Item>
        )}
        {/* Archive the selection with its sub-pages (#806); pages the
            person may not change are skipped. */}
        <Dropdown.Item className="dropdown-item" disabled={!n || bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("archive"))}>
          <Archive />
          {t("Archivieren", "Archive")}
        </Dropdown.Item>
        <Dropdown.Item
          className="dropdown-item"
          disabled={!n}
          onSelect={async () => {
            // One link per line, in the order the pages were selected.
            const links = chosen.map((p) => `${location.origin}${location.pathname}${pageLocationHash({ pageId: p.id })}`);
            try {
              await navigator.clipboard.writeText(links.join("\n"));
              notify(t("Links kopiert", "Links copied"));
            } catch {
              notifyError(t("Links konnten nicht kopiert werden.", "The links could not be copied."));
            }
          }}
        >
          <LinkIcon />
          {t("Links kopieren", "Copy links")}
        </Dropdown.Item>
      </>
    );
  }
  // Moves by drag and drop and of several pages: into another space, the
  // tags and properties of the source space they use are resolved first
  // (page.moveCheck); `run` then moves with the choices.
  async function movingChecked(pageIds: string[], destination: { spaceId?: string; pageId?: string }, run: (meta?: MetaPlan) => Promise<CommandAnswer>): Promise<CommandAnswer> {
    const spaceOf = (id: string) => boot.pages.find((p) => p.id === id)?.space_id;
    const target = destination.spaceId ?? (destination.pageId ? spaceOf(destination.pageId) : undefined);
    const leaving = pageIds.filter((id) => spaceOf(id) && spaceOf(id) !== target);
    if (!target || !leaving.length) return run();
    const found = new Map<string, ForeignMeta>();
    // A few checks at a time: a selection can have up to PAGES_BULK_MAX pages (#675).
    const checks: { foreign: ForeignMeta[] }[] = [];
    for (let i = 0; i < leaving.length; i += 8)
      checks.push(
        ...(await Promise.all(
          leaving.slice(i, i + 8).map((pageId) =>
            api<{ foreign: ForeignMeta[] }>("/api/command", { action: "page.moveCheck", workspaceId: boot.workspace.id, pageId, spaceId: target }).catch(
              () => ({ foreign: [] }),
            ),
          ),
        )),
      );
    for (const check of checks) {
      for (const item of check.foreign) {
        const key = `${item.kind}:${item.id}`;
        const seen = found.get(key);
        found.set(key, seen ? { ...seen, pages: seen.pages + item.pages, records: seen.records + item.records } : item);
      }
    }
    if (!found.size) return run();
    setMetaMove({ items: [...found.values()], target: boot.spaces.find((sp) => sp.id === target)?.name ?? "", run });
  }
  // The destinations of the bulk move dialog (#929): built only while it is
  // open, without the selected pages and what lies below them.
  const bulkSearch = useRef<HTMLInputElement>(null);
  const bulkTargets = useMemo(
    () =>
      bulkDialog === "move"
        ? moveTargets({
            spaces: boot.spaces,
            pages: activePages,
            exclude: withDescendants(activePages, selectedPages),
            records: new Map([...recordItems].map(([id, rows]) => [id, rows.map((r) => ({ rowId: r.rowId, title: r.title }))])),
            untitled: t("Ohne Titel", "Untitled"),
          })
        : [],
    [bulkDialog, boot.spaces, activePages, selectedPages, recordItems, t],
  );
  function submitBulkMove(target: string) {
    if (!target) return;
    setBulkTarget(target);
    // Into a database as records (#926): the confirmation for all pages
    // first. The choice reads the chosen target, not the last render's.
    const database = target.startsWith("page:") ? activePages.find((p) => p.id === target.slice(5) && p.kind === "database") : undefined;
    if (database && bulkAsRecords) {
      rememberMoveTarget(boot.workspace.id, target);
      setBulkDialog(null);
      setToRecords({ pageIds: selectedPages.filter((id) => id !== database.id), databaseId: database.id });
      return;
    }
    runWorkspaceAction(bulkPages("move", target));
  }
  async function bulkPages(
    operation: "delete" | "duplicate" | "move" | "lock" | "unlock" | "favorite" | "unfavorite" | "archive",
    destination?: string,
    meta?: MetaPlan,
  ): Promise<CommandAnswer> {
    if (selectedPages.length > PAGES_BULK_MAX) {
      notifyError(t(`Höchstens ${PAGES_BULK_MAX} Seiten auf einmal.`, `At most ${PAGES_BULK_MAX} pages at a time.`));
      return;
    }
    if (operation === "move" && destination && meta === undefined) {
      const ids = selectedPages;
      return movingChecked(
        ids,
        destination.startsWith("page:")
          ? { pageId: destination.slice(5) }
          : destination.startsWith("record:")
            ? { pageId: destination.split(":")[1] }
            : destination.startsWith("beside:")
              ? { pageId: destination.split(":")[2] }
              : { spaceId: destination.slice(6) },
        (plan) => bulkPages("move", destination, plan ?? {}),
      );
    }
    setBulkBusy(true);
    const since = toastSerial();
    try {
      const result = await act({
        action: "pages.bulk",
        workspaceId: boot.workspace.id,
        operation,
        pageIds: selectedPages,
        ...(!!meta && Object.keys(meta).length > 0 && { meta }),
        ...(destination?.startsWith("page:")
          ? { parentId: destination.slice(5) }
          : destination?.startsWith("record:")
            ? { parentId: destination.split(":")[1], parentRowId: destination.split(":")[2] }
            : destination?.startsWith("beside:")
            ? { placement: destination.split(":")[1], targetId: destination.split(":")[2] }
            : destination?.startsWith("space:")
            ? { spaceId: destination.slice(6) }
            : {}),
      });
      if (result && operation === "archive") {
        // Archived pages leave the tree (#806): the selection goes with them.
        const { count = 0, skipped = 0 } = (z.object({ count: z.number().optional(), skipped: z.number().optional() }).safeParse(result).data ?? {});
        clearSelection();
        const done = t(`${pagesLabel(count)} archiviert.`, `${pagesLabel(count)} archived.`);
        notify(skipped ? `${done} ${t(`${pagesLabel(skipped)} ohne Bearbeitungsrechte übersprungen.`, `${pagesLabel(skipped)} without edit rights skipped.`)}` : done);
      } else if (result && ["lock", "unlock", "favorite", "unfavorite"].includes(operation)) {
        // The selection stays: another action for the same pages may follow.
        const { count = 0, skipped = 0 } = (z.object({ count: z.number().optional(), skipped: z.number().optional() }).safeParse(result).data ?? {});
        const done =
          operation === "lock"
            ? t(`${pagesLabel(count)} schreibgeschützt.`, `${pagesLabel(count)} now read-only.`)
            : operation === "unlock"
              ? t(`Schreibschutz aufgehoben: ${pagesLabel(count)}.`, `Editing allowed again: ${pagesLabel(count)}.`)
              : operation === "favorite"
                ? t(`${pagesLabel(count)} zu den Favoriten hinzugefügt.`, `${pagesLabel(count)} added to favourites.`)
                : t(`${pagesLabel(count)} aus den Favoriten entfernt.`, `${pagesLabel(count)} removed from favourites.`);
        notify(
          skipped
            ? `${done} ${t(`${pagesLabel(skipped)} ohne Bearbeitungsrechte übersprungen.`, `${pagesLabel(skipped)} without edit rights skipped.`)}`
            : done,
        );
      } else if (result) {
        // "Zuletzt benutzt" of the move dialogs (#929).
        if (operation === "move" && destination && !destination.startsWith("beside:")) rememberMoveTarget(boot.workspace.id, destination);
        setBulkDialog(null);
        clearSelection();
        // Deleting and moving offer "Rückgängig" instead (modules/app-shell/undo.ts).
        if (!undoShownSince(since))
          notify(
          operation === "delete"
            ? t("Seiten in den Papierkorb verschoben.", "Pages moved to the trash.")
            : operation === "duplicate"
              ? t("Seiten dupliziert.", "Pages duplicated.")
              : t("Seiten verschoben.", "Pages moved."),
        );
      }
    } finally {
      setBulkBusy(false);
    }
  }
  return {
    previewTops,
    toggleSelected,
    clearSelection,
    pagesLabel,
    tooManyPages,
    bulkIntoDatabase,
    selectionMenuItems,
    bulkPages,
    movingChecked,
    bulkSearch,
    bulkTargets,
    submitBulkMove,
  };
}
export type PageSelection = ReturnType<typeof usePageSelection>;
