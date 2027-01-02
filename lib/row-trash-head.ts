// What the trash's lists, the rights of a deleted record and emptying the
// trash need of a record in row_trash: who may see it and which sub-pages
// went with it. Its payload also holds the text and every kept version –
// megabytes per long record – and is read only to restore it. In a table of
// its own (row_trash_heads): SQLite reads all of a payload to get to a
// column behind it. A record trashed without one (by an older version) gives
// it from its payload, one payload at a time, until the retention worker has
// written it.
import { all, one, run } from "./db";
import type { RowGrant } from "./row-access";
import type { TrashedSubPages } from "./record-pages";

export type TrashHead = {
  row: { id: string; access: string; created_by: string | null };
  grants: RowGrant[];
  subPages?: TrashedSubPages;
  // Titled by linked records: which ones, for lib/row-trash.ts to name to
  // each reader of the trash those they may read. Records trashed by an older
  // version have none and keep the title stored with them.
  linked?: { relationPage?: string; ids: unknown[] };
};
export const trashHead = (payload: { row: Record<string, unknown>; grants?: RowGrant[]; subPages?: TrashedSubPages }): TrashHead => ({
  row: {
    id: String(payload.row.id),
    access: String(payload.row.access || "inherit"),
    created_by: (payload.row.created_by as string | null) ?? null,
  },
  grants: payload.grants || [],
  ...(payload.subPages ? { subPages: payload.subPages } : {}),
});
const fromPayload = async (id: string) => {
  const found = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", id);
  return found ? trashHead(JSON.parse(found.payload)) : null;
};
// For rows of TRASH_WITH_HEADS; null when the record left the trash meanwhile.
export const TRASH_WITH_HEADS = "row_trash t LEFT JOIN row_trash_heads h ON h.id=t.id";
export const readTrashHead = async (r: { id: string; head: string | null }): Promise<TrashHead | null> =>
  r.head ? (JSON.parse(r.head) as TrashHead) : await fromPayload(r.id);
// `missing`: only when it has none – one written meanwhile (restored and
// deleted again, with other rights) is the newer one.
export const keepTrashHead = async (id: string, head: TrashHead, missing = false) =>
  await run(
    `INSERT INTO row_trash_heads(id,head) SELECT id,? FROM row_trash WHERE id=? ON CONFLICT(id) DO ${missing ? "NOTHING" : "UPDATE SET head=excluded.head"}`,
    JSON.stringify(head),
    id,
  );
export async function keepMissingTrashHeads() {
  for (const { id } of await all<{ id: string }>("SELECT t.id FROM row_trash t WHERE NOT EXISTS(SELECT 1 FROM row_trash_heads h WHERE h.id=t.id)")) {
    const head = await fromPayload(id);
    if (head) await keepTrashHead(id, head, true);
    // Megabytes each: other requests go first between two.
    await new Promise((resolve) => setImmediate(resolve));
  }
}
