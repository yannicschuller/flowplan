// #1027: a task written in a record's document shows in My tasks with its
// database – and, since this, with the record it belongs to ("Projekte ›
// Website-Relaunch"), its title and icon, a click on it opening the record.
//
// The title is the record's title property (its first, as everywhere in
// My tasks, modules/tasks/cross-records.ts) – only when the person may see that
// property (modules/record-access/field-access.ts: the title is readable unless it is derived
// from a property hidden from them); otherwise the task keeps showing its
// database alone. Records hidden from the person (private records) never
// reach this: their tasks are left out before (modules/tasks/doc-tasks.ts taskRows).
import { z } from "zod";
import { all, one } from "@/modules/platform/db";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export type TaskRecordContext = { title: string; icon: string };
const CHUNK = 500;
const encodedCells = z.string();

// The record of each task in a record's document that the person may see
// the title of, by `${pageId}:${rowId}`. `pages`: the databases, as the
// caller has them already (loaded here otherwise).
export async function taskRecordContexts(
  user: Identity,
  tasks: readonly { pageId: string; rowId: string | null }[],
  pages: ReadonlyMap<string, Page | null> = new Map(),
) {
  const out = new Map<string, TaskRecordContext>();
  const byDatabase = new Map<string, Set<string>>();
  for (const task of tasks) {
    if (!task.rowId) continue;
    const rows = byDatabase.get(task.pageId) ?? new Set<string>();
    rows.add(task.rowId);
    byDatabase.set(task.pageId, rows);
  }
  for (const [pageId, rowIds] of byDatabase) {
    const page = pages.get(pageId) ?? (await one<Page>("SELECT * FROM pages WHERE id=?", pageId));
    if (!page || page.kind !== "database") continue;
    const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
    if (!stored) continue;
    const fields: Field[] = JSON.parse(stored.fields);
    const titleField = fields[0];
    // A title property the person may not see: the database alone.
    if (!titleField || (await hiddenFieldsFor(user, page, fields)).has(titleField.id)) continue;
    const ids = [...rowIds];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const rows = await all<{ id: string; cells: string | Row["cells"]; icon: string | null }>(
        `SELECT id,cells,icon FROM rows WHERE page_id=? AND id IN (${chunk.map(() => "?").join(",")})`,
        pageId,
        ...chunk,
      );
      for (const row of rows) {
        let cells: Row["cells"] = {};
        try {
          const encoded = encodedCells.safeParse(row.cells);
          cells = encoded.success ? JSON.parse(encoded.data) : row.cells;
        } catch {}
        out.set(`${pageId}:${row.id}`, { title: cellText(cells[titleField.id]).replace(/\s+/g, " ").trim(), icon: row.icon || "" });
      }
    }
  }
  return out;
}
