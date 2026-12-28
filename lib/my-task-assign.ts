// "Zuweisen …" / "Assign …" in My tasks (#1089): who a task or record is
// given to, from its menu or for a selection (lib/my-tasks-batch.ts, op
// `assign`). A task in a document gets the people of its attribute
// `assignees` (lib/task-assignee.ts, task.update `assignees`); a record its
// assignment property – the first person property of its database, the one
// creating, moving and "Aufgabe erstellen" fill (lib/task-database-fields.ts)
// – through row.update, as editing the cell does (workflows included).
//
// tasks.assignable answers whom the dialog offers: the members of the
// workspace who may read every chosen task's page (and record), who has a
// single task now, and whether several people can be chosen.
import { z } from "zod";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { requirePage } from "./permissions";
import { requireRow } from "./row-documents";
import { hiddenFieldsFor, unwritableFieldIds } from "./field-access";
import { mayHear } from "./comment-recipients";
import { isMultiPerson, personIds } from "./person-values";
import { TASK_ASSIGNEES_MAX } from "./task-assignee";
import type { Field, Identity, Page } from "./types";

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

export async function assignablePeople(user: Identity, raw: unknown) {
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
      const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
      const { field } = await recordAssignment(user, page, fields);
      if (!field) throw new HttpError(400, ct("Diese Datenbank hat keine Person, die du hier setzen kannst.", "This database has no person property you can set here."));
      if (!isMultiPerson(field)) multiple = false;
      if (items.length === 1) current = personIds((typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells)?.[field.id]);
      places.set(key, { page, rowId });
    } else {
      const page = places.get(key)?.page ?? (await requirePage(user, item.pageId));
      if (rowId) await requireRow(user, page.id, rowId);
      if (items.length === 1)
        current = (await all<{ assignee: string | null }>("SELECT assignee FROM doc_tasks WHERE page_id=? AND row_id=? AND idx=?", page.id, rowId || "", item.index))
          .map((t) => t.assignee)
          .filter((x): x is string => !!x);
      places.set(key, { page, rowId });
    }
  }
  const workspaces = new Set([...places.values()].map((p) => p.page.workspace_id));
  // Tasks of several workspaces: only who belongs to all of them.
  let people = await all<AssignablePerson>(
    `SELECT u.id,u.name,u.email FROM users u WHERE u.disabled=0 AND ${[...workspaces].map(() => "EXISTS (SELECT 1 FROM members m WHERE m.user_id=u.id AND m.workspace_id=?)").join(" AND ")} ORDER BY lower(u.name) LIMIT 2000`,
    ...workspaces,
  );
  // A guest sees no one else of the workspace (as its member list).
  const guest = await one(
    `SELECT 1 FROM workspace_guests WHERE user_id=? AND workspace_id IN (${[...workspaces].map(() => "?").join(",")}) LIMIT 1`,
    user.id,
    ...workspaces,
  );
  if (guest) people = people.filter((p) => p.id === user.id);
  const members = people;
  for (const { page, rowId } of places.values()) {
    const keep: AssignablePerson[] = [];
    for (const person of people) if (person.id === user.id || (await mayHear(person.id, page, rowId))) keep.push(person);
    people = keep;
  }
  // The person choosing first: a task is most often one's own.
  people = [...people.filter((p) => p.id === user.id), ...people.filter((p) => p.id !== user.id)];
  // The other members are named too, so that nobody looks for them in vain.
  const reads = new Set(people.map((p) => p.id));
  const shown = (p: AssignablePerson) => ({ id: p.id, name: p.name, email: p.email || "" });
  return { self: user.id, people: people.map(shown), unseeing: members.filter((p) => !reads.has(p.id)).map(shown), current: current ?? [], multiple, max: multiple ? ASSIGN_MAX : 1 };
}
