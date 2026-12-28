// "My records" of the widgets and the apps' task lists (myRecordTasks), with
// the stored-record helpers the widget builders share.
import { z } from "zod";
import { all } from "@/modules/platform/db";
import type { rowsTable } from "@/modules/platform/db-schema/rows";
import { cellText } from "@/modules/shared/cell-text";
import { doneRule, dueDates, isDone, recordDueField, shownDue, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { dueDay, priorityField, priorityRank, type OrderedTask } from "@/modules/database-model/task-order";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { visibleRows } from "@/modules/record-access/row-access";
import { assignedTo } from "@/modules/tasks/cross-records";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { pageRole } from "@/modules/workspaces/permissions";
import { rank, workspaceIds } from "@/modules/document-model/readable-pages";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { clip, untitled } from "./widget-page-access";
import { databaseOf, parse, url } from "./widget-data";

export const DETAIL = 60;

export type StoredRow = typeof rowsTable.$inferSelect;
export const cellMap = z.custom<Row["cells"]>(z.util.isObject);
export function storedCells(text: string) {
  return cellMap.safeParse(parse<unknown>(text, {})).data ?? {};
}
export const decodedRow = (row: StoredRow) => ({ ...row, cells: storedCells(row.cells) });

export function visibleRowTitle(fields: Field[], shown: Field[], cells: Row["cells"]) {
  const first = fields[0];
  return (first && shown.includes(first) && clip(cellText(cells[first.id]))) || untitled();
}

export type WidgetTask = {
  // Everything the "task.complete" action needs back: for document tasks
  // the position and the key (the text is shortened for showing).
  source: "doc" | "row";
  pageId: string;
  rowId: string | null;
  index?: number;
  key?: string;
  text: string;
  due: string | null;
  done: boolean;
  page: string;
  url: string;
  canEdit: boolean;
};
export const taskDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/);

// Open records the person stands in a person property of ("Assignee",
// "Verantwortlich"), in every database they may read across their
// workspaces: the web's "Records from databases" with "Assigned to me" and
// "Open only" (modules/tasks/cross-records.ts). Only what they may read counts: private
// records of others, databases behind a journal PIN and end-to-end encrypted
// spaces (lockedPageIds) stay out, and so does a person, date or done
// property hidden from them. Checking one off sets the database's "done"
// state (task.complete). The one definition of "my records" for every task
// list of the apps: this widget, the calendar widget, the overview's summary
// (modules/mobile/mobile-devices.ts) and Spotlight (modules/mobile/mobile-capture.ts).
// `done` (#1158, the "progress" widget): done records too, marked done.
// `zone`: the person's, for the day a date with a time falls on.
export async function myRecordTasks(user: Identity, keep: (due: string | null) => boolean, options: { done?: boolean; zone?: string } = {}) {
  const out: (WidgetTask & { order: OrderedTask })[] = [];
  // Cells hold user ids; the LIKE only narrows, assignedTo() decides.
  const like = `%${user.id}%`;
  for (const wid of await workspaceIds(user)) {
    const locked = await lockedPageIds(user, wid);
    // Raw: the whole page row (p.*) is read as a Page for pageRole().
    const pages = await all<Page & { encrypted: number }>(
      `SELECT p.*,COALESCE(s.encrypted,0) encrypted FROM pages p JOIN spaces s ON s.id=p.space_id
       WHERE p.workspace_id=? AND p.kind='database' AND p.deleted_at IS NULL AND s.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM rows r WHERE r.page_id=p.id AND r.cells LIKE ?)
       ORDER BY lower(p.title) LIMIT 500`,
      wid,
      like,
    );
    for (const page of pages) {
      if (page.encrypted || locked.has(page.id)) continue;
      const role = await pageRole(user, page);
      if (!role) continue;
      const raw = await databaseOf(page.id);
      const fields = parse<Field[]>(raw?.fields, []);
      const shown = await visibleFields(user, page, fields);
      const people = shown.filter((f) => f.type === "person");
      if (!people.length) continue;
      const settings = parse<DatabaseSettings | undefined>(raw?.settings, undefined);
      const rule = doneRule(fields, settings);
      const ruleVisible = !!rule && shown.includes(rule.field);
      // As My tasks (modules/tasks/cross-records.ts, `tasks`): a database without a
      // "done" the person sees holds no tasks – assigned events of a
      // calendar are not overdue tasks (#1085).
      if (!ruleVisible) continue;
      const ruleWritable = !(await unwritableFieldIds(user, page, fields)).has(rule.field.id);
      // The database's due date (modules/database-model/database-settings-schema.ts; a range's
      // end, or its start while the end is empty, #1295); hidden from the
      // person or "no due date": the task shows without a date.
      const views = parse<View[]>(raw?.views, []);
      const due = shownDue(dueDates(fields, settings, Array.isArray(views) ? views : []), (f) => shown.some((s) => s.id === f.id));
      const priority = priorityField(shown);
      const database = clip(page.title || untitled(), DETAIL);
      const rows = await visibleRows(
        user,
        page,
        // Raw: whole record rows, read as Rows for visibleRows().
        (await all<StoredRow>("SELECT * FROM rows WHERE page_id=? AND cells LIKE ? ORDER BY position LIMIT 2000", page.id, like)).map(decodedRow),
      );
      for (const [position, row] of rows.entries()) {
        if (!assignedTo(people, row.cells, user.id)) continue;
        const finished = ruleVisible && isDone(rule, row.cells);
        if (finished && !options.done) continue;
        const dueOf = recordDueField(due, row.cells);
        const value = dueOf ? row.cells[dueOf.id] : null;
        const day = taskDate.safeParse(value).data;
        const date = day === undefined ? null : dueDay(day, options.zone ?? "UTC");
        if (!keep(date)) continue;
        out.push({
          source: "row",
          pageId: page.id,
          rowId: row.id,
          text: visibleRowTitle(fields, shown, row.cells),
          due: date,
          done: finished,
          page: database,
          url: url(page.id, row.id),
          canEdit: ruleWritable && rank[row.role || role] >= 2 && !page.locked,
          // Equal dates: priority, then the database, then its own order.
          order: { due: date, priority: priorityRank(priority, row.cells[priority?.id ?? ""]), page: page.title, pageId: page.id, index: position },
        });
        if (out.length >= 500) return out;
      }
    }
  }
  return out;
}
