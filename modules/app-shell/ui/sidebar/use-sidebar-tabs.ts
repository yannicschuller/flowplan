import { isMacPlatform } from "@/modules/ui/keymap";
import { sidebarTabShortcut } from "@/modules/chat/sidebar-tabs";
import { setSidebarTabsLocal, sidebarTabsPref, useSidebarTabsPref } from "@/modules/chat/sidebar-tabs-pref-client";
import { SIDEBAR_LAYOUT_MAX, SidebarTabChangedError, addRowOp, moveRowToTabOp, newDatabaseViewSection, sidebarRowTwin, isSidebarTabIcon, isStoredSidebarTab, resetTabOp, resettableSidebarTab, sidebarTabRows, setTabNamesHiddenOp, sidebarTabChangedFromStart, moveTabOp, newCustomTab, offeredSidebarPresets, presetTab, removableSidebarTab, sidebarTabRowIds, renameTabOp, resolveSidebarTabId, setTabIconOp, visibleSidebarTabs, type SidebarLayoutOp, type SidebarLayoutTab, type SidebarTabIcon, type SidebarTabPreset, type SidebarTabStep } from "@/modules/shared/sidebar-layout";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { showToast } from "@/modules/ui/ui/toast";
import { watchSidebarViewShortcut, type SidebarViewShortcut } from "@/modules/ui/sidebar-view-shortcut";
import { useState, useEffectEvent, useRef } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { Places } from "../navigation/use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { TreeUi } from "./use-tree-ui";
import { isTyping } from "../shortcuts/key-targets";
import { addTabAndChoose, createSelectionRevision, mountTabSelection, newSidebarMount, removeTabAndChoose, tabSelectionMounted, type TabSelection } from "./sidebar-tab-selection";
import { SidebarLayoutRefusedError, editSidebarLayout, sidebarLayoutNow, storeSidebarTabId, storedSidebarTabId, useSidebarLayout } from "./sidebar-layout-client";
import { useSidebarTabName, type SidebarTabItem } from "../sidebar-tabs";
// The sidebar's tabs: the person's layout (modules/shared/sidebar-layout.ts),
// shown as a row of tabs while there are two or more to show and the tabs
// are on (Settings → Appearance), else stacked in one list. Which tab is
// chosen is remembered on this device by its id.
export function useSidebarTabs({ core, env, frames, places, prefs, treeUi }: { core: PageDataState; env: ShellEnvironment; frames: ShellFrames; places: Places; prefs: ShellPreferences; treeUi: TreeUi }) {
  "use no memo";
  const { boot, mutate, notifyError, screen } = core;
  const { hydrated, t } = env;
  const { mobile } = frames;
  const { chatPlace } = places;
  const { featureShown } = prefs;
  const { treeRoot: treeRootRef } = treeUi;
  // The chat (#951): on for the workspace (an opt-in feature) and only for
  // full members, never guests.
  const chatShown = featureShown("chat") && !boot.workspace.guest;
  // Scheduled meetings (#953): on for the workspace (opt-in), full members only.
  const meetingsShown = featureShown("scheduling") && !boot.workspace.guest;
  const sidebarTabsOn = useSidebarTabsPref();
  const calendarShown = (featureShown("calendar") || meetingsShown) && !boot.workspace.guest;
  // The Mail tab while the instance offers the mail client to this person
  // (docs/specs/mail.md: boot.instance.mailClient, absent while off). The
  // block "mail" hidden by the person or switched off for the workspace
  // (modules/instance/feature-modules.ts) hides the tab and "Mail öffnen" as well.
  const mailShown = !!boot.instance?.mailClient && !boot.workspace.guest && featureShown("mail");
  const layout = useSidebarLayout();
  const tabName = useSidebarTabName();
  // The tabs this sidebar shows, whether as a row or stacked: worked out
  // from the layout alone (Meetings while calendar or meetings are on).
  const available = { calendar: calendarShown, chat: chatShown, mail: mailShown };
  const visibleTabs: SidebarLayoutTab[] = visibleSidebarTabs(layout, available);
  const visibleIds = visibleTabs.map((tab) => tab.id);
  const tabItems: SidebarTabItem[] = visibleTabs.map((tab) => ({
    id: tab.id,
    kind: tab.kind,
    name: tabName(tab),
    icon: isSidebarTabIcon(tab.icon) ? tab.icon : undefined,
    removable: removableSidebarTab(layout, tab.id, available),
    // "Reset tab": a built-in tab that is no longer as it started.
    resettable: resettableSidebarTab(tab) && isStoredSidebarTab(layout, tab) && sidebarTabChangedFromStart(layout, tab.id),
  }));
  // "Hide tab names" (the tab row's menu): icons only.
  const tabNamesHidden = layout.hideTabNames === true;
  const tabsPossible = visibleTabs.length > 1;
  const tabsActive = sidebarTabsOn && tabsPossible;
  const sidebarTabs = tabsActive ? visibleIds : [];
  // Tabs or the stacked sidebar (the tab row's menu, a section heading's
  // menu, Settings): saved for the person, undone when that fails.
  const chooseStacked = (stacked: boolean) => {
    const before = sidebarTabsPref();
    setSidebarTabsLocal(!stacked);
    mutate({ action: "profile.sidebarTabs", sidebarTabs: !stacked }).catch((e) => {
      setSidebarTabsLocal(before);
      notifyError(e);
    });
  };
  // A tab moved (the tab row's menu, dragging, Alt + ← / →): a change of
  // the layout, saved in turn (modules/app-shell/ui/sidebar/sidebar-layout-client.ts).
  // Every change of the layout (tabs and rows): shown at once, saved in
  // turn; one that would break a cap is refused with a message saying so.
  // Settles once the change is saved or dropped (never rejects).
  const settleLayout = (op: SidebarLayoutOp) =>
    editSidebarLayout(op, {
      save: (next, base) => mutate({ action: "profile.sidebarLayout", sidebarLayout: next, base }),
      reload: () => mutate({ action: "profile.sidebarLayoutState" }),
      // Still pending: the conflict is shown, the change tried again later.
      stalled: (cause) => notifyError(cause),
    }).catch((e) => {
      if (e instanceof SidebarTabChangedError)
        return notifyError(
          new Error(
            e.change === "reset"
              ? t("Der Tab hat sich inzwischen geändert. Setze ihn noch einmal zurück, um es zu bestätigen.", "The tab changed meanwhile. Reset it again to confirm.")
              : t("Der Tab hat sich inzwischen geändert. Lösche ihn noch einmal, um es zu bestätigen.", "The tab changed meanwhile. Delete it again to confirm."),
          ),
        );
      if (!(e instanceof SidebarLayoutRefusedError)) return notifyError(e);
      notifyError(
        new Error(
          e.problem === "rows"
            ? t(`Eine Liste der Seitenleiste fasst höchstens ${SIDEBAR_LAYOUT_MAX.rows} Einträge.`, `A list in the sidebar holds at most ${SIDEBAR_LAYOUT_MAX.rows} entries.`)
            : e.problem === "tabs"
              ? t(`Die Seitenleiste hat höchstens ${SIDEBAR_LAYOUT_MAX.tabs} Tabs.`, `The sidebar has at most ${SIDEBAR_LAYOUT_MAX.tabs} tabs.`)
              : t("Die Seitenleiste ist zu groß für diese Änderung. Entferne zuerst etwas.", "The sidebar is too large for this change. Remove something first."),
        ),
      );
    });
  const editLayout = (op: SidebarLayoutOp) => {
    settleLayout(op).catch(notifyError);
  };
  const moveTab = (tab: string, step: SidebarTabStep) => editLayout(moveTabOp(tab, available, step));
  // The phone's compact drawer: the Chat tab's filter field opened by the
  // magnifier beside the tabs (folded again when left empty).
  const [drawerFilter, setDrawerFilter] = useState(false);
  // …and the page whose handle and "+" show on a touch screen after a long
  // press (until the drawer closes, a page is opened or another one is held).
  const [touchHandles, setTouchHandles] = useState<string | null>(null);
  const [drawerWasOpen, setDrawerWasOpen] = useState(mobile);
  if (drawerWasOpen !== mobile) {
    setDrawerWasOpen(mobile);
    if (!mobile) setTouchHandles(null);
  }
  // The tab chosen here (null: the one this device remembers, read once
  // the page is hydrated so the server's first paint matches).
  const [pickedTab, setPickedTab] = useState<string | null>(null);
  const chosenTab = pickedTab ?? (hydrated ? storedSidebarTabId() : null);
  const sidebarTab = resolveSidebarTabId(chosenTab, visibleIds);
  const [tabsVisited, setTabsVisited] = useState<ReadonlySet<string>>(() => new Set([visibleIds[0]]));
  if (!tabsVisited.has(sidebarTab)) setTabsVisited(new Set([...tabsVisited, sidebarTab]));
  // Each tab keeps where its list was scrolled to.
  const tabScroll = useRef<Partial<Record<string, number>>>({});
  // Every choice is counted: a change that settles later chooses again
  // only while no tab was chosen since (modules/app-shell/ui/sidebar/sidebar-tab-selection.ts).
  const [choices] = useState(createSelectionRevision);
  const pick = (tab: string) => {
    choices.bump();
    setPickedTab(tab);
    storeSidebarTabId(tab);
  };
  // Mounted: a change that settles after this sidebar is gone (the shell
  // mounted again) chooses nothing and writes nothing.
  const [mount] = useState(newSidebarMount);
  useSubscription(() => mountTabSelection(mount), [mount]);
  const selection: TabSelection = { pick: (tab) => chooseSidebarTab(tab), revision: choices.revision, active: () => tabSelectionMounted(mount) };
  const chooseSidebarTab = (tab: string) => {
    const scroller = treeRootRef.current;
    if (scroller) tabScroll.current[sidebarTab] = scroller.scrollTop;
    pick(tab);
  };
  // Only when the tab changes: on mount (hydration) the list stays where it
  // is – someone may have scrolled the server-rendered sidebar already, and
  // a click on it before hydration is replayed after it (a "…" menu then
  // opened beside a trigger scrolled out of view).
  const scrolledTab = useRef<string | null>(null);
  useLayoutSync(() => {
    const previous = scrolledTab.current;
    scrolledTab.current = sidebarTab;
    if (previous === null || previous === sidebarTab) return;
    const root = treeRootRef.current;
    if (root && tabsActive) root.scrollTop = tabScroll.current[sidebarTab] ?? 0;
  }, [sidebarTab, tabsActive, treeRootRef]);
  // Adding, naming and removing tabs (the "+" beside them and their menu).
  // The built-in tabs offered again once gone: Meetings while calendar or
  // meetings are on, Chat while the chat is.
  const tabPresets: SidebarTabPreset[] = offeredSidebarPresets(layout, available);
  // The tab whose name is being edited in place (a new blank tab at once).
  const [renamingTab, setRenamingTab] = useState<string | null>(null);
  // The row of tabs: with two or more, or while the only one is named.
  const tabRowShown = tabsActive || (sidebarTabsOn && renamingTab !== null && visibleIds.includes(renamingTab));
  const addTab = (preset: SidebarTabPreset | "blank") => {
    if (layout.tabs.length >= SIDEBAR_LAYOUT_MAX.tabs) {
      notifyError(new Error(t(`Die Seitenleiste hat höchstens ${SIDEBAR_LAYOUT_MAX.tabs} Tabs.`, `The sidebar has at most ${SIDEBAR_LAYOUT_MAX.tabs} tabs.`)));
      return;
    }
    if (preset !== "blank" && !tabPresets.includes(preset)) return;
    const tab = preset === "blank" ? newCustomTab(t("Neuer Tab", "New tab")) : presetTab(preset);
    // A preset made again where its fixed id is taken (another device)
    // adds nothing: the tab chosen before shows again.
    addTabAndChoose(tab, { before: sidebarTab, edit: settleLayout, layoutNow: sidebarLayoutNow, selection }).catch(notifyError);
    if (preset === "blank") setRenamingTab(tab.id);
  };
  const renameTab = (tab: string, name: string) => {
    setRenamingTab(null);
    editLayout(renameTabOp(tab, name));
  };
  const setTabIcon = (tab: string, icon: SidebarTabIcon | undefined) => editLayout(setTabIconOp(tab, icon));
  const removeTab = (tab: string) => {
    removeTabAsked(tab).catch(notifyError);
  };
  const removeTabAsked = async (tab: string) => {
    const shown = visibleTabs.find((entry) => entry.id === tab);
    if (!shown || !removableSidebarTab(layout, tab, available)) return;
    const rows = shown.shortcuts.length + shown.sections.length;
    const ok = await confirmDanger(
      rows
        ? t(`Tab „${tabName(shown)}“ mit seinen ${rows} Einträgen löschen?`, `Delete the tab “${tabName(shown)}” with its ${rows} entries?`)
        : t(`Tab „${tabName(shown)}“ löschen?`, `Delete the tab “${tabName(shown)}”?`),
      t("Löschen", "Delete"),
    );
    if (!ok) return;
    // The chosen tab gone: its neighbour shows. Rows added since the
    // confirmation refuse the delete.
    await removeTabAndChoose(tab, { available, seen: sidebarTabRowIds(shown), shown: visibleIds, chosen: sidebarTab, edit: settleLayout, selection });
  };
  // "Reset tab": asked first, since the rows added to it go; rows added
  // after the confirmation (another device) refuse it.
  const resetTab = (tab: string) => {
    resetTabAsked(tab).catch(notifyError);
  };
  const resetTabAsked = async (tab: string) => {
    const shown = visibleTabs.find((entry) => entry.id === tab);
    if (!shown || !resettableSidebarTab(shown) || !isStoredSidebarTab(layout, shown) || !sidebarTabChangedFromStart(layout, tab)) return;
    const ok = await confirmDanger(
      t(`Tab „${tabName(shown)}“ auf seine ersten Einträge zurücksetzen? Was du hinzugefügt hast, wird aus dem Tab entfernt.`, `Reset the tab “${tabName(shown)}” to its starting entries? What you added is removed from the tab.`),
      t("Zurücksetzen", "Reset"),
    );
    if (!ok) return;
    await settleLayout(resetTabOp(tab, sidebarTabRows(shown)));
  };
  const setTabNamesHidden = (hidden: boolean) => editLayout(setTabNamesHiddenOp(hidden));
  // Opening a conversation from anywhere (a notification, a link, the
  // quick search) shows the tab that lists the chat – only when a place
  // opens, not when the tab is changed by hand.
  // The tab holding the chat section; by kind only when none holds it.
  const chatTab = (visibleTabs.find((tab) => tab.sections.some((section) => section.kind === "chat")) ?? visibleTabs.find((tab) => tab.kind === "chat"))?.id ?? null;
  const placeTab = screen === "chat" ? chatTab : null;
  const placeOpened = `${placeTab ?? ""}|${screen === "chat" ? (chatPlace?.channelId ?? "") : ""}`;
  const [seenPlace, setSeenPlace] = useState(placeOpened);
  if (seenPlace !== placeOpened) {
    setSeenPlace(placeOpened);
    if (placeTab && sidebarTabs.includes(placeTab) && placeTab !== sidebarTab) {
      // Remembered like a tab picked by hand (an idempotent write).
      pick(placeTab);
    }
  }
  // Alt + 1 / 2 / 3 from the workspace's keys (above): the sidebar's tabs
  // (#1082); true when it chose one.
  const sidebarTabKey = useEffectEvent((e: KeyboardEvent) => {
    const tab = sidebarTabShortcut(e, sidebarTabs, isMacPlatform(), isTyping(e.target));
    if (!tab) return false;
    const scroller = treeRootRef.current;
    if (scroller) tabScroll.current[sidebarTab] = scroller.scrollTop;
    pick(tab);
    return true;
  });
  // "Add view to sidebar" of a database's view menu: a section in the tab
  // shown (one already in a tab that shows is left, one kept in a hidden tab
  // is moved here), as the "+ Add section" dialog does.
  const addViewShortcut = useEffectEvent((shortcut: SidebarViewShortcut) => {
    const row = newDatabaseViewSection(shortcut.workspaceId, shortcut.pageId, shortcut.viewId);
    const twin = sidebarRowTwin(layout, sidebarTab, "sections", row);
    if (twin && visibleTabs.some((tab) => tab.id === twin.tab.id)) {
      showToast({ text: t("Diese Ansicht ist schon in der Seitenleiste.", "This view is already in the sidebar.") });
      return;
    }
    editLayout(twin ? moveRowToTabOp(twin.tab.id, twin.row.id, sidebarTab) : addRowOp(sidebarTab, "sections", row));
    showToast({ text: t("Ansicht in der Seitenleiste abgelegt", "View added to the sidebar") });
  });
  useSubscription(() => watchSidebarViewShortcut(addViewShortcut), []);
  return { chatShown, meetingsShown, calendarShown, mailShown, layout, visibleTabs, tabItems, tabNamesHidden, setTabNamesHidden, resetTab, sidebarTabs, chooseStacked, editLayout, moveTab, tabPresets, addTab, renamingTab, tabRowShown, setRenamingTab, renameTab, setTabIcon, removeTab, sidebarTabsOn, drawerFilter, setDrawerFilter, touchHandles, setTouchHandles, tabsPossible, tabsActive, sidebarTab, tabsVisited, chooseSidebarTab, sidebarTabKey };
}
export type SidebarTabsState = ReturnType<typeof useSidebarTabs>;
