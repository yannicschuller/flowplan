// The tabs of the person's sidebar (modules/shared/sidebar-layout.ts), each
// as a panel: its shortcut rows, a thin divider, then its sections drawn
// by the components the sidebar always had (favourites, collections, the
// chat, the spaces with the pages filter). The Meetings tab shows today's
// calendar. Without the row of tabs (stacked, or one tab only) the tabs'
// contents follow one another in one list.
import { useCallback, useState, type ReactNode } from "react";
import { SkeletonBusyScope } from "@/modules/ui/ui/skeleton";
import { CalendarCheck, ChatsCircle, ClockCounterClockwise, Database, FolderSimple, FunnelSimple, LockSimple, Plus, Stack, Star, Users } from "@phosphor-icons/react";
import { rootSpaces, spaceAncestors } from "@/modules/workspaces/subspace-tree";
import { CollectionsNav } from "@/modules/search/ui/collections-nav";
import { sectionKindAvailable, sectionSortOf, shownLimit, stackedSidebarTabs, type SidebarLayoutTab, type SidebarRow, type SidebarSection } from "@/modules/shared/sidebar-layout";
import { ownPrivateSpace } from "@/modules/document-model/library";
import { ChatNav, SidebarCalendar, SidebarMail } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { sidebarPanelId, sidebarTabId } from "../sidebar-tabs";
import type { ShellModel } from "../shell-model";
import { SidebarShortcuts } from "./sidebar-shortcuts";
import { SidebarPagesFilter, SidebarSpaces } from "./sidebar-spaces";
import { AddRowButton, useRowEditing, type EditableRow } from "./sidebar-rows";
import { anchorOf, SidebarAddDialog, type AddAnchor } from "./sidebar-add-dialog";
import { useSidebarCustomizing } from "./sidebar-customize";
import { RecentsSection } from "./recents-section";
import { UpcomingSection } from "./upcoming-section";
import { DatabaseViewSection } from "./database-view-section";
import { SectionEmpty, SectionHeading, SectionMenuButton, SectionMenuContext } from "./section-parts";

// One tab's content in the sidebar (#1082): a tabpanel while there are
// tabs – hidden, not unmounted, when another tab shows (the page tree keeps
// its state) –, else its content as part of the one list.
// While a placeholder of its content shows (its code or its data loads,
// modules/ui/ui/skeleton.tsx), the panel is aria-busy.
function SidebarPanel({ tab, active, shown, children }: { tab: string; active: boolean; shown: boolean; children: ReactNode }) {
  const [loading, setLoading] = useState(0);
  const mark = useCallback((delta: 1 | -1) => setLoading((n) => Math.max(0, n + delta)), []);
  if (!active) return <>{children}</>;
  return (
    <div
      className={`sidebar-panel sidebar-panel-${tab}`}
      role="tabpanel"
      id={sidebarPanelId(tab)}
      aria-labelledby={sidebarTabId(tab)}
      aria-busy={loading > 0 || undefined}
      hidden={!shown}
    >
      <SkeletonBusyScope.Provider value={mark}>{children}</SkeletonBusyScope.Provider>
    </div>
  );
}

