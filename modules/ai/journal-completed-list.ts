// The completed list of a journal day, computed (see the header of
// modules/journal/journal-completed.ts): the records that became done that day, the
// document tasks ticked off and the flashcards studied. Cut out of that
// file so the AI's completed list (modules/ai/journal-completed.ts) need
// not load the journal's day and settings machinery;
// journal-completed imports the block back and re-exports it.
import { and, asc, eq, exists, gt, gte, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pageViewPrefsTable } from "@/modules/platform/db-schema/page-view-prefs";
import { rowStatusLogTable } from "@/modules/platform/db-schema/row-status-log";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { taskDoneLogTable } from "@/modules/platform/db-schema/task-done-log";
import { pageRole } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import { cellText } from "@/modules/shared/cell-text";
import { Temporal, validZone } from "@/modules/shared/date-values";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export type CompletedRecord = {
  // A database record, a task ticked off in a document (#208), or the
  // flashcards studied in a deck (`count` cards; rowId and title empty).
  kind?: "record" | "task" | "study";
  count?: number;
  pageId: string;
  // A task in a page: "" (one in a record's document: the record).
  rowId: string;
  // "" when the record has no title (the client says "Ohne Titel").
  title: string;
  database: string;
  icon: string;
  at: number;
};
export type CompletedList = {
  items: CompletedRecord[];
  // How many beyond the first COMPLETED_LIMIT of the list.
  more: number;
  // Whether the list is "Nur meine"; `all`: how many "Alle" would list.
  mine: boolean;
  all: number;
};
export const COMPLETED_LIMIT = 100;

// A record the reader made done, or one a person property assigns to them.
function isMine(user: Identity, by: string | null, fields: Field[], cells: Row["cells"]) {
  if (by && by === user.id) return true;
  return fields.some((f) => {
    if (f.type !== "person") return false;
    const value = cells[f.id];
    return value === user.id || (Array.isArray(value) && value.includes(user.id));
  });
}

// Start and end (exclusive) of a calendar day in a time zone, in ms.
export function dayBounds(date: string, zone: string) {
  const day = Temporal.PlainDate.from(date);
  return {
    start: day.toZonedDateTime({ timeZone: zone }).epochMilliseconds,
    end: day.add({ days: 1 }).toZonedDateTime({ timeZone: zone }).epochMilliseconds,
  };
}

