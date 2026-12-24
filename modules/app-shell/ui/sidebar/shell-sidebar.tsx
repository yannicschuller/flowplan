import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { OVERLAY_MAX, OVERLAY_MIN } from "@/modules/ui/edge-swipe";
import { isMacPlatform, shortcutHint } from "@/modules/ui/keymap";
import { SidebarTabBar, sidebarPanelId } from "../sidebar-tabs";
import { SidebarTabAdd } from "./sidebar-tab-add";
import { MagnifyingGlass, SlidersHorizontal } from "@phosphor-icons/react";
import { closeSidebarCustomize, openSidebarCustomize, useSidebarCustomizing } from "./sidebar-customize";
import { MainNav } from "./main-nav";
import { SidebarToolbar } from "./sidebar-toolbar";
import { AccountMenu } from "./account-menu";
import { SidebarTabPanels } from "./sidebar-home";
import type { ShellModel } from "../shell-model";
import { preloadSidebarTab } from "../sidebar-tab-preload";
import { InstallHint } from "@/modules/mobile/ui/install-hint";
import { OfflineCopyWarning } from "@/modules/offline/ui/offline-refresh";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import type { SidebarTab } from "@/modules/chat/sidebar-tabs";

// The panel a tab of this kind loads (sidebar-tab-preload.ts): Meetings
// shows the calendar; Home and custom tabs load nothing of their own.
const intentKind = (kind: string | undefined): SidebarTab | null =>
  kind === "meetings" ? "calendar" : kind === "chat" || kind === "mail" || kind === "tasks" ? kind : null;
