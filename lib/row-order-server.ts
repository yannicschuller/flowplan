import { z } from "zod";
import { all, one, run, nowText } from "./db";
import { HttpError } from "./auth";
import { isGuest, requirePage } from "./permissions";
import { databaseSettings } from "./database-settings";
import { assertRowAccess, visibleRows } from "./row-access";
import { hiddenFieldsFor, HIDDEN_FIELD_MESSAGE, stripCells } from "./field-access";
import { relatedForView } from "./related-data";
import { queryRows } from "./database";
import { cellColumns } from "./database-query";
import {
  databaseGroups,
  groupCellValue,
  groupingField,
  subgroupingField,
  databaseSubgroups,
} from "./database-groups";
import { validateCellPatch } from "./database-operations";
import {
  MAX_ORDERED_ROWS,
  mapGroupRowOrder,
  orderedGroupRows,
  orderedRowIds,
} from "./row-order";
import type { Identity, Page, Row, View, Field } from "./types";
import { rowChanged } from "./automations";
async function records(pageId: string) {
  return (await all<Omit<Row, "cells"> & { cells: string }>(
    "SELECT * FROM rows WHERE page_id=? ORDER BY position",
    pageId,
  )).map((r) => ({ ...r, cells: JSON.parse(r.cells) }) as Row);
}
type Place = Pick<Row, "id" | "position" | "cells">;
// Where the records stand, with only the cells of these properties: moving
// one record reads neither the texts nor the other values of all of them.
async function places(pageId: string, fields: Field[]): Promise<Place[]> {
  const columns = cellColumns(fields.map((f) => f.id));
  if (columns === null) return await records(pageId);
  return (await all<{ id: string; position: number } & Record<string, string | null>>(
    `SELECT r.id,r.position${columns} FROM rows r WHERE r.page_id=? ORDER BY r.position`,
    pageId,
  )).map((r) => ({
    id: r.id,
    position: r.position,
    cells: Object.fromEntries(fields.flatMap((f, i) => (typeof r[`c${i}`] === "string" ? [[f.id, JSON.parse(r[`c${i}`]!)]] : []))),
  }));
}
async function schema(pageId: string) {
  const d = await one<{ fields: string; views: string; version: number }>(
    "SELECT fields,views,version FROM databases WHERE page_id=?",
    pageId,
  );
  if (!d) throw new HttpError(400, "Datenbank fehlt.");
  return {
    fields: JSON.parse(d.fields) as Field[],
    views: JSON.parse(d.views) as View[],
    version: d.version,
  };
}
async function save(pageId: string, views: View[]) {
  if (views.some((v) => (v.rowOrder?.length || 0) > MAX_ORDERED_ROWS))
    throw new HttpError(413, "Zu viele Einträge für die manuelle Reihenfolge.");
  await run(
    "UPDATE databases SET views=?,version=version+1 WHERE page_id=?",
    JSON.stringify(views),
    pageId,
  );
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
}
export async function validateViewRowOrders(pageId: string, views: View[]) {
  const ids = new Set(
    (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pageId)).map(
      (r) => r.id,
    ),
  );
  for (const v of views)
    if (v.rowOrder?.some((r) => !ids.has(r)))
      throw new HttpError(
        400,
        "Reihenfolge enthält einen fremden oder gelöschten Eintrag.",
      );
}
// Called after deletes/duplicates, inside the same command transaction.
export async function maintainRowOrders(
  pageId: string,
  copies?: Map<string, string>,
) {
  const d = await schema(pageId);
  // Most views have no order of their own: nothing to read then.
  if (!d.views.some((v) => v.rowOrder || v.groupRowOrder)) return;
  const rows = await all<Pick<Row, "id" | "position">>("SELECT id,position FROM rows WHERE page_id=? ORDER BY position", pageId),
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
// A swimlane (subgroup) of a grouped view by its key. The lanes run across
// all columns, so they come from all of the view's records (and the
// property's options) – not only from those in the target column: a card
// dropped into an empty cell of its lane (#445), or into another lane's
// empty cell, goes to a lane the target column has no record of yet.
export function swimlane(
  viewRows: Row[],
  subfield: Field,
  related: Record<string, Row[]>,
  key: string,
) {
  return databaseGroups(viewRows, subfield, related).find((g) => g.key === key);
}
// The related records a view's sort reads: none for stored values.
async function sortData(user: Identity, page: Page, fields: Field[], view: View, rows: Row[]) {
  const reads = view.sorts.some((s) => ["relation", "rollup", "formula", "progress"].includes(fields.find((f) => f.id === s.field)?.type || ""));
  if (!reads) return { related: {}, relatedSchemas: {} };
  const { related, relatedSchemas } = await relatedForView(user, page, { fields });
  if (relatedSchemas[page.id]) related[page.id] = (await visibleRows(user, page, rows)) as Row[];
  return { related, relatedSchemas };
}
export async function moveRow(
  user: Identity,
  pageId: string,
  input: unknown,
  context?: {
    fields: Field[];
    views: View[];
    version: number;
    save: (views: View[]) => void | Promise<void>;
  },
) {
  const b = z
    .object({
      viewId: z.string().min(1),
      version: z.number().int().positive(),
      rowId: z.string().uuid(),
      rowVersion: z.number().int().positive(),
      targetId: z.string().uuid().optional(),
      placement: z.enum(["before", "after", "start", "end"]),
      clearSorts: z.boolean().optional(),
      group: z
        .object({ from: z.string().max(2000), to: z.string().max(2000) })
        .optional(),
      subgroup: z
        .object({ from: z.string().max(2000), to: z.string().max(2000) })
        .optional(),
    })
    .parse(input);
  const page = await requirePage(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const d = context || await schema(pageId),
    view = d.views.find((v) => v.id === b.viewId);
  if (d.version !== b.version)
    throw new HttpError(409, "Die Ansicht wurde geändert. Bitte neu laden.");
  if (!view) throw new HttpError(404, "Ansicht fehlt.");
  if (view.type === "form")
    throw new HttpError(
      400,
      "Formularansichten haben keine Eintragsreihenfolge.",
    );
  if (view.sorts.length && !b.clearSorts)
    throw new HttpError(409, "Zuerst die aktive Sortierung aufheben.");
  const stored = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", b.rowId, pageId);
  if (!stored) throw new HttpError(404, "Eintrag fehlt.");
  const row = { ...stored, cells: JSON.parse(stored.cells) } as Row;
  // Reordering is a view setting; changing groups changes the record.
  await assertRowAccess(user, page, row, !!b.group);
  if (row.version !== b.rowVersion)
    throw new HttpError(409, "Der Eintrag wurde geändert. Bitte neu laden.");
  if ((b.placement === "before" || b.placement === "after") && !b.targetId)
    throw new HttpError(400, "Zieleintrag fehlt.");
  const field = b.group ? groupingField(d.fields, view) : undefined,
    subfield = b.subgroup ? subgroupingField(d.fields, view, field) : undefined;
  // The sorted sequence is where a manual order starts; it needs the values
  // the view sorts by, computed ones and names included. Without a sort the
  // records stand by their place, and a move reads only the cells it groups by.
  const sorted = view.sorts.length > 0;
  const rows: Place[] = sorted ? await records(pageId) : await places(pageId, [field, subfield].filter((f) => !!f));
  if (b.targetId === row.id || (b.targetId && !rows.some((r) => r.id === b.targetId)))
    throw new HttpError(400, "Ungültiger Zieleintrag.");
  // Properties the person does not read count as empty, as in the view.
  const hidden = await hiddenFieldsFor(user, page, d.fields);
  let shown: Place[];
  if (sorted) {
    const seen = (hidden.size ? rows.map((r) => ({ ...r, cells: stripCells(r.cells, hidden) })) : rows) as Row[];
    const { related, relatedSchemas } = await sortData(user, page, d.fields, view, rows as Row[]);
    shown = queryRows(
      seen,
      d.fields,
      { ...view, filters: [], filterGroup: undefined },
      "",
      related,
      relatedSchemas,
      new Date(),
      // People and sprints by name, as the view showed them (guests know
      // only their own name, as in bootstrap).
      {
        members: (await isGuest(user, page.workspace_id))
          ? [{ id: user.id, name: user.name }]
          : await all<{ id: string; name: string }>(
              "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=?",
              page.workspace_id,
            ),
        sprints: (await databaseSettings(pageId)).sprints,
      },
    );
  } else {
    const byId = new Map(rows.map((r) => [r.id, r]));
    shown = orderedRowIds(rows, view).map((id) => byId.get(id)!);
  }
  let order = shown.map((r) => r.id);
  let columns: { key: string; ids: string[] }[] | undefined,
    source: string | undefined,
    column: string | undefined;
  if (b.subgroup && !b.group)
    throw new HttpError(400, "Untergruppe benötigt eine Gruppe.");
  if (b.group) {
    if (!["board", "table", "list", "gallery"].includes(view.type))
      throw new HttpError(
        400,
        "Gruppenwechsel benötigt eine gruppierte Ansicht.",
      );
    const locked = (f?: Field) =>
      !f ||
      [
        "formula",
        "rollup",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
        "id",
        "progress",
        "time",
        "sla",
        "last_contact",
        "next_step",
        "button",
      ].includes(f.type);
    if (locked(field) || (b.subgroup && locked(subfield)))
      throw new HttpError(400, "Gruppe kann nicht bearbeitet werden.");
    if (hidden.has(field!.id) || (subfield && hidden.has(subfield.id))) throw new HttpError(403, HIDDEN_FIELD_MESSAGE);
    // (Related records would only name the groups; a move goes by their keys.)
    const viewRows = shown as Row[],
      groups = databaseGroups(viewRows, field, {}),
      from = groups.find((g) => g.key === b.group!.from),
      to = groups.find((g) => g.key === b.group!.to);
    const subFrom =
        from && subfield && b.subgroup
          ? databaseSubgroups(from, subfield, {}).find(
              (g) => g.key === b.subgroup!.from,
            )
          : undefined,
      subTo =
        subfield && b.subgroup ? swimlane(viewRows, subfield, {}, b.subgroup.to) : undefined,
      // The records of the target cell (column × lane) – none in an empty one.
      cell =
        to && subfield && subTo
          ? databaseGroups(to.rows, subfield, {}).find((g) => g.key === subTo.key)?.rows || []
          : [];
    if (
      !from?.rows.some((r) => r.id === row.id) ||
      !to ||
      (b.targetId && !to.rows.some((r) => r.id === b.targetId)) ||
      (b.subgroup &&
        (!subFrom?.rows.some((r) => r.id === row.id) ||
          !subTo ||
          (b.targetId && !cell.some((r) => r.id === b.targetId))))
    )
      throw new HttpError(
        409,
        "Die Gruppenzuordnung wurde geändert. Bitte neu laden.",
      );
    if (view.type === "board" && !b.clearSorts) {
      columns = groups.map((g) => ({
        key: g.key,
        ids: orderedGroupRows(g.rows, view.groupRowOrder?.[g.key]).map(
          (r) => r.id,
        ),
      }));
      source = from.key;
      column = to.key;
    }
    const patch: Record<string, unknown> = {};
    if (from.key !== to.key)
      patch[field!.id] = groupCellValue(
        field!,
        to.value,
        row.cells[field!.id],
        from.key,
      );
    if (subfield && subFrom && subTo && subFrom.key !== subTo.key)
      patch[subfield.id] = groupCellValue(
        subfield,
        subTo.value,
        row.cells[subfield.id],
        subFrom.key,
      );
    if (Object.keys(patch).length) {
      const cells = {
        ...row.cells,
        ...(await validateCellPatch(user, page, d.fields, patch, row.cells)),
      };
      if (JSON.stringify(cells).length > 200000)
        throw new HttpError(413, "Eintrag zu groß.");
      await run(
        "UPDATE rows SET cells=?,version=version+1,updated_by=?,updated_at=? WHERE id=?",
        JSON.stringify(cells),
        user.id, nowText(),
        row.id,
      );
      await rowChanged(user, page, row.id, row.cells, cells, d.fields);
      // Only the record's value changes where there is no place to keep: more
      // records than an order holds, or the first card of an empty column in
      // a view without an order of its own.
      if (order.length > MAX_ORDERED_ROWS || (!to.rows.length && !b.clearSorts && !view.rowOrder && !view.groupRowOrder)) return { ok: true, version: d.version };
    }
  }
  order = order.filter((r) => r !== row.id);
  const index =
    b.placement === "start"
      ? 0
      : b.placement === "end"
        ? order.length
        : order.indexOf(b.targetId!) + (b.placement === "after" ? 1 : 0);
  order.splice(index, 0, row.id);
  // A board column keeps its own card order, so a card listed in several
  // columns (multi-select) can sit at a different place in each.
  let groupRowOrder = view.groupRowOrder;
  if (columns && column !== undefined) {
    const known = new Set(columns.map((c) => c.key));
    groupRowOrder = Object.fromEntries(
      Object.entries(view.groupRowOrder || {}).filter(([key]) =>
        known.has(key),
      ),
    );
    // The view order changes below; other columns keep what they showed.
    for (const c of columns)
      if (!groupRowOrder[c.key] && c.ids.length) groupRowOrder[c.key] = c.ids;
    let ids = columns
      .find((c) => c.key === column)!
      .ids.filter((r) => r !== row.id);
    const at =
      b.placement === "start"
        ? 0
        : b.placement === "end"
          ? ids.length
          : ids.indexOf(b.targetId!) + (b.placement === "after" ? 1 : 0);
    ids.splice(at, 0, row.id);
    groupRowOrder[column] = ids;
    if (source !== column && groupRowOrder[source!]) {
      ids = groupRowOrder[source!].filter((r) => r !== row.id);
      if (ids.length) groupRowOrder[source!] = ids;
      else delete groupRowOrder[source!];
    }
  } else if (b.clearSorts) groupRowOrder = undefined;
  const views = d.views.map((v) =>
    v.id === view.id
      ? {
          ...v,
          rowOrder: order,
          sorts: b.clearSorts ? [] : v.sorts,
          groupRowOrder,
        }
      : v,
  );
  // The version after it: the next move of the same person can carry it
  // before the database is loaded anew (components/move-queue.ts).
  const changed = JSON.stringify(views) !== JSON.stringify(d.views);
  if (changed) {
    if (context) await context.save(views);
    else await save(pageId, views);
  }
  return { ok: true, version: changed ? d.version + 1 : d.version };
}
