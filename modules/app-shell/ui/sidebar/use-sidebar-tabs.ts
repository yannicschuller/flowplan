import { isMacPlatform } from "@/modules/ui/keymap";
import { currentSidebarTab, sidebarTabShortcut, storeSidebarTab, storedSidebarTab, tabForPlace, type SidebarTab, type SidebarTabLayout } from "@/modules/chat/sidebar-tabs";
import { setSidebarTabLayoutLocal, setSidebarTabsLocal, sidebarTabLayoutPref, sidebarTabsPref, useSidebarTabLayout, useSidebarTabsPref } from "@/modules/chat/sidebar-tabs-pref-client";
import { useState, useEffectEvent, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { Places } from "../navigation/use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { TreeUi } from "./use-tree-ui";
import { isTyping } from "../shortcuts/key-targets";
const FORK_TABS: readonly SidebarTab[] = ["pages", "calendar"];
export function useSidebarTabs({ core, env, frames, places, prefs, treeUi }: { core: PageDataState; env: ShellEnvironment; frames: ShellFrames; places: Places; prefs: ShellPreferences; treeUi: TreeUi }) {
  "use no memo";
  const { boot, mutate, notifyError, screen } = core;
  const { hydrated } = env;
  const { mobile } = frames;
  const { chatPlace } = places;
  const { featureShown, placeShown } = prefs;
  const { treeRoot: treeRootRef } = treeUi;
  // The chat (#951): on for the workspace (an opt-in feature) and only for
  // full members, never guests.
  const chatShown = featureShown("chat") && !boot.workspace.guest;
  // Scheduled meetings (#953): on for the workspace (opt-in), full members only.
  const meetingsShown = featureShown("scheduling") && !boot.workspace.guest;
  // Tabs in the sidebar (#1082, modules/chat/sidebar-tabs.ts): Pages, Chat while
  // chat is on, Calendar while calendar or scheduled meetings are on – none
  // without both, or when switched off (Settings → Appearance). The tab is
  // remembered on this device; the Pages tab stays mounted (hidden) so its
  // tree keeps its state, the others mount when first shown.
  const sidebarTabsOn = useSidebarTabsPref();
  const sidebarTabLayout = useSidebarTabLayout();
  const calendarShown = (featureShown("calendar") || meetingsShown) && !boot.workspace.guest;
  // The Aufgaben tab while My tasks is a place of this workspace (#564).
  const tasksTabShown = placeShown("tasks");
  const tabsAvailable = { chat: chatShown, calendar: calendarShown, tasks: tasksTabShown };
  // This fork shows two tabs only: Home (the pages) and Calendar, in the
  // person's order. Chat then lists in the Home tab; Tasks and Favourites
  // stay in the navigation and above the tree.
  const sidebarTabs: SidebarTab[] = sidebarTabsOn && calendarShown ? sidebarTabLayout.order.filter((tab) => FORK_TABS.includes(tab)) : [];
  // Tabs or the stacked sidebar (the tab row's menu, a section heading's
  // menu, Settings), and which tabs in which order (the tab row's menu,
  // dragging, Alt + ← / →): saved for the person, undone when that fails.
  const chooseStacked = (stacked: boolean) => {
    const before = sidebarTabsPref();
    setSidebarTabsLocal(!stacked);
    mutate({ action: "profile.sidebarTabs", sidebarTabs: !stacked }).catch((e) => {
      setSidebarTabsLocal(before);
      notifyError(e);
    });
  };
  const saveSidebarTabLayout = (next: SidebarTabLayout) => {
    const before = sidebarTabLayoutPref();
    setSidebarTabLayoutLocal(next);
    mutate({ action: "profile.sidebarTabLayout", sidebarTabLayout: next }).catch((e) => {
      setSidebarTabLayoutLocal(before);
      notifyError(e);
    });
  };
  // "Als Tabs anzeigen" on a section heading of the stacked sidebar.
  const [stackedMenu, setStackedMenu] = useState<{ x: number; y: number } | null>(null);
  // The phone's compact drawer: the Chat tab's filter field opened by the
  // magnifier beside the tabs (folded again when left empty).
  const [drawerFilter, setDrawerFilter] = useState(false);
  // …and the page whose handle and "+" show there after a long press
  // (until the drawer closes or another page is held).
  const [touchHandles, setTouchHandles] = useState<string | null>(null);
  if (!mobile && touchHandles) setTouchHandles(null);
  const tabsPossible = calendarShown;
  const tabsActive = sidebarTabs.length > 0;
  // The tab chosen here (null: the one this device remembers, read once
  // the page is hydrated so the server's first paint matches).
  const [pickedTab, setPickedTab] = useState<SidebarTab | null>(null);
  const chosenTab = pickedTab ?? (hydrated ? storedSidebarTab() : "pages");
  const sidebarTab = currentSidebarTab(chosenTab, sidebarTabs);
  const [tabsVisited, setTabsVisited] = useState<ReadonlySet<SidebarTab>>(() => new Set(["pages"]));
  if (tabsActive && !tabsVisited.has(sidebarTab)) setTabsVisited(new Set([...tabsVisited, sidebarTab]));
  // Each tab keeps where its list was scrolled to.
  const tabScroll = useRef<Partial<Record<SidebarTab, number>>>({});
  const chooseSidebarTab = (tab: SidebarTab) => {
    const scroller = treeRootRef.current;
    if (scroller) tabScroll.current[sidebarTab] = scroller.scrollTop;
    setPickedTab(tab);
    storeSidebarTab(tab);
  };
  // Only when the tab changes: on mount (hydration) the list stays where it
  // is – someone may have scrolled the server-rendered sidebar already, and
  // a click on it before hydration is replayed after it (a "…" menu then
  // opened beside a trigger scrolled out of view).
  const scrolledTab = useRef<SidebarTab | null>(null);
  useLayoutSync(() => {
    const previous = scrolledTab.current;
    scrolledTab.current = sidebarTab;
    if (previous === null || previous === sidebarTab) return;
    const root = treeRootRef.current;
    if (root && tabsActive) root.scrollTop = tabScroll.current[sidebarTab] ?? 0;
  }, [sidebarTab, tabsActive, treeRootRef]);
  // Opening a conversation from anywhere (a notification, a link, the
  // quick search) shows the Chat tab – only when a place opens, not when
  // the tab is changed by hand.
  const placeTab = tabForPlace(screen);
  const placeOpened = `${placeTab ?? ""}|${screen === "chat" ? (chatPlace?.channelId ?? "") : ""}`;
  const [seenPlace, setSeenPlace] = useState(placeOpened);
  if (seenPlace !== placeOpened) {
    setSeenPlace(placeOpened);
    if (placeTab && sidebarTabs.includes(placeTab) && placeTab !== sidebarTab) {
      setPickedTab(placeTab);
      // Remembered like a tab picked by hand (an idempotent write).
      storeSidebarTab(placeTab);
    }
  }
  // Alt + 1 / 2 / 3 from the workspace's keys (above): the sidebar's tabs
  // (#1082); true when it chose one.
  const sidebarTabKey = useEffectEvent((e: KeyboardEvent) => {
    const tab = sidebarTabShortcut(e, sidebarTabs, isMacPlatform(), isTyping(e.target));
    if (!tab) return false;
    const scroller = treeRootRef.current;
    if (scroller) tabScroll.current[sidebarTab] = scroller.scrollTop;
    setPickedTab(tab);
    storeSidebarTab(tab);
    return true;
  });
  return { chatShown, meetingsShown, sidebarTabLayout, calendarShown, tasksTabShown, tabsAvailable, sidebarTabs, chooseStacked, saveSidebarTabLayout, stackedMenu, setStackedMenu, drawerFilter, setDrawerFilter, touchHandles, setTouchHandles, tabsPossible, tabsActive, sidebarTab, tabsVisited, chooseSidebarTab, sidebarTabKey };
}
export type SidebarTabsState = ReturnType<typeof useSidebarTabs>;
