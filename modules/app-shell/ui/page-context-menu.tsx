import type { Dispatch, SetStateAction } from "react";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Command } from "@/modules/app-shell/optimistic-commands";
import type { Page, Bootstrap, PageKind } from "@/modules/shared/types";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { usePageSelection } from "./page-selection/use-page-selection";
import { type PageLocation, pageLocationHash } from "@/modules/ui/page-location";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { Screen } from "./screen";
import type { useFrameTabs } from "./frame-tabs";
import type { useCenterPage } from "./use-center-page";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { runWorkspaceAction } from "./background-tasks";
import {
  CalendarDot,
  Notebook,
  X,
  ArrowRight,
  Copy,
  Trash,
  ArrowSquareOut,
  Browsers,
  SquareSplitHorizontal,
  AppWindow,
  Crosshair,
  Link as LinkIcon,
  Star,
  ShareNetwork,
  Plus,
  Flag,
  DownloadSimple,
  FileZip,
  Lock,
  LockKey,
  Archive,
  CaretRight,
  DotsThree,
} from "@phosphor-icons/react";
import { openInWindow } from "@/modules/ui/native-app";
import { openAsLabel } from "@/modules/databases/ui/open-as-menu";
import { PROTECTABLE_KINDS } from "@/modules/page-locks/protected-kinds";
import type { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
export function PageContextMenu({
  safePadding,
  pageMenu,
  setPageMenu,
  t,
  todayFavoriteLabel,
  selectedPages,
  pagesLabel,
  openJournalToday,
  openPage,
  act,
  bulkBusy,
  tooManyPages,
  setBulkTarget,
  setBulkAsRecords,
  setBulkDialog,
  bulkPages,
  selectionMenuItems,
  pageId,
  screen,
  boot,
  tabs,
  wide,
  openSplit,
  openPageAs,
  branchId,
  setTreeBranch,
  hasSubPages,
  notify,
  notifyError,
  toggleTodayFavorite,
  setShare,
  canCreate,
  addPage,
  setIconPicker,
  setMove,
  setPageExport,
  downloadFolder,
  leaveDeleted,
}: {
  safePadding: ReturnType<typeof safeCollisionPadding>;
  pageMenu: { page: Page; x: number; y: number; today?: boolean; focusBack?: HTMLElement } | null;
  setPageMenu: Dispatch<SetStateAction<{ page: Page; x: number; y: number; today?: boolean; focusBack?: HTMLElement } | null>>;
  t: ReturnType<typeof useT>;
  todayFavoriteLabel: (journal: Page) => string;
  selectedPages: string[];
  pagesLabel: ReturnType<typeof usePageSelection>["pagesLabel"];
  openJournalToday: (journalId: string) => Promise<void>;
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
  act: (b: Command, retry?: () => void) => Promise<Record<string, JsonValue | undefined> | { id: string; offline: boolean } | null>;
  bulkBusy: boolean;
  tooManyPages: boolean;
  setBulkTarget: Dispatch<SetStateAction<string>>;
  setBulkAsRecords: Dispatch<SetStateAction<boolean>>;
  setBulkDialog: Dispatch<SetStateAction<"move" | "delete" | null>>;
  bulkPages: ReturnType<typeof usePageSelection>["bulkPages"];
  selectionMenuItems: ReturnType<typeof usePageSelection>["selectionMenuItems"];
  pageId: string | null;
  screen: Screen;
  boot: Bootstrap;
  tabs: ReturnType<typeof useFrameTabs>;
  wide: boolean;
  openSplit: (id: string, from?: number) => void;
  openPageAs: ReturnType<typeof useCenterPage>["openPageAs"];
  branchId: string | null;
  setTreeBranch: (id: string | null, options?: { moveFocus?: boolean }) => void;
  hasSubPages: (id: string) => boolean;
  notify: (s: string, error?: boolean) => void;
  notifyError: (cause: unknown, retry?: () => void) => void;
  toggleTodayFavorite: (journalId: string) => Promise<CommandAnswer | null>;
  downloadFolder: (id: string) => Promise<void>;
  setShare: Dispatch<SetStateAction<boolean>>;
  canCreate: boolean;
  addPage: (kind?: PageKind, parentId?: string | null, sid?: string, rowId?: string | null) => void;
  setIconPicker: Dispatch<SetStateAction<boolean>>;
  setMove: Dispatch<SetStateAction<boolean>>;
  setPageExport: Dispatch<SetStateAction<boolean>>;
  leaveDeleted: (id: string | null) => void;
}) {
  return (
    <>
    {pageMenu && (
      <Dropdown.Root
        open
        modal={false}
        onOpenChange={(open) => !open && setPageMenu(null)}
      >
        <Dropdown.Trigger asChild>
          <span
            className="context-anchor position-fixed size-fixed-0 pointer-events-none"
            style={{ left: pageMenu.x, top: pageMenu.y }}
            aria-hidden="true"
          />
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent
            className="dropdown page-context-menu"
            onCloseAutoFocus={(event) => {
              const from = pageMenu.focusBack;
              if (!from) return;
              event.preventDefault();
              requestAnimationFrame(() => {
                if (document.activeElement === document.body && from.isConnected) from.focus();
              });
            }}
            align="start"
            sideOffset={2}
            collisionPadding={safePadding}
            aria-label={
              pageMenu.today
                ? t(`Aktionen für ${todayFavoriteLabel(pageMenu.page)}`, `Actions for ${todayFavoriteLabel(pageMenu.page)}`)
                : selectedPages.length > 1 && selectedPages.includes(pageMenu.page.id)
                ? t(`Aktionen für ${pagesLabel(selectedPages.length)}`, `Actions for ${pagesLabel(selectedPages.length)}`)
                : t(`Aktionen für ${pageMenu.page.title || t("Ohne Titel", "Untitled")}`, `Actions for ${pageMenu.page.title || t("Ohne Titel", "Untitled")}`)
            }
          >
            {(() => {
              const target = pageMenu.page;
              // A journal's "Heute" favourite (#537).
              if (pageMenu.today)
                return (
                  <>
                    <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(openJournalToday(target.id))}>
                      <CalendarDot />
                      {t("Heute öffnen", "Open today")}
                    </Dropdown.Item>
                    <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(openPage(target.id))}>
                      <Notebook />
                      {t("Journal öffnen", "Open journal")}
                    </Dropdown.Item>
                    <Dropdown.Separator className="dropdown-separator" />
                    <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(act({ action: "favorite.today", pageId: target.id, value: false }))}>
                      <X />
                      {t("Heute aus Favoriten entfernen", "Remove today from favourites")}
                    </Dropdown.Item>
                  </>
                );
              // A page of a selection of several (#275): the actions for
              // all selected pages, as in the selection bar.
              if (selectedPages.length > 1 && selectedPages.includes(target.id))
                return (
                  <>
                    <Dropdown.Item
                      className="dropdown-item"
                      disabled={bulkBusy || tooManyPages}
                      onSelect={() => {
                        setBulkTarget("");
                        setBulkAsRecords(true);
                        setBulkDialog("move");
                      }}
                    >
                      <ArrowRight />
                      {t("Verschieben", "Move")}
                    </Dropdown.Item>
                    <Dropdown.Item className="dropdown-item" disabled={bulkBusy || tooManyPages} onSelect={() => runWorkspaceAction(bulkPages("duplicate"))}>
                      <Copy />
                      {t("Duplizieren", "Duplicate")}
                    </Dropdown.Item>
                    {selectionMenuItems()}
                    <Dropdown.Separator className="dropdown-separator" />
                    <Dropdown.Item className="dropdown-item danger" disabled={bulkBusy || tooManyPages} onSelect={() => setBulkDialog("delete")}>
                      <Trash />
                      {t("In den Papierkorb", "Move to trash")}
                    </Dropdown.Item>
                  </>
                );
              // Dialogs of the page menu work on the open page: open it
              // first, then show the dialog.
              const openThen = async (show: () => void) => {
                if (pageId !== target.id || screen !== "page")
                  await openPage(target.id);
                show();
              };
              const url = () =>
                `${location.origin}${location.pathname}${pageLocationHash({ pageId: target.id })}`;
              const starred = boot.favorites.includes(target.id);
              return (
                <>
                  {/* Favourites first, then what happens to the page, then
                      where it opens; the rarely used actions are under "More". */}
                  <Dropdown.Item
                    className="dropdown-item"
                    onSelect={() =>
                      act({ action: "favorite", pageId: target.id, value: !starred })
                    }
                  >
                    <Star />
                    {starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
                  </Dropdown.Item>
                  {target.kind === "journal" && (
                    <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(toggleTodayFavorite(target.id))}>
                      <CalendarDot />
                      {boot.todayFavorites?.includes(target.id)
                        ? t("Heute aus Favoriten entfernen", "Remove today from favourites")
                        : t("Heute zu Favoriten", "Add today to favourites")}
                    </Dropdown.Item>
                  )}
                  <Dropdown.Separator className="dropdown-separator" />
                  <Dropdown.Item
                    className="dropdown-item"
                    onSelect={async () => {
                      try {
                        await navigator.clipboard.writeText(url());
                        notify(t("Link kopiert", "Link copied"));
                      } catch {
                        notifyError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
                      }
                    }}
                  >
                    <LinkIcon />
                    {t("Link kopieren", "Copy link")}
                  </Dropdown.Item>
                  {canCreate && (
                    <>
                      <Dropdown.Item
                        className="dropdown-item"
                        onSelect={async () => {
                          const r = await act({ action: "page.duplicate", pageId: target.id });
                          if (r?.id) runWorkspaceAction(openPage(String(r.id)));
                        }}
                      >
                        <Copy />
                        {t("Duplizieren", "Duplicate")}
                      </Dropdown.Item>
                      <Dropdown.Item className="dropdown-item" onSelect={() => addPage("document", target.id, target.space_id)}>
                        <Plus />
                        {t("Unterseite hinzufügen", "Add sub-page")}
                      </Dropdown.Item>
                      <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setMove(true))}>
                        <ArrowRight />
                        {t("Verschieben", "Move")}
                      </Dropdown.Item>
                      <Dropdown.Item
                        className="dropdown-item danger"
                        onSelect={async () => {
                          const open = screen === "page" && pageId === target.id;
                          const pending = act({ action: "page.delete", pageId: target.id });
                          if (open) leaveDeleted(target.id);
                          if (!(await pending) && open) runWorkspaceAction(openPage(target.id));
                        }}
                      >
                        <Trash />
                        {t("In den Papierkorb", "Move to trash")}
                      </Dropdown.Item>
                    </>
                  )}
                  <Dropdown.Separator className="dropdown-separator" />
                  {/* The iPad app and the desktop app open the page in a window of its own. */}
                  {openInWindow() ? (
                    <Dropdown.Item className="dropdown-item" onSelect={() => openInWindow()?.(url())}>
                      <ArrowSquareOut />
                      {t("In neuem Fenster öffnen", "Open in new window")}
                    </Dropdown.Item>
                  ) : (
                    <Dropdown.Item
                      className="dropdown-item"
                      onSelect={() => window.open(url(), "_blank", "noopener")}
                    >
                      <ArrowSquareOut />
                      {tabs.on ? t("In neuem Browser-Tab öffnen", "Open in new browser tab") : t("In neuem Tab öffnen", "Open in new tab")}
                    </Dropdown.Item>
                  )}
                  {/* Tabs of the app (#279). */}
                  {tabs.on && (
                    <Dropdown.Item className="dropdown-item" onSelect={() => tabs.openPlace(`page=${target.id}`, "tab")}>
                      <Browsers />
                      {t("In neuem Tab öffnen", "Open in new tab")}
                    </Dropdown.Item>
                  )}
                  {wide && tabs.on && (
                    <Dropdown.Item className="dropdown-item" onSelect={() => openSplit(target.id)}>
                      <SquareSplitHorizontal />
                      {t("In geteilter Ansicht öffnen", "Open in split view")}
                    </Dropdown.Item>
                  )}
                  {/* A large window over the page one is on (#859). */}
                  <Dropdown.Item className="dropdown-item" onSelect={() => openPageAs(target.id, "center")}>
                    <AppWindow />
                    {openAsLabel(t, "center")}
                  </Dropdown.Item>
                  {
                    <Dropdown.Sub>
                      <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                        <DotsThree />
                        {t("Mehr", "More")}
                        <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                      </Dropdown.SubTrigger>
                      <Dropdown.Portal>
                        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safePadding}>
                          <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setShare(true))}>
                            <ShareNetwork />
                            {t("Teilen", "Share")}
                          </Dropdown.Item>
                          {/* Only pages with sub-pages: a branch of one row helps nobody (#318). */}
                          {branchId === target.id ? (
                            <Dropdown.Item className="dropdown-item" onSelect={() => setTreeBranch(null, { moveFocus: true })}>
                              <X />
                              {t("Ganzen Seitenbaum zeigen", "Show whole page tree")}
                            </Dropdown.Item>
                          ) : (
                            hasSubPages(target.id) && (
                              <Dropdown.Item className="dropdown-item" onSelect={() => setTreeBranch(target.id, { moveFocus: true })}>
                                <Crosshair />
                                {t("Im Seitenbaum fokussieren", "Focus in sidebar")}
                              </Dropdown.Item>
                            )
                          )}
                          {canCreate && (
                            <>
                              <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setIconPicker(true))}>
                                <Flag />
                                {t("Icon ändern", "Change icon")}
                              </Dropdown.Item>
                              <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setPageExport(true))}>
                                <DownloadSimple />
                                {t("Exportieren", "Export")}
                              </Dropdown.Item>
                              {target.kind === "folder" && (
                                <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(downloadFolder(target.id))}>
                                  <FileZip />
                                  {t("Als ZIP herunterladen", "Download as ZIP")}
                                </Dropdown.Item>
                              )}
                              <Dropdown.Item
                                className="dropdown-item"
                                onSelect={() =>
                                  act({
                                    action: "page.update",
                                    pageId: target.id,
                                    patch: { locked: !target.locked },
                                  })
                                }
                              >
                                <Lock />
                                {target.locked ? t("Seite entsperren", "Unlock page") : t("Seite sperren", "Lock page")}
                              </Dropdown.Item>
                              {/* Protected pages (#950); unmarking needs the space unlocked. */}
                              {PROTECTABLE_KINDS.includes(target.kind) && (
                                <Dropdown.Item
                                  className="dropdown-item"
                                  onSelect={() => runWorkspaceAction(act({ action: "protection.page", pageId: target.id, protected: !target.protected_at }))}
                                >
                                  <LockKey />
                                  {target.protected_at ? t("Schutz aufheben", "Remove protection") : t("Seite schützen", "Protect page")}
                                </Dropdown.Item>
                              )}
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(act({ action: "page.archive", pageId: target.id }))}>
                                <Archive />
                                {t("Archivieren", "Archive")}
                              </Dropdown.Item>
                            </>
                          )}
                        </MenuSubContent>
                      </Dropdown.Portal>
                    </Dropdown.Sub>
                  }
                  {/* When the page was last changed (read only). */}
                  {target.updated_at && (
                    <>
                      <Dropdown.Separator className="dropdown-separator" />
                      <div className="dropdown-item page-menu-footer" role="presentation">
                        {t("Zuletzt bearbeitet ", "Last edited ")}
                        <time dateTime={target.updated_at}>{new Date(target.updated_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
                      </div>
                    </>
                  )}
                </>
              );
            })()}
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
    )}
    </>
  );
}