type SectionProps = { shell: ShellModel; section: SidebarSection; label: string; tab: SidebarLayoutTab };
// While the filter holds text or a branch is focused (#318) only the tree shows.
const treeOnly = (shell: ShellModel) => !!shell.spaceTree.filterMatches || !!shell.treeBranchState.branchPage;
function FavoritesBlock({ shell, section }: SectionProps) {
  "use no memo";
  const { favoritesSection, hasFavorites } = shell.sidebarModel;
  return !treeOnly(shell) && hasFavorites ? favoritesSection(false, section.limit, sectionSortOf(section)) : null;
}
function CollectionsBlock({ shell, section }: SectionProps) {
  "use no memo";
  const { core, navigation, places, treeFolds } = shell;
  const { boot, screen } = core;
  const { deleteCollection, duplicateCollection, newCollection, openCollection, reorderCollections } = navigation;
  const { collectionId, setCollectionDraft } = places;
  const { foldGroup, groupFolded } = treeFolds;
  // Without a collection no section: the first one is made with "Neue
  // Sammlung" in the command palette or "Als Sammlung speichern" in the
  // quick search.
  if (treeOnly(shell) || !boot.collections?.length) return null;
  return (
    <CollectionsNav
      collections={boot.collections}
      current={screen === "collection" ? collectionId : null}
      onOpen={openCollection}
      onNew={() => newCollection()}
      onEdit={(c) => setCollectionDraft(c)}
      onDuplicate={(c) => runWorkspaceAction(duplicateCollection(c))}
      onDelete={(c) => runWorkspaceAction(deleteCollection(c))}
      onReorder={(order) => reorderCollections(order)}
      folded={groupFolded("collections")}
      onFold={(fold) => foldGroup("collections", fold)}
      limit={section.limit}
      headingTools={<SectionMenuButton />}
    />
  );
}
function ChatBlock({ shell, section, tab }: SectionProps) {
  "use no memo";
  const { core, places, sidebarPlaces, sidebarTabState, treeFolds, view } = shell;
  const { boot, screen } = core;
  const { chatPlace, setNewChat } = places;
  const { openChatPlace } = sidebarPlaces;
  const { chatShown, tabsActive } = sidebarTabState;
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
      inTab={tabsActive && tab.kind === "chat"}
      // Show N; "All" (stored as the cap) lists every one, unset keeps the default.
      directLimit={section.limit === undefined ? undefined : (shownLimit(section.limit) ?? Number.POSITIVE_INFINITY)}
      headingTools={<SectionMenuButton />}
    />
  );
}
// All spaces, but those shown as sections of their own; the focused branch
// when it shows here (useBranchHost).
function SpacesBlock({ shell, section }: SectionProps) {
  "use no memo";
  const host = useBranchHost(shell);
  return <SidebarSpaces shell={shell} exclude={ownSections(shell, "spaces")} limit={section.limit} branch={!!host?.inSpaces} />;
}
// The root spaces shown by sections of their own in a tab that shows: one
// space's section, and – for All spaces – the Private and Shared sections.
function ownSections(shell: ShellModel, kind: "spaces" | "private" | "shared") {
  const { boot } = shell.core;
  const kinds = new Set(shell.sidebarTabState.visibleTabs.flatMap((tab) => tab.sections.map((s) => s.kind)));
  const own = new Set(shell.sidebarTabState.visibleTabs.flatMap((tab) => tab.sections.flatMap((s) => (s.kind === "space" && s.spaceId ? [s.spaceId] : []))));
  if (kind === "spaces")
    for (const space of rootSpaces(boot.spaces)) if (kinds.has(ownPrivateSpace(space, boot.user.id) ? "private" : "shared")) own.add(space.id);
  return own;
}
// The person's own private spaces, or the spaces shared with others
// (the library's shelves, modules/document-model/library.ts), each drawn
// like All spaces draws it; spaces with a section of their own are left out.
function SpaceGroupBlock({ shell, section, label }: SectionProps) {
  "use no memo";
  const { core, env } = shell;
  const { boot } = core;
  const { t } = env;
  const mine = section.kind === "private";
  const exclude = ownSections(shell, mine ? "private" : "shared");
  const among = new Set(rootSpaces(boot.spaces).flatMap((space) => (ownPrivateSpace(space, boot.user.id) === mine && !exclude.has(space.id) ? [space.id] : [])));
  if (treeOnly(shell) && !among.size) return null;
  return (
    <section className={`sidebar-${section.kind}-section`} aria-label={label}>
      <SectionHeading label={label} />
      {!among.size && <SectionEmpty>{mine ? t("Keine privaten Bereiche", "No private spaces") : t("Keine geteilten Bereiche", "No shared spaces")}</SectionEmpty>}
      <SidebarSpaces shell={shell} among={among} limit={section.limit} />
    </section>
  );
}
function RecentsBlock(props: SectionProps) {
  "use no memo";
  return treeOnly(props.shell) ? null : <RecentsSection {...props} />;
}
function UpcomingBlock(props: SectionProps) {
  "use no memo";
  return treeOnly(props.shell) ? null : <UpcomingSection {...props} />;
}
function DatabaseViewBlock(props: SectionProps) {
  "use no memo";
  return treeOnly(props.shell) ? null : <DatabaseViewSection {...props} />;
}
// One space as a section of its own; it shows the focused branch inside it
// while no All spaces section does.
function SpaceBlock({ shell, section }: SectionProps) {
  "use no memo";
  const host = useBranchHost(shell);
  return section.spaceId ? <SidebarSpaces shell={shell} only={section.spaceId} limit={section.limit} branch={host?.spaceId === section.spaceId && host.tab !== null} /> : null;
}
// Where the focused branch (#318) shows: in All spaces when a tab lists
// them; else in the section of the branch's space; else at the top of the
// tab that shows (the first of the stacked list) – never nowhere, so its
// way back stays reachable.
function useBranchHost(shell: ShellModel): { tab: string | null; spaceId?: string; inSpaces?: true } | null {
  "use no memo";
  const { core, sidebarTabState, treeBranchState } = shell;
  const { boot } = core;
  const { branchPage } = treeBranchState;
  const { sidebarTab, tabsActive, visibleTabs } = sidebarTabState;
  if (!branchPage) return null;
  // With the row of tabs only the tab that shows is asked: the branch and
  // its way back never sit in a hidden tab.
  const spacesTab = spacesTabOf(visibleTabs);
  if (spacesTab && (!tabsActive || spacesTab === sidebarTab)) return { tab: spacesTab, inSpaces: true };
  const asked = tabsActive ? visibleTabs.filter((tab) => tab.id === sidebarTab) : visibleTabs;
  const space = boot.spaces.find((s) => s.id === branchPage.space_id);
  const root = space ? (spaceAncestors(boot.spaces, space).at(-1) ?? space) : undefined;
  const owner = root && rootSpaces(boot.spaces).some((s) => s.id === root.id) ? asked.find((tab) => tab.sections.some((s) => s.kind === "space" && s.spaceId === root.id)) : undefined;
  if (owner && root) return { tab: owner.id, spaceId: root.id };
  const shown = tabsActive ? visibleTabs.find((tab) => tab.id === sidebarTab) : stackedSidebarTabs(visibleTabs)[0];
  return { tab: (shown ?? visibleTabs[0])?.id ?? null };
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
    case "space":
      return SpaceBlock;
    case "recents":
      return RecentsBlock;
    case "upcoming":
      return UpcomingBlock;
    case "databaseView":
      return DatabaseViewBlock;
    case "private":
    case "shared":
      return SpaceGroupBlock;
    default:
      return null;
  }
}

