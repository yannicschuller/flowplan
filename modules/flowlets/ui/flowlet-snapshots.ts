// The still pictures of the Flowlets on the page being shown (#1318,
// modules/flowlets/flowlet-snapshots.ts), in the browser: which blocks can be asked for
// one right now, what is stored, for the dialog that takes them
// (./flowlet-snapshot-offer.ts opens it). A picture
// is only ever taken after that dialog named who will see it and showed it
// (modules/flowlets/ui/flowlet-snapshot-dialog.tsx).
import { snapshotFigure, type FlowletSnapshot } from "@/modules/document-model/flowlet-snapshot";
import { tr } from "@/modules/i18n/locale-tag";

export type StoredSnapshot = { blockId: string; pluginId: string; blockType: string; takenAt: number; html: string };
export type SnapshotTaker = {
  pageId: string;
  rowId?: string;
  // Gives the block an id when it has none yet.
  blockId: () => string;
  pluginId: string;
  // The version the block is pinned to.
  version?: string;
  blockType: string;
  name: string;
  // Asks the frame; null when the Flowlet has none to give.
  take: () => Promise<FlowletSnapshot | null>;
  // Stored or removed: the block shows it.
  changed: () => void;
};
// Blocks with an open frame, edit rights and the approved grant.
const takers = new Set<SnapshotTaker>();
// Those of a page, not of a record, that can be asked now.
export const openTakers = (pageId: string) => [...takers].filter((x) => x.pageId === pageId && !x.rowId && x.blockId());
export function registerTaker(taker: SnapshotTaker) {
  takers.add(taker);
  return () => {
    takers.delete(taker);
  };
}

const cache = new Map<string, { at: number; list: Promise<StoredSnapshot[]> }>();
const keyOf = (pageId: string, rowId?: string) => `${pageId}/${rowId || ""}`;
export function storedSnapshots(pageId: string, rowId?: string): Promise<StoredSnapshot[]> {
  const key = keyOf(pageId, rowId);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 60_000) return cached.list;
  const none: StoredSnapshot[] = [];
  const list = fetch(`/api/flowlets/snapshots?page=${encodeURIComponent(pageId)}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { snapshots: [] }))
    .then((data: { snapshots?: StoredSnapshot[] }) => data.snapshots || [])
    .catch(() => none);
  cache.set(key, { at: Date.now(), list });
  return list;
}
export const forgetSnapshots = (pageId: string, rowId?: string) => {
  cache.delete(keyOf(pageId, rowId));
};

export const snapshotWords = () => ({ only: tr("Nur in Flowplan", "Only in Flowplan"), taken: (day: string) => tr(`Standbild vom ${day}`, `Still picture from ${day}`) });
export const figureOf = (name: string, snapshot: FlowletSnapshot | null, at = Date.now()) =>
  snapshotFigure({ name, snapshot, day: new Date(at).toISOString().slice(0, 10), words: snapshotWords() });

