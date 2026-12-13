"use client";
// Live content on page cards of the board: the first lines of the
// document (the hover-card summary, /api/pages/<id>/preview) on cards tall
// enough, and – on large cards in view (#549) – the whole document as
// read-only HTML (?full=1, modules/documents/ui/page-card-doc.tsx draws
// it). Kept per page and device; asked again after a minute, when the page
// was saved in this window (an editor beside the board, PAGE_SAVED_EVENT),
// and – for whole documents on screen – every 30 s and when the window
// comes back (others' edits), cheaply: the server answers 304 while the
// document is unchanged.
import { z } from "zod";
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { PAGE_SAVED_EVENT } from "@/modules/document-model/page-saved";

const previewText = z.string();
type Preview = { excerpt: string; at: number };
const cache = new Map<string, Preview>();
const pending = new Map<string, Promise<Preview | null>>();
function load(pageId: string) {
  const known = cache.get(pageId);
  if (known && Date.now() - known.at < 60_000) return Promise.resolve(known);
  let request = pending.get(pageId);
  if (!request) {
    request = fetch(`/api/pages/${pageId}/preview`, { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return null;
        const data: { excerpt?: unknown } = await response.json();
        const preview = { excerpt: previewText.safeParse(data.excerpt).data ?? "", at: Date.now() };
        if (pending.get(pageId) === request) cache.set(pageId, preview);
        return preview;
      })
      .catch(() => {
        console.warn("Whiteboard excerpt unavailable");
        return null;
      })
      .finally(() => {
        if (pending.get(pageId) === request) pending.delete(pageId);
      });
    pending.set(pageId, request);
  }
  return request;
}
// A page saved in this window: what is kept of it is old.
const listeners = new Set<(pageId: string) => void>();
let listening = false;
function onSaved(listener: (pageId: string) => void) {
  if (!listening && globalThis.window !== undefined) {
    listening = true;
    window.addEventListener(PAGE_SAVED_EVENT, (event) => {
      const pageId = previewText.safeParse("detail" in event ? event.detail : undefined).data;
      if (pageId === undefined) return;
      cache.delete(pageId);
      pending.delete(pageId);
      docRequests.delete(pageId);
      docs.forEach((_, key) => key === pageId && docs.set(key, { ...docs.get(key)!, at: 0 }));
      listeners.forEach((listener) => listener(pageId));
    });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function watchExcerpt(pageId: string, show: (value: Preview) => void) {
  let alive = true;
  const fetchIt = () => {
    load(pageId).then((preview) => {
      if (alive && preview && cache.get(pageId) === preview) show(preview);
    }).catch(() => console.warn("Whiteboard excerpt unavailable"));
  };
  fetchIt();
  const stop = onSaved((saved) => saved === pageId && fetchIt());
  return () => {
    alive = false;
    stop();
  };
}

export function CardExcerpt({ pageId }: { pageId: string }) {
  const [shown, setShown] = useState(() => ({ pageId, text: cache.get(pageId)?.excerpt || "" }));
  const text = shown.pageId === pageId ? shown.text : cache.get(pageId)?.excerpt;
  useSubscription(() => watchExcerpt(pageId, (preview) => setShown({ pageId, text: preview.excerpt })), [pageId]);
  return text ? <span className="wb-card-excerpt">{text}</span> : null;
}

// ---- the whole document (#549) ----
export type CardDocument =
  | { state: "loading" }
  | { state: "ready"; html: string }
  | { state: "encrypted" }
  | { state: "locked" }
  | { state: "denied" };
type KeptDocument = { doc: CardDocument; tag: string | null; at: number };
const docs = new Map<string, KeptDocument>();
const docRequests = new Map<string, Promise<KeptDocument>>();
// At most this many documents are kept (the oldest go first).
const KEPT_DOCUMENTS = 40;
function loadDocument(pageId: string, force = false): Promise<KeptDocument> {
  const known = docs.get(pageId);
  if (known && !force && Date.now() - known.at < 60_000) return Promise.resolve(known);
  let request = docRequests.get(pageId);
  if (!request) {
    request = fetch(`/api/pages/${pageId}/preview?full=1`, {
      cache: "no-store",
      credentials: "same-origin",
      headers: known?.tag ? { "If-None-Match": known.tag } : {},
    })
      .then(async (response): Promise<KeptDocument> => {
        if (response.status === 304 && known) return { ...known, at: Date.now() };
        if (!response.ok) return { doc: { state: "denied" }, tag: null, at: Date.now() };
        const data: { html?: unknown; encrypted?: unknown; locked?: unknown } = await response.json();
        const doc: CardDocument = data.encrypted
          ? { state: "encrypted" }
          : data.locked
            ? { state: "locked" }
            : { state: "ready", html: previewText.safeParse(data.html).data ?? "" };
        return { doc, tag: response.headers.get("ETag"), at: Date.now() };
      })
      // Offline or the server away: what was shown stays.
      .catch((): KeptDocument => known ?? { doc: { state: "denied" }, tag: null, at: Date.now() })
      .then((kept) => {
        if (docRequests.get(pageId) !== request) return kept;
        docs.delete(pageId);
        docs.set(pageId, kept);
        for (const key of docs.keys()) if (docs.size > KEPT_DOCUMENTS) docs.delete(key);
        return kept;
      })
      .finally(() => {
        if (docRequests.get(pageId) === request) docRequests.delete(pageId);
      });
    docRequests.set(pageId, request);
  }
  return request;
}
function watchDocument(pageId: string, show: (value: KeptDocument) => void) {
  let alive = true;
  let latest = 0;
  const fetchIt = (force = false) => {
    const version = ++latest;
    loadDocument(pageId, force).then((kept) => {
      if (!alive || version !== latest) return;
      show(kept);
    }).catch(() => console.warn("Whiteboard document preview unavailable"));
  };
  fetchIt();
  const stop = onSaved((saved) => saved === pageId && fetchIt(true));
  const timer = setInterval(() => document.visibilityState === "visible" && fetchIt(true), 30_000);
  const back = () => document.visibilityState === "visible" && fetchIt(true);
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  return () => {
    alive = false;
    stop();
    clearInterval(timer);
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
  };
}

// The document of a page card while it is shown large; refreshed as above.
export function useCardDocument(pageId: string): CardDocument {
  const [shown, setShown] = useState(() => ({ pageId, doc: docs.get(pageId)?.doc }));
  useSubscription(() => watchDocument(pageId, (kept) => {
    setShown((before) => before.pageId === pageId && before.doc && sameDocument(before.doc, kept.doc) ? before : { pageId, doc: kept.doc });
  }), [pageId]);
  return (shown.pageId === pageId ? shown.doc : docs.get(pageId)?.doc) ?? { state: "loading" };
}
const sameDocument = (a: CardDocument, b: CardDocument) =>
  a.state === b.state && (a.state !== "ready" || (b.state === "ready" && a.html === b.html));
