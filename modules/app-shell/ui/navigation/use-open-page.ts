import { tr } from "@/modules/i18n/locale-tag";
import { transitionView } from "@/modules/app-shell/view-transition";
import { localPage as localPageOf, type LocalState } from "@/modules/offline/offline-create";
import { pageLocationHash, type PageLocation } from "@/modules/ui/page-location";
// Built on the device for pages made offline (#370): in the shell, since the
// connection is gone when such a page opens.
import { localPageData as buildLocalPage } from "@/modules/offline/ui/offline-local-data";
import { overviewHash } from "@/modules/document-model/library";
import { offlineEntryById } from "@/modules/journal/journal-offline";
import { useCallback, useRef } from "react";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { pendingPrefetch } from "../prefetch";
import { classifyError } from "@/modules/shared/error-kinds";
import type { Bootstrap } from "@/modules/shared/types";
import { api, ApiError, reportError, deviceOffline } from "@/modules/ui/ui/ui";
import { loadCatalog, loadedCatalog } from "@/modules/templates/template-catalog-client";
import { pageRequest, withPageRows } from "@/modules/database-model/ui/page-rows";
import { CATALOG_LOCALE } from "../lazy-views";
import { runWorkspaceAction, preloadFailed, refreshFailed } from "../background-tasks";
import { type PageData } from "../page-data";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { JournalDay } from "../journal/use-journal-day";
import type { NewPageDraft } from "../new-page/use-new-page-draft";
import type { Places } from "./use-places";
export function useOpenPage({ core, dialogs, env, frames, journalDay, newPageDraft, places }: { core: PageDataState; dialogs: ShellDialogs; env: ShellEnvironment; frames: ShellFrames; journalDay: JournalDay; newPageDraft: NewPageDraft; places: Places }) {
  "use no memo";
  const { bootMissed: bootMissedRef, bootRef, busyRef, currentId: currentIdRef, currentWorkspace: currentWorkspaceRef, dataRef, html: htmlRef, localWaiting, navigationPending: navigationPendingRef, navigationVersion: navigationVersionRef, notifyError, refresh, screenRef, setBoot, setBusy, setData, setMissingPage, setPageId, setRevalidating, setScreen } = core;
  const { setAiSummary, setComments } = dialogs;
  const { setStatus } = env;
  const { setMobile } = frames;
  const { flushOfflineDayRef, offlineDayData, readOfflineJournal } = journalDay;
  const { setSpaceId } = newPageDraft;
  const { openPageRef } = places;
  // A page made offline as the views open it (#370): what the server will
  // create – a document (a template's text), a database with its fields,
  // views and the template's records, an empty board, a notebook with its
  // first sheet and the handwriting kept here.
  const openedLocal = useRef(new Set<string>());
  const localPageData = useCallback(async (change: import("@/modules/offline/offline-queue").OfflinePageChange, state: LocalState): Promise<PageData> => {
    const b = bootRef.current;
    // The catalog is loaded on demand (modules/templates/template-catalog-client.ts).
    const template = change.starterTemplate ? (await loadCatalog(CATALOG_LOCALE))[change.starterTemplate] : undefined;
    return buildLocalPage(change, { ...localPageOf(change, b.user.id, state) }, tr, template) as PageData;
  }, [bootRef]);
  const openPage = useCallback(
    async (id: string, target?: PageLocation, keepNav = false) => {
      // A book or chapter of a library opens as its overview (#329); its
      // own text in the editor with "&edit=1" or a link into it.
      const overview = !target || Object.keys(target).length === 1 ? overviewHash(bootRef.current.pages, bootRef.current.spaces, id) : null;
      if (overview) {
        // Come by its address: that entry gives way, Back skips it.
        if (location.hash === pageLocationHash({ pageId: id })) location.replace(`#${overview}`);
        else location.hash = overview;
        return;
      }
      const version = ++navigationVersionRef.current;
      navigationPendingRef.current = true;
      screenRef.current = "page";
      currentIdRef.current = id;
      // Today's journal entry written offline (#333): it exists only on this
      // device; online it gives way to the day it creates.
      const localEntry = offlineEntryById(readOfflineJournal(), id);
      if (localEntry) {
        const local = offlineDayData(localEntry);
        if (!keepNav) setMobile(false);
        setScreen("page");
        setPageId(id);
        setComments(false);
        setAiSummary(null);
        setData(local);
        htmlRef.current = local.html || "";
        setStatus("Gespeichert");
        setBusy(false);
        setRevalidating(false);
        navigationPendingRef.current = false;
        const hash = pageLocationHash({ pageId: id });
        if (location.hash !== hash) location.hash = hash;
        if (!deviceOffline()) runWorkspaceAction(flushOfflineDayRef.current(id));
        return;
      }
      // A page made offline (#370): built here until the queue created it.
      const localNew = localWaiting(id);
      if (localNew) {
        if (!keepNav) setMobile(false);
        setScreen("page");
        setPageId(id);
        setComments(false);
        setAiSummary(null);
        const hash = pageLocationHash(target || { pageId: id });
        if (location.hash !== hash) location.hash = hash;
        // Reopening a queued template after a reload may need a cached chunk.
        if (localNew.change.starterTemplate && !loadedCatalog(CATALOG_LOCALE)) {
          setData(null);
          setBusy(true);
        }
        try {
          const local = await localPageData(localNew.change, localNew.state);
          if (version !== navigationVersionRef.current || screenRef.current !== "page") return;
          // The queue may have synced while the chunk was loading.
          if (!localWaiting(id)) return openPageRef.current(id, target, keepNav);
          openedLocal.current.add(id);
          setData(local);
          htmlRef.current = local.html || "";
          setStatus("Gespeichert");
        } catch (error) {
          if (version !== navigationVersionRef.current || screenRef.current !== "page") return;
          setData(null);
          notifyError(error, () => runWorkspaceAction(openPageRef.current(id, target)));
        } finally {
          if (version === navigationVersionRef.current) {
            navigationPendingRef.current = false;
            setBusy(false);
            setRevalidating(false);
          }
        }
        return;
      }
      // Stale-while-revalidate (modules/shared/swr-cache.ts): a page opened recently
      // shows its kept copy at once while the fresh one loads; the editor's
      // sync and the reload below bring it up to date.
      // Whether the kept copy is showing: then the request below only
      // brings it up to date.
      let keptShown = false;
      const showKept = (kept: PageData | undefined) => {
        if (!kept || kept.page.workspace_id !== currentWorkspaceRef.current) return false;
        if (version !== navigationVersionRef.current || currentIdRef.current !== id) return false;
        keptShown = true;
        setData(kept);
        htmlRef.current = kept.html || "";
        setStatus("Gespeichert");
        setBusy(false);
        setRevalidating(true);
        return true;
      };
      // The new page comes in with a short cross-fade of the main pane
      // (modules/app-shell/view-transition.ts); its title appears in its place (#260).
      const view = transitionView(
        () => {
          if (!keepNav) setMobile(false);
          setScreen("page");
          setPageId(id);
          setComments(false);
          setAiSummary(null);
          if (showKept(appCache().get<PageData>(pageKey(id))?.value)) return;
          setData(null);
          setBusy(true);
          // Loaded ahead a moment ago (hover, touch): shown as soon as it is there.
          pendingPrefetch(pageKey(id))?.then(() => {
            if (busyRef.current) showKept(appCache().get<PageData>(pageKey(id))?.value);
          }).catch(preloadFailed);
        },
        { kind: "page" },
      );
      const hash = pageLocationHash(target || { pageId: id });
      if (location.hash !== hash) location.hash = hash;
      // Asked again: what the last answer said no longer counts.
      setMissingPage((missing) => (missing?.id === id ? null : missing));
      try {
        // A kept copy shown meanwhile gets only what changed since it.
        const kept = keptShown ? dataRef.current : null;
        const p = withPageRows(
          await api<PageData>(pageRequest(id, kept), undefined, {
            "X-Flowplan-Visit": "1",
          }),
          kept,
        );
        view.flush();
        if (
          version !== navigationVersionRef.current ||
          screenRef.current !== "page"
        )
          return;
        if (p.page.workspace_id !== currentWorkspaceRef.current) {
          const next = await api<Bootstrap>(
            `/api/bootstrap?workspace=${p.page.workspace_id}`,
          );
          if (
            version !== navigationVersionRef.current ||
            screenRef.current !== "page"
          )
            return;
          currentWorkspaceRef.current = next.workspace.id;
          setBoot(next);
          setSpaceId(next.spaces[0]?.id || "");
        }
        // A draft day that exists by now answers with the day itself.
        if (currentIdRef.current === id && p.page.id !== id) {
          runWorkspaceAction(openPageRef.current(p.page.id, target));
          return;
        }
        if (currentIdRef.current === id) {
          setData(p);
          htmlRef.current = p.html || "";
          setStatus("Gespeichert");
        }
      } catch (e) {
        view.flush();
        // Gone or no longer allowed: the kept copy goes too.
        if (e instanceof ApiError && [403, 404, 423].includes(e.status)) {
          appCache().delete(pageKey(id));
          if (version === navigationVersionRef.current && currentIdRef.current === id) setData(null);
        }
        // Not there or not shared: the page area says so (PageMissing) – no
        // toast on top, and no retry that could not help.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404) && !e.transient) {
          if (version === navigationVersionRef.current && currentIdRef.current === id) setMissingPage({ id, status: e.status });
          return;
        }
        // The kept copy stays open offline (#332): that the fresh one could
        // not be fetched without a network is what the offline icon says –
        // no "Keine Verbindung" toast over the page one goes on editing.
        // Without a kept copy, or online, the failure is shown – with Retry
        // only where trying again can help (no network, a server error).
        const kind = classifyError(e).kind;
        if (version === navigationVersionRef.current)
          reportError(e, {
            retry: kind === "offline" || kind === "server" ? () => runWorkspaceAction(openPageRef.current(id, target)) : undefined,
            background: keptShown && currentIdRef.current === id,
          });
        // Opened without a connection and without a kept copy (a journal is
        // never kept, modules/shared/swr-cache.ts): the page area stays empty until the
        // connection is back, then the page loads by itself (#456) – unless
        // another place was opened meanwhile.
        if (kind === "offline" && !keptShown && deviceOffline() && version === navigationVersionRef.current) {
          const again = () => {
            if (version === navigationVersionRef.current && currentIdRef.current === id && screenRef.current === "page" && !dataRef.current)
              runWorkspaceAction(openPageRef.current(id, target));
          };
          window.addEventListener("online", again, { once: true });
        }
      } finally {
        if (version === navigationVersionRef.current) {
          navigationPendingRef.current = false;
          setBusy(false);
          setRevalidating(false);
          if (bootMissedRef.current) {
            bootMissedRef.current = false;
            refresh({ page: false }).catch(refreshFailed);
          }
        }
      }
    },
    [notifyError, readOfflineJournal, offlineDayData, localWaiting, localPageData, refresh, setMobile, setStatus, htmlRef, setPageId, navigationPendingRef, navigationVersionRef, setRevalidating, currentWorkspaceRef, setMissingPage, bootRef, bootMissedRef, currentIdRef, setScreen, busyRef, setBoot, setBusy, setData, dataRef, screenRef, setComments, setAiSummary, setSpaceId, openPageRef, flushOfflineDayRef],
  );
  return { openedLocal, openPage };
}
export type PageOpening = ReturnType<typeof useOpenPage>;
