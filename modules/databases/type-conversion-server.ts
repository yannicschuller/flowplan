// database.update: the records and record templates follow a property that
// changes its type (modules/databases/type-conversion.ts), inside the caller's
// transaction. `keep` runs once before the first change: the database as it
// was stays a version.
import { all, run } from "@/modules/platform/db";
import { localeTag } from "@/modules/i18n/i18n";
import { decimalSeparator } from "@/modules/database-model/number-input";
import { convertStored, typeChanges } from "./type-conversion";
import { userLocale } from "@/modules/platform/user-locale";
import type { Field, Row } from "@/modules/shared/types";

export async function convertTypes<Kept>(userId: string, pageId: string, before: Field[], after: Field[], keep: () => Promise<Kept>) {
  const changes = typeChanges(before, after);
  if (!changes.length) return;
  const decimal = decimalSeparator(localeTag(await userLocale(userId)));
  let kept = false;
  for (const table of ["rows", "row_templates"] as const)
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, pageId)) {
      const cells: Row["cells"] = JSON.parse(row.cells || "{}");
      let changed = false;
      for (const c of changes) {
        if (!Object.hasOwn(cells, c.after.id)) continue;
        const next = convertStored(cells[c.after.id], c, decimal);
        if (next === cells[c.after.id]) continue;
        cells[c.after.id] = next;
        changed = true;
      }
      if (!changed) continue;
      if (!kept) await keep();
      kept = true;
      await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(cells), row.id);
      if (table === "rows") await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, row.id);
    }
}
