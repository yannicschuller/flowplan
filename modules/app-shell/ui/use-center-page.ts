import { htmlElementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useRef, useState } from "react";
import { pageOpen as pageOpenPref } from "@/modules/database-model/page-open-pref-client";
import { centerPageOf, pageClickOpen, withCenterPage, type PageOpenPref } from "@/modules/database-model/page-open-pref";
import { locationKey } from "@/modules/settings-kit/app-back";
import type { PageLocation } from "@/modules/ui/page-location";

// A page in the middle (#859, modules/app-shell/ui/center-page.tsx): over the page
// one is on, kept in the address as ?center=<id> (like ?split=, no step
// of the history; a reload shows it again). It closes when the page
// underneath changes – a link followed, "Ganz öffnen", Back.
export function useCenterPage({
  besideRoom,
  openPage,
  openSplit,
}: {
  // The split view is on screen, so a page can open beside the open one.
  besideRoom: boolean;
  openPage: (id: string, target?: PageLocation) => Promise<void>;
  openSplit: (id: string, from?: number) => void;
}) {
  const [centerId, setCenterId] = useState<string | null>(null);
  const centerRestored = useRef(false);
  useSubscription(() => {
    if (!centerRestored.current) {
      centerRestored.current = true;
      const kept = centerPageOf(location.search);
      if (kept) {
        setCenterId(kept);
        return () => {};
      }
    }
    const want = withCenterPage(location.href, centerId);
    if (want !== location.pathname + location.search + location.hash) window.history.replaceState(window.history.state, "", want);
    if (!centerId) return () => {};
    const under = locationKey(location.hash);
    const changed = () => {
      const key = locationKey(location.hash);
      if (key && key !== under) setCenterId(null);
    };
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, [centerId]);
  // Where the focus goes back to when the window closes: the element it
  // was opened from, or – re-rendered meanwhile – the same page's entry.
  const centerFrom = useRef<{ id: string; element: HTMLElement | null } | null>(null);
  const centerFocusBack = (event: Event) => {
    const from = centerFrom.current;
    centerFrom.current = null;
    if (!from) return;
    const target = () => (from.element?.isConnected ? from.element : document.querySelector<HTMLElement>(`[data-open-page="${CSS.escape(from.id)}"]`));
    if (!target()) return;
    event.preventDefault();
    target()?.focus({ preventScroll: true });
    // The overview may render its entries anew right after (the address changed).
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (!now || now === document.body) target()?.focus({ preventScroll: true });
    });
  };
  // The three ways to open a page (#859, modules/database-model/page-open-pref.ts): "beside"
  // is the split view, where there is room for it (else the page itself).
  const openPageAs = (id: string, mode: PageOpenPref) => {
    if (mode === "center") {
      if (!centerId) {
        const active = htmlElementOf(document.activeElement);
        centerFrom.current = { id, element: active && active !== document.body ? active : null };
      }
      return setCenterId(id);
    }
    centerFrom.current = null;
    setCenterId(null);
    if (mode === "side" && besideRoom) return openSplit(id);
    openPage(id).catch((error) => {
      throw error;
    });
  };
  // A click in an overview or the search: as the person chose (Settings →
  // Appearance, "Seiten öffnen"); the sidebar's tree always opens the page.
  const openPageByClick = (id: string, click?: Parameters<typeof pageClickOpen>[1]) =>
    openPageAs(id, pageClickOpen(pageOpenPref(), click, { beside: besideRoom }) ?? "full");
  return { centerId, setCenterId, centerFocusBack, openPageAs, openPageByClick };
}
