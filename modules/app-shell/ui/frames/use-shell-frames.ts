import { shortcutHint, type ShortcutAction, activeKeymap, setKeymapOverrides, subscribeKeymap } from "@/modules/ui/keymap";
import { pageOfPlace, useFrameTabs, validPlaceIn } from "../frame-tabs";
import { placeOf, tabOf } from "@/modules/app-shell/frame-tabs";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { useMedia } from "@/modules/ui/ui/use-media";
import { TABLET_UP_MEDIA } from "@/modules/ui/phone-media";
import { ASK_OVERLAY_MEDIA } from "@/modules/ai/ask-panel";
import { useState, useCallback, useRef, useSyncExternalStore } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useWorkspaceLayout } from "../use-workspace-layout";
import type { PageDataState } from "../shell-data/use-page-data";
import type { WorkspaceAppProps } from "../workspace-app-props";
import { usePageDragEnd } from "./use-page-drag-end";
export function useShellFrames({ core, props }: { core: PageDataState; props: WorkspaceAppProps }) {
  "use no memo";
  const { boot, notify } = core;
  const { layout } = props;
  const {
    mobile, setMobile,
    desktopCollapsed, setDesktopCollapsed,
    chooseCollapsed, toggleCollapsed,
    sidebarWidth, setSidebarWidth,
    askWidth, setAskWidth,
    askPinned, setAskPinned,
    docList, setDocList,
    docListWidth, setDocListWidth,
    overlayWidth, setOverlayWidth,
  } = useWorkspaceLayout(layout);
  const askNarrowWindow = useMedia(ASK_OVERLAY_MEDIA);
  // Presentation mode of the open document (modules/documents/ui/presentation.tsx).
  const [presenting, setPresenting] = useState<{ html: string; title: string } | null>(null);
  // Split view (modules/app-shell/ui/split-pane.tsx): the frames beside the main one
  // (modules/app-shell/ui/frame-tabs.tsx, #279; up to four, split side by side or
  // top and bottom as a tree, #910, #993) – the second frame's active page
  // is kept in the address as ?split=<id>. Only shown once the window is
  // known to be wide, after the first render.
  // Wider than 1024 px: split view is possible.
  const [wide, setWide] = useState(false);
  // A page from the tree is being dragged: the drop zones at the right and bottom edges show.
  const [pageDrag, setPageDrag] = useState(false);
  // Tabs and frames (#279): on tablets and computers, not on phones.
  const tabletUp = useMedia(TABLET_UP_MEDIA);
  const newTabSearch = useRef<(frame: number) => void>(() => {});
  // The frame a command picked for a new tab opens its screen in (runCommand).
  const commandTab = useRef<number | null>(null);
  // A screen or settings address for that new tab; false: open it here.
  const toPlace = (place: string) => {
    const frame = commandTab.current;
    if (frame === null) return false;
    commandTab.current = null;
    return tabs.openPlace(place, "tab", frame);
  };
  const tabs = useFrameTabs({
    onNewTab: (frame) => newTabSearch.current(frame),
    notify: (message) => notify(message),
    enabled: tabletUp,
    wide,
    userId: boot.user.id,
    workspaceId: boot.workspace.id,
    valid: validPlaceIn(boot.pages, !!boot.user.isAdmin),
  });
  const split = tabs.side ? pageOfPlace(placeOf(tabOf(tabs.side))) : null;
  // The drag of a tree entry ended (its dragend), even before pageDrag was set.
  const pageDragEnded = useRef(true);
  // The page whose row the browser drags: no drop target for itself.
  const treeDragSource = useRef<string | null>(null);
  // The tree entry's dragend does not arrive when the entry is re-rendered or
  // removed during the drag (moved in the tree, list refreshed): any end of
  // a drag on the page – or the pointer moving again without a button,
  // which only happens once no drag is running – hides the drop zone.
  usePageDragEnd(pageDrag, () => {
    pageDragEnded.current = true;
    treeDragSource.current = null;
    setPageDrag(false);
  });
  // Shortcut hints: only with a keyboard, written for this device's system
  // (⌘ on Apple devices, Ctrl elsewhere) – modules/ui/keyboard-hints.ts.
  const keyHints = useKeyboardHints();
  const mac = keyHints.mac;
  const splitRow = useRef<HTMLDivElement>(null);
  const wideRef = useRef(false);
  const presentingRef = useRef(false);
  useSubscription(() => {
    const media = matchMedia("(min-width: 1025px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // The address follows the split page (the hash stays the main page's).
  useLayoutSync(() => {
    const url = new URL(location.href);
    if ((url.searchParams.get("split") || null) === split) return;
    if (split) url.searchParams.set("split", split);
    else url.searchParams.delete("split");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [split]);
  // The own keyboard shortcuts (modules/ui/keymap.ts) for every global handler.
  const followKeymap = useCallback((notify: () => void) => {
    setKeymapOverrides(boot.shortcuts);
    return subscribeKeymap(notify);
  }, [boot.shortcuts]);
  useSyncExternalStore(followKeymap, activeKeymap, activeKeymap);
  const mainRef = useRef<HTMLElement>(null);
  // Hints in titles follow the own shortcuts ("Lesemodus (⌘ ⌥ E)").
  const hint = (action: ShortcutAction) => {
    const keys = keyHints.visible ? shortcutHint(action, mac) : "";
    return keys ? ` (${keys})` : "";
  };
  return { mobile, setMobile, desktopCollapsed, setDesktopCollapsed, chooseCollapsed, toggleCollapsed, sidebarWidth, setSidebarWidth, askWidth, setAskWidth, askPinned, setAskPinned, docList, setDocList, docListWidth, setDocListWidth, overlayWidth, setOverlayWidth, askNarrowWindow, presenting, setPresenting, wide, pageDrag, setPageDrag, newTabSearch, commandTab, toPlace, tabs, pageDragEnded, treeDragSource, keyHints, mac, splitRow, wideRef, presentingRef, mainRef, hint };
}
export type ShellFrames = ReturnType<typeof useShellFrames>;
