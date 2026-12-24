import { useState } from "react";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { parsePageLocation, notificationUrl } from "@/modules/ui/page-location";
import { Tag as TagIcon, Images, Cards, Trash, GearSix, ShieldCheck, Scales, Sun, Moon, SquaresFour, Graph, Megaphone, Question, Info as InfoIcon } from "@phosphor-icons/react";
import { SidebarMore, type SidebarTool } from "../sidebar-tools";
import type { AccountItem } from "./account-menu";
import { FeedbackSheetPart, HelpMenu } from "../help-menu";
import { docsLanguage } from "@/modules/i18n/i18n";
import { showUndo } from "@/modules/ui/ui/toast";
import { clearAccountData } from "@/modules/auth/ui/sign-out";
import { bySelector, jumpTo } from "@/modules/app-shell/jump";
import type { Bootstrap } from "@/modules/shared/types";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { hiddenSidebarTools, saveHiddenSidebarTools } from "@/modules/ui/sidebar-tools-pref-client";
import { helpInMenu, isSidebarToolId, moreSheetOf, setSidebarToolShown, toolRowOf } from "@/modules/shared/sidebar-tools-pref";
import { openWhatsNew } from "@/modules/instance/update-notes-client";
import { CATALOG_LOCALE, GettingStarted } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { FavoritesSection } from "./favorites-section";
import type { SidebarSectionSort } from "@/modules/shared/sidebar-layout";
import type { AddPage } from "../new-page/use-add-page";
import type { AddressNavigation } from "../navigation/use-address-navigation";
import type { ShellCommands } from "../use-shell-commands";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { JournalOpeners } from "../journal/use-journal-openers";
import type { Navigation } from "../navigation/use-navigation";
import type { NewPageFlow } from "../new-page/use-new-page-flow";
import type { PageOpening } from "../navigation/use-open-page";
import type { PaletteHandleState } from "../use-palette-handle";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { ShortcutState } from "../shortcuts/use-shortcut-state";
import type { TreeDrag } from "./use-tree-drag";
import type { TreeFolds } from "./use-tree-folds";
import type { TreeUi } from "./use-tree-ui";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useSidebarModel({ addPageFlow, addressNav, commands, core, dialogs, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, paletteHandle, prefs, shortcutState, treeDrag, treeFolds, treeUi, view }: { addPageFlow: AddPage; addressNav: AddressNavigation; commands: ShellCommands; core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; journalOpeners: JournalOpeners; navigation: Navigation; newPageFlow: NewPageFlow; pageOpening: PageOpening; paletteHandle: PaletteHandleState; prefs: ShellPreferences; shortcutState: ShortcutState; treeDrag: TreeDrag; treeFolds: TreeFolds; treeUi: TreeUi; view: WorkspaceView }) {
  "use no memo";
  const { addPage } = addPageFlow;
  const { switchWorkspace } = addressNav;
  const { canAsk, feedback } = commands;
  const { act, boot, mutate, notifyError, pageId, screen } = core;
  const { setImportWizard, setShare } = dialogs;
  const { locale, phone, t } = env;
  const { hint, setMobile, tabs } = frames;
  const { favoritePageItems, openJournalToday, todayFavoriteLabel, todayOpen } = journalOpeners;
  const { go } = navigation;
  const { newPageFromTemplate, openTemplates } = newPageFlow;
  const { openPage } = pageOpening;
  const { openSearch } = paletteHandle;
  const { dark, featureShown, hiddenTools, placeShown, setCommentsNoted, toggleTheme } = prefs;
  const { setShortcuts } = shortcutState;
  const { pressMenu } = treeDrag;
  const { foldGroup, groupFolded } = treeFolds;
  const { setPageMenu } = treeUi;
  const { favorites, recordView, todayFavorites } = view;
  // The trash opens as a popover above the footer (modules/documents/ui/trash-popover.tsx);
  // on phones, where "Mehr" is a sheet, as its page.
  const [trashOpen, setTrashOpen] = useState(false);
  // The instance's legal pages and "Über K-Note": in the help menu, or in
  // the workspace menu while there is no "?" (#1704).
  const legal = boot.instance?.legal;
  const legalItems: AccountItem[] = [
    ...(legal?.imprint ? [{ id: "imprint", label: t("Impressum", "Legal notice"), icon: Scales, href: legal.imprint, external: true }] : []),
    ...(legal?.privacy ? [{ id: "privacy", label: t("Datenschutzerklärung", "Privacy policy"), icon: ShieldCheck, href: legal.privacy, external: true }] : []),
  ];
  const aboutItem: AccountItem = { id: "about", label: t("Über K-Note", "About K-Note"), icon: InfoIcon, href: "#settings/about" };
  const infoInMenu = phone || helpInMenu(hiddenTools);
  // The workspace footer keeps Settings in reach and reveals other tools on demand.
  const sidebarTools: SidebarTool[] = [
    { id: "templates", label: t("Vorlagen", "Templates"), icon: SquaresFour, onSelect: openTemplates },
    { id: "media", label: t("Medien", "Media"), icon: Images, selected: screen === "media", onSelect: () => go("media") },
    ...((featureShown("flashcards") && placeShown("study")) || screen === "study"
      ? [{ id: "study", label: t("Lernen", "Study"), title: t("Lernkarten: fällige Karten", "Flashcards: due cards") + hint("study"), icon: Cards, selected: screen === "study", onSelect: () => go("study") }]
      : []),
    { id: "tags", label: t("Tags", "Tags"), title: t("Seiten nach Tags", "Pages by tag"), icon: TagIcon, selected: screen === "tags", onSelect: () => go("tags") },
    ...(placeShown("graph") || screen === "graph"
      ? [{ id: "graph", label: t("Graph", "Graph"), title: t("Graph der Verlinkungen", "Graph of links"), icon: Graph, selected: screen === "graph", onSelect: () => go("graph") }]
      : []),
    { id: "trash", label: t("Papierkorb", "Trash"), icon: Trash, selected: screen === "trash", onSelect: () => (phone ? go("trash") : setTrashOpen(true)) },
    { id: "settings", label: t("Einstellungen", "Settings"), icon: GearSix, selected: screen === "settings", onSelect: () => go("settings") },
    {
      // The help menu (#846, modules/app-shell/ui/help-menu.tsx): keyboard shortcuts,
      // the documentation and Feedback. The "?" key still opens the shortcuts.
      id: "shortcuts",
      label: t("Hilfe & Feedback", "Help & feedback"),
      icon: Question,
      className: "sidebar-help",
      onSelect: () => setShortcuts(true),
      menu: (button, onChoose) => (
        <HelpMenu
          trigger={button}
          docsUrl={`https://docs.flowplan.org/${docsLanguage(locale)}`}
          onShortcuts={() => {
            onChoose?.();
            setShortcuts(true);
          }}
          feedback={feedback}
          info={[...legalItems, aboutItem]}
        />
      ),
    },
  ];
  const visibleTools = toolRowOf(sidebarTools, hiddenTools);
  // Settings and Help ("?") stay in the footer; the places open from the
  // grid beside them.
  const pinned = (tool: SidebarTool) => tool.id === "settings" || tool.id === "shortcuts";
  const settingsTools = visibleTools.filter(pinned);
  const extraTools = visibleTools.filter((tool) => !pinned(tool));
  // Each person's choice of symbols (#589, modules/shared/sidebar-tools-pref.ts): the
  // row leaves the hidden ones out; the phone's "Mehr" sheet too, but keeps
  // Settings; the quick search still has them all.
  const saveSidebarTools = (next: ReturnType<typeof hiddenSidebarTools>) =>
    saveHiddenSidebarTools(next, (delta) => mutate({ action: "profile.sidebarTools", ...delta }));
  const hideSidebarTool = (id: string) => {
    if (!isSidebarToolId(id)) return;
    const label = sidebarTools.find((tool) => tool.id === id)?.label ?? id;
    saveSidebarTools(setSidebarToolShown(hiddenSidebarTools(), id, false)).then(
      () =>
        showUndo(t(`„${label}“ ist nicht mehr in der Leiste.`, `“${label}” is no longer in the toolbar.`), () =>
          runWorkspaceAction(saveSidebarTools(setSidebarToolShown(hiddenSidebarTools(), id, true))),
        ),
    ).catch(notifyError);
  };
  const customizeSidebarTools = () => {
    location.hash = settingsHash({ area: "settings", section: "appearance", anchor: "sidebar-tools" });
  };
  type LogoutAnswer = { redirect?: string };
  const signOut = async () => {
    await clearAccountData();
    const done = await fetch("/api/auth/logout", { method: "POST" })
      .then((r): Promise<LogoutAnswer> => r.json())
      .catch((): LogoutAnswer => ({}));
    // Signed in through a reverse proxy: its portal signs out as well.
    location.href = done.redirect || "/";
  };
  // The account's entries: in the workspace menu (#565) on every screen –
  // the phone's "Mehr" sheet holds the tools alone (#613); signing out
  // comes last, set apart, in the danger colour (#1374). K-Note's order:
  // the design, then "Was ist neu". The legal pages and "Über K-Note" are in
  // the help menu (#1704); here only while the "?" does not show: on phones
  // and for who hid it, "Was ist neu" then an icon beside "Über K-Note". The
  // workspace's settings are the menu's first "Einstellungen", not a row
  // here.
  const accountRows: AccountItem[][] = [
    [{ id: "theme", label: dark ? t("Helles Design", "Light theme") : t("Dunkles Design", "Dark theme"), icon: dark ? Sun : Moon, onSelect: toggleTheme }],
    [
      ...(infoInMenu ? [aboutItem] : []),
      { id: "whats-new", label: t("Was ist neu", "What’s new"), icon: Megaphone, onSelect: openWhatsNew, iconOnly: infoInMenu },
    ],
    ...(infoInMenu && legalItems.length ? [legalItems] : []),
  ];
  // Opens what a notification leads to (the inbox).
  const openNotification = (n: Bootstrap["notifications"][number]) => {
    if (!n.read_at)
      runWorkspaceAction(act({
        action: "notification.mark",
        notificationId: n.id,
        read: true,
      }));
    const url = notificationUrl(n);
    const target = parsePageLocation(url.slice(1));
    // Not a page: a place of the app (an incident of the instance).
    if (!target) {
      if (url !== "/#inbox") location.hash = url.slice(2);
      return;
    }
    // The commented passage or the mention flashes.
    jumpTo(
      target,
      target.threadId
        ? bySelector(`[data-comment-thread="${CSS.escape(target.threadId)}"]`)
        : bySelector(`[data-mention="${CSS.escape(boot.user.id)}"]`),
    );
    // A page comment (#1282): above the text its comments open.
    setCommentsNoted(n.subtype?.startsWith("comment") && !target.threadId && !target.rowId ? target.pageId : null);
    // A request for someone (#528): its page with the Share dialog.
    const opened = openPage(target.pageId, target);
    runWorkspaceAction(n.subtype === "share_request" ? opened.then(() => setShare(true)) : opened);
  };
  // Added to a workspace (#320): open it, or leave it with the
  // confirmation of Settings → Allgemein.
  const openAddedWorkspace = async (n: Bootstrap["notifications"][number], workspaceId: string, hash?: string) => {
    if (!n.read_at) runWorkspaceAction(act({ action: "notification.mark", notificationId: n.id, read: true }));
    if (workspaceId !== boot.workspace.id) await switchWorkspace(workspaceId);
    if (hash) location.hash = hash;
  };
  // Unread in all, also beyond the first page of the inbox (the badges).
  const unreadNotifications = boot.notificationsUnread ?? boot.notifications.filter((n) => !n.read_at).length;
  // "Erste Schritte" after the introduction (modules/onboarding/getting-started.ts) and
  // "Mehr", the phone's sheet of the less used places: below the list, on a
  // phone in the hand its last entries (#629).
  const gettingStarted = boot.gettingStarted && !boot.gettingStarted.hidden ? (
    <GettingStarted
      state={boot.gettingStarted}
      sample={boot.sampleSpace && !boot.sampleSpace.trashed ? boot.sampleSpace : null}
      mutate={(b) => mutate({ workspaceId: boot.workspace.id, ...b })}
      onAction={(item) => {
        if (item === "page") {
          const first = boot.spaces.find((sp) => !sp.deleted_at);
          if (first) addPage("document", null, first.id);
        } else if (item === "task") go("tasks");
        else if (item === "search") openSearch();
        // The deck of the template "Flowplan-Tastenkürzel".
        else if (item === "shortcuts") {
          const first = boot.spaces.find((sp) => !sp.deleted_at);
          if (first)
            loadCatalog(CATALOG_LOCALE).then(
              (catalog) => newPageFromTemplate({ starter: "shortcuts", name: catalog.shortcuts?.name ?? "", kind: "database" }, first.id, null, false),
            ).catch(notifyError);
        }
        // "Importieren": the import assistant.
        else if (item === "import") setImportWizard(true);
        else location.hash = settingsHash(item === "invite" ? { area: "settings", section: "members" } : { area: "settings", section: "devices" });
      }}
    />
  ) : null;
  // The favourites (pages, journals' "Heute", records): a section of the
  // Pages tab or the stacked list, or the Favoriten tab's content (#1082,
  // never folded there).
  const hasFavorites = favorites.length > 0 || todayFavorites.length > 0 || !!boot.favoriteRows?.length;
  const favoritesSection = (inTab: boolean, limit?: number, sort?: SidebarSectionSort) => (
    <FavoritesSection
      inTab={inTab}
      limit={limit}
      sort={sort}
      groupFolded={groupFolded}
      t={t}
      foldGroup={foldGroup}
      favoritePageItems={favoritePageItems}
      screen={screen}
      todayOpen={todayOpen}
      setMobile={setMobile}
      openJournalToday={openJournalToday}
      setPageMenu={setPageMenu}
      pressMenu={pressMenu}
      todayFavoriteLabel={todayFavoriteLabel}
      pageId={pageId}
      tabs={tabs}
      openPage={openPage}
      boot={boot}
      recordView={recordView}
    />
  );
  // The phone's drawer is compact (#1082): Suchen, Startseite and
  // Posteingang are in the bottom bar, so the navigation keeps only the
  // places the bar lacks – KI fragen at the top, Bibliothek, Meetings, Meine
  // Aufgaben in the Home tab (sidebar-shortcuts.tsx) – as small chips.
  const chipNav = phone;
  // The top holds Search and KI fragen: on the phone a row of chips with
  // nothing in it is left out.
  const mainNavShown = !chipNav || canAsk;
  // Phones rarely have a keyboard: no "Tastenkürzel" in the sheet (#620;
  // iPad and wider windows keep it in the row). The sheet follows the row's
  // choice but always keeps Settings (#589).
  // Feedback (#846) below the places.
  const sidebarMore = (
    <SidebarMore tools={moreSheetOf(sidebarTools, hiddenTools).filter((tool) => tool.id !== "shortcuts")} after={(close) => <FeedbackSheetPart entries={feedback()} onChosen={close} />} />
  );
  return { trashOpen, setTrashOpen, settingsTools, extraTools, hideSidebarTool, customizeSidebarTools, signOut, accountRows, openNotification, openAddedWorkspace, unreadNotifications, gettingStarted, hasFavorites, favoritesSection, chipNav, mainNavShown, sidebarMore };
}
export type SidebarModel = ReturnType<typeof useSidebarModel>;
