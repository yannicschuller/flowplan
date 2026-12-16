"use client";
// The text comment threads as the browser reads them: the panel below the
// document (inline-comments.tsx) and the comments panel on the right
// (comment-hub.tsx, comment-hub-reply.tsx).
import { liveOpenFor, THREADS_EVENT, threadsKey } from "@/modules/editor-kit/live-state";

const POLL_MS = 5000;
// With the document's live channel open, a written thread arrives as its
// signal; the full check then runs only this often.
const LIVE_POLL_MS = 60_000;

// GET /api/threads: the threads of a document or record, `threadId` complete
// and the others as summaries.
export function threadsUrl(pageId: string, rowId?: string, threadId?: string | null) {
  return `/api/threads?page=${pageId}${rowId ? `&row=${rowId}` : ""}${threadId ? `&thread=${threadId}` : ""}`;
}

// Keeps a list of threads current: `load(true)` at once on the live
// channel's signal, `load(false)` on the regular check while the tab is
// visible and online. Returns the function that stops it.
export function watchThreads(pageId: string, rowId: string | undefined, load: (signalled: boolean) => void) {
  let last = Date.now();
  const interval = setInterval(() => {
    if (!navigator.onLine || document.hidden) return;
    if (liveOpenFor(pageId, rowId) && Date.now() - last < LIVE_POLL_MS) return;
    last = Date.now();
    load(false);
  }, POLL_MS);
  const signal = (event: Event) => {
    if (!(event instanceof CustomEvent) || event.detail !== threadsKey(pageId, rowId)) return;
    last = Date.now();
    load(true);
  };
  window.addEventListener(THREADS_EVENT, signal);
  return () => {
    clearInterval(interval);
    window.removeEventListener(THREADS_EVENT, signal);
  };
}
