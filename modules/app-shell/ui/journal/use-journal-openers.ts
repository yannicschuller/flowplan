import { z } from "zod";
import { pageLocationHash } from "@/modules/ui/page-location";
import { offlineStore } from "@/modules/ui/offline-store";
import { pageUrl } from "@/modules/offline/offline-plan";
import { offlineEntryFor, withOfflineEntry } from "@/modules/journal/journal-offline";
import type { Page } from "@/modules/shared/types";
import { isTransient, deviceOffline } from "@/modules/ui/ui/ui";
import { localDay, localZone } from "@/modules/journal/ui/journal-view";
import { runWorkspaceAction } from "../background-tasks";
import { LAST_JOURNAL } from "./last-journal";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { JournalDay } from "./use-journal-day";
import type { PageOpening } from "../navigation/use-open-page";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useJournalOpeners({ core, env, frames, journalDay, pageOpening, view }: { core: PageDataState; env: ShellEnvironment; frames: ShellFrames; journalDay: JournalDay; pageOpening: PageOpening; view: WorkspaceView }) {
  "use no memo";
  const { act, boot, data, notify } = core;
  const { t } = env;
  const { setMobile, tabs } = frames;
  const { readOfflineJournal, rollJournal, writeOfflineJournal } = journalDay;
  const { openPage } = pageOpening;
  const { activePages, canCreate, favorites, todayFavorites } = view;
  // Journals by the last one used (opened or one of its days), for "Journal:
  // Heute" in the command palette and its shortcut.
  const journalsByUse = () => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_JOURNAL);
    } catch {}
    const journals = activePages.filter((p) => p.kind === "journal");
    return [...journals.filter((p) => p.id === last), ...journals.filter((p) => p.id !== last)];
  };
  // Today's day of a journal, through the journal's own way of making the
  // day (journal.roll, as the journal page does): opens the day when there is
  // one, else the journal itself (no page yet, read-only, today in the trash).
  // Offline (#333) the day's stored page when the offline copy has it, else
  // the entry written on this device (modules/journal/journal-offline.ts).
  async function openJournalToday(journalId: string) {
    const today = localDay();
    const day = activePages.find((p) => p.parent_id === journalId && p.journal_date === today);
    const journal = activePages.find((p) => p.id === journalId);
    const writable = !!journal && canCreate && !journal.locked;
    if (day && (!writable || !deviceOffline() || (await keptOffline(day.id)))) return openPage(day.id);
    if (writable && deviceOffline()) return openOfflineDay(journalId, today);
    if (writable) {
      try {
        const result = z.object({ dayId: z.string().optional(), trashed: z.boolean().optional() }).safeParse(await rollJournal(journalId, today)).data;
        if (result?.dayId && !result.trashed) return openPage(result.dayId);
      } catch (error) {
        // The connection went while asking.
        if (deviceOffline() || isTransient(error)) return openOfflineDay(journalId, today);
      }
    }
    return openPage(journalId);
  }
  // A journal's "Heute" favourite (#537): its name in the favourites, whether
  // today's day of the journal is the open page, and switching it.
  function todayFavoriteLabel(journal: Page) {
    const name = journal.title || t("Ohne Titel", "Untitled");
    return t(`${name} – Heute`, `${name} – Today`);
  }
  function todayOpen(journalId: string) {
    const today = localDay();
    return (data?.journalDay?.journalId === journalId && data.journalDay.date === today) || (data?.draft?.journalId === journalId && data.draft.date === today);
  }
  function toggleTodayFavorite(journalId: string) {
    return act({ action: "favorite.today", pageId: journalId, value: !boot.todayFavorites?.includes(journalId) });
  }
  // The entries of "Favoriten" as the sidebar shows them: page favourites
  // and journals' "Heute" links (#537) in the order of the page tree – a
  // journal's "Heute" right after the journal itself –, then the favourite
  // records (#231). The favourite chord with 1 … 9 opens the 1st … 9th as a
  // click does (modules/app-shell/workspace-shortcuts.ts), also while the list is folded.
  const favoriteSet = new Set(favorites),
    todaySet = new Set(todayFavorites);
  const favoritePageItems = activePages
    .filter((p) => favoriteSet.has(p) || todaySet.has(p))
    .flatMap((p) => [...(favoriteSet.has(p) ? [{ p, today: false }] : []), ...(todaySet.has(p) ? [{ p, today: true }] : [])]);
  const favoriteOpeners = [
    ...favoritePageItems.map(({ p, today }) =>
      today
        ? () => {
            setMobile(false);
            runWorkspaceAction(openJournalToday(p.id));
          }
        : () => {
            if (tabs.on && tabs.openPlace(`page=${p.id}`, "here")) return;
            runWorkspaceAction(openPage(p.id));
          },
    ),
    ...(boot.favoriteRows ?? []).map((f) => () => {
      setMobile(false);
      location.hash = pageLocationHash({ pageId: f.pageId, rowId: f.rowId, full: true });
    }),
  ];
  // Whether the offline copy holds a page (the service worker's or the app's).
  async function keptOffline(id: string) {
    try {
      const store = offlineStore();
      return !!store && !!(await store.match(pageUrl(id)));
    } catch {
      return false;
    }
  }
  // The day's entry on this device: the one begun before, else a new one.
  function openOfflineDay(journalId: string, date: string) {
    const list = readOfflineJournal();
    let entry = offlineEntryFor(list, journalId, date);
    if (!entry) {
      entry = { id: crypto.randomUUID(), journalId, date, html: "", key: crypto.randomUUID(), at: Date.now() };
      writeOfflineJournal(withOfflineEntry(list, entry));
    }
    return openPage(entry.id);
  }
  // A past day chosen in the day picker (#288): its page, created without
  // carried tasks when the journal has none for that date yet.
  async function openJournalDate(journalId: string, date: string) {
    if (deviceOffline()) return openOfflineDay(journalId, date);
    const result = z.object({ dayId: z.string().optional() }).safeParse(await act({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journalId, date: localDay(), zone: localZone(), day: date })).data;
    if (result?.dayId) return openPage(result.dayId);
  }
  function openLastJournalToday() {
    const journal = journalsByUse()[0];
    if (journal) runWorkspaceAction(openJournalToday(journal.id));
    else notify(t("Es gibt noch kein Journal.", "There is no journal yet."));
  }
  return { journalsByUse, openJournalToday, todayFavoriteLabel, todayOpen, toggleTodayFavorite, favoritePageItems, favoriteOpeners, openJournalDate, openLastJournalToday };
}
export type JournalOpeners = ReturnType<typeof useJournalOpeners>;
