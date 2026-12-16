import { inDesktopApp, nativeApp } from "@/modules/ui/native-app";
import { useCallback, useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { backgroundFailure, takeOverDiscoveryChoice } from "../background-tasks";
import type { PageDataState } from "../shell-data/use-page-data";
export function useGettingStarted({ core }: { core: PageDataState }) {
  "use no memo";
  const { boot, mutate } = core;
  // This device's "off" for the panels below pages from before 0.14.1
  // becomes the account's choice once (#1015, modules/document-model/discovery-panels-prefs.ts).
  const takeOverDiscovery = useCallback(
    () => takeOverDiscoveryChoice(mutate, boot.discoveryPanels),
    [mutate, boot.discoveryPanels],
  );
  useAbortableTask(takeOverDiscovery, { onError: backgroundFailure("discovery preferences") });
  // "Erste Schritte" (modules/onboarding/getting-started.ts): the browser reports what the
  // server cannot see – the quick search opened, the app in use (installed
  // web app, desktop or phone app). Once each.
  const checklist = boot.gettingStarted;
  const checklistOpen = !!checklist && !checklist.hidden;
  const searchTicked = !!checklist?.items.some((i) => i.id === "search" && i.done);
  const appTicked = !!checklist?.items.some((i) => i.id === "app" && i.done);
  const ticking = useRef(new Set<string>());
  const tick = useCallback(
    (item: "search" | "app") => {
      if (ticking.current.has(item)) return;
      ticking.current.add(item);
      mutate({ action: "gettingStarted.mark", workspaceId: boot.workspace.id, item, done: true }).catch(() => ticking.current.delete(item));
    },
    [mutate, boot.workspace.id],
  );
  // Called by the palette each time it opens.
  const onPaletteOpened = () => {
    if (checklistOpen && !searchTicked) tick("search");
  };
  useLayoutSync(() => {
    if (!checklistOpen || appTicked) return;
    let standalone = false;
    try {
      standalone = window.matchMedia("(display-mode: standalone)").matches || !!nativeApp() || inDesktopApp();
    } catch {}
    if (standalone) tick("app");
  }, [checklistOpen, appTicked, tick]);
  return { onPaletteOpened };
}
export type GettingStarted = ReturnType<typeof useGettingStarted>;
