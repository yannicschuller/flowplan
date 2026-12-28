"use client";
// A page's title saves while one types (#1408): a short pause after the
// last key, and at once when the field loses focus, the tab goes into the
// background or the page goes away (beforeunload and pagehide, with a
// keepalive request like the document body's components/editor.tsx
// persistOnLeave). Before, only the blur saved it, and a reload after
// typing lost the new title while the top bar said "Gespeichert".
import { useCallback, useEffect, useRef } from "react";
import { titleInField } from "@/lib/untitled";

export const TITLE_SAVE_DELAY = 600;

export type TitleSaveState = "saving" | "saved" | "failed";

// What is sent next, given what the field holds and what was saved last:
// an empty field stands for a page without a name (lib/untitled.ts), the
// saved title sends nothing.
export function titleToSend(value: string, saved: string, untitled: string): string | null {
  if (!value.trim()) return titleInField(saved) ? untitled : null;
  return value === saved ? null : value;
}

export function useTitleSave({
  pageId,
  title,
  untitled,
  onTitle,
  onState,
  delay = TITLE_SAVE_DELAY,
}: {
  pageId: string;
  // The title as the page has it now.
  title: string;
  // "Ohne Titel" in the reader's language, for an emptied field.
  untitled: string;
  // Saves the title of that page; null (or a rejection) means it failed.
  onTitle: (title: string, pageId: string) => unknown;
  // "Speichern …" while a change waits or travels, then saved or failed.
  onState?: (state: TitleSaveState) => void;
  delay?: number;
}) {
  // The title waiting to be sent, and for which page.
  const pending = useRef<{ pageId: string; title: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The last title sent (or the page's, when it changed elsewhere).
  const sent = useRef(title);
  const inflight = useRef(0);
  // The title on its way, until it is answered.
  const travelling = useRef<{ pageId: string; title: string } | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef({ pageId, untitled, onTitle, onState, delay });
  latest.current = { pageId, untitled, onTitle, onState, delay };
  // Another page: its own title is the saved one.
  const shownPage = useRef(pageId);
  if (shownPage.current !== pageId) {
    shownPage.current = pageId;
    sent.current = title;
  }
  useEffect(() => {
    if (pending.current === null && !inflight.current) sent.current = title;
  }, [title]);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const flush = useCallback(() => {
    clearTimer();
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    if (next.pageId === latest.current.pageId) sent.current = next.title;
    travelling.current = next;
    inflight.current++;
    // One after the other: an older title never lands after a newer one.
    chain.current = chain.current.then(async () => {
      let ok = true;
      try {
        ok = (await latest.current.onTitle(next.title, next.pageId)) !== null;
      } catch {
        ok = false;
      }
      inflight.current--;
      if (travelling.current === next) travelling.current = null;
      if (!ok) latest.current.onState?.("failed");
      else if (!inflight.current && pending.current === null) latest.current.onState?.("saved");
    });
  }, []);

  const change = useCallback(
    (value: string) => {
      clearTimer();
      const next = titleToSend(value, sent.current, latest.current.untitled);
      if (next === null) {
        // Back to what is saved: nothing waits any more.
        if (pending.current !== null) {
          pending.current = null;
          if (!inflight.current) latest.current.onState?.("saved");
        }
        return;
      }
      // A title still waiting for another page goes first.
      if (pending.current && pending.current.pageId !== latest.current.pageId) flush();
      pending.current = { pageId: latest.current.pageId, title: next };
      latest.current.onState?.("saving");
      timer.current = setTimeout(flush, latest.current.delay);
    },
    [flush],
  );

  // A title applied from elsewhere (the AI suggestion) wins over typing.
  const cancel = useCallback(() => {
    clearTimer();
    if (pending.current === null) return;
    pending.current = null;
    if (!inflight.current) latest.current.onState?.("saved");
  }, []);

  useEffect(() => {
    // The page goes: a request that outlives it. Sent already on
    // "beforeunload", while the page still runs, as the editor's
    // persistOnLeave does: one sent only on "pagehide" was lost about one
    // time in ten in Chromium when the next page came at once (CI,
    // tests/browser/title-save.spec.ts) – the page saw "pagehide" with the
    // new title waiting, yet the server never got it. "pagehide" stays for
    // the browsers without "beforeunload" (Safari on iOS) and the
    // back-forward cache; whichever comes first sends it, once.
    const gone = () => {
      // Also one on its way: the browser drops that request with the page.
      const next = pending.current ?? travelling.current;
      if (next === null) return;
      clearTimer();
      if (!navigator.onLine) return flush();
      pending.current = travelling.current = null;
      sent.current = next.title;
      const body = JSON.stringify({ action: "page.update", pageId: next.pageId, patch: { title: next.title } });
      void fetch("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })
        .then((r) => {
          // Still here (the leaving was called off): the top bar says so.
          if (r.ok) {
            if (!inflight.current && pending.current === null) latest.current.onState?.("saved");
          } else latest.current.onState?.("failed");
        })
        .catch(() => {});
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("beforeunload", gone);
    window.addEventListener("pagehide", gone);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", gone);
      window.removeEventListener("pagehide", gone);
      document.removeEventListener("visibilitychange", hidden);
      // Another page opens (or the header goes): what waits is saved now.
      flush();
    };
  }, [pageId, flush]);

  return { change, flush, cancel };
}
