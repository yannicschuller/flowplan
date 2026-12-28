"use client";
// A page's title saves while one types (#1408): a short pause after the
// last key, and at once when the field loses focus, the tab goes into the
// background or the page goes away (beforeunload and pagehide, with a
// keepalive request like the document body's modules/screens/ui/editor.tsx
// persistOnLeave). Before, only the blur saved it, and a reload after
// typing lost the new title while the top bar said "Gespeichert".
import { useRef, useState } from "react";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";

export const TITLE_SAVE_DELAY = 600;

export type TitleSaveState = "saving" | "saved" | "failed";
// Saves the title of that page; null (or a rejection) means it failed.
export type SaveTitle = (title: string, pageId: string) => Promise<CommandAnswer>;

// What is sent next, given what the field holds and what was saved last:
// an empty title or the saved one sends nothing.
export function titleToSend(value: string, saved: string): string | null {
  if (!value.trim() || value === saved) return null;
  return value;
}

type TitleField = {
  pageId: string;
  // The title as the page has it now.
  title: string;
  onTitle: SaveTitle;
  // "Speichern …" while a change waits or travels, then saved or failed.
  onState?: (state: TitleSaveState) => void;
  delay: number;
};

// The saves of one title field. `show` tells it what the field shows now.
export function createTitleSaver(first: TitleField) {
  let field = first;
  // The title waiting to be sent, and for which page.
  let pending: { pageId: string; title: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The last title sent (or the page's, when it changed elsewhere).
  let sent = first.title;
  // The last title known to be saved: what a failed one falls back to, so
  // typing it again sends it again.
  let kept = first.title;
  // The newest request: only its failure takes `sent` back, and only its
  // outcome is what the top bar says in the end.
  let newest = 0;
  let newestFailed = false;
  // The request `kept` comes from: an older one that ends later changes nothing.
  let keptBy = 0;
  let inflight = 0;
  // The title on its way, until it is answered.
  let travelling: { pageId: string; title: string } | null = null;
  let chain = Promise.resolve();

  // A request came back.
  const settle = (next: { pageId: string; title: string }, request: number, ok: boolean) => {
    inflight--;
    // A title of the page shown before fails on its own.
    let failed = !ok;
    if (next.pageId === field.pageId) {
      if (ok && request > keptBy) {
        kept = next.title;
        keptBy = request;
      }
      if (request === newest) newestFailed = !ok;
      if (newestFailed) sent = kept;
      failed = newestFailed;
    }
    if (failed) field.onState?.("failed");
    else if (!inflight && pending === null) field.onState?.("saved");
  };

  const save = async (next: { pageId: string; title: string }, request: number) => {
    let ok = true;
    try {
      ok = (await field.onTitle(next.title, next.pageId)) !== null;
    } catch (cause) {
      console.warn("Saving a page title failed", cause);
      ok = false;
    }
    if (travelling === next) travelling = null;
    settle(next, request, ok);
  };

  const flush = () => {
    clearTimeout(timer);
    const waiting = pending;
    if (waiting === null) return;
    pending = null;
    if (waiting.pageId === field.pageId) sent = waiting.title;
    travelling = waiting;
    inflight++;
    const request = ++newest;
    newestFailed = false;
    // One after the other: an older title never lands after a newer one.
    chain = chain.then(() => save(waiting, request));
  };

  // Nothing waits any more.
  const drop = () => {
    clearTimeout(timer);
    if (pending === null) return;
    pending = null;
    if (!inflight) field.onState?.("saved");
  };

  return {
    show(next: TitleField) {
      const other = next.pageId !== field.pageId;
      // What waits for the page shown before is saved now.
      if (other) flush();
      const renamed = next.title !== field.title;
      field = next;
      // Another page: its own title is the saved one. The same page renamed
      // elsewhere: also, unless a change waits or travels.
      if (other || (renamed && pending === null && !inflight)) sent = kept = next.title;
    },
    change(value: string) {
      // A title still waiting for another page goes first.
      if (pending && pending.pageId !== field.pageId) flush();
      const title = titleToSend(value, sent);
      // Back to what is saved (or empty).
      if (title === null) return drop();
      clearTimeout(timer);
      pending = { pageId: field.pageId, title };
      field.onState?.("saving");
      timer = setTimeout(flush, field.delay);
    },
    flush,
    // A title applied from elsewhere (the AI suggestion) wins over typing.
    cancel: drop,
    // The page goes: a request that outlives it. Sent already on
    // "beforeunload", while the page still runs, as the editor's
    // persistOnLeave does: one sent only on "pagehide" was lost about one
    // time in ten in Chromium when the next page came at once (CI,
    // tests/browser/title-save.spec.ts) – the page saw "pagehide" with the
    // new title waiting, yet the server never got it. "pagehide" stays for
    // the browsers without "beforeunload" (Safari on iOS) and the
    // back-forward cache; whichever comes first sends it, once.
    leave() {
      // Also one on its way: the browser drops that request with the page.
      const next = pending ?? travelling;
      if (next === null) return;
      if (!navigator.onLine) return flush();
      clearTimeout(timer);
      pending = travelling = null;
      if (next.pageId === field.pageId) sent = next.title;
      const body = JSON.stringify({ action: "page.update", pageId: next.pageId, patch: { title: next.title } });
      inflight++;
      const request = ++newest;
      newestFailed = false;
      const send = async () => {
        let ok = false;
        try {
          ok = (await fetch("/api/command", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })).ok;
        } catch (cause) {
          console.warn("Saving a page title on leaving failed", cause);
        }
        // Still here (the leaving was called off): the top bar says so.
        settle(next, request, ok);
      };
      send().catch(console.error);
    },
  };
}

export function useTitleSave({ pageId, title, onTitle, onState, delay = TITLE_SAVE_DELAY }: Omit<TitleField, "delay"> & { delay?: number }) {
  const [saver] = useState(() => createTitleSaver({ pageId, title, onTitle, onState, delay }));
  // Before paint: no key reaches the field of a new page earlier.
  const shown = useRef<TitleField | null>(null);
  useLayoutSync(() => {
    shown.current = { pageId, title, onTitle, onState, delay };
    saver.show(shown.current);
  }, [saver, pageId, title, onTitle, onState, delay]);

  useSubscription(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") saver.flush();
    };
    window.addEventListener("beforeunload", saver.leave);
    window.addEventListener("pagehide", saver.leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", saver.leave);
      window.removeEventListener("pagehide", saver.leave);
      document.removeEventListener("visibilitychange", hidden);
      // The header goes: what waits is saved now.
      saver.flush();
    };
  }, [saver]);

  return { change: saver.change, flush: saver.flush, cancel: saver.cancel };
}
