import { isMacPlatform } from "@/modules/ui/keymap";
import { sidebarTabShortcut } from "@/modules/chat/sidebar-tabs";
import { setSidebarTabsLocal, sidebarTabsPref, useSidebarTabsPref } from "@/modules/chat/sidebar-tabs-pref-client";
import { moveTabOp, resolveSidebarTabId, visibleSidebarTabs, type SidebarLayoutTab, type SidebarTabStep } from "@/modules/shared/sidebar-layout";
import { useState, useEffectEvent, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { Places } from "../navigation/use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { TreeUi } from "./use-tree-ui";
import { isTyping } from "../shortcuts/key-targets";
import { editSidebarLayout, storeSidebarTabId, storedSidebarTabId, useSidebarLayout } from "./sidebar-layout-client";
import { useSidebarTabName, type SidebarTabItem } from "../sidebar-tabs";
// The sidebar's tabs: the person's layout (modules/shared/sidebar-layout.ts),
// shown as a row of tabs while there are two or more to show and the tabs
// are on (Settings → Appearance), else stacked in one list. Which tab is
// chosen is remembered on this device by its id.
export function useSidebarTabs({ core, env, frames, places, prefs, treeUi }: { core: PageDataState; env: ShellEnvironment; frames: ShellFrames; places: Places; prefs: ShellPreferences; treeUi: TreeUi }) {
  "use no memo";
  const { boot, mutate, notifyError, screen } = core;
  const { hydrated } = env;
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
  const layout = useSidebarLayout();
  const tabName = useSidebarTabName();
  // The tabs this sidebar shows, whether as a row or stacked: worked out
  // from the layout alone (Meetings while calendar or meetings are on).
  const visibleTabs: SidebarLayoutTab[] = visibleSidebarTabs(layout, { calendar: calendarShown });
  const visibleIds = visibleTabs.map((tab) => tab.id);
  const tabItems: SidebarTabItem[] = visibleTabs.map((tab) => ({ id: tab.id, kind: tab.kind, name: tabName(tab) }));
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
  const moveTab = (tab: string, step: SidebarTabStep) => {
    editSidebarLayout(moveTabOp(tab, { calendar: calendarShown }, step), {
      save: (next, base) => mutate({ action: "profile.sidebarLayout", sidebarLayout: next, base }),
      reload: () => mutate({ action: "profile.sidebarLayoutState" }),
    }).catch(notifyError);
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
  // The tab chosen here (null: the one this device remembers, read once
  // the page is hydrated so the server's first paint matches).
  const [pickedTab, setPickedTab] = useState<string | null>(null);
  const chosenTab = pickedTab ?? (hydrated ? storedSidebarTabId() : null);
  const sidebarTab = resolveSidebarTabId(chosenTab, visibleIds);
  const [tabsVisited, setTabsVisited] = useState<ReadonlySet<string>>(() => new Set([visibleIds[0]]));
  if (!tabsVisited.has(sidebarTab)) setTabsVisited(new Set([...tabsVisited, sidebarTab]));
  // Each tab keeps where its list was scrolled to.
  const tabScroll = useRef<Partial<Record<string, number>>>({});
  const chooseSidebarTab = (tab: string) => {
    const scroller = treeRootRef.current;
    if (scroller) tabScroll.current[sidebarTab] = scroller.scrollTop;
    setPickedTab(tab);
    storeSidebarTabId(tab);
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
  // Opening a conversation from anywhere (a notification, a link, the
  // quick search) shows the tab that lists the chat – only when a place
  // opens, not when the tab is changed by hand.
  const chatTab = visibleTabs.find((tab) => tab.kind === "chat" || tab.sections.some((section) => section.kind === "chat"))?.id ?? null;
  const placeTab = screen === "chat" ? chatTab : null;
  const placeOpened = `${placeTab ?? ""}|${screen === "chat" ? (chatPlace?.channelId ?? "") : ""}`;
  const [seenPlace, setSeenPlace] = useState(placeOpened);
  if (seenPlace !== placeOpened) {
    setSeenPlace(placeOpened);
    if (placeTab && sidebarTabs.includes(placeTab) && placeTab !== sidebarTab) {
      setPickedTab(placeTab);
      // Remembered like a tab picked by hand (an idempotent write).
      storeSidebarTabId(placeTab);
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
    storeSidebarTabId(tab);
    return true;
  });
  return { chatShown, meetingsShown, calendarShown, layout, visibleTabs, tabItems, sidebarTabs, chooseStacked, moveTab, stackedMenu, setStackedMenu, drawerFilter, setDrawerFilter, touchHandles, setTouchHandles, tabsPossible, tabsActive, sidebarTab, tabsVisited, chooseSidebarTab, sidebarTabKey };
}
export type SidebarTabsState = ReturnType<typeof useSidebarTabs>;
