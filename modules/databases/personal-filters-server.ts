// Personal filters (#1347, modules/databases/personal-filters.ts), stored in the person's
// account (table view_personal_filters) and therefore the same on all their
// devices. Keyed by the page that holds the view – the database, or the
// document (or the database whose record) a linked database sits in – and
// the view's id. Looking is not changing: anyone who may read the view may
// set their own filters; the view and everybody else's stay as they are (no
// version, no notification, no event).
import { database } from "./database-row";
import { z } from "zod";
import { all, run } from "@/modules/platform/db";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { HttpError } from "@/modules/platform/http-error";
import { transformFilterGroup } from "@/modules/database-model/database-filters";
import { hasPersonalFilters, personalFiltersSchema } from "./personal-filters";
import type { Field, FilterGroup, Identity, View } from "@/modules/shared/types";

// Every stored personal filter of the person on one page, by view.
export async function personalFilters(user: Pick<Identity, "id">, pageId: string, viewIds?: string[]): Promise<Record<string, FilterGroup>> {
  const rows = await all<{ view_id: string; filter_group: string }>(
    "SELECT view_id,filter_group FROM view_personal_filters WHERE user_id=? AND page_id=?",
    user.id,
    pageId,
  );
  const wanted = viewIds ? new Set(viewIds) : null;
  const result: Record<string, FilterGroup> = {};
  for (const row of rows) {
    if (wanted && !wanted.has(row.view_id)) continue;
    try {
      const parsed = personalFiltersSchema.safeParse(JSON.parse(row.filter_group));
      if (parsed.success) result[row.view_id] = parsed.data as FilterGroup;
    } catch {}
  }
  return result;
}

const uuid = z.string().uuid();
const input = z.object({
  // The page that holds the view: the database, or the host of a linked
  // database (with blockId, and rowId for a record's content).
  pageId: uuid,
  rowId: uuid.optional(),
  blockId: uuid.optional(),
  viewId: z.string().min(1).max(100),
  // null (or no rules) forgets them.
  filters: personalFiltersSchema.nullable(),
});

// The views and fields the person reads at that place, with their rights.
async function viewsAt(user: Identity, b: z.infer<typeof input>): Promise<{ pageId: string; views: View[]; fields: Field[] }> {
  if (b.blockId) {
    const { linkedViewsFor } = await import("./linked-databases");
    const { host, views, fields } = await linkedViewsFor(user, b.pageId, b.blockId, b.rowId);
    return { pageId: host.id, views, fields };
  }
  const page = await requirePage(user, b.pageId);
  await requireUnlocked(user, page);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const d = await database(page.id);
  return { pageId: page.id, views: d.views, fields: d.fields };
}

// The command `view.personalFilters`: { pageId, rowId?, blockId?, viewId,
// filters } – the person's own filters on top of the view's.
export async function setPersonalFilters(user: Identity, body: unknown): Promise<{ viewId: string; filters: FilterGroup | null }> {
  const b = input.parse(body);
  const { pageId, views, fields } = await viewsAt(user, b);
  if (!views.some((v) => v.id === b.viewId)) throw new HttpError(404, "Ansicht nicht gefunden.");
  const filters = b.filters as FilterGroup | null;
  if (!hasPersonalFilters(filters)) {
    await run("DELETE FROM view_personal_filters WHERE user_id=? AND page_id=? AND view_id=?", user.id, pageId, b.viewId);
    return { viewId: b.viewId, filters: null };
  }
  const known = new Set(fields.map((f) => f.id));
  transformFilterGroup(filters, (condition) => {
    if (!known.has(condition.field)) throw new HttpError(400, "Filter verweist auf eine unbekannte Eigenschaft.");
    return condition;
  });
  await run(
    `INSERT INTO view_personal_filters(user_id,page_id,view_id,filter_group,updated_at) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id,page_id,view_id) DO UPDATE SET filter_group=excluded.filter_group,updated_at=excluded.updated_at`,
    user.id,
    pageId,
    b.viewId,
    JSON.stringify(filters),
    Date.now(),
  );
  return { viewId: b.viewId, filters };
}
