"use client";
// Saving the ink of a page's surfaces – notebook sheets, drawing blocks –
// as it is drawn (lib/page-ink-store.ts): each changed surface is saved a
// moment after the last stroke, merged with what others saved in between,
// changes of others are followed every few seconds, and – in the iPhone and
// iPad app – the handwriting is recognised on the device and its text saved
// for search (lib/ink/recognition.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../ui";
import type { PageSize } from "@/lib/ink/coords";
import { mergePage } from "@/lib/ink/merge";
import { emptyInk, parseInk, type InkDoc, type InkItem } from "@/lib/ink/model";
import { recognitionAvailable, recognitionId, recognitionRequest, recognizeInk } from "@/lib/ink/recognition";
import type { InkEditor } from "./use-ink-editor";
import { isPendingPage } from "@/lib/offline-pending";
import { keepInk } from "../offline-uploads";
import { accountHeaders, dropEntry, openPartWriter, waitingParts, type InkPart, type PartWriter } from "../unsent-store";

export type SurfaceStatus = "saved" | "dirty" | "saving" | "error";
type Saved = { version: number; items: InkItem[] };
type SaveAnswer = { version: number; conflict: { by: string | null } | null; doc?: InkDoc };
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
  promise.catch(() => versionRequests.delete(url));
  return promise;
}
// Saves still on their way, per page (and record): a sheet or block opened
// again while the save made on leaving it runs asks for the versions once
// that save is through, so it shows it (#856).
const pendingSaves = new Map<string, Set<Promise<unknown>>>();
const pendingKey = (pageId: string, rowId?: string) => `${pageId}:${rowId || ""}`;
function keepPending(key: string, promise: Promise<unknown>) {
  const set = pendingSaves.get(key) ?? new Set();
  pendingSaves.set(key, set);
  set.add(promise);
  void promise
    .catch(() => undefined)
    .finally(() => {
      set.delete(promise);
      if (!set.size) pendingSaves.delete(key);
    });
}
// Other addresses for the same exchange: guests of an edit link (#280,
// app/api/share/[token]/notebook).
export type SurfaceUrls = { versions: string; surface: (surface: string) => string };

