// The order of a record's feed (modules/screens/ui/record-activity.tsx "Aktivität"
// and "Verlauf", #1091, #1440), oldest first and the same on every load:
// changes and comments carry whole seconds, so several often share one time.
// On a tie the creation comes first, then source by source in the order the
// entries were written, the key last. modules/databases/row-activity.ts pages the changes
// in the same order, newest first. Pure, tested in tests/record-feed.test.ts.
const SOURCES = ["activity", "comment", "entry", "serial", "mail", "linked", "task"] as const;
export type FeedSource = (typeof SOURCES)[number];
export type FeedPlace = {
  at: number;
  key: string;
  source: FeedSource;
  // The place among the entries of its source: written earlier, smaller.
  seq?: number;
  // The record's creation.
  created?: boolean;
};

export const compareFeed = (a: FeedPlace, b: FeedPlace) =>
  a.at - b.at ||
  Number(!!b.created) - Number(!!a.created) ||
  SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source) ||
  (a.seq ?? 0) - (b.seq ?? 0) ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
