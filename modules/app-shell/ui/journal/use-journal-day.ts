import { useCallback, useMemo, useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { indexById } from "@/modules/document-model/page-path";
import { api } from "@/modules/ui/ui/ui";
import { localDay, localZone } from "@/modules/journal/ui/journal-view";
import { runWorkspaceAction } from "../background-tasks";
import { type PageData } from "../page-data";
import { useOfflineJournal } from "../use-offline-journal";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { Places } from "../navigation/use-places";
export function useJournalDay({ core, env, places }: { core: PageDataState; env: ShellEnvironment; places: Places }) {
  "use no memo";
  const { boot, bootRef, currentId, data, dataRef, html, notify, pageId, refresh, refreshInBackground, screen, screenRef, setHtml } = core;
  const { locale, t } = env;
  const { openPageRef } = places;
  // Journals get a page for the new day while one of their pages is open:
  // when it opens, comes back to the foreground and at local midnight (the
  // journal page rolls its own journal as well). Other pages do not ask.
  const openedPage = screen === "page" && pageId ? indexById(boot.pages).get(pageId) : undefined;
  // Once per change of the page list, not per render (#610): the palette's
  // "Ohne Journaltage" asks too.
  const workspaceHasJournal = useMemo(() => boot.pages.some((page) => page.kind === "journal" && !page.deleted_at), [boot.pages]);
  const hasJournal = !!openedPage && (openedPage.kind === "journal" || !!openedPage.journal_date) && workspaceHasJournal;
  const rollJournal = useCallback(
    async (pageId: string | null, date: string, recreate = false) => {
      const result = await api<{ changed?: boolean }>("/api/command", {
        action: "journal.roll",
        workspaceId: boot.workspace.id,
        ...(!!pageId && { pageId }),
        date,
        zone: localZone(),
        ...(recreate && { recreate: true }),
      });
      if (result?.changed) await refresh();
      return result;
    },
    [boot.workspace.id, refresh],
  );
  // The first change in a draft day creates it (journal.roll with write).
  // The same id and generation: the editor goes on as if nothing happened;
  // otherwise the day was created differently meanwhile (another device,
  // other carried tasks) and opens as it is stored.
  const draftCreations = useRef(new Map<string, Promise<boolean>>());
  const ensureDraftDay = useCallback((draftData: PageData) => {
    const key = draftData.page.id;
    const known = draftCreations.current.get(key);
    if (known) return known;
    const promise = (async () => {
      const result = await api<{ dayId: string; generation?: string }>("/api/command", {
        action: "journal.roll",
        workspaceId: boot.workspace.id,
        pageId: draftData.draft!.journalId,
        date: draftData.draft!.date,
        zone: localZone(),
        write: true,
      });
      const same = result.dayId === draftData.page.id && result.generation === draftData.generation;
      if (!same) {
        notify(t("Die Seite für heute wurde inzwischen angelegt und wird geöffnet.", "Today's page was created meanwhile and opens now."));
        runWorkspaceAction(openPageRef.current(result.dayId));
      } else refreshInBackground();
      return same;
    })();
    draftCreations.current.set(key, promise);
    promise.catch(() => draftCreations.current.delete(key));
    return promise;
  }, [boot.workspace.id, refreshInBackground, notify, t, openPageRef]);
  const localeRef = useRef(locale);
  const { readOfflineJournal, writeOfflineJournal, offlineDayData, setOfflineDayHtml, flushOfflineDay } = useOfflineJournal({ boot, localeRef, bootRef, data, currentId, setHtml, dataRef, html, refreshInBackground, screenRef, notify, t, openPageRef });
  const flushOfflineDayRef = useRef(flushOfflineDay);
  useSubscription(() => {
    if (!hasJournal) return () => {};
    let rolled = "";
    const check = () => {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      const today = localDay();
      if (today === rolled) return;
      rolled = today;
      rollJournal(null, today).catch(() => {
        rolled = "";
      });
    };
    check();
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [hasJournal, rollJournal]);
  return { workspaceHasJournal, rollJournal, ensureDraftDay, localeRef, readOfflineJournal, writeOfflineJournal, offlineDayData, setOfflineDayHtml, flushOfflineDay, flushOfflineDayRef };
}
export type JournalDay = ReturnType<typeof useJournalDay>;