// `dayId`: databases placed on the day page itself show there already.
// `mine`: only the reader's records (see above); everything they may see
// otherwise. `limit`: how many items the list holds (the AI context,
// modules/ai/journal-completed.ts, filters first and cuts itself). `window`:
// other bounds than the day in `zone` (modules/journal/journal.ts: the day in any zone).
export async function completedOn(
  user: Identity,
  workspaceId: string,
  date: string,
  zone: string,
  options: { dayId?: string; mine?: boolean; limit?: number; window?: { start: number; end: number } } = {},
): Promise<CompletedList> {
  const { dayId } = options;
  const limit = options.limit ?? COMPLETED_LIMIT;
  const mine = !!options.mine;
  if (!validZone(zone)) zone = "UTC";
  const { start, end } = options.window || dayBounds(date, zone);
  // The latest change of each record, when it is a change to done on this day.
  const l = rowStatusLogTable;
  const n = alias(rowStatusLogTable, "n");
  const later = orm.select({ one: sql`1` }).from(n).where(and(eq(n.page_id, l.page_id), eq(n.row_id, l.row_id), gt(n.at, l.at)));
  const entries = await orm
    .select({ page_id: l.page_id, row_id: l.row_id, at: l.at, user_id: l.user_id })
    .from(l)
    .innerJoin(pagesTable, eq(pagesTable.id, l.page_id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), eq(l.done, 1), gte(l.at, start), lt(l.at, end), notExists(later)))
    .orderBy(asc(l.at))
    .limit(2000);
  const locked = await lockedPageIds(user, workspaceId);
  const tasks = await completedTasks(user, workspaceId, start, end, locked, dayId);
  const { studiedOn } = await import("./studied-on");
  const studied = await studiedOn(user, workspaceId, start, end, locked);
  if (!entries.length && !tasks.length && !studied.length) return { items: [], more: 0, mine, all: 0 };
  const byPage = new Map<string, Map<string, { at: number; by: string | null }>>();
  for (const e of entries) {
    const rows = byPage.get(e.page_id) || new Map<string, { at: number; by: string | null }>();
    // Two changes in the same millisecond: the one written last counts.
    if (Number(e.at) >= (rows.get(e.row_id)?.at || 0)) rows.set(e.row_id, { at: Number(e.at), by: e.user_id ?? null });
    byPage.set(e.page_id, rows);
  }
  const items: CompletedRecord[] = [];
  let everything = 0;
  for (const [pageId, times] of byPage) {
    if (locked.has(pageId)) continue;
    // Raw SQL: the row is read as a Page (modules/shared/types), a shape the table's schema does not give.
    const page = await one<Page & { fields: string }>(
      "SELECT p.*,d.fields FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.id=? AND p.deleted_at IS NULL",
      pageId,
    );
    if (!page || (dayId && page.parent_id === dayId) || !(await pageRole(user, page))) continue;
    const fields: Field[] = JSON.parse(page.fields);
    const rule = doneRule(fields, await databaseSettings(pageId));
    if (!rule) continue;
    const ids = [...times.keys()];
    const rows = (
      await orm
        .select({ id: rowsTable.id, cells: rowsTable.cells, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(and(eq(rowsTable.page_id, pageId), inArray(rowsTable.id, ids)))
    ).map((r) => {
      const cells: Row["cells"] = JSON.parse(r.cells);
      return { ...r, cells };
    });
    // Hidden fields are stripped: a status the reader may not see is not done for them.
    for (const row of await visibleRows(user, page, rows)) {
      if (!isDone(rule, row.cells)) continue;
      everything++;
      // Visible cells only: a hidden person property assigns nobody here.
      if (mine && !isMine(user, times.get(row.id)!.by, fields, row.cells)) continue;
      items.push({
        pageId,
        rowId: row.id,
        title: cellText(row.cells[fields[0]?.id || ""]).slice(0, 200),
        database: page.title,
        icon: page.icon,
        at: times.get(row.id)!.at,
      });
    }
  }
  for (const task of tasks) {
    everything++;
    if (mine && !task.mine) continue;
    items.push(task.item);
  }
  // The reader's own studying counts under both filters.
  for (const deck of studied) {
    everything++;
    items.push({ kind: "study", pageId: deck.pageId, rowId: "", title: "", database: deck.title, icon: deck.icon, at: deck.at, count: deck.count });
  }
  items.sort((a, b) => a.at - b.at);
  return { items: items.slice(0, limit), more: Math.max(0, items.length - limit), mine, all: everything };
}

// Tasks ticked off in documents that day (task_done_log, written by
// syncDocTasks in modules/tasks/doc-tasks.ts) – from any page the reader may open,
// the own task page of My tasks included – while they are still done.
// Mine: ticked off by the reader, or given to them. Tasks of the day page
// itself show in the day already; journals behind a PIN and encrypted
// spaces stay out, as do private records of others.
async function completedTasks(user: Identity, workspaceId: string, start: number, end: number, locked: Set<string>, dayId?: string) {
  const l = taskDoneLogTable;
  const t = docTasksTable;
  const stillDone = orm
    .select({ one: sql`1` })
    .from(t)
    .where(and(eq(t.page_id, l.page_id), eq(t.row_id, l.row_id), eq(t.text, l.text), eq(t.checked, 1), isNull(t.status)));
  const entries = await orm
    .select({ page_id: l.page_id, row_id: l.row_id, text: l.text, user_id: l.user_id, at: l.at })
    .from(l)
    .innerJoin(pagesTable, eq(pagesTable.id, l.page_id))
    .where(and(eq(l.workspace_id, workspaceId), isNull(pagesTable.deleted_at), gte(l.at, start), lt(l.at, end), exists(stillDone)))
    .orderBy(asc(l.at))
    .limit(2000);
  // The latest time a task was ticked off counts (ticked, unticked, ticked).
  const latest = new Map<string, (typeof entries)[number]>();
  for (const e of entries) latest.set(`${e.page_id}\u0000${e.row_id}\u0000${e.text}`, e);
  const pages = new Map<string, (Page & { hidden: Set<string> }) | null>();
  const out: { item: CompletedRecord; mine: boolean }[] = [];
  for (const e of latest.values()) {
    if (locked.has(e.page_id) || e.page_id === dayId) continue;
    if (!pages.has(e.page_id)) {
      // Raw SQL: read as a Page.
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", e.page_id);
      const readable = !!page && !!(await pageRole(user, page));
      pages.set(e.page_id, readable ? { ...page!, hidden: page!.kind === "database" ? await hiddenRowIds(user, page!) : new Set() } : null);
    }
    const page = pages.get(e.page_id);
    if (!page || (e.row_id && page.hidden.has(e.row_id))) continue;
    if (e.row_id && !(await orm.select({ one: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, e.row_id), eq(rowsTable.page_id, e.page_id))).limit(1)).length) continue;
    const assigned = !!(
      await orm
        .select({ one: sql`1` })
        .from(docTasksTable)
        .where(and(eq(docTasksTable.page_id, e.page_id), eq(docTasksTable.row_id, e.row_id), eq(docTasksTable.text, e.text), eq(docTasksTable.assignee, user.id)))
        .limit(1)
    ).length;
    out.push({
      mine: e.user_id === user.id || assigned,
      item: { kind: "task", pageId: e.page_id, rowId: e.row_id, title: e.text.slice(0, 200), database: page.title, icon: page.icon, at: Number(e.at) },
    });
  }
  return out;
}

// The reader's choice "Alle / Nur meine" for a journal (null: never chosen).
export async function completedMineChoice(user: Pick<Identity, "id">, journalId: string): Promise<boolean | null> {
  const [row] = await orm
    .select({ completed_mine: pageViewPrefsTable.completed_mine })
    .from(pageViewPrefsTable)
    .where(and(eq(pageViewPrefsTable.user_id, user.id), eq(pageViewPrefsTable.page_id, journalId)))
    .limit(1);
  return row && row.completed_mine !== null && row.completed_mine !== undefined ? Number(row.completed_mine) === 1 : null;
}