export function useSurfaceSync({
  pageId,
  editor,
  canEdit,
  sizeOf,
  delay = 1200,
  poll = 10000,
  surfaces,
  onConflict,
  urls,
  rowId,
}: {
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
}) {
  const saved = useRef(new Map<string, Saved>());
  const inflight = useRef(new Set<string>());
  const [status, setStatus] = useState<SurfaceStatus>("saved");
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The view is gone (its last save may still run).
  const leaving = useRef(false);
  const recognition = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const live = useRef({ editor, canEdit, sizeOf, onConflict, surfaces, pageId, urls, rowId });
  live.current = { editor, canEdit, sizeOf, onConflict, surfaces, pageId, urls, rowId };

  // Strokes the server did not take yet are kept on this device (#1561) and,
  // once the page is closed, sent in the background
  // (components/unsent-sync.ts); per surface, not for guests of a link.
  const parts = useRef(new Map<string, PartWriter<InkPart>>());
  const partName = (surface: string) => `flowplan-ink:${live.current.pageId}:${live.current.rowId || ""}:${surface}`;
  const keepPart = useCallback((surface: string) => {
    const { pageId: page, rowId: row, urls: guest, editor: ed } = live.current;
    const base = saved.current.get(surface);
    if (guest || !base || isPendingPage(page)) return null;
    let writer = parts.current.get(surface);
    if (!writer) {
      const opened = openPartWriter<InkPart>({ kind: "ink", name: partName(surface), pageId: page, ...(row ? { rowId: row } : {}), surface });
      if (!opened) return null;
      parts.current.set(surface, (writer = opened));
    }
    void writer.keep({ base: base.version, before: base.items, items: ed.docRef.current.pages[surface] || NONE });
    return writer;
  }, []);
  // What an earlier window kept: strokes made on the state that is open are
  // taken over (this editor saves them); the sender sends the others, and
  // the next look for changes brings them.
  const takeOver = useCallback(
    async (surface: string) => {
      if (live.current.urls) return;
      const name = partName(surface);
      for (const part of await waitingParts<InkPart>(name)) {
        const { editor: ed, canEdit: may } = live.current;
        const base = saved.current.get(surface);
        if (!may || !base || base.version !== part.content.base || name !== partName(surface)) continue;
        const now = ed.docRef.current.pages[surface] || NONE;
        ed.applyRemote(surface, mergePage(part.content.before as InkItem[], part.content.items as InkItem[], now));
        // Kept anew under this window before the old one goes.
        if (keepPart(surface)) await dropEntry({ key: part.key, kind: "ink" });
      }
    },
    [keepPart],
  );
  // The state as loaded (or created): the base of the next save.
  const prime = useCallback((surface: string, version: number, items: InkItem[] = NONE) => {
    saved.current.set(surface, { version, items });
    void takeOver(surface);
  }, [takeOver]);
  const forget = useCallback((surface: string) => {
    saved.current.delete(surface);
  }, []);
  const known = useCallback((surface: string) => saved.current.get(surface)?.version ?? 0, []);
  // Whether the surface is saved and followed here (primed).
  const has = useCallback((surface: string) => saved.current.has(surface), []);

  const dirtySurfaces = useCallback(() => {
    const doc = live.current.editor.docRef.current;
    const keys = new Set([...Object.keys(doc.pages), ...saved.current.keys()]);
    return [...keys].filter((key) => saved.current.has(key) && !same(doc.pages[key], saved.current.get(key)?.items));
  }, []);

  // In the app: the text of the handwriting, for search.
  const recognize = useCallback((surface: string, version: number) => {
    if (!recognitionAvailable() || live.current.urls) return;
    clearTimeout(recognition.current.get(surface));
    recognition.current.set(
      surface,
      setTimeout(async () => {
        const { sizeOf: size, pageId: page } = live.current;
        const state = saved.current.get(surface);
        const area = size(surface);
        if (!state || state.version !== version || !area) return;
        const request = recognitionRequest(recognitionId("search"), area, state.items);
        const result = request ? await recognizeInk(request) : { text: "" };
        if (!result || saved.current.get(surface)?.version !== version) return;
        try {
          await api(surfaceUrl(page, surface, live.current.rowId), { version, recognized: result.text });
        } catch {}
      }, 2500),
    );
  }, []);

  const saveSurface = useCallback(
    async (surface: string) => {
      const { editor: ed, pageId: page } = live.current;
      if (inflight.current.has(surface)) return;
      const snapshot = ed.docRef.current.pages[surface] || NONE;
      const base = saved.current.get(surface);
      if (!base) return;
      inflight.current.add(surface);
      // Offline, or the window may close before the answer: kept first.
      let writer = parts.current.get(surface) ?? null;
      if (writer || leaving.current || !navigator.onLine || document.visibilityState === "hidden") writer = keepPart(surface);
      try {
        const doc = emptyInk();
        if (snapshot.length) doc.pages[surface] = snapshot;
        // `knows`: this version handles pictures (the server keeps them for older ones).
        const request = api<SaveAnswer>(live.current.urls?.surface(surface) ?? surfaceUrl(page, surface, live.current.rowId), { base: base.version, doc, knows: ["image"] }, live.current.urls ? {} : accountHeaders());
        keepPending(pendingKey(page, live.current.rowId), request);
        const result = await request;
        // The versions asked for a moment ago no longer hold.
        versionRequests.delete(live.current.urls?.versions ?? versionsUrl(page, live.current.rowId));
        let items = snapshot;
        // The sheet went meanwhile (deleted elsewhere): nothing to follow or
        // save any more.
        const gone = !saved.current.has(surface);
        if (result.doc && !gone) {
          // Someone saved in between: theirs merged with ours (server), and
          // with what was drawn here while saving.
          const merged = parseInk(result.doc).pages[surface] || NONE;
          const now = ed.docRef.current.pages[surface] || NONE;
          ed.applyRemote(surface, now === snapshot ? merged : mergePage(snapshot, now, merged));
          items = merged;
        }
        if (!gone) saved.current.set(surface, { version: result.version, items });
        // On the server; drawn on meanwhile, the rest is saved next (and kept if that fails).
        if (writer) {
          parts.current.delete(surface);
          void writer.drop();
          writer.close();
        }
        if (result.conflict) live.current.onConflict?.(result.conflict.by);
        recognize(surface, result.version);
      } catch (e) {
        if (!writer) keepPart(surface);
        throw e;
      } finally {
        inflight.current.delete(surface);
      }
    },
    [recognize, keepPart],
  );

  // Saves every changed surface now; true when all are saved.
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!live.current.canEdit) return true;
    const dirty = dirtySurfaces();
    if (!dirty.length) {
      if (!inflight.current.size) setStatus("saved");
      return true;
    }
    // A notebook made offline (#370): its handwriting stays on this device
    // until the offline queue created the page and sends it along.
    if (isPendingPage(live.current.pageId) && !live.current.urls && !live.current.rowId) {
      try {
        for (const surface of dirty) {
          const items = live.current.editor.docRef.current.pages[surface] || NONE;
          keepInk(live.current.pageId, surface, items);
          saved.current.set(surface, { version: 0, items });
        }
        setError("");
        setStatus("saved");
        return true;
      } catch (e) {
        setError((e as Error).message);
        setStatus("error");
        return false;
      }
    }
    setStatus("saving");
    try {
      await Promise.all(dirty.map(saveSurface));
      setError("");
      const rest = dirtySurfaces();
      setStatus(rest.length ? "dirty" : "saved");
      if (rest.length) timer.current = setTimeout(() => void flush(), delay);
      return !rest.length;
    } catch (e) {
      setError((e as Error).message);
      setStatus("error");
      // Tried again a little later.
      timer.current = setTimeout(() => void flush(), 5000);
      return false;
    }
  }, [delay, dirtySurfaces, saveSurface]);

  // A moment after the last change.
  const doc = editor.doc;
  useEffect(() => {
    if (!canEdit || !dirtySurfaces().length) return;
    setStatus((s) => (s === "saving" ? s : "dirty"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), delay);
  }, [doc, canEdit, delay, dirtySurfaces, flush]);

  // A newer saved state of a surface (from the server: following others,
  // or the page's fresh data after its kept copy was shown): taken over,
  // merged with what was drawn here since the state it was based on.
  const adopt = useCallback((surface: string, version: number, theirs: InkItem[] = NONE) => {
    const current = saved.current.get(surface);
    if (!current || version <= current.version || inflight.current.has(surface)) return false;
    const ed = live.current.editor;
    const now = ed.docRef.current.pages[surface] || NONE;
    ed.applyRemote(surface, now === current.items ? theirs : mergePage(current.items, now, theirs));
    saved.current.set(surface, { version, items: theirs });
    return true;
  }, []);

  // Changes of others.
  const follow = useCallback(
    async (always = false) => {
      if (!always && document.visibilityState !== "visible") return;
      const { pageId: page, surfaces: wanted } = live.current;
      let versions: Record<string, number>;
      try {
        versions = await pageVersions(page, live.current.urls?.versions ?? versionsUrl(page, live.current.rowId));
      } catch {
        return;
      }
      for (const [surface, version] of Object.entries(versions)) {
        if (wanted && !wanted.includes(surface)) continue;
        const state = saved.current.get(surface);
        if (!state || version <= state.version || inflight.current.has(surface)) continue;
        try {
          const remote = await api<{ doc: InkDoc; version: number }>(live.current.urls?.surface(surface) ?? surfaceUrl(page, surface, live.current.rowId));
          adopt(surface, remote.version, parseInk(remote.doc).pages[surface] || NONE);
        } catch {}
      }
    },
    [adopt],
  );
  useEffect(() => {
    if (!poll) return;
    const id = setInterval(() => void follow(), poll);
    return () => clearInterval(id);
  }, [poll, follow]);
  // Opened again while the save made on leaving still runs: once it is
  // through, what it saved is shown (not only at the next poll).
  useEffect(() => {
    const waiting = pendingSaves.get(pendingKey(pageId, rowId));
    if (!waiting?.size) return;
    let alive = true;
    void Promise.allSettled([...waiting]).then(() => {
      if (alive) void follow(true);
    });
    return () => {
      alive = false;
    };
  }, [pageId, rowId, follow]);

  // Unsaved strokes are not lost by leaving: saved when the tab hides or
  // the page goes (pagehide: also where visibilitychange does not come),
  // a warning before closing.
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtySurfaces().length || inflight.current.size) event.preventDefault();
    };
    const gone = () => void flush();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", gone);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", gone);
      window.removeEventListener("beforeunload", warn);
    };
  }, [flush, dirtySurfaces]);
  useEffect(() => {
    leaving.current = false;
    return () => {
      if (timer.current) clearTimeout(timer.current);
      for (const t of recognition.current.values()) clearTimeout(t);
      // Leaving the page or block: what is not saved yet goes now; if that
      // fails, it is the sender's (components/unsent-sync.ts).
      leaving.current = true;
      void flushRef.current().finally(() => {
        if (!leaving.current) return;
        for (const surface of dirtySurfaces()) keepPart(surface);
        if (!parts.current.size) return;
        if (timer.current) clearTimeout(timer.current);
        for (const writer of parts.current.values()) writer.close();
        parts.current.clear();
      });
    };
  }, [dirtySurfaces, keepPart]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  return { status, error, flush, prime, forget, known, has, adopt, follow };
}
