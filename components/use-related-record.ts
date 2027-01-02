"use client";
// The state of a record's overlay (components/related-record.tsx), apart from
// its dialog: components/record-over-host.tsx is on every page and loads the
// dialog with the first record.
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveTo } from "@/lib/history-nav";
import { holdsOver, mayLeaveOver } from "@/lib/leave-guard";
import { pageLocationHash } from "@/lib/page-location";
import { onRelatedEntry, pushRelatedEntry } from "@/lib/related-record";

export type RelatedTarget = { pageId: string; rowId: string };
type Open = RelatedTarget & { token: string };

// The overlay's state for one view: open(), close() (Back, the dialog's
// close button, Escape, dragging the sheet down) and openInDatabase().
export function useRelatedRecord() {
  const [target, setTarget] = useState<Open | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const current = useRef<Open | null>(null);
  current.current = target;
  useEffect(() => {
    if (!target) return;
    // Back (or forward) away from the overlay's entry closes it; a link
    // inside the record (backlinks, mentions) leads elsewhere and closes it.
    const pop = () => {
      if (onRelatedEntry(history, target.token)) return;
      if (!holdsOver()) return setTarget(null);
      // A file is still on its way into it. Gone back already: staying makes
      // its entry anew.
      void mayLeaveOver().then((leave) => (leave ? setTarget(null) : pushRelatedEntry(history, target.token)));
    };
    const leave = () => setTarget(null);
    window.addEventListener("popstate", pop);
    window.addEventListener("hashchange", leave);
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("hashchange", leave);
    };
  }, [target]);
  const open = useCallback((next: RelatedTarget, from?: HTMLElement | null) => {
    opener.current = from || null;
    const token = Math.random().toString(36).slice(2);
    // Another record from inside the overlay takes its entry.
    const previous = current.current;
    pushRelatedEntry(history, token, !!previous && onRelatedEntry(history, previous.token));
    setTarget({ ...next, token });
  }, []);
  const close = useCallback(() => {
    const open = current.current;
    if (!open) return;
    setTarget(null);
    if (onRelatedEntry(history, open.token)) history.back();
    const back = opener.current;
    requestAnimationFrame(() => {
      if (back?.isConnected) back.focus();
    });
  }, []);
  // full: as a page of its own ("Als Seite öffnen", #231).
  const openInDatabase = useCallback((full?: boolean) => {
    const open = current.current;
    if (!open) return;
    if (holdsOver()) return void mayLeaveOver().then((leave) => leave && openInDatabase(full));
    setTarget(null);
    // In place of the overlay's entry: Back from the database returns to
    // the view the record was opened from.
    leaveTo(pageLocationHash({ pageId: open.pageId, rowId: open.rowId, full: full === true }), onRelatedEntry(history, open.token) ? "replace" : "push");
  }, []);
  return { target, open, close, openInDatabase };
}
