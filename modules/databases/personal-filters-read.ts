import { all } from "@/modules/platform/db";
import type { FilterGroup, Identity } from "@/modules/shared/types";
import { personalFiltersSchema } from "@/modules/database-model/personal-filters";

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
      if (parsed.success) result[row.view_id] = parsed.data;
    } catch {}
  }
  return result;
}
