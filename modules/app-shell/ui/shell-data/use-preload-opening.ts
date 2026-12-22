import { useCallback, useRef } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { preloadLinked } from "@/modules/databases/ui/linked-preload";
import { preloadFailed, preloadOpeningPage } from "../background-tasks";
import { EDITOR_IDLE_DELAY_MS, EDITOR_IDLE_MARK, loadDatabaseView, loadEditor } from "../lazy-views";
import { prefetchAllowed } from "../prefetch";
import type { PageDataState } from "./use-page-data";
export function usePreloadOpening({ core }: { core: PageDataState }) {
  "use no memo";
  const { boot, dataState, pageId, screen } = core;
  // A document known from the page tree, or a record in the address (its
  // own document): the editor (with TipTap) starts loading together with
  // the page's data instead of after it; so does a database's code.
  const openingPage = screen === "page" && pageId ? boot.pages.find((p) => p.id === pageId) : undefined;
  const openingKind = openingPage?.kind;
  const preloadOpening = useCallback(async () => {
    if (pageId) await preloadOpeningPage(openingKind);
  }, [openingKind, pageId]);
  useAbortableTask(preloadOpening, { onError: preloadFailed });
  // A document with linked databases: their view's code and first answers
  // load with the document's data (modules/databases/ui/linked-preload.ts),
  // once per page opened.
  const linkedPreloaded = useRef<string | null>(null);
  const openDocumentId = dataState?.page.kind === "document" ? dataState.page.id : null;
  const openDocumentHtml = openDocumentId ? dataState?.html || "" : "";
  useLayoutSync(() => {
    if (!openDocumentId || linkedPreloaded.current === openDocumentId) return;
    linkedPreloaded.current = openDocumentId;
    preloadLinked(openDocumentId, openDocumentHtml, loadDatabaseView);
  }, [openDocumentId, openDocumentHtml]);
  // The editor's code loads while the start page is idle, so the first
  // document opened from it does not wait for it – not with the data saver,
  // on 2G or offline (prefetchAllowed). The mark lets the quality check
  // leave this out of the start page's budget (scripts/quality-check.mjs).
  const editorWarmed = useRef(false);
  useSubscription(() => {
    if (screen !== "home" || editorWarmed.current) return () => {};
    let idle: number | undefined;
    const start = () => {
      if (editorWarmed.current || !prefetchAllowed()) return;
      editorWarmed.current = true;
      performance.mark(EDITOR_IDLE_MARK);
      loadEditor().catch(preloadFailed);
    };
    const timer = window.setTimeout(() => {
      // Safari has no requestIdleCallback.
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(start, { timeout: 10_000 });
      else start();
    }, EDITOR_IDLE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [screen]);
  return { openingPage, openingKind };
}
export type PreloadOpening = ReturnType<typeof usePreloadOpening>;
