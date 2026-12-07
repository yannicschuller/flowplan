"use client";
// The folded records of a feed view in the browser (#981,
// lib/feed-folds.ts): taken from the database's page data, changed at once
// here, then stored in the account (command `database.feedFolds`). A
// failure (offline) keeps the change for this tab.
import { useState } from "react";
import { api } from "./ui";
import { appCache, pageKey } from "@/lib/swr-cache";
import { feedViewFoldsOf, type FeedFolds, type FeedViewFolds } from "@/lib/feed-folds";

// Changes made in this tab, per database and view, ahead of database data
// that may still be cached from before.
const sessionFolds = new Map<string, FeedViewFolds>();
// One request after the other, so the last change is the one kept.
let queue: Promise<unknown> = Promise.resolve();

export function useFeedFolds(databaseId: string, viewId: string, stored: FeedViewFolds | undefined) {
  const key = `${databaseId}:${viewId}`;
  const [local, setLocal] = useState<FeedViewFolds | null>(null);
  const folds = local ?? sessionFolds.get(key) ?? feedViewFoldsOf(stored);
  const change = (next: FeedViewFolds) => {
    sessionFolds.set(key, next);
    setLocal(next);
    // The kept copy of the database opens the feed the same way next time.
    const cache = appCache();
    const kept = cache.get<Record<string, unknown>>(pageKey(databaseId));
    if (kept) {
      const before = (kept.value.feedFolds as FeedFolds | undefined) ?? {};
      cache.set(
        pageKey(databaseId),
        { ...kept.value, feedFolds: { ...before, [viewId]: next } },
        { version: kept.version, policy: kept.persist ? "persist" : "memory" },
      );
    }
    queue = queue
      .then(() => api("/api/command", { action: "database.feedFolds", pageId: databaseId, viewId, folds: next }))
      .catch(() => {});
  };
  return [folds, change] as const;
}
