import type { Bootstrap, Page } from "@/modules/shared/types";
import { documentKey, publishDocumentLinks } from "@/modules/documents/page-layout-prefs-client";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import type { PageData } from "./page-data";
import type { Screen } from "./screen";
import type { PageLocation } from "@/modules/ui/page-location";
import {
  offlineJournalKey,
  parseOfflineJournal,
  type OfflineJournalEntry,
  offlineEntryById,
  withOfflineEntry,
  offlineEntryHasText,
  withoutOfflineEntry,
  offlineEntryCommand,
} from "@/modules/journal/journal-offline";
import { useCallback, useRef, type RefObject } from "react";
import { dayTitle as journalDayTitle } from "@/modules/journal/journal-title";
import { api, deviceOffline, isTransient, reportError } from "@/modules/ui/ui/ui";
import { keyed } from "@/modules/platform/idempotency-key";
import { localDay, localZone } from "@/modules/journal/ui/journal-view";
import { runWorkspaceAction } from "./background-tasks";
import { useSubscription } from "@/modules/ui/ui/effects";
export function useOfflineJournal({ boot, localeRef, bootRef, data, currentId, setHtml, dataRef, html, refreshInBackground, screenRef, notify, t, openPageRef }: {
  boot: Bootstrap;
  localeRef: RefObject<ReturnType<typeof useLocale>>;
  bootRef: RefObject<Bootstrap>;
  data: PageData | null;
  currentId: RefObject<string | null>;
  setHtml: (s: string) => void;
  dataRef: RefObject<PageData | null>;
  html: RefObject<string>;
  refreshInBackground: () => void;
  screenRef: RefObject<Screen>;
  notify: (s: string, error?: boolean) => void;
  t: ReturnType<typeof useT>;
  openPageRef: RefObject<(id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>>;
}) {
  // Today's journal entry without a connection (#333, modules/journal/journal-offline.ts):
  // a page on this device only, whose text is appended to the day once the
  // connection is back. The list lives in localStorage (per person).
  const offlineJournalStore = offlineJournalKey(boot.user.id);
  const readOfflineJournal = useCallback(() => {
    try {
      return parseOfflineJournal(localStorage.getItem(offlineJournalStore));
    } catch {
      return [];
    }
  }, [offlineJournalStore]);
  const writeOfflineJournal = useCallback(
    (list: OfflineJournalEntry[]) => {
      try {
        if (list.length) localStorage.setItem(offlineJournalStore, JSON.stringify(list));
        else localStorage.removeItem(offlineJournalStore);
      } catch {}
    },
    [offlineJournalStore],
  );
  // The local page as the editor opens it: no stored state, the text kept
  // in IndexedDB (under its own id and generation) and in the list.
  const offlineDayData = useCallback((entry: OfflineJournalEntry): PageData => {
    const b = bootRef.current;
    const journal = b.pages.find((p) => p.id === entry.journalId);
    const page: Page = {
      id: entry.id,
      workspace_id: b.workspace.id,
      space_id: journal?.space_id || "",
      parent_id: entry.journalId,
      title: journalDayTitle(entry.date, localeRef.current, b.journalDayTitle?.[entry.journalId], b.journalDayTitleCustom?.[entry.journalId]),
      icon: "day",
      cover: "",
      kind: "document",
      position: -Number(entry.date.replaceAll("-", "")),
      deleted_at: null,
      created_by: b.user.id,
      updated_at: new Date(entry.at).toISOString(),
      locked: 0,
      public_token: null,
      full_width: journal?.full_width || 0,
      font: journal?.font || "sans",
      journal_date: entry.date,
      synced: 0,
    };
    return {
      page,
      role: "editor",
      comments: [],
      snapshots: [],
      present: [],
      backlinks: [],
      images: [],
      shareLinks: [],
      draft: { journalId: entry.journalId, date: entry.date, local: true },
      state: null,
      html: entry.html,
      generation: "offline",
    };
  }, [bootRef, localeRef]);
  // The editor's text, kept with every change; new text gets a new key.
  const keepOfflineText = useCallback(
    (id: string, text: string) => {
      const list = readOfflineJournal();
      const entry = offlineEntryById(list, id);
      if (!entry || entry.html === text) return;
      writeOfflineJournal(withOfflineEntry(list, { ...entry, html: text, key: crypto.randomUUID(), at: Date.now() }));
    },
    [readOfflineJournal, writeOfflineJournal],
  );
  // The editor binds IndexedDB for the lifetime of its onHtml callback.
  // A fresh callback on every status update would reconnect mid-keystroke.
  const offlineDayId = data?.draft?.local ? data.page.id : null;
  const setOfflineDayHtml = useCallback(
    (value: string) => {
      if (!offlineDayId) return;
      if (currentId.current === offlineDayId) setHtml(value);
      keepOfflineText(offlineDayId, value);
      // What the text links (#1283), as for a page on the server.
      publishDocumentLinks(documentKey(offlineDayId), value);
    },
    [offlineDayId, keepOfflineText, setHtml, currentId],
  );
  // Once online: the day is created (or found) and gets the text; an open
  // local page gives way to it. One attempt per entry at a time; a refusal
  // (not a missing connection) is shown once per visit, the text stays.
  const offlineFlushes = useRef(new Map<string, Promise<string | null>>());
  const offlineRefused = useRef(new Set<string>());
  const flushOfflineDay = useCallback(
    (id: string) => {
      const known = offlineFlushes.current.get(id);
      if (known) return known;
      // Refused in this visit: the text stays, the next visit asks again.
      if (offlineRefused.current.has(id)) return Promise.resolve(null);
      const promise = (async () => {
        const isOpen = () => currentId.current === id && dataRef.current?.page.id === id;
        // An open entry: its editor hands on the text at most once a second.
        if (isOpen()) await new Promise((done) => setTimeout(done, 1200));
        const open = isOpen();
        if (open) keepOfflineText(id, html.current);
        const entry = offlineEntryById(readOfflineJournal(), id);
        if (!entry) return null;
        if (!offlineEntryHasText(entry.html)) {
          // Nothing written: nothing to create (an open one stays for writing).
          if (!open) writeOfflineJournal(withoutOfflineEntry(readOfflineJournal(), id));
          return null;
        }
        let result: { dayId?: string; trashed?: boolean };
        try {
          result = await api<{ dayId?: string; trashed?: boolean }>(
            "/api/command",
            keyed({ workspaceId: bootRef.current.workspace.id, ...offlineEntryCommand(entry, localDay()), zone: localZone() }, entry.key),
          );
        } catch (error) {
          if (!deviceOffline() && !isTransient(error) && !offlineRefused.current.has(id)) {
            offlineRefused.current.add(id);
            reportError(error);
          }
          return null;
        }
        // Text typed while the request ran stays for the next attempt.
        const now = offlineEntryById(readOfflineJournal(), id);
        if (now && now.key === entry.key) writeOfflineJournal(withoutOfflineEntry(readOfflineJournal(), id));
        try {
          indexedDB.deleteDatabase(`flowplan:${bootRef.current.user.id}:${id}:page:offline`);
        } catch {}
        refreshInBackground();
        if (result.dayId && currentId.current === id && screenRef.current === "page") {
          notify(t("Dein offline geschriebener Text steht jetzt in der Seite des Tages.", "What you wrote offline is now on the day's page."));
          runWorkspaceAction(openPageRef.current(result.dayId));
        }
        return result.dayId || null;
      })().finally(() => offlineFlushes.current.delete(id));
      offlineFlushes.current.set(id, promise);
      return promise;
    },
    [readOfflineJournal, writeOfflineJournal, keepOfflineText, refreshInBackground, notify, t, currentId, dataRef, html, bootRef, screenRef, openPageRef],
  );
  // Every entry written offline, as soon as there is a connection again.
  useSubscription(() => {
    const flushAll = () => {
      if (deviceOffline()) return;
      for (const entry of readOfflineJournal()) runWorkspaceAction(flushOfflineDay(entry.id));
    };
    flushAll();
    window.addEventListener("online", flushAll);
    return () => window.removeEventListener("online", flushAll);
  }, [readOfflineJournal, flushOfflineDay]);
  return { readOfflineJournal, writeOfflineJournal, offlineDayData, setOfflineDayHtml, flushOfflineDay };
}
