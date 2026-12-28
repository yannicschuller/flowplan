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
import * as PageMenu from "@/modules/documents/ui/page-menu";
import { MenuSwitch } from "@/modules/ui/ui/menu-switch";
import { promptText } from "@/modules/ui/ui/confirm-dialog";
import { encryptTitle, openSpace } from "@/modules/auth/ui/e2ee-store";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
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
  Key,
  Archive,
  DotsThree,
  PencilSimpleLine,
  PaintBrush,
  ChatCircle,
  Image as ImageIcon,
  ArrowsOutLineHorizontal,
} from "@phosphor-icons/react";
import { openInWindow } from "@/modules/ui/native-app";
import { openAsLabel } from "@/modules/databases/ui/open-as-menu";
import { PROTECTABLE_KINDS } from "@/modules/page-locks/protected-kinds";
import type { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
// "Umbenennen …" of the page's menus (the top bar's ⋯ and the tree's): asks
// for the title, starting from the one shown (decrypted); a space that
// encrypts its titles gets it encrypted in the browser.
export async function renamePage(
  page: Page,
  { before, boot, act, notifyError, t }: { before: string; boot: Bootstrap; act: (b: Command) => Promise<CommandAnswer | null>; notifyError: (cause: unknown) => void; t: ReturnType<typeof useT> },
) {
  const title = await promptText(t("Wie soll die Seite heißen?", "What should the page be called?"), { value: before, confirm: t("Umbenennen", "Rename") });
  if (!title || title === before) return;
  const space = boot.spaces.find((s) => s.id === page.space_id);
  if (!space?.encrypt_titles) {
    await act({ action: "page.update", pageId: page.id, patch: { title } });
    return;
  }
  try {
    await openSpace(page.space_id);
    await act({ action: "e2ee.title", pageId: page.id, cipher: await encryptTitle(page.space_id, page.id, title) });
  } catch (error) {
    notifyError(error);
  }
}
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
  sheetMenus,
  titledPages,
  commentsShown,
  setComments,
  setCoverPicker,
  allPagesWide,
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
  // Phones: the menu is a sheet with levels ("Mehr …", "Darstellung & Layout …").
  sheetMenus: boolean;
  // The titles as shown (decrypted), for "Umbenennen …".
  titledPages: Page[];
  commentsShown: boolean;
  setComments: Dispatch<SetStateAction<boolean>>;
  setCoverPicker: Dispatch<SetStateAction<boolean>>;
  allPagesWide: boolean;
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
          <PageMenu.Content
            sheet={sheetMenus}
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
              // Where it opens: in the list on wider screens, under "Mehr …"
              // in the phone's sheet, so its first level stays short.
              const openEntries = (
                <>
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
                </>
              );
              return (
                <>
                  {/* Favourites first, then what happens to the page, then
                      where it opens; the rarely used actions are under "More".
                      On phones the sheet's first level ends there: the rest is
                      behind "Darstellung & Layout …" and "Mehr …". */}
                  <PageMenu.First>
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
                      {!target.locked && !target.journal_date && (
                        <Dropdown.Item
                          className="dropdown-item"
                          onSelect={() =>
                            runWorkspaceAction(
                              renamePage(target, { before: titledPages.find((p) => p.id === target.id)?.title ?? target.title, boot, act, notifyError, t }),
                            )
                          }
                        >
                          <PencilSimpleLine />
                          {t("Umbenennen …", "Rename …")}
                        </Dropdown.Item>
                      )}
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
                      {/* Wider screens: on the first level, as before; the
                          phone's sheet keeps it under "Mehr …". */}
                      {!sheetMenus && (
                        <Dropdown.Item className="dropdown-item" onSelect={() => addPage("document", target.id, target.space_id)}>
                          <Plus />
                          {t("Unterseite hinzufügen", "Add sub-page")}
                        </Dropdown.Item>
                      )}
                      <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setMove(true))}>
                        <ArrowRight />
                        {t("Verschieben", "Move")}
                      </Dropdown.Item>
                    </>
                  )}
                  {sheetMenus && commentsShown && (
                    <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setComments(true))}>
                      <ChatCircle />
                      {t("Kommentare", "Comments")}
                    </Dropdown.Item>
                  )}
                  {canCreate && (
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
                  )}
                  {!sheetMenus && (
                    <>
                      <Dropdown.Separator className="dropdown-separator" />
                      {openEntries}
                    </>
                  )}
                  </PageMenu.First>
                  {/* Phones: how the page looks, a level of its own as in the
                      top bar's ⋯ menu; elsewhere "Icon ändern" is under "More". */}
                  {canCreate && sheetMenus && (
                    <PageMenu.Sub label={t("Darstellung & Layout", "Appearance & layout")} icon={<PaintBrush />}>
                      <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setIconPicker(true))}>
                        <Flag />
                        {t("Icon ändern", "Change icon")}
                      </Dropdown.Item>
                      <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setCoverPicker(true))}>
                        <ImageIcon />
                        {t("Cover ändern", "Change cover")}
                      </Dropdown.Item>
                      <Dropdown.CheckboxItem
                        className="dropdown-item"
                        checked={showsFullWidth(target.full_width, allPagesWide)}
                        disabled={allPagesWide}
                        onSelect={() => runWorkspaceAction(act({ action: "page.update", pageId: target.id, patch: { full_width: !target.full_width } }))}
                      >
                        <ArrowsOutLineHorizontal />
                        {t("Volle Breite", "Full width")}
                        {allPagesWide && <small className="dropdown-hint">{t("Deine Einstellung", "Your setting")}</small>}
                        <MenuSwitch on={showsFullWidth(target.full_width, allPagesWide)} />
                      </Dropdown.CheckboxItem>
                    </PageMenu.Sub>
                  )}
                  {/* A submenu beside the menu; on phones a level of its own. */}
                  <PageMenu.Sub label={t("Mehr", "More")} icon={<DotsThree />}>
                    {sheetMenus && openEntries}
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
                        {sheetMenus && (
                          <Dropdown.Item className="dropdown-item" onSelect={() => addPage("document", target.id, target.space_id)}>
                            <Plus />
                            {t("Unterseite hinzufügen", "Add sub-page")}
                          </Dropdown.Item>
                        )}
                        {!sheetMenus && (
                          <Dropdown.Item className="dropdown-item" onSelect={() => openThen(() => setIconPicker(true))}>
                            <Flag />
                            {t("Icon ändern", "Change icon")}
                          </Dropdown.Item>
                        )}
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
                        <Dropdown.CheckboxItem
                          className="dropdown-item"
                          checked={!!target.locked}
                          onSelect={() =>
                            act({
                              action: "page.update",
                              pageId: target.id,
                              patch: { locked: !target.locked },
                            })
                          }
                        >
                          <Lock />
                          {t("Schreibgeschützt", "Read-only")}
                          <MenuSwitch on={!!target.locked} />
                        </Dropdown.CheckboxItem>
                        {/* Protected pages (#950); unmarking needs the space unlocked. */}
                        {PROTECTABLE_KINDS.includes(target.kind) && (
                          <Dropdown.CheckboxItem
                            className="dropdown-item"
                            checked={!!target.protected_at}
                            onSelect={() => runWorkspaceAction(act({ action: "protection.page", pageId: target.id, protected: !target.protected_at }))}
                          >
                            <Key />
                            {t("Mit Passwort schützen", "Protect with password")}
                            <MenuSwitch on={!!target.protected_at} />
                          </Dropdown.CheckboxItem>
                        )}
                        <Dropdown.Separator className="dropdown-separator" />
                        <Dropdown.Item className="dropdown-item" onSelect={() => runWorkspaceAction(act({ action: "page.archive", pageId: target.id }))}>
                          <Archive />
                          {t("Archivieren", "Archive")}
                        </Dropdown.Item>
                      </>
                    )}
                  </PageMenu.Sub>
                  <PageMenu.First>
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
                  </PageMenu.First>
                </>
              );
            })()}
          </PageMenu.Content>
        </Dropdown.Portal>
      </Dropdown.Root>
    )}
    </>
  );
}
