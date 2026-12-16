import { useHydrated } from "@tanstack/react-router";
import { useLocale, useT, writeLocaleCookie } from "@/modules/i18n/ui/i18n";
import { useSaveStatusStore } from "@/modules/documents/ui/save-status-badge";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA, TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { SHEET_MEDIA } from "@/modules/ui/ui/ui";
import type { WorkspaceAppProps } from "./workspace-app-props";
export function useShellEnvironment({ props }: { props: WorkspaceAppProps }) {
  "use no memo";
  const { initial } = props;
  const hydrated = useHydrated();
  const t = useT();
  // The open page's save state: a store of its own, shown by
  // SaveStatusBadge only (modules/documents/ui/save-status-badge.tsx).
  const saveStatus = useSaveStatusStore("Gespeichert");
  const setStatus = saveStatus.set;
  // Phones (≤ 767 px, app/globals.css): the page's top bar keeps the title;
  // follow, favourite, share and reading mode move into its ⋯ menu.
  const phone = useMedia(PHONE_MEDIA);
  // On touch phones, the getting-started checklist scrolls with the tree.
  const touchPhone = useMedia(TOUCH_PHONE_MEDIA);
  // Touch screens, tablets included: pages move by their handle alone, the
  // rows are not draggable (WebKit's own drag would compete, #637).
  const coarsePointer = useMedia("(pointer: coarse)");
  // Up to 600 px the page's ⋯ menu is a bottom sheet (modules/documents/ui/page-menu.tsx).
  const sheetMenus = useMedia(SHEET_MEDIA);
  const locale = useLocale();
  // A language fixed in the profile: the server already renders it; the
  // cookie follows for the pages before signing in. No reload – a cookie the
  // browser keeps elsewhere must not lead to a loop.
  useLayoutSync(() => {
    if (initial.language && globalThis.document) writeLocaleCookie(initial.language);
  }, [initial.language]);
  const [clock, setClock] = useState<number | null>(null);
  useSubscription(() => {
    // The server and initial browser render must not depend on different clocks.
    const update = () => setClock(Date.now());
    update();
    const timer = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return { hydrated, t, saveStatus, setStatus, phone, touchPhone, coarsePointer, sheetMenus, locale, clock, setClock };
}
export type ShellEnvironment = ReturnType<typeof useShellEnvironment>;
