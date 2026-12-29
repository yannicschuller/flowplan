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

export const shownView = (databaseId: string, stored: string | null | undefined) => opened.get(databaseId) ?? stored ?? null;

// The remembered view, else the database's standard view, else its first.
export const firstView = <V extends { id: string; default?: boolean }>(views: readonly V[], last: string | null): V =>
  views.find((v) => v.id === last) || views.find((v) => v.default) || views[0];

// `viewId`: the view shown now. The one the database opened with is not
// stored: only a change is.
export function useRememberView(databaseId: string, viewId: string, on: boolean) {
  const last = useRef(viewId);
  useEffect(() => {
    if (!on || last.current === viewId) return;
    last.current = viewId;
    opened.set(databaseId, viewId);
    const cache = appCache();
    const kept = cache.get<Record<string, unknown>>(pageKey(databaseId));
    if (kept) cache.set(pageKey(databaseId), { ...kept.value, lastView: viewId }, { version: kept.version, policy: kept.persist ? "persist" : "memory" });
    queue = queue.then(() => api("/api/command", { action: "database.lastView", pageId: databaseId, viewId })).catch(() => {});
  }, [databaseId, viewId, on]);
}
