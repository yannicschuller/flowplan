"use client";
// Saving the ink of a page's surfaces – notebook sheets, drawing blocks –
// as it is drawn (modules/notebooks/page-ink-store.ts): each changed surface is saved a
// moment after the last stroke, merged with what others saved in between,
// changes of others are followed every few seconds, and – in the iPhone and
// iPad app – the handwriting is recognised on the device and its text saved
// for search (modules/notebooks/ink/recognition.ts).
import { useMemo, useSyncExternalStore } from "react";
import { tr } from "@/modules/i18n/locale-tag";
import { useDocumentListener, useInterval, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { api, ApiError, reportError } from "@/modules/ui/ui/ui";
import type { PageSize } from "@/modules/shared/ink/coords";
import { mergePage } from "@/modules/notebooks/ink/merge";
import { emptyInk, parseInk, type InkDoc, type InkItem } from "@/modules/shared/ink/model";
import { recognitionAvailable, recognitionId, recognitionRequest, recognizeInk } from "@/modules/notebooks/ink/recognition";
import type { InkEditor } from "./use-ink-editor";
import { isPendingPage } from "@/modules/ui/offline-pending";
import { keepInk } from "@/modules/offline/ui/offline-uploads";
import { ACCOUNT_HEADER } from "@/modules/shared/account-header";
import { accountHeaders, dropEntry, openPartWriter, waitingParts, type InkPart, type PartWriter } from "@/modules/unsent/ui/unsent-store";

export type SurfaceStatus = "saved" | "dirty" | "saving" | "error";
type SyncState = { status: SurfaceStatus; error: string };
type Saved = { version: number; items: InkItem[]; conflict?: SaveAnswer["conflict"] };
type SaveAnswer = { version: number; conflict: { by: string | null } | null; doc?: InkDoc };
type Draft = { base: Saved; items: InkItem[]; pending?: Promise<void> };
const accountInk = new Map<string, Draft[]>();
const NONE: InkItem[] = [];
const same = (a: InkItem[] | undefined, b: InkItem[] | undefined) => (a || NONE) === (b || NONE) || (!a?.length && !b?.length);

// `rowId`: a drawing block in that record's document (#812).
export const surfaceUrl = (pageId: string, surface: string, rowId?: string) =>
  `/api/pages/${pageId}/ink?surface=${encodeURIComponent(surface)}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`;
const versionsUrl = (pageId: string, rowId?: string) => `/api/pages/${pageId}/ink${rowId ? `?row=${encodeURIComponent(rowId)}` : ""}`;

// One request for the versions of a page's surfaces, shared by all blocks
// of the page that ask at about the same time.
const versionRequests = new Map<string, { at: number; promise: Promise<Record<string, number>> }>();
function pageVersions(pageId: string, url = `/api/pages/${pageId}/ink`) {
  const cached = versionRequests.get(url);
  if (cached && Date.now() - cached.at < 3000) return cached.promise;
  const promise = api<{ versions: Record<string, number> }>(url).then((r) => r.versions || {});
  versionRequests.set(url, { at: Date.now(), promise });
  promise.catch(() => {
    if (versionRequests.get(url)?.promise === promise) versionRequests.delete(url);
  });
  return promise;
}
// Saves still on their way, per page (and record): a sheet or block opened
// again while the save made on leaving it runs asks for the versions once
// that save is through, so it shows it (#856).
const pendingSaves = new Map<string, Set<Promise<unknown>>>();
const pendingKey = (pageId: string, rowId?: string) => `${pageId}:${rowId || ""}`;
async function keepPending<T>(key: string, promise: Promise<T>) {
  const set = pendingSaves.get(key) ?? new Set();
  pendingSaves.set(key, set);
  set.add(promise);
  try {
    return await promise;
  } finally {
    set.delete(promise);
    if (!set.size) pendingSaves.delete(key);
  }
}
// Other addresses for the same exchange: guests of an edit link (#280,
// app/api/share/[token]/notebook).
export type SurfaceUrls = { versions: string; surface: (surface: string) => string };

type SyncOptions = {
  urls?: SurfaceUrls;
  pageId: string;
  // The record whose document the surfaces are in (#812).
  rowId?: string;
  editor: InkEditor;
  canEdit: boolean;
  // The size of a surface in points (for recognition).
  sizeOf: (surface: string) => PageSize | null;
  delay?: number;
  poll?: number;
  // Which surfaces to follow (default: those known).
  surfaces?: string[];
  onConflict?: (by: string | null) => void;
};

function surfaceSync(pageId: string, rowId: string | undefined, versions: string) {
  const key = pendingKey(pageId, rowId);
  const saved = new Map<string, Saved>();
  const inflight = new Map<string, Promise<void>>();
  const recognition = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  // The account that draws here, also for what is sent after a switch.
  const account = accountHeaders();
  let snapshot: SyncState = { status: "saved", error: "" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let live: SyncOptions;
  let leaving: InkDoc | undefined;

  function publish(status: SurfaceStatus, error = "") {
    if (leaving || (snapshot.status === status && snapshot.error === error)) return;
    snapshot = { status, error };
    for (const notify of listeners) notify();
  }
  function subscribe(notify: () => void) {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }
  const itemsOf = (surface: string) => (leaving ?? live.editor.docRef.current).pages[surface] ?? NONE;
  const address = (surface: string) => live.urls?.surface(surface) ?? surfaceUrl(pageId, surface, rowId);
  const wanted = (surface: string) => !live.surfaces || live.surfaces.includes(surface);
  const dirtySurfaces = () => [...saved.keys()].filter((surface) => !same(itemsOf(surface), saved.get(surface)?.items));
  const unsaved = () => inflight.size > 0 || dirtySurfaces().length > 0;

  // Strokes the server did not take yet are kept on this device (#1561) and,
  // once the page is closed, sent in the background
  // (modules/unsent/ui/unsent-sync.ts); per surface, not for guests of a link.
  const parts = new Map<string, PartWriter<InkPart>>();
  const partName = (surface: string) => `flowplan-ink:${pageId}:${rowId || ""}:${surface}`;
  function openPart(surface: string) {
    // Someone else signed in meanwhile: nothing of the first person's goes under their name.
    if (accountHeaders()[ACCOUNT_HEADER] !== account[ACCOUNT_HEADER]) return null;
    const writer = openPartWriter<InkPart>({ kind: "ink", name: partName(surface), pageId, ...(!!rowId && { rowId }), surface });
    if (writer) parts.set(surface, writer);
    return writer;
  }
  // True once the device holds the surface as it is now.
  async function keepPart(surface: string) {
    const base = saved.get(surface);
    if (live.urls || !base || isPendingPage(pageId)) return false;
    const writer = parts.get(surface) ?? openPart(surface);
    return !!writer && writer.keep({ base: base.version, before: base.items, items: itemsOf(surface) });
  }
  const holdPart = (surface: string) => {
    keepPart(surface).catch(() => console.warn("Notebook ink could not be kept on this device"));
  };
  // After a save the device keeps only what the server still lacks.
  function settlePart(surface: string) {
    const writer = parts.get(surface);
    if (!writer) return;
    const state = saved.get(surface);
    if (state && !same(itemsOf(surface), state.items)) return holdPart(surface);
    parts.delete(surface);
    writer.drop().catch(() => console.warn("Kept notebook ink could not be cleared"));
    writer.close();
  }
  // Undone or saved since they were kept: nothing of them is sent later.
  function settleClean(dirty: Iterable<string>) {
    const open = new Set(dirty);
    for (const surface of parts.keys()) if (!open.has(surface)) settlePart(surface);
  }
  // What an earlier window kept: strokes made on the state that is open are
  // taken over (this editor saves them); the sender sends the others, and
  // the next look for changes brings them.
  async function takeOver(surface: string) {
    if (live.urls) return;
    const stored = (items: unknown[]) => parseInk(JSON.stringify({ ...emptyInk(), pages: { [surface]: items } })).pages[surface] ?? NONE;
    for (const { key: entry, content } of await waitingParts<InkPart>(partName(surface))) {
      const base = saved.get(surface);
      if (leaving || !live.canEdit || !base || base.version !== content.base) continue;
      live.editor.applyRemote(surface, mergePage(stored(content.before), stored(content.items), itemsOf(surface)));
      // Kept anew under this window before the old one goes.
      if (await keepPart(surface)) await dropEntry({ key: entry, kind: "ink" });
    }
  }
  // The state as loaded (or created): the base of the next save.
  function rebase(surface: string, version: number, items: InkItem[] = NONE) {
    saved.set(surface, { version, items });
  }
  function prime(surface: string, version: number, items: InkItem[] = NONE) {
    rebase(surface, version, items);
    takeOver(surface).catch(() => console.warn("Kept notebook ink could not be opened"));
  }
  function forget(surface: string) {
    saved.delete(surface);
    clearTimeout(recognition.get(surface));
    recognition.delete(surface);
  }
  const known = (surface: string) => saved.get(surface)?.version ?? 0;

  // In the app: the text of the handwriting, for search.
  function recognize(surface: string, state: Saved) {
    if (leaving || !live.canEdit || live.urls || !recognitionAvailable()) return;
    clearTimeout(recognition.get(surface));
    const current = () => !leaving && live.canEdit && saved.get(surface) === state;
    const run = async () => {
      recognition.delete(surface);
      if (!current()) return;
      const area = live.sizeOf(surface);
      if (!area) return;
      const request = recognitionRequest(recognitionId("search"), area, state.items);
      const result = request ? await recognizeInk(request) : { text: "" };
      if (!result || !current()) return;
      await api(surfaceUrl(pageId, surface, rowId), { version: state.version, recognized: result.text });
    };
    recognition.set(surface, setTimeout(() => {
      run().catch(() => console.warn("Notebook handwriting could not be indexed"));
    }, 2500));
  }

  async function write(surface: string, base: Saved, sent: InkItem[]) {
    const doc = emptyInk();
    if (sent.length) doc.pages[surface] = sent;
    // Offline, or the window may close before the answer: kept first.
    const early = parts.has(surface) || !!leaving || !navigator.onLine || document.visibilityState === "hidden";
    if (early) holdPart(surface);
    let result: SaveAnswer;
    try {
      // `knows`: this version handles pictures (the server keeps them for older ones).
      result = await api<SaveAnswer>(address(surface), { base: base.version, doc, knows: ["image"] }, live.urls ? {} : account);
    } catch (cause) {
      if (!early) holdPart(surface);
      throw cause;
    }
    versionRequests.delete(versions);
    if (saved.get(surface) !== base) return settlePart(surface);
    let items = sent;
    if (result.doc) {
      // Someone saved in between: theirs merged with ours (server), and
      // with what was drawn here while saving.
      items = parseInk(result.doc).pages[surface] ?? NONE;
      const now = itemsOf(surface);
      const merged = now === sent ? items : mergePage(sent, now, items);
      if (leaving) leaving.pages[surface] = merged;
      else live.editor.applyRemote(surface, merged);
    }
    const state = { version: result.version, items, conflict: leaving ? result.conflict : null };
    saved.set(surface, state);
    settlePart(surface);
    if (!leaving && result.conflict) live.onConflict?.(result.conflict.by);
    recognize(surface, state);
  }

  const refused = (cause: Error) => cause instanceof ApiError && (cause.status === 401 || cause.status === 403);

  async function saveSurface(surface: string) {
    const pending = inflight.get(surface);
    if (pending) {
      try {
        await pending;
      } catch (cause) {
        if (!leaving || (cause instanceof Error && refused(cause))) throw cause;
      }
    }
    const next = inflight.get(surface);
    if (next) return next;
    const base = saved.get(surface);
    const items = itemsOf(surface);
    if (!live.canEdit || !base || same(base.items, items)) return;
    const request = write(surface, base, items);
    inflight.set(surface, request);
    try {
      await request;
    } finally {
      inflight.delete(surface);
    }
  }

  function schedule(delay = live.delay ?? 1200) {
    clearTimeout(timer);
    if (!leaving && live.canEdit) timer = setTimeout(saveNow, delay);
  }

  // Saves every changed surface now; true when all are saved.
  async function flush() {
    clearTimeout(timer);
    const final = !!leaving;
    if (!live.canEdit) return !unsaved();
    const dirty = new Set([...dirtySurfaces(), ...inflight.keys()]);
    settleClean(dirty);
    if (!dirty.size) {
      publish("saved");
      return true;
    }
    try {
      // A notebook made offline (#370): its handwriting stays on this device
      // until the offline queue created the page and sends it along.
      if (isPendingPage(pageId) && !live.urls && !rowId) {
        for (const surface of dirty) {
          const items = itemsOf(surface);
          keepInk(pageId, surface, items);
          rebase(surface, 0, items);
        }
      } else {
        publish("saving");
        const batch = Promise.allSettled([...dirty].map(saveSurface));
        const results = await keepPending(key, batch);
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
      }
      if (unsaved()) {
        publish(inflight.size ? "saving" : "dirty");
        if (!inflight.size) schedule();
        return false;
      }
      publish("saved");
      return true;
    } catch (cause) {
      // Kept on this device, it is the sender's (modules/unsent/ui/unsent-sync.ts).
      if (final) {
        if (!dirtySurfaces().every((surface) => parts.has(surface))) reportError(cause);
      } else if (!leaving) {
        publish("error", cause instanceof Error && cause.message ? cause.message : tr("Nicht gespeichert", "Not saved"));
        // Tried again a little later.
        if (!(cause instanceof Error && refused(cause))) schedule(5000);
      }
      return false;
    }
  }
  function saveNow() {
    flush().catch((cause) => reportError(cause));
  }

  // A newer saved state of a surface (from the server: following others,
  // or the page's fresh data after its kept copy was shown): taken over,
  // merged with what was drawn here since the state it was based on.
  function adopt(surface: string, version: number, theirs: InkItem[] = NONE) {
    const current = saved.get(surface);
    if (leaving || !current || version <= current.version || inflight.has(surface)) return false;
    const now = itemsOf(surface);
    live.editor.applyRemote(surface, now === current.items ? theirs : mergePage(current.items, now, theirs));
    rebase(surface, version, theirs);
    return true;
  }

  // Changes of others.
  async function follow(always = false) {
    if (leaving || (!always && document.visibilityState !== "visible")) return;
    const requested = new Map(saved);
    const list = await pageVersions(pageId, versions);
    for (const [surface, version] of Object.entries(list)) {
      if (leaving) return;
      const state = requested.get(surface);
      if (!state || saved.get(surface) !== state || !wanted(surface) || version <= state.version || inflight.has(surface)) continue;
      try {
        const remote = await api<{ doc: InkDoc; version: number }>(address(surface));
        if (!leaving && saved.get(surface) === state && wanted(surface)) adopt(surface, remote.version, parseInk(remote.doc).pages[surface] ?? NONE);
      } catch {
        if (!leaving) console.warn("Notebook ink could not be refreshed");
      }
    }
  }
  function refresh(always = false) {
    follow(always).catch(() => {
      if (!leaving) console.warn("Notebook ink versions could not be refreshed");
    });
  }
  let lastDoc: InkDoc | undefined;
  function update(options: SyncOptions, doc: InkDoc) {
    const before = live;
    live = options;
    if (before && lastDoc === doc && before.canEdit === live.canEdit && before.delay === live.delay) return;
    lastDoc = doc;
    clearTimeout(timer);
    if (!live.canEdit) return;
    if (!dirtySurfaces().length) {
      if (!inflight.size) publish("saved");
      return;
    }
    if (!inflight.size) publish("dirty");
    schedule();
  }
  function suspendInk(scope: string) {
    for (const surface of new Set([...dirtySurfaces(), ...inflight.keys()])) {
      const base = saved.get(surface);
      if (!base) continue;
      const draft: Draft = { base, items: itemsOf(surface) };
      const request = inflight.get(surface);
      if (request) {
        draft.pending = Promise.allSettled([request]).then(() => {
          draft.base = saved.get(surface) ?? base;
          draft.items = itemsOf(surface);
          draft.pending = undefined;
        });
      }
      const id = JSON.stringify([scope, surface]);
      accountInk.set(id, [...(accountInk.get(id) ?? []), draft]);
    }
  }

  function resumeInk(scope: string) {
    if (!live.canEdit || !accountInk.size) return;
    for (const [surface, current] of saved) {
      const id = JSON.stringify([scope, surface]);
      const drafts = accountInk.get(id);
      if (!drafts || inflight.has(surface)) continue;
      accountInk.delete(id);
      const restore = (before: InkItem[]) => {
        const latest = drafts.reduce((state, draft) => draft.base.version > state.version ? draft.base : state, current);
        let items = latest.items;
        for (const draft of drafts) {
          if (same(draft.items, draft.base.items)) continue;
          items = same(items, draft.base.items) ? draft.items : mergePage(draft.base.items, draft.items, items);
        }
        const now = itemsOf(surface);
        if (!same(now, before)) items = mergePage(before, now, items);
        saved.set(surface, latest);
        if (leaving) leaving.pages[surface] = items;
        else {
          live.editor.applyRemote(surface, items);
          const concurrent = drafts.some((draft) => draft.base.version < latest.version && !same(draft.items, draft.base.items));
          if (latest.conflict || concurrent) live.onConflict?.(latest.conflict?.by ?? null);
        }
        return items;
      };
      const restored = restore(current.items);
      const pending = drafts.flatMap((draft) => draft.pending ?? []);
      if (pending.length) {
        publish("saving");
        const base = saved.get(surface);
        const resumed = Promise.all(pending).then(() => {
          if (saved.get(surface) === base) restore(restored);
        }).finally(() => {
          inflight.delete(surface);
          if (!leaving && !inflight.size) {
            const dirty = unsaved();
            publish(dirty ? "dirty" : "saved");
            if (dirty) schedule();
          }
        });
        inflight.set(surface, resumed);
      }
    }
  }
  function mount() {
    leaving = undefined;
    // Opened again while the save made on leaving still runs: once it is
    // through, what it saved is shown (not only at the next poll).
    const waiting = pendingSaves.get(key);
    if (waiting?.size) Promise.allSettled(waiting).then(() => refresh(true)).catch((cause) => reportError(cause));
    return (doc: InkDoc) => {
      clearTimeout(timer);
      for (const id of recognition.values()) clearTimeout(id);
      recognition.clear();
      // Leaving the page or block: what is not saved yet goes now; if that
      // fails, it is the sender's (modules/unsent/ui/unsent-sync.ts).
      const left = { ...doc, pages: { ...doc.pages } };
      leaving = left;
      const last = unsaved() ? flush() : Promise.resolve(true);
      last.catch((cause) => reportError(cause)).finally(() => {
        if (leaving !== left) return;
        const open = dirtySurfaces();
        settleClean(open);
        for (const surface of open) holdPart(surface);
        for (const writer of parts.values()) writer.close();
        parts.clear();
      });
    };
  }
  return { update, mount, suspendInk, resumeInk, refresh, subscribe, snapshot: () => snapshot, saveNow, unsaved, flush, prime, forget, known, adopt };
}

export function useSurfaceSync(options: SyncOptions) {
  const { pageId, rowId, poll = 10000 } = options;
  const versions = options.urls?.versions ?? versionsUrl(pageId, rowId);
  const sync = useMemo(() => surfaceSync(pageId, rowId, versions), [pageId, rowId, versions]);
  const state = useSyncExternalStore(sync.subscribe, sync.snapshot, sync.snapshot);
  const { docRef } = options.editor;
  useLayoutSync(() => sync.update(options, docRef.current), [sync, options, docRef]);
  useSubscription(() => {
    const leave = sync.mount();
    return () => leave(docRef.current);
  }, [sync, docRef]);
  useInterval(() => sync.refresh(), poll || null);

  // Unsaved strokes are not lost by leaving: saved when the tab hides or
  // the page goes (pagehide: also where visibilitychange does not come),
  // a warning before closing.
  useDocumentListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") sync.saveNow();
  });
  useWindowListener("pagehide", sync.saveNow);
  useWindowListener("beforeunload", (event) => {
    if (sync.unsaved()) event.preventDefault();
  });
  const { flush, prime, forget, known, adopt, suspendInk, resumeInk } = sync;
  return { ...state, flush, prime, forget, known, adopt, suspendInk, resumeInk };
}
