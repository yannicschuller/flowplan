import { useQueryClient } from "@tanstack/react-query";
import { useOfflineQueue, isQueueable } from "@/modules/offline/ui/offline-queue";
import { applyQueue, waitsBehind, type QueuedChange } from "@/modules/offline/offline-queue";
import { serverMessage } from "@/modules/i18n/server-message";
import { localPageChange, withLocalPages } from "@/modules/offline/offline-create";
import { needsServer } from "@/modules/offline/offline-actions";
import { useState, useCallback, useMemo, useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { documentKey, forgetDocumentLinks, publishDocumentLinks } from "@/modules/ui/page-layout-prefs-client";
import { z } from "zod";
import { showToast, showUndo } from "@/modules/ui/ui/toast";
import { commandOverlay, type Command } from "@/modules/app-shell/optimistic-commands";
import type { UndoPlan } from "@/modules/app-shell/undo";
import { appCache } from "@/modules/shared/swr-cache";
import { afterOwnSaves } from "@/modules/ui/own-setting-saves";
import { useUnsentSync } from "@/modules/unsent/ui/unsent-sync";
import type { Bootstrap } from "@/modules/shared/types";
import { api, ApiError, conditionalGet, isTransient, reportError, deviceOffline, OfflineNotice } from "@/modules/ui/ui/ui";
import { type SinceVisit } from "@/modules/documents/ui/page-activity";
import { keepInWindow, pageRequest, withPageRows } from "@/modules/database-model/ui/page-rows";
import type { RowsUpdate } from "@/modules/databases/ui/row-window";
import { refreshFailed } from "../background-tasks";
import { refreshNavigation } from "./use-navigation";
import { type PageData } from "../page-data";
import type { Screen } from "../screen";
import type { ShellEnvironment } from "../use-shell-environment";
import type { WorkspaceAppProps } from "../workspace-app-props";
// The repeated reads of the shell (304: the same object as before).
const pageIfChanged = conditionalGet<PageData>();
const bootIfChanged = conditionalGet<Bootstrap>();

// Cell changes on their way to the server, shown in the views meanwhile.
// One optimistic layer (see `mutate`).
type Layer = {
  boot?: (boot: Bootstrap) => Bootstrap;
  page?: (data: PageData) => PageData;
};
// A layer that no longer fits (the record is gone) shows nothing instead of
// breaking the app.
function safeLayer<T>(apply: (value: T) => T, value: T): T {
  try {
    return apply(value);
  } catch {
    return value;
  }
}
// Commands sent by "Rückgängig": they offer no undo of their own.
export const undoing = new WeakSet<object>();
// The commands modules/app-shell/undo.ts may offer to take back.
const UNDOABLE = new Set(["page.delete", "page.tasksToDatabase", "page.move", "pages.bulk", "row.delete", "rows.bulk", "row.update", "row.move", "database.update", "comment.resolve", "row.template.apply", "row.schedule", "timeline.cascade", "timeline.unlink"]);
export function usePageData({ env, props }: { env: ShellEnvironment; props: WorkspaceAppProps }) {
  "use no memo";
  const { locale } = env;
  const { initial } = props;
  // What the server sent last; the shown `boot` and `data` add the changes
  // still on their way (optimistic layers, see `mutate` below).
  const [bootState, setBoot] = useState(initial);
  const [pageId, setPageId] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  // The placeholder drawn with the server's start page for a reload on
  // another place (modules/app-shell/route-pending.ts): gone once the app shows the
  // place in the address.
  const [routeSettled, setRouteSettled] = useState(false);
  const [dataState, setData] = useState<PageData | null>(null);
  // A page that does not exist (any more) or is not shared with this
  // person (404/403): an empty state in its place instead of a toast.
  const [missingPage, setMissingPage] = useState<{ id: string; status: number } | null>(null);
  // The session ended while the app was open: a banner until the reader signs in again.
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  // A kept copy is shown while the fresh one loads (stale-while-revalidate).
  const [revalidating, setRevalidating] = useState(false);
  const [online, setOnline] = useState(true);
  // The tab's cache of recent pages belongs to this person (another one
  // empties it) – before the first page opens.
  const queryClient = useQueryClient();
  useState(() => {
    if (typeof window !== "undefined") appCache().scope(initial.user.id, queryClient, locale);
  });
  // Changes shown before the server answered (modules/tasks/optimistic.ts): each
  // request's layer over the workspace and the open page, dropped once the
  // reloaded state is there – or when the server refused (the old state
  // comes back by itself, the error toast says why).
  const [layers, setLayers] = useState<Layer[]>([]);
  // Record changes and content made without a connection wait on this
  // device (modules/offline/ui/offline-queue.tsx, modules/offline/offline-create.ts); the views
  // show them meanwhile – pages made offline in the sidebar and lists.
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const queueSynced = useCallback(() => refreshRef.current(), []);
  const queueSaved = useCallback((change: QueuedChange) =>
    setData((d) => (d && d.page.id === change.pageId ? { ...d, rows: applyQueue(d.rows || [], [change], change.pageId) } : d)), []);
  const queueNote = useCallback((text: string, error?: boolean) => showToast({ text, tone: error ? "error" : "info" }), []);
  const offlineQueue = useOfflineQueue({
    userId: bootState.user.id,
    onSynced: queueSynced,
    onSaved: queueSaved,
    notify: queueNote,
  });
  // A page made offline that the server does not have yet, from the lists
  // as they are now (also right after it was made, before React shows it).
  const peekQueue = offlineQueue.current;
  const localWaiting = useCallback((id: string) => localPageChange(peekQueue().queue, peekQueue().failed, id), [peekQueue]);
  const boot = useMemo(() => {
    const b = layers.reduce((b, layer) => (layer.boot ? safeLayer(layer.boot, b) : b), bootState);
    const pages = withLocalPages(b.pages, offlineQueue.queue, offlineQueue.failed, b.workspace.id, b.user.id);
    return pages === b.pages ? b : { ...b, pages };
  }, [bootState, layers, offlineQueue.queue, offlineQueue.failed]);
  // Changes that are only on this device, sent while their page is closed (#1561).
  const pagesNow = boot.pages;
  const titleOf = useCallback((id: string) => pagesNow.find((p) => p.id === id)?.title || undefined, [pagesNow]);
  const unsent = useUnsentSync(boot.user.id, titleOf, online);
  const data = useMemo(
    () => (dataState ? layers.reduce((d, layer) => (layer.page ? safeLayer(layer.page, d) : d), dataState) : null),
    [dataState, layers],
  );
  // The other frames' reloads while they show a page (modules/app-shell/ui/split-pane.tsx), per frame.
  const splitReloads = useRef(new Map<number, { current: (() => Promise<void>) | null }>());
  const currentId = useRef(pageId);
  const currentWorkspace = useRef(boot.workspace.id);
  const screenRef = useRef(screen);
  const html = useRef("");
  // Confirmations, errors and undo offers: one toast (modules/ui/ui/toast.tsx).
  const notify = useCallback((s: string, error = false) => {
    showToast({ text: s, tone: error ? "error" : "info" });
  }, []);
  // The onError handler handed to components (they pass error.message; the
  // kind is recovered from the request that failed).
  const notifyError = useCallback(
    (cause: unknown, retry?: () => void) => reportError(cause, { retry }),
    [],
  );
  const setHtml = useCallback((s: string) => {
    html.current = s;
  }, []);
  // What the open page's text links (#1283, modules/ui/linked-pages.ts): from the
  // page as it loads; the editor hands on its changes (onHtml, page-screen.tsx).
  const linkedKey = data ? documentKey(data.page.id) : null;
  const loadedHtml = data?.html;
  // The editor's onHtml: stable per page (the editor's saving depends on it).
  const pageHtml = useCallback(
    (value: string) => {
      html.current = value;
      if (linkedKey) publishDocumentLinks(linkedKey, value);
    },
    [linkedKey],
  );
  useSubscription(() => {
    if (!linkedKey) return () => {};
    publishDocumentLinks(linkedKey, html.current || loadedHtml || "");
    return () => forgetDocumentLinks(linkedKey);
  }, [linkedKey, loadedHtml]);
  const readHtml = useCallback(() => html.current || dataRef.current?.html || "", []);
  const navigationVersion = useRef(0);
  const navigationPending = useRef(false);
  // Set by a workspace switch in the sidebar that changes the address: the
  // next navigation leaves the drawer on phones open (goStart).
  const keepNavOnce = useRef(false);
  // Reloads overlap (after each change, every 10 s, …) and their answers
  // may come in another order: one that started earlier and answers later
  // would put back the state from before a change – the record's old values
  // and version, refused on the next edit (#104). The newest one shown wins.
  const refreshCount = useRef(0);
  const bootShown = useRef(0);
  const dataShown = useRef(0);
  // A reload of the tree dropped because a page opened meanwhile (a rename,
  // then Back at once): the page's opening takes it up again, or the tree
  // keeps the old title until the next change.
  const bootMissed = useRef(false);
  // The bootstrap answer shown last (the same object after a 304).
  const lastAnswer = useRef<Bootstrap>(initial);
  // `only`: what the workspace's live signal says changed (modules/workspaces/workspace-live.ts)
  // – the bootstrap (tree, notifications) or the open page; by default both.
  const refresh = useCallback(async (only: { boot?: boolean; page?: boolean } = {}) => {
    if (navigationPending.current) {
      if (only.boot !== false) bootMissed.current = true;
      return;
    }
    const version = navigationVersion.current;
    const count = ++refreshCount.current;
    if (only.boot === false) {
      if (only.page === false || !currentId.current || screenRef.current !== "page" || dataRef.current?.page.id !== currentId.current) return;
      if (dataRef.current.draft?.local || dataRef.current.offlineNew) return;
      const pid = currentId.current;
      // A database's records: only what changed since the last answer
      // (modules/database-model/ui/page-rows.ts).
      const p = await pageIfChanged(pageRequest(pid, dataRef.current));
      if (pid === currentId.current && version === navigationVersion.current && !navigationPending.current && count >= dataShown.current) {
        dataShown.current = count;
        setData((before) => withPageRows(p, before));
      }
      return;
    }
    let result: Bootstrap;
    try {
      // Unchanged (304): the same object, setBoot changes nothing. Never one
      // from before an own setting was saved: it would undo it.
      result = await afterOwnSaves(() => bootIfChanged(`/api/bootstrap?workspace=${currentWorkspace.current}`));
    } catch (error) {
      if (version !== navigationVersion.current || navigationPending.current)
        return;
      // The workspace is gone – Flowplan said so. A 404 from a proxy while
      // the server restarts ("404 page not found", #284) is no reason to
      // leave the page: the editor keeps the text and sends it later.
      if (error instanceof ApiError && error.status === 404 && !error.transient) {
        setData(null);
        window.location.assign("/");
        return;
      }
      throw error;
    }
    if (navigationPending.current || version !== navigationVersion.current) {
      bootMissed.current = true;
      return;
    }
    if (count < bootShown.current) return;
    bootShown.current = count;
    bootMissed.current = false;
    setBoot(result);
    // Changed (not a 304): the page browser's lists are read again.
    if (result !== lastAnswer.current) {
      lastAnswer.current = result;
      refreshNavigation(queryClient).catch(refreshFailed);
    }
    // A page link that led nowhere (404/403) keeps its empty state
    // (PageMissing): the refresh does not trade it for the start page – also
    // when the workspace it pointed into is no longer this person's and the
    // bootstrap answered with another one.
    if (screenRef.current === "page" && currentId.current && missingRef.current?.id === currentId.current) {
      currentWorkspace.current = result.workspace.id;
      return;
    }
    if (
      result.workspace.id !== currentWorkspace.current ||
      (screenRef.current === "page" &&
        !((dataRef.current?.draft || dataRef.current?.offlineNew) && dataRef.current.page.id === currentId.current) &&
        !result.pages.some(
          (page) => page.id === currentId.current && !page.deleted_at,
        ))
    ) {
      setPageId(null);
      currentId.current = null;
      setData(null);
      setScreen("home");
      screenRef.current = "home";
      location.hash = "home";
      currentWorkspace.current = result.workspace.id;
      return;
    }
    // Today's entry written offline exists only here (#333), and so does a
    // page made offline until the queue created it (#370).
    if (dataRef.current?.draft?.local && dataRef.current.page.id === currentId.current) return;
    if (dataRef.current?.offlineNew && dataRef.current.page.id === currentId.current && localWaiting(currentId.current)) return;
    if (only.page === false && dataRef.current?.page.id === currentId.current) return;
    if (currentId.current && screenRef.current === "page") {
      const pid = currentId.current;
      // A page shown for the first time (e.g. opened by its link) counts
      // as a visit; later reloads of the same page do not.
      const first = dataRef.current?.page.id !== pid;
      const p = first
        ? await api<PageData>(pageRequest(pid, null), undefined, { "X-Flowplan-Visit": "1" })
        : await pageIfChanged(pageRequest(pid, dataRef.current));
      if (
        pid === currentId.current &&
        version === navigationVersion.current &&
        !navigationPending.current &&
        count >= dataShown.current
      ) {
        dataShown.current = count;
        setData((before) => withPageRows(p, first ? null : before));
      }
    }
  }, [localWaiting, queryClient]);
  const refreshInBackground = useCallback(() => {
    refresh().catch(refreshFailed);
  }, [refresh]);
  // A large database's records as its view loaded them (modules/databases/ui/row-window.ts).
  const setPageRows = useCallback((pageId: string, update: RowsUpdate) =>
    setData((d) => {
      if (!d || d.page.id !== pageId) return d;
      const next = update(d.rows || [], d.rowsWindow);
      return { ...d, rows: next.rows, rowsWindow: next.info };
    }), []);
  // The open page, when it was made offline and is not on the server yet.
  const localOpen = data?.offlineNew ? localPageChange(offlineQueue.queue, offlineQueue.failed, data.page.id) : null;
  const dataRef = useRef(data);
  const missingRef = useRef(missingPage);
  const bootRef = useRef(boot);
  const busyRef = useRef(busy);
  // Runs a command: its result shows at once where it is known in advance
  // (modules/app-shell/optimistic-commands.ts) and stays until the reloaded state is
  // there; a refusal of the server takes it back and the error toast shows
  // the server's message. Destructive and bulk changes then offer
  // "Rückgängig" (modules/app-shell/undo.ts), unless the command is itself an undo.
  const undoRef = useRef<(plan: UndoPlan) => Promise<void>>(async () => {});
  // `refresh: false`: the caller reloads once itself when it is done – the
  // batches of a large import (modules/databases/import-batches.ts).
  const mutate = useCallback(
    async (b: Command, options?: { refresh?: boolean }) => {
      const rows = () =>
        applyQueue(
          dataRef.current?.rows || [],
          peekQueue().queue,
          String(b.pageId),
        );
      // A page made offline that the server does not have yet (#370): a
      // new title or icon goes along with it, deleting it discards it,
      // records wait behind it in the queue; anything else needs it created.
      const targetId = z.string().safeParse(b.pageId).data;
      const localTarget = targetId !== undefined ? localWaiting(targetId) : null;
      if (localTarget && targetId !== undefined) {
        const patch = z.record(z.string(), z.unknown()).safeParse(b.patch || {}).data;
        if (b.action === "page.update" && patch && Object.keys(patch).every((k) => k === "title" || k === "icon")) {
          offlineQueue.renamePage(targetId, patch);
          const title = z.string().safeParse(patch.title).data;
          const icon = z.string().safeParse(patch.icon).data;
          if (dataRef.current?.page.id === targetId)
            setData((d) => (d && d.page.id === targetId ? { ...d, page: { ...d.page, ...(!!title?.trim() && { title }), ...(icon !== undefined && { icon }) } } : d));
          return { ok: true };
        }
        if (b.action === "page.delete") {
          offlineQueue.discard(targetId);
          return { ok: true };
        }
        if (isQueueable(b)) return offlineQueue.enqueue(b, rows());
        throw new OfflineNotice();
      }
      if (isQueueable(b) && !navigator.onLine)
        return offlineQueue.enqueue(b, rows());
      if (waitsBehind(peekQueue().queue, b)) {
        const waiting = isQueueable(b) ? offlineQueue.enqueue(b, rows()) : null;
        offlineQueue.requestFlush();
        if (waiting) return waiting;
        throw new Error(serverMessage("Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal."));
      }
      // New pages, spaces, imports … need the server (#333): a calm note.
      if (needsServer(b) && deviceOffline()) throw new OfflineNotice();
      // Taken before the first await: callers may leave the page right after.
      const before = { boot: bootRef.current, data: dataRef.current };
      const rowsBefore = isQueueable(b) ? rows() : [];
      const openBefore = screenRef.current === "page" ? currentId.current : null;
      const overlay = commandOverlay<PageData>(b, {
        userId: before.boot.user.id,
        userName: before.boot.user.name,
        data: before.data,
      });
      const layer: Layer | null = overlay ? { boot: overlay.boot, page: overlay.page } : null;
      if (layer) setLayers((list) => [...list, layer]);
      try {
        let result;
        try {
          result = await api("/api/command", b);
        } catch (e) {
          // A failed request without a response means the network is gone.
          if (isQueueable(b) && isTransient(e))
            return offlineQueue.enqueue(b, rowsBefore);
          throw e;
        }
        // modules/app-shell/undo.ts loads with the first change (not with the app).
        const plan = undoing.has(b) || !UNDOABLE.has(String(b.action)) ? null : (await import("@/modules/app-shell/undo")).undoFor(b, before, openBefore, result);
        if (plan) showUndo(plan.message, () => undoRef.current(plan));
        // The page beside it may show the same page or database (#652).
        if (options?.refresh === false) return result;
        for (const reload of splitReloads.current.values()) reload.current?.().catch(refreshFailed);
        await refresh();
        // A large database (#383): the reload kept the window's old records
        // until the view loads them anew; the change stays shown in them.
        const keep = layer?.page;
        if (keep) setData((d) => (d ? keepInWindow(d, keep) : d));
        return result;
      } finally {
        if (layer) setLayers((list) => list.filter((x) => x !== layer));
      }
    },
    [refresh, offlineQueue, peekQueue, localWaiting],
  );
  const act = useCallback(
    async (b: Command, retry?: () => void) => {
      try {
        return await mutate(b);
      } catch (e) {
        notifyError(e, retry);
        return null;
      }
    },
    [mutate, notifyError],
  );
  // A page just created from the dialog: the caret goes into its title.
  // My tasks opened (#208): the badge of new tasks goes at once.
  const markTasksSeen = useCallback(() => setBoot((b) => (b.newTasks ? { ...b, newTasks: 0 } : b)), []);
  const [visitedPage, setVisitedPage] = useState<string | undefined>(undefined);
  // What changed since the last visit: kept for the page while it stays open
  // (later loads of the same page count as a new visit).
  const [since, setSince] = useState<{
    pageId: string;
    value: SinceVisit | null;
  } | null>(null);
  const [sinceFor, setSinceFor] = useState<typeof data>(null);
  if (sinceFor !== data) {
    setSinceFor(data);
    if (data)
      setSince((current) =>
        current?.pageId === data.page.id && !data.sinceVisit
          ? current
          : { pageId: data.page.id, value: data.sinceVisit || null },
      );
  }
  return { bootState, setBoot, pageId, setPageId, screen, setScreen, routeSettled, setRouteSettled, dataState, setData, missingPage, setMissingPage, signedOut, setSignedOut, busy, setBusy, revalidating, setRevalidating, online, setOnline, unsent, titleOf, refreshRef, offlineQueue, localWaiting, boot, data, splitReloads, currentId, currentWorkspace, screenRef, html, notify, notifyError, setHtml, pageHtml, readHtml, navigationVersion, navigationPending, keepNavOnce, bootMissed, refresh, refreshInBackground, setPageRows, localOpen, dataRef, missingRef, bootRef, busyRef, undoRef, mutate, act, markTasksSeen, visitedPage, setVisitedPage, since, setSince };
}
export type PageDataState = ReturnType<typeof usePageData>;
