"use client";
// The folded records of a feed view in the browser (#981,
// modules/database-model/feed-folds.ts): taken from the database's page data, changed at once
// here, then stored in the account (command `database.feedFolds`). A
// failure (offline) keeps the change for this tab.
import { reportBackgroundError } from "./database-action";
import { useState } from "react";
import { api } from "@/modules/ui/ui/ui";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { feedViewFoldsOf, type FeedFolds, type FeedViewFolds } from "@/modules/database-model/feed-folds";

// Changes made in this tab, per database and view, ahead of database data
// that may still be cached from before.
const sessionFolds = new Map<string, FeedViewFolds>();
// One request after the other, so the last change is the one kept.
let queue: Promise<unknown> = Promise.resolve();

export function useFeedFolds(databaseId: string, viewId: string, stored: FeedViewFolds | undefined) {
  const key = `${databaseId}:${viewId}`;
  const [local, setLocal] = useState<{ key: string; folds: FeedViewFolds } | null>(null);
  const folds = local?.key === key ? local.folds : sessionFolds.get(key) ?? feedViewFoldsOf(stored);
  const change = (next: FeedViewFolds) => {
    sessionFolds.set(key, next);
    setLocal({ key, folds: next });
    // The kept copy of the database opens the feed the same way next time.
    const cache = appCache();
    const kept = cache.get<{ feedFolds?: FeedFolds }>(pageKey(databaseId));
    if (kept) {
      const before = kept.value.feedFolds ?? {};
      cache.set(
        pageKey(databaseId),
        { ...kept.value, feedFolds: { ...before, [viewId]: next } },
        { version: kept.version, policy: kept.persist ? "persist" : "memory" },
      );
    }
    queue = queue
      .then(() => api("/api/command", { action: "database.feedFolds", pageId: databaseId, viewId, folds: next }))
      .catch(reportBackgroundError);
  };
  return [folds, change] as const;
}
