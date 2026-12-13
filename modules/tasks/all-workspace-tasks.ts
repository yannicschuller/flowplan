// My tasks → "Alle Arbeitsbereiche" (#564): the person's tasks and task
// records of all their workspaces in one answer (GET /api/tasks/all).
//
// Nothing new is visible here: the tasks come from the same query as
// "Meine Aufgaben" of one workspace (modules/tasks/doc-tasks.ts, its page and record
// checks), restricted to the workspaces the person is a member of now, in
// ONE query for all of them; the records from crossRecords() per workspace
// (modules/tasks/cross-records.ts, which checks membership, page rights, private
// records and hidden properties itself). A workspace the person left, or a
// page they cannot read, never appears.
//
// Caps, so 30 or 50 workspaces stay one quick request: at most
// ALL_WORKSPACES_MAX workspaces (by name), ALL_TASKS_MAX tasks and
// ALL_RECORDS_MAX records in total – the records of the later workspaces
// are not collected once the cap is reached (`limited`).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { asc, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { tasksInWorkspaces } from "./doc-tasks";
import { crossRecords, type RecordStatuses } from "./cross-records";
import type { TaskPropertiesOfDatabase } from "./my-task-properties";
import type { Identity } from "@/modules/shared/types";

export const ALL_WORKSPACES_MAX = 50;
export const ALL_TASKS_MAX = 1000;
export const ALL_RECORDS_MAX = 500;

export const allTasksSchema = z.object({
  done: z.boolean().default(false),
  // Only these workspaces (the filter of the view); empty: all of them.
  workspaces: z.array(z.uuid()).max(500).default([]),
  // Records from databases too (Quelle "Alle" or "Datenbanken").
  records: z.boolean().default(true),
  // The records' filter as for /api/records (mine, open, due, today …).
  filter: z.record(z.string(), z.unknown()).default({}),
});

export type WorkspaceRef = { id: string; name: string };

export async function allWorkspaceTasks(user: Identity, input: Parameters<typeof allTasksSchema.parse>[0]) {
  const options = allTasksSchema.parse(input ?? {});
  const ws = workspacesTable;
  const mine: WorkspaceRef[] = await orm
    .select({ id: ws.id, name: ws.name })
    .from(ws)
    .innerJoin(membersTable, eq(membersTable.workspace_id, ws.id))
    .where(eq(membersTable.user_id, user.id))
    .orderBy(sql`lower(${ws.name})`, asc(ws.id));
  const wanted = options.workspaces.length ? mine.filter((w) => options.workspaces.includes(w.id)) : mine;
  const chosen = wanted.slice(0, ALL_WORKSPACES_MAX);
  const ids = chosen.map((w) => w.id);
  const tasks = (await tasksInWorkspaces(user, ids, options.done, { records: true })).slice(0, ALL_TASKS_MAX);
  type Found = Awaited<ReturnType<typeof crossRecords>>["records"][number] & { workspaceId: string };
  const records: Found[] = [];
  // The properties shown per database (#820, modules/tasks/my-task-properties.ts).
  const properties: TaskPropertiesOfDatabase[] = [];
  // Their status options (#882, My tasks' menu).
  const statuses: RecordStatuses[] = [];
  let limited = false;
  if (options.records)
    for (const w of chosen) {
      const left = ALL_RECORDS_MAX - records.length;
      if (left <= 0) {
        limited = true;
        break;
      }
      try {
        const found = await crossRecords(user, w.id, { ...options.filter, open: options.filter.open ?? !options.done, tasks: true }, left, { properties: true });
        records.push(...found.records.map((r) => ({ ...r, workspaceId: w.id })));
        properties.push(...(found.properties || []));
        statuses.push(...found.statuses);
        if (found.limited) limited = true;
      } catch (e) {
        // A workspace left in the meantime: its records stay out.
        if (!(e instanceof HttpError)) throw e;
      }
    }
  // Dated first (soonest), as in one workspace.
  records.sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0));
  return {
    // Every workspace of the person (for the filter), and which were collected.
    workspaces: mine,
    shown: ids,
    tasks,
    records,
    properties,
    statuses,
    limited,
    tasksLimited: tasks.length >= ALL_TASKS_MAX,
    workspacesLimited: wanted.length > chosen.length,
  };
}
