"use client";
// An open file viewer is a step of the tab's history (#1639), as the
// related record's overlay is (modules/databases/ui/related-record.tsx): an entry with
// the same address, so Back – the browser's button, the swipe on a phone –
// closes the viewer and leaves the page where it was; closing it any other
// way goes back to the entry before, so no step stays behind. In the apps
// back closes the viewer as Escape does (modules/settings-kit/app-back.ts), which ends here
// too. Used like useState by whoever shows a viewer: a value opens it, null
// closes it.
import { useCallback, useRef, useState, type RefObject } from "react";
import { onRelatedEntry, pushRelatedEntry } from "@/modules/ui/related-record";
import { useSubscription } from "./effects";

// history.back() takes effect a moment later: what adds an entry right after
// a viewer closed (the next viewer, a page) waits for it, or it would be the
// one that is left.
let leaving: Promise<void> | null = null;
function leaveEntry() {
  leaving = new Promise((resolve) => {
    const done = () => {
      window.removeEventListener("popstate", left);
      clearTimeout(timer);
      leaving = null;
      resolve();
    };
    // After the other listeners of this step.
    const left = () => {
      setTimeout(done);
    };
    const timer = setTimeout(done, 1000);
    window.addEventListener("popstate", left);
  });
  window.history.back();
}
export const viewerEntryLeft = () => leaving ?? Promise.resolve();

// Asked before Back closes the viewer (unsaved ink on a PDF is saved
// first); false keeps it open.
export type BeforeBack = RefObject<(() => Promise<boolean>) | null>;

// Told once a viewer is closed (the dialog of a file's versions waits for it).
export const VIEWER_CLOSED_EVENT = "flowplan:viewer-closed";

export function useViewerEntry<T>(beforeBack?: BeforeBack) {
  const [value, setValue] = useState<T | null>(null);
  const open = value !== null;
  useSubscription(() => {
    if (!open) return () => undefined;
    return () => {
      window.dispatchEvent(new Event(VIEWER_CLOSED_EVENT));
    };
  }, [open]);
  // The open viewer's entry ("" while closed), and whether it is there yet.
  const token = useRef("");
  const entered = useRef(false);
  const set = useCallback((next: T | null) => {
    setValue(next);
    const own = token.current;
    if (next === null) {
      token.current = "";
      if (onRelatedEntry(window.history, own)) leaveEntry();
      return;
    }
    // Another file while one is open takes its entry.
    if (own && (!entered.current || onRelatedEntry(window.history, own))) return;
    const fresh = Math.random().toString(36).slice(2);
    token.current = fresh;
    entered.current = false;
    const enter = () => {
      if (token.current !== fresh) return;
      pushRelatedEntry(window.history, fresh);
      entered.current = true;
    };
    if (leaving) leaving.then(enter).catch(console.error);
    else enter();
  }, []);
  useSubscription(() => {
    let asking = false;
    // Back, or a link in the viewer that led elsewhere.
    const moved = async () => {
      const own = token.current;
      if (!own || !entered.current || asking || onRelatedEntry(window.history, own)) return;
      const ask = beforeBack?.current;
      if (ask) {
        asking = true;
        const leave = await ask().catch(() => false);
        asking = false;
        if (token.current !== own) return;
        if (!leave) {
          pushRelatedEntry(window.history, own);
          return;
        }
      }
      token.current = "";
      setValue(null);
    };
    window.addEventListener("popstate", moved);
    window.addEventListener("hashchange", moved);
    return () => {
      window.removeEventListener("popstate", moved);
      window.removeEventListener("hashchange", moved);
      const own = token.current;
      token.current = "";
      if (onRelatedEntry(window.history, own)) leaveEntry();
    };
  }, [beforeBack]);
  return [value, set] as const;
}