// A section's icon in the compact rows of "Customize sidebar" (the same as
// "+ Add section" offers it with, sidebar-add-dialog.tsx).
function sectionIcon(kind: string) {
  switch (kind) {
    case "favorites":
      return Star;
    case "recents":
      return ClockCounterClockwise;
    case "collections":
      return FunnelSimple;
    case "spaces":
      return Stack;
    case "private":
      return LockSimple;
    case "shared":
      return Users;
    case "databaseView":
      return Database;
    case "upcoming":
      return CalendarCheck;
    case "chat":
      return ChatsCircle;
    default:
      return FolderSimple;
  }
}

// The spaces (and with them the filter) show once: in the first tab that
// has them.
export function spacesTabOf(tabs: readonly SidebarLayoutTab[]) {
  return tabs.find((tab) => tab.sections.some((section) => section.kind === "spaces"))?.id ?? null;
}

// Whether a section draws anything here: its kind is known and its place
// is there (the chat while on, a space that exists, favourites once there
// are some); others keep their place in the layout.
function useSectionShown(shell: ShellModel) {
  "use no memo";
  const { core, sidebarModel, sidebarTabState, view } = shell;
  const { boot } = core;
  const { calendarShown, chatShown } = sidebarTabState;
  const { hasFavorites } = sidebarModel;
  return (section: SidebarRow) => {
    if (!sectionKindAvailable(section.kind, { calendar: calendarShown, chat: chatShown })) return false;
    switch (section.kind) {
      case "favorites":
        return hasFavorites;
      case "space":
        return "spaceId" in section && rootSpaces(boot.spaces).some((space) => space.id === section.spaceId);
      // A database view of this workspace whose database the person reads.
      case "databaseView":
        return section.workspaceId === boot.workspace.id && view.activePages.some((p) => p.id === section.pageId && p.kind === "database");
      default:
        return true;
    }
  };
}

