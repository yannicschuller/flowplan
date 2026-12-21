import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { navDrawerShown, showNavDrawer } from "../nav-drawer";
import { afterDrawerSlide, longestDurationMs } from "@/modules/app-shell/drawer-settle";
import { useCallback, startTransition, useEffectEvent, useRef, useState } from "react";
import { writeAskPinned, writeAskWidth } from "@/modules/ai/ask-panel";
import { readOverlayWidth, writeOverlayWidth } from "@/modules/ui/edge-swipe";
import { SIDEBAR_WIDTH_KEY, deviceLayout, layoutCookie, layoutUpdate, writeSidebarCollapsed, writeStoredLayout, type StoredLayout } from "@/modules/app-shell/layout-cookie";
import { TABLET_UP_MEDIA, isPhoneLayout } from "@/modules/ui/phone-media";

export function useWorkspaceLayout(layout?: StoredLayout | null) {
  const [mobile, renderMobile] = useState(false);
  // Opening, the app's state for the open drawer comes only once the drawer
  // has slid in (modules/app-shell/drawer-settle.ts): rendered and committed
  // during the slide, it made the drawer start late and stutter on phones
  // (the scrim takes the taps meanwhile). Closing, at once: the page must
  // take taps again.
  const navSettle = useRef<(() => void) | null>(null);
  const setMobile = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    const open = next instanceof Function ? next(navDrawerShown()) : next;
    showNavDrawer(open);
    navSettle.current?.();
    navSettle.current = null;
    if (!open) {
      if (next instanceof Function) startTransition(() => renderMobile(false));
      else renderMobile(false);
      return;
    }
    const sidebar = document.querySelector<HTMLElement>(".app-shell > .sidebar");
    let duration = 0;
    try {
      if (sidebar) duration = longestDurationMs(getComputedStyle(sidebar).transitionDuration);
    } catch {}
    navSettle.current = afterDrawerSlide(sidebar, duration, () => {
      navSettle.current = null;
      if (navDrawerShown()) startTransition(() => renderMobile(true));
    });
  }, []);
  // The sidebar hidden on wide screens. It starts as the person left it on
  // this device (#331; the cookie below, so the server's first paint already
  // has it hidden), and the app collapses or reveals it for a moment on its
  // own (the pinned "KI fragen" panel on a narrow window, "Focus in
  // sidebar"). Only the person's own choice – the hide button, the button
  // that brings it back, the shortcut and the command palette, on a wide
  // window (phones have the drawer) – is kept: `collapsedChoice`.
  const [desktopCollapsed, setDesktopCollapsed] = useState(layout?.collapsed ?? false);
  const [collapsedChoice, setCollapsedChoice] = useState(layout?.collapsed ?? false);
  const desktopCollapsedRef = useLiveRef(desktopCollapsed);
  const chooseCollapsed = (collapsed: boolean) => {
    setDesktopCollapsed(collapsed);
    if (matchMedia(TABLET_UP_MEDIA).matches) setCollapsedChoice(collapsed);
  };
  // In the phone layout (a narrow window too, e.g. half a screen at 150 %)
  // the sidebar is the drawer: its buttons, the shortcut and the command
  // palette open and close it and leave the docked sidebar as the person
  // chose it – collapsing there would change nothing visible and hide or
  // show the sidebar once the window gets wider again (#510).
  const toggleCollapsed = () => {
    if (isPhoneLayout()) setMobile((open) => !open);
    else if (desktopCollapsedRef.current !== null) chooseCollapsed(!desktopCollapsedRef.current);
  };
  // The sidebar's width on wide screens, dragged at its right edge (null:
  // the default from the stylesheet), the width of the "KI fragen" panel the
  // same way (dragged at its left edge; the stylesheet keeps it within
  // 320 px and 45 % of the window), and whether that panel is pinned beside
  // the page on narrow windows – where it otherwise lies over the page
  // (modules/ai/ask-panel.ts). Kept per device in localStorage and in a cookie the
  // server renders the first paint with (modules/app-shell/layout-cookie.ts), so the
  // sidebar does not jump from the default width after a reload.
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(layout?.sidebar ?? null);
  const [askWidth, setAskWidth] = useState<number | null>(layout?.ask ?? null);
  const [askPinned, setAskPinned] = useState(layout?.askPinned ?? false);
  // The document list beside the tree (#1010, modules/app-shell/ui/document-list.tsx):
  // on or off and its dragged width, kept with the layout.
  const [docList, setDocList] = useState(layout?.doclist ?? false);
  const [docListWidth, setDocListWidth] = useState<number | null>(layout?.doclistWidth ?? null);
  const layoutRead = useRef(false);
  const deviceUpdate = useEffectEvent(() => layoutUpdate(layout, deviceLayout(document.cookie)));
  useLayoutSync(() => {
    if (!layoutRead.current) {
      layoutRead.current = true;
      // The page was rendered with a layout other than the device's own:
      // the first load without the cookie (e.g. right after the update), or
      // – offline – an older copy of the page (the service worker's, or the
      // iOS app's stored copy), rendered before the sidebar was hidden or
      // resized (#641). The device's values (localStorage, else its cookie)
      // after the first render; the next run writes them back. Online the
      // two agree: nothing changes, no flash.
      const update = deviceUpdate();
      if (update) {
        setSidebarWidth(update.sidebar);
        setAskWidth(update.ask);
        setAskPinned(update.askPinned);
        setCollapsedChoice(update.collapsed);
        setDesktopCollapsed(update.collapsed);
        setDocList(!!update.doclist);
        setDocListWidth(update.doclistWidth ?? null);
        return;
      }
    }
    try {
      if (sidebarWidth === null) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
      else localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {}
    writeAskWidth(askWidth);
    writeAskPinned(askPinned);
    writeSidebarCollapsed(collapsedChoice);
    const current = { sidebar: sidebarWidth, ask: askWidth, askPinned, collapsed: collapsedChoice, doclist: docList, doclistWidth: docListWidth };
    writeStoredLayout(current);
    document.cookie = layoutCookie(current);
  }, [sidebarWidth, askWidth, askPinned, collapsedChoice, docList, docListWidth]);
  // The sidebar's width while it lies over the page (phones, and tablets
  // whose sidebar is collapsed; #285): its own, dragged at its right edge
  // and kept per device apart from the docked width (modules/app-shell/edge-swipe.ts).
  // null: the stylesheet's default. Read after the first render – the
  // overlay is closed at first paint.
  const [overlayWidth, setOverlayWidth] = useState<number | null>(null);
  const overlayRead = useRef(false);
  useLayoutSync(() => {
    if (!overlayRead.current) {
      overlayRead.current = true;
      setOverlayWidth(readOverlayWidth(localStorage));
      return;
    }
    writeOverlayWidth(localStorage, overlayWidth);
  }, [overlayWidth]);
  return {
    mobile, setMobile,
    desktopCollapsed, setDesktopCollapsed,
    chooseCollapsed, toggleCollapsed,
    sidebarWidth, setSidebarWidth,
    askWidth, setAskWidth,
    askPinned, setAskPinned,
    docList, setDocList,
    docListWidth, setDocListWidth,
    overlayWidth, setOverlayWidth,
  };
}
