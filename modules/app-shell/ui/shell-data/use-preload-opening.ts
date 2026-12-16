import { useCallback } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { preloadFailed, preloadOpeningPage } from "../background-tasks";
import type { PageDataState } from "./use-page-data";
export function usePreloadOpening({ core }: { core: PageDataState }) {
  "use no memo";
  const { boot, pageId, screen } = core;
  // A document known from the page tree, or a record in the address (its
  // own document): the editor (with TipTap) starts loading together with
  // the page's data instead of after it; so does a database's code.
  const openingPage = screen === "page" && pageId ? boot.pages.find((p) => p.id === pageId) : undefined;
  const openingKind = openingPage?.kind;
  const preloadOpening = useCallback(async () => {
    if (pageId) await preloadOpeningPage(openingKind);
  }, [openingKind, pageId]);
  useAbortableTask(preloadOpening, { onError: preloadFailed });
  return { openingPage, openingKind };
}
export type PreloadOpening = ReturnType<typeof usePreloadOpening>;
