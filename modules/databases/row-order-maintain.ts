import { all, one, run, nowText } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import {
  MAX_ORDERED_ROWS,
  mapGroupRowOrder,
  orderedRowIds,
} from "@/modules/database-model/row-order";
import type { Row, View, Field } from "@/modules/shared/types";

export async function records(pageId: string) {
  return (await all<Omit<Row, "cells"> & { cells: string }>(
    "SELECT * FROM rows WHERE page_id=? ORDER BY position",
    pageId,
  )).map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
}
export async function schema(pageId: string): Promise<{ fields: Field[]; views: View[]; version: number }> {
  const d = await one<{ fields: string; views: string; version: number }>(
    "SELECT fields,views,version FROM databases WHERE page_id=?",
    pageId,
  );
  if (!d) throw new HttpError(400, "Datenbank fehlt.");
  return {
    fields: JSON.parse(d.fields),
    views: JSON.parse(d.views),
    version: d.version,
  };
}
export async function save(pageId: string, views: View[]) {
  if (views.some((v) => (v.rowOrder?.length || 0) > MAX_ORDERED_ROWS))
    throw new HttpError(413, "Zu viele Einträge für die manuelle Reihenfolge.");
  await run(
    "UPDATE databases SET views=?,version=version+1 WHERE page_id=?",
    JSON.stringify(views),
    pageId,
  );
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
}
// Called after deletes/duplicates, inside the same command transaction.
export async function maintainRowOrders(
  pageId: string,
  copies?: Map<string, string>,
) {
  const d = await schema(pageId);
  // Without a manual order nothing depends on the records: a delete in a
  // large database must not read all of them.
  if (!d.views.some((v) => v.rowOrder || v.groupRowOrder)) return;
  // Every record of the database, but never its cells; ties at a position in
  // the order of the records themselves (modules/database-model/ui/page-rows.ts).
  const rows = await all<Pick<Row, "id" | "position">>(
      "SELECT id,position FROM rows WHERE page_id=? ORDER BY position,id",
      pageId,
    ),
    ids = new Set(rows.map((r) => r.id)),
    copied = new Set(copies?.values());
  const views = d.views.map((v) => {
    if (v.groupRowOrder)
      v = {
        ...v,
        groupRowOrder: mapGroupRowOrder(v.groupRowOrder, (order) =>
          copies
            ? order.flatMap((r) => (copies.has(r) ? [r, copies.get(r)!] : [r]))
            : order.filter((r) => ids.has(r)),
        ),
      };
    if (!v.rowOrder) return v;
    return {
      ...v,
      rowOrder: copies
        ? orderedRowIds(
            rows.filter((r) => !copied.has(r.id)),
            v,
          ).flatMap((r) => (copies.has(r) ? [r, copies.get(r)!] : [r]))
        : v.rowOrder.filter((r) => ids.has(r)),
    };
  });
  if (JSON.stringify(views) !== JSON.stringify(d.views)) await save(pageId, views);
}
