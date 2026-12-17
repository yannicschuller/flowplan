// The tabs of the person's sidebar (modules/shared/sidebar-layout.ts), each
// as a panel: its shortcut rows, a thin divider, then its sections drawn
// by the components the sidebar always had (favourites, collections, the
// chat, the spaces with the pages filter). The Meetings tab shows today's
// calendar. Without the row of tabs (stacked, or one tab only) the tabs'
// contents follow one another in one list.
import type { ReactNode } from "react";
import { CollectionsNav } from "@/modules/search/ui/collections-nav";
import type { SidebarLayoutTab, SidebarSection } from "@/modules/shared/sidebar-layout";
import { ChatNav, SidebarCalendar } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { sidebarPanelId, sidebarTabId } from "../sidebar-tabs";
import type { ShellModel } from "../shell-model";
import { SidebarShortcuts } from "./sidebar-shortcuts";
import { SidebarPagesFilter, SidebarSpaces } from "./sidebar-spaces";

// One tab's content in the sidebar (#1082): a tabpanel while there are
// tabs – hidden, not unmounted, when another tab shows (the page tree keeps
// its state) –, else its content as part of the one list.
function SidebarPanel({ tab, active, shown, children }: { tab: string; active: boolean; shown: boolean; children: ReactNode }) {
  if (!active) return <>{children}</>;
  return (
    <div className={`sidebar-panel sidebar-panel-${tab}`} role="tabpanel" id={sidebarPanelId(tab)} aria-labelledby={sidebarTabId(tab)} hidden={!shown}>
      {children}
    </div>
  );
}

type SectionProps = { shell: ShellModel; section: SidebarSection };
// While the filter holds text or a branch is focused (#318) only the tree shows.
const treeOnly = (shell: ShellModel) => !!shell.spaceTree.filterMatches || !!shell.treeBranchState.branchPage;
function FavoritesBlock({ shell }: SectionProps) {
  "use no memo";
  const { favoritesSection, hasFavorites } = shell.sidebarModel;
  return !treeOnly(shell) && hasFavorites ? favoritesSection(false) : null;
}
function CollectionsBlock({ shell }: SectionProps) {
  "use no memo";
  const { core, navigation, places, treeFolds } = shell;
  const { boot, screen } = core;
  const { deleteCollection, duplicateCollection, newCollection, openCollection, reorderCollections } = navigation;
  const { collectionId, setCollectionDraft } = places;
  const { foldGroup, groupFolded } = treeFolds;
  if (treeOnly(shell)) return null;
  return (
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
  );
}
function ChatBlock({ shell }: SectionProps) {
  "use no memo";
  const { core, places, sidebarPlaces, sidebarTabState, treeFolds, view } = shell;
  const { boot, screen } = core;
  const { chatPlace, setNewChat } = places;
  const { openChatPlace } = sidebarPlaces;
  const { chatShown } = sidebarTabState;
  const { foldGroup, groupFolded } = treeFolds;
  if (treeOnly(shell) || !chatShown) return null;
  return (
    <ChatNav
      workspaceId={boot.workspace.id}
      userId={boot.user.id}
      userName={boot.user.name}
      spaces={boot.spaces}
      current={screen === "chat" ? (chatPlace?.channelId ?? "") : null}
      folded={groupFolded("chat")}
      onFold={(fold) => foldGroup("chat", fold)}
      onOpen={openChatPlace}
      onNewChannel={view.canCreate ? () => setNewChat("channel") : null}
      onNewDirect={() => setNewChat("direct")}
    />
  );
}
function SpacesBlock({ shell }: SectionProps) {
  return <SidebarSpaces shell={shell} />;
}
// The sections this version draws, by kind; other kinds (later versions)
// stay in the layout and are not shown.
function sectionOf(kind: string) {
  switch (kind) {
    case "favorites":
      return FavoritesBlock;
    case "collections":
      return CollectionsBlock;
    case "chat":
      return ChatBlock;
    case "spaces":
      return SpacesBlock;
    default:
      return null;
  }
}

// The spaces (and with them the filter) show once: in the first tab that
// has them.
export function spacesTabOf(tabs: readonly SidebarLayoutTab[]) {
  return tabs.find((tab) => tab.kind !== "meetings" && tab.sections.some((section) => section.kind === "spaces"))?.id ?? null;
}

function TabContent({ shell, tab, spaces }: { shell: ShellModel; tab: SidebarLayoutTab; spaces: boolean }) {
  "use no memo";
  const { core, frames, prefs, sidebarTabState } = shell;
  const { boot } = core;
  const { setMobile } = frames;
  const { featureShown } = prefs;
  const { meetingsShown, sidebarTab } = sidebarTabState;
  if (tab.kind === "meetings")
    return (
      <SidebarCalendar
        workspaceId={boot.workspace.id}
        me={{ id: boot.user.id, name: boot.user.name }}
        meetings={meetingsShown}
        calls={featureShown("calls")}
        visible={sidebarTab === tab.id}
        onNavigate={(hash) => {
          setMobile(false);
          location.hash = hash;
        }}
      />
    );
  const sections = tab.sections.filter((section) => section.kind !== "spaces" || spaces);
  return (
    <>
      <SidebarShortcuts shell={shell} tab={tab} divider={sections.length > 0} />
      {spaces && <SidebarPagesFilter shell={shell} />}
      {sections.map((section) => {
        const Section = sectionOf(section.kind);
        return Section ? <Section key={section.id} shell={shell} section={section} /> : null;
      })}
    </>
  );
}

export function SidebarTabPanels({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { sidebarTab, tabsActive, tabsVisited, visibleTabs } = shell.sidebarTabState;
  const spacesTab = spacesTabOf(visibleTabs);
  if (!tabsActive)
    return (
      <>
        {visibleTabs
          .filter((tab) => tab.kind !== "meetings")
          .map((tab) => (
            <TabContent key={tab.id} shell={shell} tab={tab} spaces={tab.id === spacesTab} />
          ))}
      </>
    );
  return (
    <>
      {visibleTabs.map((tab) =>
        // The tab with the page tree stays mounted; the others mount when first shown.
        tab.id === spacesTab || tabsVisited.has(tab.id) ? (
          <SidebarPanel key={tab.id} tab={tab.id} active shown={sidebarTab === tab.id}>
            <TabContent shell={shell} tab={tab} spaces={tab.id === spacesTab} />
          </SidebarPanel>
        ) : null,
      )}
    </>
  );
}
