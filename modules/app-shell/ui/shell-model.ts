import type { WorkspaceAppProps } from "./workspace-app-props";
import type { ShellEnvironment } from "./use-shell-environment";
import type { PageDataState } from "./shell-data/use-page-data";
import type { ShortcutState } from "./shortcuts/use-shortcut-state";
import type { NewPageDraft } from "./new-page/use-new-page-draft";
import type { TreeUi } from "./sidebar/use-tree-ui";
import type { ShellDialogs } from "./dialogs/use-shell-dialogs";
import type { ShellPreferences } from "./preferences/use-shell-preferences";
import type { ShellFrames } from "./frames/use-shell-frames";
import type { SelectionState } from "./page-selection/use-selection-state";
import type { TreeHandle } from "./sidebar/use-tree-handle";
import type { Places } from "./navigation/use-places";
import type { PaletteHandleState } from "./use-palette-handle";
import type { NewPageFlow } from "./new-page/use-new-page-flow";
import type { WorkspaceServices } from "./shell-data/use-workspace-services";
import type { GettingStarted } from "./preferences/use-getting-started";
import type { JournalDay } from "./journal/use-journal-day";
import type { ProtectedPages } from "./shell-data/use-protected-pages";
import type { Undo } from "./shell-data/use-undo";
import type { TaskDay } from "./shell-data/use-task-day";
import type { TitleFocus } from "./new-page/use-title-focus";
import type { SidebarTabsState } from "./sidebar/use-sidebar-tabs";
import type { PageOpening } from "./navigation/use-open-page";
import type { Navigation } from "./navigation/use-navigation";
import type { AddressNavigation } from "./navigation/use-address-navigation";
import type { OfflineSetup } from "./shell-data/use-offline-setup";
import type { OpenPageView } from "./page-view/use-open-page-view";
import type { SidePanels } from "./page-view/use-side-panels";
import type { PaneChrome } from "./frames/use-pane-chrome";
import type { WorkspaceView } from "./shell-data/use-workspace-view";
import type { SpaceOrder } from "./sidebar/use-space-order";
import type { TreeFolds } from "./sidebar/use-tree-folds";
import type { SidebarPlaces } from "./sidebar/use-sidebar-places";
import type { JournalOpeners } from "./journal/use-journal-openers";
import type { PreloadOpening } from "./shell-data/use-preload-opening";
import type { TreeBranch } from "./sidebar/use-tree-branch";
import type { AddPage } from "./new-page/use-add-page";
import type { PageSelection } from "./page-selection/use-page-selection";
import type { DocListPlace } from "./use-doc-list-place";
import type { TreeDrag } from "./sidebar/use-tree-drag";
import type { SpaceTree } from "./sidebar/use-space-tree";
import type { ShellCommands } from "./use-shell-commands";
import type { SidebarModel } from "./sidebar/use-sidebar-model";
import type { Shortcuts } from "./shortcuts/use-shortcuts";

/** Ref values WorkspaceApp reads at render for its sections (a section never
  reads a ref while it renders). */
export type RenderReads = {
  /** The open page was made on this device and waits for the offline queue (#370). */
  openedLocally: boolean;
  /** The page whose branch the sidebar's tree shows (#318), as just written to branchRef. */
  branchId: string | null;
};

/** What the sections of the workspace shell read: the object each feature hook of
  WorkspaceApp returned, in the order the hooks run. */
export type ShellModel = {
  atRender: RenderReads;
  props: WorkspaceAppProps;
  env: ShellEnvironment;
  core: PageDataState;
  shortcutState: ShortcutState;
  newPageDraft: NewPageDraft;
  treeUi: TreeUi;
  dialogs: ShellDialogs;
  prefs: ShellPreferences;
  frames: ShellFrames;
  selection: SelectionState;
  treeHandle: TreeHandle;
  places: Places;
  paletteHandle: PaletteHandleState;
  newPageFlow: NewPageFlow;
  services: WorkspaceServices;
  startChecklist: GettingStarted;
  journalDay: JournalDay;
  protectedPages: ProtectedPages;
  undo: Undo;
  taskDay: TaskDay;
  titleFocus: TitleFocus;
  sidebarTabState: SidebarTabsState;
  pageOpening: PageOpening;
  navigation: Navigation;
  addressNav: AddressNavigation;
  offlineSetup: OfflineSetup;
  pageView: OpenPageView;
  sidePanels: SidePanels;
  paneChrome: PaneChrome;
  view: WorkspaceView;
  spaceOrder: SpaceOrder;
  treeFolds: TreeFolds;
  sidebarPlaces: SidebarPlaces;
  journalOpeners: JournalOpeners;
  preload: PreloadOpening;
  treeBranchState: TreeBranch;
  addPageFlow: AddPage;
  pageSelection: PageSelection;
  docListPlace: DocListPlace;
  treeDrag: TreeDrag;
  spaceTree: SpaceTree;
  commands: ShellCommands;
  sidebarModel: SidebarModel;
  shortcutActions: Shortcuts;
};
