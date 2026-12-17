import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { OVERLAY_MAX, OVERLAY_MIN } from "@/modules/ui/edge-swipe";
import { isMacPlatform, shortcutHint } from "@/modules/ui/keymap";
import { SidebarTabBar, StackedSectionMenu, sidebarPanelId } from "../sidebar-tabs";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { MainNav } from "./main-nav";
import { SidebarToolbar } from "./sidebar-toolbar";
import { AccountMenu } from "./account-menu";
import { SidebarTabPanels } from "./sidebar-home";
import type { ShellModel } from "../shell-model";
export function ShellSidebar({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, addressNav, commands, core, dialogs, env, frames, navigation, paletteHandle, prefs, sidePanels, sidebarModel, sidebarTabState, treeHandle, treeUi, view } = shell;
  const { newPageFromNavigation } = addPageFlow;
  const { reorderWorkspaces, switchWorkspace } = addressNav;
  const { canAsk } = commands;
  const { boot } = core;
  const { setNewWorkspace } = dialogs;
  const { hydrated, phone, t, touchPhone } = env;
  const { chooseCollapsed, keyHints, mac, mobile, overlayWidth, setMobile, setOverlayWidth, setSidebarWidth, sidebarWidth } = frames;
  const { go } = navigation;
  const { openSearch } = paletteHandle;
  const { hiddenTools, profileSwitcher } = prefs;
  const { openAsk } = sidePanels;
  const { accountItems, chipNav, customizeSidebarTools, extraTools, gettingStarted, hideSidebarTool, mainNavShown, settingsTools, sidebarMore, signOut, stackedPress } = sidebarModel;
  const { chooseSidebarTab, chooseStacked, drawerFilter, meetingsShown, moveTab, setDrawerFilter, setStackedMenu, sidebarTab, stackedMenu, tabItems, tabsActive, tabsPossible, visibleTabs } = sidebarTabState;
  const { endTreeHandleWithSidebar } = treeHandle;
  const { treeRoot } = treeUi;
  const { canCreate } = view;
  const chatTabShown = visibleTabs.some((tab) => tab.id === sidebarTab && tab.kind === "chat");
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
        data-filter-open={drawerFilter ? "" : undefined}
        onBlur={(e) => {
          const field = e.target;
          if (drawerFilter && field instanceof HTMLInputElement && field.closest(".tree-filter") && !field.value) setDrawerFilter(false);
        }}
      >
        <SidebarToolbar
          t={t}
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
          />
        )}
        {tabsActive && (
          <SidebarTabBar
            items={tabItems}
            current={sidebarTab}
            onChoose={chooseSidebarTab}
            workspaceId={boot.workspace.id}
            mac={isMacPlatform()}
            onMove={moveTab}
            onStacked={() => chooseStacked(true)}
            meetings={meetingsShown}
            list={treeRoot}
            strip={chipNav}
            // The pages filter is always shown; the magnifier is the
            // conversations filter's.
            after={
              chipNav && chatTabShown ? (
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
          <SidebarTabPanels shell={shell} />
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
