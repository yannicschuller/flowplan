"use client";
// The view of a database the person had open last (lib/page-view-prefs.ts):
// kept in the account like the folded records of a feed (feed-folds.ts), so
// the database opens there next time on every device. A failure (offline)
// keeps it for this tab.
import { useEffect, useRef } from "react";
import { api } from "./ui";
import { appCache, pageKey } from "@/lib/swr-cache";

// Views opened in this tab, ahead of page data cached from before.
const opened = new Map<string, string>();
// One request after the other, so the last view is the one kept.
let queue: Promise<unknown> = Promise.resolve();

// A view the server has not confirmed yet: a reload right after the change
// cuts the request off, so this tab keeps it and sends it again.
const PENDING = "flowplan.lastView.";
const pending = {
  get(databaseId: string) {
    try {
      return sessionStorage.getItem(PENDING + databaseId);
    } catch {
      return null;
    }
  },
  set(databaseId: string, viewId: string) {
    try {
      sessionStorage.setItem(PENDING + databaseId, viewId);
    } catch {}
  },
  done(databaseId: string, viewId: string) {
    try {
      if (sessionStorage.getItem(PENDING + databaseId) === viewId) sessionStorage.removeItem(PENDING + databaseId);
    } catch {}
  },
};
function send(databaseId: string, viewId: string) {
  queue = queue
    .then(() => api("/api/command", { action: "database.lastView", pageId: databaseId, viewId }))
    .then(() => pending.done(databaseId, viewId))
    .catch(() => {});
}

export const shownView = (databaseId: string, stored: string | null | undefined) => opened.get(databaseId) ?? pending.get(databaseId) ?? stored ?? null;

// The remembered view, else the database's standard view, else its first.
export const firstView = <V extends { id: string; default?: boolean }>(views: readonly V[], last: string | null): V =>
  views.find((v) => v.id === last) || views.find((v) => v.default) || views[0];

// The database opens in this view next time.
export function keepView(databaseId: string, viewId: string) {
  opened.set(databaseId, viewId);
  const cache = appCache();
  const kept = cache.get<Record<string, unknown>>(pageKey(databaseId));
  if (kept) cache.set(pageKey(databaseId), { ...kept.value, lastView: viewId }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
  pending.set(databaseId, viewId);
  send(databaseId, viewId);
}

// `viewId`: the view shown now. The one the database opened with is not
// stored: only a change is.
export function useRememberView(databaseId: string, viewId: string, on: boolean) {
  const last = useRef(viewId);
  useEffect(() => {
    if (on && !opened.has(databaseId) && pending.get(databaseId) === viewId) {
      opened.set(databaseId, viewId);
      send(databaseId, viewId);
    }
    // Only for the view the database opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [databaseId, on]);
  useEffect(() => {
    if (!on || last.current === viewId) return;
    last.current = viewId;
    // Kept already when a tab was clicked.
    if (opened.get(databaseId) !== viewId) keepView(databaseId, viewId);
  }, [databaseId, viewId, on]);
}
