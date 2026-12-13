// "Zuweisen …" / "Assign …" in My tasks (#1089): who a task or record is
// given to, from its menu or for a selection (modules/api/my-tasks-batch.ts, op
// `assign`). A task in a document gets the people of its attribute
// `assignees` (modules/document-model/task-assignee.ts, task.update `assignees`); a record its
// assignment property – the first person property of its database, the one
// creating, moving and "Aufgabe erstellen" fill (modules/database-model/task-database-fields.ts)
// – through row.update, as editing the cell does (workflows included).
//
// tasks.assignable answers whom the dialog offers: the members of the
// workspace who may read every chosen task's page (and record), who has a
// single task now, and whether several people can be chosen.
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { and, eq, exists, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { hiddenFieldsFor, unwritableFieldIds } from "@/modules/record-access/field-access";
import { mayHear } from "@/modules/document-model/comment-recipients";
import { isMultiPerson, personIds } from "@/modules/database-model/person-values";
import { TASK_ASSIGNEES_MAX } from "@/modules/document-model/task-assignee";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

const uuid = z.uuid();
// At most this many people at once (a task's attribute takes 20).
export const ASSIGN_MAX = TASK_ASSIGNEES_MAX;

// The property a record is given to someone through: the first person
// property, when the reader sees it (none when it is hidden – never another).
export function assignField(fields: readonly Field[], hidden: ReadonlySet<string>): Field | null {
  const field = fields.find((f) => f.type === "person");
  return field && !hidden.has(field.id) ? field : null;
}

// The record's assignment property and whether the person may write it.
export async function recordAssignment(user: Identity, page: Page, fields: Field[]) {
  const field = assignField(fields, await hiddenFieldsFor(user, page, fields));
  return { field, writable: !!field && !(await unwritableFieldIds(user, page, fields)).has(field.id) };
}

const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("task"), pageId: uuid, rowId: uuid.nullable().optional(), index: z.number().int().min(0).max(5000) }),
  z.object({ kind: z.literal("record"), pageId: uuid, rowId: uuid }),
]);
export const assignableInput = z.object({ items: z.array(target.and(z.object({}).passthrough())).min(1).max(200) });

export type AssignablePerson = { id: string; name: string; email: string };

export async function assignablePeople(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const { items } = assignableInput.parse(raw);
  // Each page (and record) once.
  const places = new Map<string, { page: Page; rowId: string | null }>();
  let multiple = true;
  let current: string[] | null = null;
  for (const item of items) {
    const rowId = item.rowId || null;
    const key = `${item.pageId}:${rowId || ""}`;
    if (item.kind === "record") {
      const { page, row } = await requireRow(user, item.pageId, item.rowId);
      const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
      const fields: Field[] = JSON.parse(stored?.fields || "[]");
      const { field } = await recordAssignment(user, page, fields);
      if (!field) throw new HttpError(400, ct("Diese Datenbank hat keine Person, die du hier setzen kannst.", "This database has no person property you can set here."));
      if (!isMultiPerson(field)) multiple = false;
      if (items.length === 1) {
        const encoded = z.string().safeParse(row.cells);
        const cells: Row["cells"] = encoded.success ? JSON.parse(encoded.data) : row.cells;
        current = personIds(cells?.[field.id]);
      }
      places.set(key, { page, rowId });
    } else {
      const page = places.get(key)?.page ?? (await requirePage(user, item.pageId));
      if (rowId) await requireRow(user, page.id, rowId);
      if (items.length === 1) {
        const t = docTasksTable;
        const holders = await orm.select({ assignee: t.assignee }).from(t)
          .where(and(eq(t.page_id, page.id), eq(t.row_id, rowId || ""), eq(t.idx, item.index)));
        current = holders.map((row) => row.assignee).filter((x): x is string => !!x);
      }
      places.set(key, { page, rowId });
    }
  }
  const workspaces = [...new Set([...places.values()].map((p) => p.page.workspace_id))];
  // Tasks of several workspaces: only who belongs to all of them.
  const u = usersTable, m = membersTable, g = workspaceGuestsTable;
  let people = await orm
    .select({ id: u.id, name: u.name, email: u.email })
    .from(u)
    .where(and(eq(u.disabled, 0), ...workspaces.map((wid) =>
      exists(orm.select({ one: sql`1` }).from(m).where(and(eq(m.user_id, u.id), eq(m.workspace_id, wid)))),
    )))
    .orderBy(sql`lower(${u.name})`)
    .limit(2000);
  // A guest sees no one else of the workspace (as its member list).
  const [guest] = await orm.select({ id: g.user_id }).from(g)
    .where(and(eq(g.user_id, user.id), inArray(g.workspace_id, workspaces))).limit(1);
  if (guest) people = people.filter((p) => p.id === user.id);
  for (const { page, rowId } of places.values()) {
    if (!people.length) break;
    const keep: AssignablePerson[] = [];
    for (const person of people) if (person.id === user.id || (await mayHear(person.id, page, rowId))) keep.push(person);
    people = keep;
  }
  // The person choosing first: a task is most often one's own.
  people = [...people.filter((p) => p.id === user.id), ...people.filter((p) => p.id !== user.id)];
  return { self: user.id, people: people.map((p) => ({ id: p.id, name: p.name, email: p.email || "" })), current: current ?? [], multiple, max: multiple ? ASSIGN_MAX : 1 };
}
