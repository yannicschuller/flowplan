// Opens the dialog that takes the still pictures of Flowlets: from a block,
// and after a page was published (./flowlet-snapshots.ts).
import { openTakers, storedSnapshots, type SnapshotTaker } from "./flowlet-snapshots";

export async function openSnapshotDialog(takers: SnapshotTaker[], published = false) {
  const list = takers.filter((x) => x.blockId());
  if (!list.length) return;
  const { showSnapshotDialog } = await import("./flowlet-snapshot-dialog");
  showSnapshotDialog(list, published);
}
// After a page was published: its Flowlets that can give a still picture and
// have none yet.
export async function offerSnapshots(pageId: string) {
  const open = openTakers(pageId);
  if (!open.length) return;
  const stored = await storedSnapshots(pageId);
  await openSnapshotDialog(open.filter((x) => !stored.some((s) => s.blockId === x.blockId() && s.pluginId === x.pluginId)), true);
}