// A step of the install hint that was not saved: the hint shows that step
// again next time, without a message.
function installHintNotSaved() {
  return "install-hint-not-saved" as const;
}
export function ShellSidebar({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, addressNav, commands, core, dialogs, env, frames, navigation, offlineSetup, paletteHandle, prefs, sidePanels, sidebarModel, sidebarTabState, treeDrag, treeHandle, treeUi, view } = shell;
  const { newPageFromNavigation } = addPageFlow;
  const { reorderWorkspaces, switchWorkspace } = addressNav;
  const { canAsk } = commands;
  const { act, boot, mutate, signedOut } = core;
  const { inboxPanel, setNewWorkspace } = dialogs;
  const { hydrated, phone, t, touchPhone } = env;
  const { chooseCollapsed, keyHints, mac, mobile, overlayWidth, setMobile, setOverlayWidth, setSidebarWidth, sidebarWidth, treeDragSource } = frames;
  const { go } = navigation;
  const { openSearch } = paletteHandle;
  const { profileSwitcher } = prefs;
  const { openAsk } = sidePanels;
  const { accountRows, unreadNotifications, setTrashOpen, trashOpen, chipNav, customizeSidebarTools, extraTools, gettingStarted, hideSidebarTool, mainNavShown, settingsTools, sidebarMore, signOut } = sidebarModel;
  const { addTab, tabRowShown, chooseSidebarTab, chooseStacked, drawerFilter, meetingsShown, moveTab, removeTab, resetTab, setTabNamesHidden, tabNamesHidden, renameTab, renamingTab, setDrawerFilter, setRenamingTab, setTabIcon, sidebarTab, sidebarTabsOn, tabItems, tabPresets, tabsVisited, visibleTabs } = sidebarTabState;
  const { markTreeRow, moveToSpace, spaceTarget } = treeDrag;
  const { endTreeHandleWithSidebar } = treeHandle;
  const { treeRoot } = treeUi;
  const { canCreate } = view;
  const customizing = useSidebarCustomizing();
  const { offlineCopy } = offlineSetup;
  const offlineCopyWarning = <OfflineCopyWarning hint={signedOut ? null : offlineCopy.hint} updated={offlineCopy.updated} onOpen={() => setMobile(false)} />;
  const chatTabShown = visibleTabs.some((tab) => tab.id === sidebarTab && tab.kind === "chat");
  return (
    <>
      <aside
        ref={endTreeHandleWithSidebar}
        className="sidebar"
        data-customizing={customizing ? "" : undefined}
        inert={!hydrated}
        tabIndex={mobile ? -1 : undefined}
        aria-label={mobile ? t("Navigation", "Navigation") : undefined}
        // The phone's compact drawer (#1082, app/mobile-ux.css): the filter
        // fields of the tabs stay folded until the magnifier opens them.
        data-drawer-compact={chipNav ? "" : undefined}
        data-filter-open={drawerFilter ? "" : undefined}
        onKeyDown={(e) => {
          // Escape leaves "Customize sidebar" unless a menu or dialog takes it.
          if (customizing && e.key === "Escape" && !e.defaultPrevented) closeSidebarCustomize();
        }}
        onBlur={(e) => {
          const field = e.target;
          // Left empty: folded again – not when the focus goes to the filter's own button, which folds it itself.
          if (drawerFilter && field instanceof HTMLInputElement && field.closest(".tree-filter") && !field.value && !elementOf(e.relatedTarget)?.closest(".sidebar-filter-toggle")) setDrawerFilter(false);
        }}
      >
        <SidebarToolbar
          t={t}
          canCreate={canCreate}
          newPageFromNavigation={newPageFromNavigation}
          setMobile={setMobile}
          chooseCollapsed={chooseCollapsed}
          inbox={chipNav ? undefined : { props: { ...shell.sidebarPlaces.inboxAction, "aria-expanded": inboxPanel }, unread: unreadNotifications, selected: inboxPanel || shell.core.screen === "inbox" }}
        />
        {mainNavShown && (
          <MainNav
            chipNav={chipNav}
            t={t}
            openSearch={openSearch}
            searchHint={keyHints.visible ? shortcutHint("search", mac) : ""}
            canAsk={canAsk}
            openAsk={openAsk}
          />
        )}
        {tabRowShown && (
          <SidebarTabBar
            items={tabItems}
            current={sidebarTab}
            onChoose={chooseSidebarTab}
            // The Home tab clicked (or Enter, Space) while chosen opens the
            // home page (no Home row below the tabs by default); the choice
            // is recorded first, so a pending tab change keeps it.
            onReselect={(tab) => {
              chooseSidebarTab(tab);
              if (tabItems.find((item) => item.id === tab)?.kind !== "home") return;
              go("home");
              setMobile(false);
            }}
            workspaceId={boot.workspace.id}
            mac={isMacPlatform()}
            onMove={moveTab}
            onStacked={() => chooseStacked(true)}
            meetings={meetingsShown}
            onIntent={(tab) => {
              // The tab's panel code and data, asked for ahead (sidebar-tab-preload.ts).
              const kind = intentKind(tabItems.find((item) => item.id === tab)?.kind);
              if (tab !== sidebarTab && kind) preloadSidebarTab(kind, { workspaceId: boot.workspace.id, meetings: meetingsShown, data: !tabsVisited.has(tab) });
            }}
            list={treeRoot}
            presets={tabPresets}
            onAdd={addTab}
            renaming={renamingTab}
            onRenameStart={setRenamingTab}
            onRename={renameTab}
            onRenameCancel={() => setRenamingTab(null)}
            onIcon={setTabIcon}
            onRemove={removeTab}
            onReset={resetTab}
            namesHidden={tabNamesHidden}
            onNamesHidden={setTabNamesHidden}
            strip={chipNav}
            // The pages filter is always shown; the magnifier is the
            // conversations filter's.
            after={
              chipNav && chatTabShown && !customizing ? (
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
        {/* Tabs on with one tab to show: only the "+" to add a second. */}
        {!tabRowShown && sidebarTabsOn && visibleTabs.length === 1 && (
          <div className="sidebar-tabs sidebar-tabs-single">
            <SidebarTabAdd presets={tabPresets} onAdd={addTab} />
          </div>
        )}
        <div
          className="sidebar-scroll"
          ref={treeRoot}
          // A page dragged onto a space or sub-space (#1534); rows of pages
          // take it themselves (treeRowActions) and end the drop there.
          onDragOver={(e) => {
            if (!canCreate || !e.dataTransfer.types.includes("application/x-flowplan-page")) return;
            const space = spaceTarget(elementOf(e.target), treeDragSource.current);
            markTreeRow(space?.row ?? null, "inside");
            if (!space) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDragLeave={(e) => {
            if (treeDragSource.current && !e.currentTarget.contains(nodeOf(e.relatedTarget))) markTreeRow(null);
          }}
          onDrop={(e) => {
            const source = e.dataTransfer.getData("application/x-flowplan-page");
            const space = source ? spaceTarget(elementOf(e.target), source) : null;
            markTreeRow(null);
            if (!space) return;
            e.preventDefault();
            moveToSpace(source, space.id);
          }}
        >
          <SidebarTabPanels shell={shell} />
          {/* The sidebar's edit mode (sidebar-customize.ts), at the list's end. */}
          {!customizing && (
            <button type="button" className="favorite-nav flex justify-start sidebar-customize-link" onClick={openSidebarCustomize}>
              <SlidersHorizontal size={15} aria-hidden />
              <span>{t("Seitenleiste anpassen", "Customise sidebar")}</span>
            </button>
          )}
          {touchPhone && !customizing && offlineCopyWarning}
          {touchPhone && !customizing && gettingStarted}
        </div>
        {customizing ? (
          <div className="sidebar-customize-done flex-none">
            <button type="button" className="button primary" onClick={closeSidebarCustomize}>
              {t("Fertig", "Done")}
            </button>
          </div>
        ) : (
          !touchPhone && (
            <div className="sidebar-bottom flex-none mx-fixed-10 max-h-[25%] overflow-auto">
              {offlineCopyWarning}
              {/* "App installieren" in the browser (#1374, modules/shared/install-hint.ts);
                  "Erste Schritte" has an entry for it, so not beside that list. */}
              {!gettingStarted && (
                <InstallHint
                  count={boot.installHint}
                  guest={!!boot.workspace.guest}
                  demo={!!boot.user.demo}
                  onStep={(installHint) => {
                    mutate({ action: "profile.installHint", installHint }).catch(installHintNotSaved);
                  }}
                />
              )}
              {gettingStarted}
            </div>
          )
        )}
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
          go={go}
          accountRows={accountRows}
          signOut={signOut}
          trashOpen={trashOpen}
          setTrashOpen={setTrashOpen}
          act={act}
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
