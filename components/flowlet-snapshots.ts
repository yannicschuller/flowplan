// The still pictures of the Flowlets on the page being shown (#1318,
// lib/flowlet-snapshots.ts), in the browser: which blocks can be asked for
// one right now, what is stored, and the dialog that takes them. A picture
// is only ever taken after that dialog named who will see it and showed it
// (components/flowlet-snapshot-dialog.tsx).
import { snapshotFigure, type FlowletSnapshot } from "@/lib/flowlet-snapshot";
import { tr } from "@/lib/locale-tag";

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
export function registerTaker(taker: SnapshotTaker) {
  takers.add(taker);
  return () => void takers.delete(taker);
}

const cache = new Map<string, { at: number; list: Promise<StoredSnapshot[]> }>();
const keyOf = (pageId: string, rowId?: string) => `${pageId}/${rowId || ""}`;
export function storedSnapshots(pageId: string, rowId?: string): Promise<StoredSnapshot[]> {
  const key = keyOf(pageId, rowId);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 60_000) return cached.list;
  const list = fetch(`/api/flowlets/snapshots?page=${encodeURIComponent(pageId)}${rowId ? `&row=${encodeURIComponent(rowId)}` : ""}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { snapshots: [] }))
    .then((data: { snapshots?: StoredSnapshot[] }) => data.snapshots || [])
    .catch(() => [] as StoredSnapshot[]);
  cache.set(key, { at: Date.now(), list });
  return list;
}
export const forgetSnapshots = (pageId: string, rowId?: string) => void cache.delete(keyOf(pageId, rowId));

export const snapshotWords = () => ({ only: tr("Nur in Flowplan", "Only in Flowplan"), taken: (day: string) => tr(`Standbild vom ${day}`, `Still picture from ${day}`) });
export const figureOf = (name: string, snapshot: FlowletSnapshot | null, at = Date.now()) =>
  snapshotFigure({ name, snapshot, day: new Date(at).toISOString().slice(0, 10), words: snapshotWords() });

export async function openSnapshotDialog(takers: SnapshotTaker[], published = false) {
  const list = takers.filter((x) => x.blockId());
  if (!list.length) return;
  const { showSnapshotDialog } = await import("./flowlet-snapshot-dialog");
  showSnapshotDialog(list, published);
}
// After a page was published: its Flowlets that can give a still picture and
// have none yet.
export async function offerSnapshots(pageId: string) {
  const open = [...takers].filter((x) => x.pageId === pageId && !x.rowId && x.blockId());
  if (!open.length) return;
  const stored = await storedSnapshots(pageId);
  await openSnapshotDialog(open.filter((x) => !stored.some((s) => s.blockId === x.blockId() && s.pluginId === x.pluginId)), true);
}
