import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { OVERLAY_MAX, OVERLAY_MIN } from "@/modules/ui/edge-swipe";
import { isMacPlatform, shortcutHint } from "@/modules/ui/keymap";
import { libraryHash } from "@/modules/document-model/library";
import { CollectionsNav } from "@/modules/search/ui/collections-nav";
import { SidebarTabBar, StackedSectionMenu, sidebarPanelId, sidebarTabId } from "../sidebar-tabs";
import { type SidebarTab } from "@/modules/chat/sidebar-tabs";
import { CaretRight, ArrowUp, ArrowDown, CheckSquare, Plus, GearSix, DotsThree, Lock, DownloadSimple, FunnelSimple, MagnifyingGlass, ArrowsInSimple, ArrowsOutSimple, UploadSimple, Archive, Books, Broom, CloudCheck, LockKey } from "@phosphor-icons/react";
import { dropSpace, moveSpaceBy } from "@/modules/workspaces/space-moves";
import { Collapse } from "@/modules/ui/ui/motion";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { childSpaces, rootSpaces } from "@/modules/workspaces/subspace-tree";
import { carriesFiles } from "@/modules/files/file-page-uploads";
import { takeDropped } from "@/modules/files/dropped-files";
import { ChatNav, SidebarCalendar, SidebarTasks } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { PageSelectionBar } from "../page-selection/page-selection-bar";
import { MainNav } from "./main-nav";
import { SidebarToolbar } from "./sidebar-toolbar";
import { AccountMenu } from "./account-menu";
import type { ShellModel } from "../shell-model";
// One tab's content in the sidebar (#1082): a tabpanel while there are
// tabs – hidden, not unmounted, when another tab shows (the page tree keeps
// its state) –, else its content as part of the one list.
function SidebarPanel({ tab, active, shown, children }: { tab: SidebarTab; active: boolean; shown: boolean; children: React.ReactNode }) {
  if (!active) return <>{children}</>;
  return (
    <div className={`sidebar-panel sidebar-panel-${tab}`} role="tabpanel" id={sidebarPanelId(tab)} aria-labelledby={sidebarTabId(tab)} hidden={!shown}>
      {children}
    </div>
  );
}
export function ShellSidebar({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, addressNav, commands, core, dialogs, docListPlace, env, frames, navigation, offlineSetup, pageSelection, paletteHandle, places, prefs, selection, sidePanels, sidebarModel, sidebarPlaces, sidebarTabState, spaceOrder, spaceTree, treeBranchState, treeFolds, treeHandle, treeUi, view } = shell;
  const { addPage, fileDrop, newPageFromNavigation, pickFilePages, setFileDrop, uploadFilePages } = addPageFlow;
  const { reorderWorkspaces, switchWorkspace } = addressNav;
  const { canAsk } = commands;
  const { boot, notifyError, refresh, screen } = core;
  const { setContentManager, setNewSpace, setNewWorkspace, setSpaceExport, setSpaceKeys, setSpaceManager } = dialogs;
  const { docPlaceChosen, placeFromTree } = docListPlace;
  const { hydrated, phone, t, touchPhone } = env;
  const { chooseCollapsed, docList, keyHints, mac, mobile, overlayWidth, setMobile, setOverlayWidth, setSidebarWidth, sidebarWidth, tabs } = frames;
  const { deleteCollection, duplicateCollection, go, newCollection, openCollection, openLibraryHome, reorderCollections } = navigation;
  const { offlineKeep } = offlineSetup;
  const { bulkPages, clearSelection, selectionMenuItems, tooManyPages } = pageSelection;
  const { openSearch } = paletteHandle;
  const { chatPlace, collectionId, libraryPlace, setCollectionDraft, setNewChat } = places;
  const { featureShown, hiddenTools, placeShown, profileSwitcher } = prefs;
  const { bulkBusy, selectedPages, selecting, setBulkAsRecords, setBulkDialog, setBulkTarget, setSelecting } = selection;
  const { openAsk } = sidePanels;
  const { accountItems, chipNav, customizeSidebarTools, extraTools, favoritesSection, gettingStarted, hasFavorites, hideSidebarTool, mainNavShown, settingsTools, sidebarMore, signOut, stackedPress, unreadNotifications } = sidebarModel;
  const { inboxAction, openChatPlace } = sidebarPlaces;
  const { calendarShown, chatShown, chooseSidebarTab, chooseStacked, drawerFilter, meetingsShown, saveSidebarTabLayout, setDrawerFilter, setStackedMenu, sidebarTab, sidebarTabLayout, sidebarTabs, stackedMenu, tabsActive, tabsAvailable, tabsPossible, tabsVisited, tasksTabShown } = sidebarTabState;
  const { canReorderSpaces, reorderSpaces, setSpaceDrop, spaceDrop, spaceMoveNote } = spaceOrder;
  const { filterMatches, spaceMatches, subspaceRows, tree, treeBranchView, treeStop } = spaceTree;
  const { branchPage, foldAll } = treeBranchState;
  const { foldGroup, foldSpace, folds, groupFolded } = treeFolds;
  const { endTreeHandleWithSidebar } = treeHandle;
  const { branchNote, filterOpen, filterToggle, setFilterOpen, setTreeFilter, treeFilter, treeRoot } = treeUi;
  const { activePages, canCreate, hasLibrary } = view;
  return (
    <>
      <aside
        ref={endTreeHandleWithSidebar}
        className="sidebar"
        inert={!hydrated}
        tabIndex={mobile ? -1 : undefined}
        aria-label={mobile ? t("Navigation", "Navigation") : undefined}
        // The phone's compact drawer (#1082, app/mobile-ux.css): the filter
        // fields of the tabs stay folded until the magnifier opens them.
        data-drawer-compact={chipNav ? "" : undefined}
        data-filter-open={drawerFilter || filterOpen ? "" : undefined}
        onBlur={(e) => {
          const field = e.target;
          if (drawerFilter && field instanceof HTMLInputElement && field.closest(".tree-filter") && !field.value) setDrawerFilter(false);
        }}
      >
        <SidebarToolbar
          filterToggle={filterToggle}
          t={t}
          filterOpen={filterOpen}
          setTreeFilter={setTreeFilter}
          setFilterOpen={setFilterOpen}
          inboxAction={inboxAction}
          canCreate={canCreate}
          newPageFromNavigation={newPageFromNavigation}
          setMobile={setMobile}
          chooseCollapsed={chooseCollapsed}
        />
        {mainNavShown && (
          <MainNav
            chipNav={chipNav}
            t={t}
            openSearch={openSearch}
            searchHint={keyHints.visible ? shortcutHint("search", mac) : ""}
            canAsk={canAsk}
            openAsk={openAsk}
            screen={screen}
            tabs={tabs}
            go={go}
            meetingsShown={meetingsShown}
            hasLibrary={hasLibrary}
            libraryPlace={libraryPlace}
            openLibraryHome={openLibraryHome}
            inboxAction={inboxAction}
            unreadNotifications={unreadNotifications}
            placeShown={placeShown}
            boot={boot}
          />
        )}
        {tabsActive && (
          <SidebarTabBar
            tabs={sidebarTabs}
            current={sidebarTab}
            onChoose={chooseSidebarTab}
            workspaceId={boot.workspace.id}
            mac={isMacPlatform()}
            layout={sidebarTabLayout}
            available={tabsAvailable}
            onLayout={saveSidebarTabLayout}
            onStacked={() => chooseStacked(true)}
            meetings={meetingsShown}
            list={treeRoot}
            strip={chipNav}
            // The pages filter has the toolbar's funnel on every device;
            // the magnifier is the conversations filter's.
            after={
              chipNav && sidebarTab === "chat" ? (
                <button
                  type="button"
                  className="icon-button sidebar-filter-toggle"
                  aria-label={t("Unterhaltungen filtern", "Filter conversations")}
                  aria-expanded={drawerFilter}
                  onClick={() => {
                    setDrawerFilter(true);
                    requestAnimationFrame(() => treeRoot.current?.querySelector<HTMLInputElement>(`#${sidebarPanelId(sidebarTab)} .tree-filter input`)?.focus());
                  }}
                >
                  <MagnifyingGlass size={17} />
                </button>
              ) : undefined
            }
          />
        )}
        <div
          className="sidebar-scroll"
          ref={treeRoot}
          // The stacked sidebar: a section heading's menu offers the tabs
          // (right click, the context menu key, a long press on touch).
          {...(!tabsActive && tabsPossible && {
            onContextMenu: (e: React.MouseEvent) => {
              if (e.defaultPrevented || !(e.target instanceof Element)) return;
              const title = e.target.closest(".nav-section-title");
              if (!title) return;
              e.preventDefault();
              const r = title.getBoundingClientRect();
              setStackedMenu(!e.clientX && !e.clientY ? { x: r.left + 24, y: r.bottom } : { x: e.clientX, y: e.clientY });
            },
            ...stackedPress,
          })}
        >
          <SidebarPanel tab="pages" active={tabsActive} shown={sidebarTab === "pages"}>
          {filterOpen && (
            <div className="tree-filter position-sticky top-[0] z-4 flex items-center gap-fixed-7 p-[0_theme(--spacing-fixed-9)] text-muted-foreground [box-shadow:0_theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_calc(-1*theme(--spacing-fixed-6))_var(--sidebar)]" id="sidebar-filter">
              <FunnelSimple size={14} aria-hidden="true" />
              <input
                type="search"
                autoFocus
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setTreeFilter("");
                  setFilterOpen(false);
                  filterToggle.current?.focus();
                }}
                placeholder={t("Seiten filtern", "Filter pages")}
                aria-label={t("Seiten filtern", "Filter pages")}
              />
            </div>
          )}
          {filterMatches && !filterMatches.size && !branchPage && (
            <p className="sidebar-empty pl-fixed-25 tree-filter-empty block m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-10)]">{t("Keine Seite heißt so.", "No page has that name.")}</p>
          )}
          {/* A focused branch (#318) is the tree alone, as while filtering. */}
          {!filterMatches && !branchPage && hasFavorites && !(tabsActive && sidebarTabs.includes("favorites")) && favoritesSection(false)}
          {!tabsActive && !filterMatches && !branchPage && chatShown && (
            <ChatNav
              workspaceId={boot.workspace.id}
              userId={boot.user.id}
              userName={boot.user.name}
              spaces={boot.spaces}
              current={screen === "chat" ? (chatPlace?.channelId ?? "") : null}
              folded={groupFolded("chat")}
              onFold={(fold) => foldGroup("chat", fold)}
              onOpen={openChatPlace}
              onNewChannel={canCreate ? () => setNewChat("channel") : null}
              onNewDirect={() => setNewChat("direct")}
            />
          )}
          {!filterMatches && !branchPage && (
            <CollectionsNav
              collections={boot.collections ?? []}
              current={screen === "collection" ? collectionId : null}
              onOpen={openCollection}
              onNew={() => newCollection()}
              onEdit={(c) => setCollectionDraft(c)}
              onDuplicate={(c) => runWorkspaceAction(duplicateCollection(c))}
              onDelete={(c) => runWorkspaceAction(deleteCollection(c))}
              onReorder={(order) => reorderCollections(order)}
              folded={groupFolded("collections")}
              onFold={(fold) => foldGroup("collections", fold)}
            />
          )}
          <PageSelectionBar
            safePadding={safeCollisionPadding()}
            selecting={selecting}
            selectedPages={selectedPages}
            t={t}
            clearSelection={clearSelection}
            tooManyPages={tooManyPages}
            bulkBusy={bulkBusy}
            setBulkTarget={setBulkTarget}
            setBulkAsRecords={setBulkAsRecords}
            setBulkDialog={setBulkDialog}
            bulkPages={bulkPages}
            selectionMenuItems={selectionMenuItems}
          />
          {branchPage && treeBranchView(branchPage)}
          {!branchPage && rootSpaces(boot.spaces)
            .filter((space) => spaceMatches(space.id))
            .map((space, spaceIndex, shownSpaces) => {
              // While filtering every space with a match stays open.
              // A library (#329) starts folded, with "Bibliothek öffnen" below its name.
              const library = !!space.library,
                folded = library ? !folds.has(`so:${space.id}`) : folds.has(`s:${space.id}`),
                spaceClosed = !filterMatches && folded,
                spaceOrder = rootSpaces(boot.spaces).map((s) => s.id),
                reorderable = canReorderSpaces && !filterMatches;
              return (
            <section
              className={`nav-section${spaceDrop?.id === space.id ? ` space-drop-${spaceDrop.placement}` : ""}${spaceClosed ? " space-collapsed" : ""}${fileDrop === `s:${space.id}` ? " space-file-drop" : ""}`}
              key={space.id}
              data-space-id={space.id}
              onDragOver={(e) => {
                // Files from the computer (#569): pages at the top level.
                if (carriesFiles(e.dataTransfer.types)) {
                  if (!canCreate) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  if (fileDrop !== `s:${space.id}`) setFileDrop(`s:${space.id}`);
                  return;
                }
                if (!reorderable || !e.dataTransfer.types.includes("application/x-flowplan-space")) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const placement = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                if (spaceDrop?.id !== space.id || spaceDrop.placement !== placement) setSpaceDrop({ id: space.id, placement });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setSpaceDrop((d) => (d?.id === space.id ? null : d));
                  setFileDrop((d) => (d === `s:${space.id}` ? null : d));
                }
              }}
              onDrop={(e) => {
                if (carriesFiles(e.dataTransfer.types)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFileDrop(null);
                  uploadFilePages(takeDropped(e.dataTransfer), space.id, null);
                  return;
                }
                const source = e.dataTransfer.getData("application/x-flowplan-space");
                if (!source) return;
                e.preventDefault();
                e.stopPropagation();
                const placement = spaceDrop?.id === space.id ? spaceDrop.placement : "before";
                setSpaceDrop(null);
                runWorkspaceAction(reorderSpaces(dropSpace(spaceOrder, source, space.id, placement), source));
              }}
            >
              <div
                className="nav-section-title"
                draggable={reorderable}
                onDragStart={(e) => {
                  if (!reorderable || (e.target as HTMLElement).closest(".nav-section-tools")) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.setData("application/x-flowplan-space", space.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setSpaceDrop(null)}
              >
                <button
                  type="button"
                  className="space-toggle"
                  data-navigable={docList || undefined}
                  aria-expanded={!spaceClosed}
                  aria-controls={`space-tree-${space.id}`}
                  title={spaceClosed ? t(`${space.name} aufklappen`, `Expand ${space.name}`) : t(`${space.name} zuklappen`, `Collapse ${space.name}`)}
                  onClick={(e) => {
                    // With the document list (#1010) the space becomes its
                    // place: unfolded, and folded only by a second click
                    // (on phones its list shows; the caret folds).
                    if (docList && !(phone && (e.target as Element).closest(".space-caret"))) {
                      const chosen = docPlaceChosen?.kind === "space" && docPlaceChosen.id === space.id;
                      if (placeFromTree({ kind: "space", id: space.id })) return;
                      if (!chosen) {
                        if (spaceClosed) foldSpace(space.id, false);
                        return;
                      }
                    }
                    foldSpace(space.id, !folded);
                  }}
                >
                  <CaretRight size={10} className="space-caret" aria-hidden="true" />
                  <SpaceIcon icon={space.icon} color={space.icon_color} />
                  {(space as { encrypted?: number }).encrypted ? (
                    <LockKey size={12} weight="fill" className="e2ee-space-icon" aria-label={t("Verschlüsselter Bereich", "Encrypted space")} />
                  ) : space.visibility === "private" && (
                    <Lock size={12} aria-label={t("Privater Bereich", "Private space")} />
                  )}{" "}
                  <span className="space-name" title={space.name}>
                    {space.name}
                  </span>
                </button>
                {/* The tools wrap under a long name instead of squeezing it; Export
                    is in the … menu (#674), one icon fewer to wrap. */}
                <span className="nav-section-tools">
                  {(space as { encrypted?: number }).encrypted ? (
                    <button
                      className="icon-button"
                      title={t(`Mitglieder und Schlüssel von ${space.name}`, `Members and keys of ${space.name}`)}
                      aria-label={t(`Mitglieder und Schlüssel von ${space.name}`, `Members and keys of ${space.name}`)}
                      onClick={() => setSpaceKeys(space.id)}
                    >
                      <LockKey size={14} />
                    </button>
                  ) : null}
                  {canCreate && (
                    <button
                      className={`icon-button ${selecting ? "active" : ""}`}
                      title={t("Seiten auswählen", "Select pages")}
                      aria-pressed={selecting}
                      onClick={() =>
                        selecting ? clearSelection() : setSelecting(true)
                      }
                    >
                      <CheckSquare size={14} />
                    </button>
                  )}
                  {canCreate && (
                    <button
                      className="icon-button"
                      title={t(`Seite in ${space.name} hinzufügen`, `Add page in ${space.name}`)}
                      onClick={() => addPage("document", null, space.id)}
                    >
                      <Plus size={14} />
                    </button>
                  )}
                    <Dropdown.Root>
                      <Dropdown.Trigger
                        className="icon-button"
                        aria-label={t(`Bereich ${space.name} verwalten`, `Manage space ${space.name}`)}
                      >
                        <DotsThree size={16} />
                      </Dropdown.Trigger>
                      <Dropdown.Portal>
                        <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end">
                          {(boot.workspace.role === "owner" || (canCreate && space.owner_id === boot.user.id)) && (
                            <>
                              <Dropdown.Item className="dropdown-item" onSelect={() => setSpaceManager({ space })}>
                                <GearSix />
                                {t("Bereich bearbeiten …", "Edit space …")}
                              </Dropdown.Item>
                              <Dropdown.Separator className="dropdown-separator" />
                            </>
                          )}
                          {/* The space's archive for everyone, its upkeep for who manages it (#806). */}
                          <Dropdown.Item className="dropdown-item" onSelect={() => setContentManager({ spaceId: space.id, filter: "archived", archiveOnly: true })}>
                            <Archive />
                            {t("Archiv", "Archive")}
                          </Dropdown.Item>
                          {(boot.workspace.role === "owner" || (canCreate && space.owner_id === boot.user.id)) && (
                            <Dropdown.Item className="dropdown-item" onSelect={() => setContentManager({ spaceId: space.id })}>
                              <Broom />
                              {t("Inhaltspflege …", "Content upkeep …")}
                            </Dropdown.Item>
                          )}
                          <Dropdown.Separator className="dropdown-separator" />
                          {/* Folding every page of the space (#97). */}
                          <Dropdown.Item className="dropdown-item" onSelect={() => foldAll(space.id, true)}>
                            <ArrowsOutSimple />
                            {t("Alle aufklappen", "Expand all")}
                          </Dropdown.Item>
                          <Dropdown.Item className="dropdown-item" onSelect={() => foldAll(space.id, false)}>
                            <ArrowsInSimple />
                            {t("Alle zuklappen", "Collapse all")}
                          </Dropdown.Item>
                          {/* The space export lives here, not as a fourth icon in the
                              header, so the tools fit next to the name (#674).
                              Encrypted spaces cannot be exported (docs/e2ee-design.md). */}
                          {!(space as { encrypted?: number }).encrypted && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item className="dropdown-item" onSelect={() => setSpaceExport(space.id)}>
                                <DownloadSimple />
                                {t("Als Markdown exportieren …", "Export as Markdown…")}
                              </Dropdown.Item>
                            </>
                          )}
                          {/* Each file a page of its own (#569). */}
                          {canCreate && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item className="dropdown-item" onSelect={() => pickFilePages(space.id, null)}>
                                <UploadSimple />
                                {t("Datei hochladen …", "Upload file…")}
                              </Dropdown.Item>
                            </>
                          )}
                          {/* Its record contents and files on this device too (#417). */}
                          {offlineKeep.enabled && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              {(space as { encrypted?: number }).encrypted ? (
                                <Dropdown.Item className="dropdown-item" disabled>
                                  <CloudCheck />
                                  {t("Offline behalten", "Keep offline")}
                                  <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
                                </Dropdown.Item>
                              ) : (
                                <Dropdown.CheckboxItem
                                  className="dropdown-item"
                                  checked={offlineKeep.kept({ kind: "space", id: space.id })}
                                  onSelect={() => runWorkspaceAction(offlineKeep.toggle({ kind: "space", id: space.id }, !offlineKeep.kept({ kind: "space", id: space.id })))}
                                >
                                  <CloudCheck />
                                  {t("Offline behalten", "Keep offline")}{" "}{offlineKeep.kept({ kind: "space", id: space.id }) ? "✓" : ""}
                                </Dropdown.CheckboxItem>
                              )}
                            </>
                          )}
                          {reorderable && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item
                                className="dropdown-item"
                                disabled={spaceIndex === 0}
                                onSelect={() => runWorkspaceAction(reorderSpaces(moveSpaceBy(spaceOrder, space.id, -1), space.id))}
                              >
                                <ArrowUp />
                                {t("Nach oben", "Move up")}
                              </Dropdown.Item>
                              <Dropdown.Item
                                className="dropdown-item"
                                disabled={spaceIndex === shownSpaces.length - 1}
                                onSelect={() => runWorkspaceAction(reorderSpaces(moveSpaceBy(spaceOrder, space.id, 1), space.id))}
                              >
                                <ArrowDown />
                                {t("Nach unten", "Move down")}
                              </Dropdown.Item>
                            </>
                          )}
                        </Dropdown.Content>
                      </Dropdown.Portal>
                    </Dropdown.Root>
                </span>
              </div>
              {library && !filterMatches && (
                <a
                  className={`favorite-nav flex justify-start library-nav${screen === "library" && libraryPlace?.spaceId === space.id ? " selected" : ""}`}
                  href={`#${libraryHash(space.id)}`}
                  aria-current={screen === "library" && libraryPlace?.spaceId === space.id && !libraryPlace.bookId ? "page" : undefined}
                  onClick={() => setMobile(false)}
                >
                  <Books size={16} aria-hidden />
                  <span>{t("Bibliothek öffnen", "Open library")}</span>
                </a>
              )}
              {/* Folding keeps the tree mounted only while open. */}
              <Collapse open={!spaceClosed} className="space-tree">
                {!spaceClosed ? (
                  <div id={`space-tree-${space.id}`}>
                    <div role="tree" aria-label={t(`Seiten in ${space.name}`, `Pages in ${space.name}`)}>
                      {tree(null, space.id, 0, treeStop(space.id))}
                      {subspaceRows(space.id, 0, treeStop(space.id))}
                    </div>
                    {!activePages.some((p) => p.space_id === space.id) && !childSpaces(boot.spaces, space.id).length && (
                      <span className="sidebar-empty pl-fixed-25">{t("Noch keine Seiten", "No pages yet")}</span>
                    )}
                  </div>
                ) : null}
              </Collapse>
            </section>
              );
            })}
          {/* One live region for the sidebar: a moved space or a focused branch. */}
          <p className="sr-only" role="status" aria-live="polite">
            {branchNote || spaceMoveNote}
          </p>
          {canCreate && !branchPage && (
            <button className="add-space" onClick={() => setNewSpace(true)}>
              <Plus size={15} />
              {t("Bereich hinzufügen", "Add space")}
            </button>
          )}
          </SidebarPanel>
          {tabsActive && chatShown && tabsVisited.has("chat") && (
            <SidebarPanel tab="chat" active shown={sidebarTab === "chat"}>
              <ChatNav
                workspaceId={boot.workspace.id}
                userId={boot.user.id}
                userName={boot.user.name}
                spaces={boot.spaces}
                current={screen === "chat" ? (chatPlace?.channelId ?? "") : null}
                folded={false}
                onFold={() => {}}
                onOpen={openChatPlace}
                onNewChannel={canCreate ? () => setNewChat("channel") : null}
                onNewDirect={() => setNewChat("direct")}
                inTab
              />
            </SidebarPanel>
          )}
          {tabsActive && tabsVisited.has("favorites") && sidebarTabs.includes("favorites") && (
            <SidebarPanel tab="favorites" active shown={sidebarTab === "favorites"}>
              {hasFavorites ? (
                favoritesSection(true)
              ) : (
                <p className="sidebar-empty sidebar-tab-empty">
                  {t("Noch keine Favoriten. Markiere eine Seite mit dem Stern, damit sie hier steht.", "No favourites yet. Star a page to keep it here.")}
                </p>
              )}
            </SidebarPanel>
          )}
          {tabsActive && tasksTabShown && tabsVisited.has("tasks") && (
            <SidebarPanel tab="tasks" active shown={sidebarTab === "tasks"}>
              <SidebarTasks
                workspaceId={boot.workspace.id}
                onOpen={(pageId, rowId) => {
                  setMobile(false);
                  location.hash = rowId ? `page=${pageId}&row=${rowId}` : `page=${pageId}`;
                }}
                onAll={() => {
                  setMobile(false);
                  go("tasks");
                }}
                onError={notifyError}
                onChanged={async () => {
                  await refresh();
                }}
              />
            </SidebarPanel>
          )}
          {tabsActive && calendarShown && tabsVisited.has("calendar") && (
            <SidebarPanel tab="calendar" active shown={sidebarTab === "calendar"}>
              <SidebarCalendar
                workspaceId={boot.workspace.id}
                me={{ id: boot.user.id, name: boot.user.name }}
                meetings={meetingsShown}
                calls={featureShown("calls")}
                visible={sidebarTab === "calendar"}
                onNavigate={(hash) => {
                  setMobile(false);
                  location.hash = hash;
                }}
              />
            </SidebarPanel>
          )}
          {touchPhone && gettingStarted}
          {stackedMenu && (
            <StackedSectionMenu x={stackedMenu.x} y={stackedMenu.y} onTabs={() => chooseStacked(false)} onClose={() => setStackedMenu(null)} />
          )}
        </div>
        {!touchPhone && <div className="sidebar-bottom flex-none mx-fixed-10 max-h-[25%] overflow-auto">{gettingStarted}</div>}
        <AccountMenu
          safePadding={safeCollisionPadding()}
          boot={boot}
          phone={phone}
          sidebarMore={sidebarMore}
          settingsTools={settingsTools}
          hideSidebarTool={hideSidebarTool}
          customizeSidebarTools={customizeSidebarTools}
          extraTools={extraTools}
          t={t}
          switchWorkspace={switchWorkspace}
          reorderWorkspaces={reorderWorkspaces}
          setNewWorkspace={setNewWorkspace}
          profileSwitcher={profileSwitcher}
          hiddenTools={hiddenTools}
          go={go}
          accountItems={accountItems}
          signOut={signOut}
        />
        {/* Over the page (open drawer) the sidebar has a width of its own –
            on tablets; on phones it is as wide as the screen and has no
            edge to drag (#621, #622). */}
        {mobile && phone ? null : mobile ? (
          <SidebarResize
            key="overlay"
            width={overlayWidth}
            onWidth={setOverlayWidth}
            min={OVERLAY_MIN}
            max={OVERLAY_MAX}
            fallback={360}
            label={t("Breite der Seitenleiste über der Seite", "Width of the sidebar over the page")}
            hint={t("Ziehen zum Ändern, Doppeltippen setzt zurück", "Drag to resize, double-tap to reset")}
          />
        ) : (
          <SidebarResize
            key="docked"
            width={sidebarWidth}
            onWidth={setSidebarWidth}
            label={t("Breite der Seitenleiste", "Sidebar width")}
            hint={t("Ziehen zum Ändern, Doppelklick setzt zurück", "Drag to resize, double-click to reset")}
          />
        )}
      </aside>
    </>
  );
}