// A tab's sections, each a row that can be edited (sidebar-rows.tsx), and
// "+ Add section".
function SidebarSections({ shell, tab, spaces }: { shell: ShellModel; tab: SidebarLayoutTab; spaces: boolean }) {
  "use no memo";
  const { core, env, view } = shell;
  const { boot } = core;
  const { t } = env;
  const [adding, setAdding] = useState<AddAnchor | null>(null);
  const sectionShown = useSectionShown(shell);
  const shownRow = (section: SidebarRow) => (section.kind !== "spaces" || spaces) && sectionShown(section);
  const listed = tab.sections.filter(shownRow);
  const labelOf = (section: SidebarSection) => {
    switch (section.kind) {
      case "favorites":
        return t("Favoriten", "Favourites");
      case "collections":
        return t("Sammlungen", "Collections");
      case "chat":
        return t("Chat", "Chat");
      case "spaces":
        return t("Alle Bereiche", "All spaces");
      case "recents":
        return t("Zuletzt geöffnet", "Recents");
      case "upcoming":
        return t("Demnächst", "Upcoming");
      case "private":
        return t("Privat", "Private");
      case "shared":
        return t("Geteilt", "Shared");
      case "databaseView":
        return view.activePages.find((p) => p.id === section.pageId)?.title || t("Ohne Titel", "Untitled");
      default:
        return boot.spaces.find((space) => space.id === section.spaceId)?.name ?? "";
    }
  };
  const editable: EditableRow[] = listed.map((section) => ({ id: section.id, kind: section.kind, label: labelOf(section), limit: section.limit, sort: section.sort }));
  const { editable: editableTab, customizing, listProps, rowProps, tools, rowMenu, openFor } = useRowEditing({ shell, tab, list: "sections", rows: editable, shown: shownRow });
  return (
    <>
      <div {...listProps} className={customizing ? "sidebar-sections sidebar-sections-customizing" : "sidebar-sections"} aria-label={t("Abschnitte", "Sections")} role="group">
        {listed.map((section) => {
          const Section = sectionOf(section.kind);
          if (!Section) return null;
          // Customizing: every section is one compact row (its tools come
          // from sidebar-rows.tsx), like a shortcut.
          if (customizing) {
            const Icon = sectionIcon(section.kind);
            return (
              <div key={section.id} {...rowProps(section.id)} className="sidebar-section-row" data-section-kind={section.kind}>
                <button type="button" className="nav-section-title sidebar-section-compact" aria-label={t(`${labelOf(section)}: Menü mit Umschalt+F10`, `${labelOf(section)}: menu with Shift+F10`)}>
                  <Icon size={20} aria-hidden />
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap">{labelOf(section)}</span>
                </button>
              </div>
            );
          }
          return (
            <div key={section.id} {...rowProps(section.id)} className="sidebar-section-row" data-section-kind={section.kind}>
              <SectionMenuContext.Provider value={editableTab ? (button) => openFor(section.id, button) : null}>
                <Section shell={shell} section={section} label={labelOf(section)} tab={tab} />
              </SectionMenuContext.Provider>
            </div>
          );
        })}
        {tools}
      </div>
      {rowMenu}
      {editableTab && customizing && (
      <AddRowButton label={t("Abschnitt hinzufügen", "Add section")} onClick={(e) => setAdding(anchorOf(e.currentTarget))}>
        <Plus size={15} aria-hidden />
      </AddRowButton>
      )}
      {adding && <SidebarAddDialog shell={shell} tab={tab} list="sections" anchor={adding} onClose={() => setAdding(null)} />}
    </>
  );
}

// `calendar`: the Meetings tab shows today's calendar on top (not in the
// stacked list beside other tabs).
function TabContent({ shell, tab, spaces, calendar }: { shell: ShellModel; tab: SidebarLayoutTab; spaces: boolean; calendar: boolean }) {
  "use no memo";
  const { core, frames, places, prefs, sidebarPlaces, sidebarTabState } = shell;
  const { boot, screen } = core;
  const { mailPlace } = places;
  const { mailCtx } = sidebarPlaces;
  const { setMobile } = frames;
  const { featureShown } = prefs;
  const { meetingsShown, sidebarTab } = sidebarTabState;
  const host = useBranchHost(shell);
  const customizing = useSidebarCustomizing();
  const branchHere = !customizing && !!host && host.tab === tab.id && !host.inSpaces && !host.spaceId && !!shell.treeBranchState.branchPage;
  return (
    <>
      {tab.kind === "meetings" && calendar && !customizing && (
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
      )}
      {/* The Mail tab (docs/specs/mail.md): the mail client's folders on top. */}
      {tab.kind === "mail" && !customizing && mailCtx && <SidebarMail ctx={mailCtx} current={screen === "mail" ? mailPlace : null} />}
      <SidebarShortcuts shell={shell} tab={tab} divider={tab.sections.length > 0} />
      {spaces && !customizing && <SidebarPagesFilter shell={shell} />}
      {branchHere && shell.treeBranchState.branchPage && shell.spaceTree.treeBranchView(shell.treeBranchState.branchPage)}
      <SidebarSections shell={shell} tab={tab} spaces={spaces} />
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
        {stackedSidebarTabs(visibleTabs).map((tab, _index, listed) => (
          <TabContent key={tab.id} shell={shell} tab={tab} spaces={tab.id === spacesTab} calendar={listed.length === 1} />
        ))}
      </>
    );
  return (
    <>
      {visibleTabs.map((tab) =>
        // The tab with the page tree stays mounted; the others mount when first shown.
        tab.id === spacesTab || tabsVisited.has(tab.id) ? (
          <SidebarPanel key={tab.id} tab={tab.id} active shown={sidebarTab === tab.id}>
            <TabContent shell={shell} tab={tab} spaces={tab.id === spacesTab} calendar />
          </SidebarPanel>
        ) : null,
      )}
    </>
  );
}
