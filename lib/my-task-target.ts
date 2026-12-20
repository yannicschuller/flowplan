// Where "Aufgabe hinzufügen …" of My tasks writes (#457): the person's own
// page "Aufgaben" (lib/personal-tasks.ts, the default) or a task database
// they may add records to – per person and workspace (my_task_targets; no
// row: the page). The choice sits behind the field's chip in My tasks and
// is the command `task.target`; `task.add` follows it, so the apps' quick
// capture and widgets that add a task through it land in the same place.
//
// Only databases that count for My tasks are offered: a status or a done
// checkbox the person sees (doneRule, as crossRecords lists them), in a
// space the server can write (not end-to-end encrypted), and writable for
// the person (lib/capture.ts writable: editor, not locked, no journal PIN
// pending; the title not read-only for them). When the chosen database no
// longer qualifies – in the trash, read-only, no "done" any more – the task
// goes to the own page and the answer says why (`fallback`); the choice
// stays, so a database restored or unlocked is used again. A database
// purged from the trash takes the choice with it (ON DELETE CASCADE).
//
// #803: a journal is a target as well – "Journal · heute": the task goes
// into today's day of the journal (lib/personal-tasks.ts addToJournal), the
// day made the way opening the journal makes it. Offered are the journals
// of the workspace the person may write in, outside end-to-end encrypted
// spaces and not behind a PIN still to be entered. A chosen journal that no
// longer qualifies falls back like a database: `missing` (in the trash or
// gone), `readonly`, `locked` (PIN not entered in this session),
// `encrypted`. The row's `kind` says which of the two database_id names.
import { z } from "zod";
import { HttpError } from "./auth";
import { all, one, run } from "./db";
import { pageRole, requireMember } from "./permissions";
import { captureTargets, writable } from "./capture";
import { isEncryptedPage } from "./e2ee-server";
import { journalLocked } from "./journal-extras";
import { databaseSettings } from "./database-settings";
import { doneRule } from "./database-settings-schema";
import { hiddenFieldsFor, unwritableFieldIds } from "./field-access";
import { filterAsync } from "./each-async";
import { moduleOffIn } from "./workspace-modules";
import type { Field, Identity, Page } from "./types";

// Why a chosen database is not used (the task goes to the own page).
// `locked` and `encrypted` only for journals (an encrypted database is `readonly`).
export const TASK_TARGET_PROBLEMS = ["missing", "readonly", "untracked", "locked", "encrypted"] as const;
export type TaskTargetProblem = (typeof TASK_TARGET_PROBLEMS)[number];

export type TaskTarget =
  | { kind: "page" }
  | { kind: "database" | "journal"; id: string; title: string; icon: string; problem: TaskTargetProblem | null };

export const taskTargetInput = z.object({
  workspaceId: z.uuid(),
  // Both null (or left out): the own page "Aufgaben".
  databaseId: z.uuid().nullable().optional(),
  // A journal (#803): its today's day. Not together with databaseId.
  journalId: z.uuid().nullable().optional(),
});

async function fieldsOf(pageId: string) {
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
  return raw ? (JSON.parse(raw.fields) as Field[]) : null;
}

// Whether the database can take this person's tasks: null when it can.
export async function taskTargetProblem(user: Identity, page: Page | undefined, workspaceId: string): Promise<TaskTargetProblem | null> {
  if (!page || page.deleted_at || page.kind !== "database" || page.workspace_id !== workspaceId) return "missing";
  const fields = await fieldsOf(page.id);
  if (!fields?.length) return "missing";
  if (!(await writable(user, page)) || (await isEncryptedPage(page))) return "readonly";
  if ((await unwritableFieldIds(user, page, fields)).has(fields[0].id)) return "readonly";
  const rule = doneRule(fields, await databaseSettings(page.id));
  if (!rule || (await hiddenFieldsFor(user, page, fields)).has(rule.field.id)) return "untracked";
  return null;
}

const rank: Record<string, number> = { viewer: 1, commenter: 1, editor: 2, owner: 3 };
// Whether the journal can take this person's tasks (#803): null when it can.
export async function journalTargetProblem(user: Identity, page: Page | undefined, workspaceId: string): Promise<TaskTargetProblem | null> {
  if (!page || page.deleted_at || page.kind !== "journal" || page.workspace_id !== workspaceId) return "missing";
  const space = await one<{ deleted_at: string | null }>("SELECT deleted_at FROM spaces WHERE id=?", page.space_id);
  if (!space || space.deleted_at) return "missing";
  const role = await pageRole(user, page);
  if (!role) return "missing";
  if (await isEncryptedPage(page)) return "encrypted";
  if (await journalLocked(user, page)) return "locked";
  if (page.locked || (rank[role] || 0) < 2) return "readonly";
  return null;
}

// The journals to choose from in My tasks (#803), with their space.
export async function taskTargetJournals(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  // Only while the journal is on for the instance and the workspace (#1037).
  if (await moduleOffIn("journal", workspaceId)) return [];
  const journals = await all<Page & { space_name: string }>(
    `SELECT p.*,s.name space_name FROM pages p JOIN spaces s ON s.id=p.space_id
     WHERE p.workspace_id=? AND p.kind='journal' AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND COALESCE(p.synced,0)=0
     ORDER BY lower(p.title) LIMIT 200`,
    workspaceId,
  );
  return (await filterAsync(journals, async (j) => !(await journalTargetProblem(user, j, workspaceId)))).map((j) => ({
    id: j.id,
    title: j.title,
    icon: j.icon || "",
    space: j.space_name || "",
  }));
}

// The databases to choose from in My tasks.
export async function taskTargetDatabases(user: Identity, workspaceId: string) {
  const { databases } = await captureTargets(user, workspaceId);
  return await filterAsync(databases, async (d) => !(await taskTargetProblem(user, await one<Page>("SELECT * FROM pages WHERE id=?", d.id), workspaceId)));
}

// The stored choice with the database as it is now (its problem, if any).
export async function myTaskTarget(user: Identity, workspaceId: string): Promise<TaskTarget> {
  const row = await one<{ database_id: string; kind: string }>(
    "SELECT database_id,kind FROM my_task_targets WHERE user_id=? AND workspace_id=?",
    user.id,
    workspaceId,
  );
  if (!row) return { kind: "page" };
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", row.database_id);
  const kind = row.kind === "journal" ? "journal" : "database";
  const problem = kind === "journal" ? await journalTargetProblem(user, page, workspaceId) : await taskTargetProblem(user, page, workspaceId);
  // A database the person cannot open (any more) shows no title or icon;
  // one in the trash keeps its name.
  const hidden = !page || page.workspace_id !== workspaceId || !(await canRead(user, page));
  // Nor one of an encrypted space (the server holds no names there for others).
  const shown = !hidden && problem !== "encrypted";
  return { kind, id: row.database_id, title: shown ? page.title : "", icon: shown ? page.icon || "" : "", problem };
}
const canRead = async (user: Identity, page: Page) => !!(await pageRole(user, page));

// The command `task.target`.
export async function setMyTaskTarget(user: Identity, raw: unknown): Promise<{ target: TaskTarget }> {
  const input = taskTargetInput.parse(raw);
  await requireMember(user, input.workspaceId, "editor");
  if (input.databaseId && input.journalId) throw new HttpError(400, "Entweder eine Datenbank oder ein Journal.");
  if (input.journalId) return await setJournalTarget(user, input.workspaceId, input.journalId);
  if (!input.databaseId) {
    await run("DELETE FROM my_task_targets WHERE user_id=? AND workspace_id=?", user.id, input.workspaceId);
    return { target: { kind: "page" } };
  }
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", input.databaseId);
  const problem = await taskTargetProblem(user, page, input.workspaceId);
  if (problem === "missing" || (problem && !(await canRead(user, page!)))) throw new HttpError(404, "Datenbank nicht gefunden.");
  if (problem === "readonly") throw new HttpError(403, "In dieser Datenbank darfst du keine Einträge erstellen.");
  if (problem === "untracked")
    throw new HttpError(400, "Diese Datenbank zählt nicht für Meine Aufgaben: Sie braucht einen Status oder ein Erledigt-Häkchen.");
  await run(
    `INSERT INTO my_task_targets(user_id,workspace_id,database_id,kind,updated_at) VALUES(?,?,?,'database',?)
     ON CONFLICT(user_id,workspace_id) DO UPDATE SET database_id=excluded.database_id,kind=excluded.kind,updated_at=excluded.updated_at`,
    user.id,
    input.workspaceId,
    page!.id,
    Date.now(),
  );
  return { target: await myTaskTarget(user, input.workspaceId) };
}

// "Journal · heute" chosen (#803).
async function setJournalTarget(user: Identity, workspaceId: string, journalId: string) {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", journalId);
  const problem = await journalTargetProblem(user, page, workspaceId);
  if (problem === "missing") throw new HttpError(404, "Journal nicht gefunden.");
  if (problem === "encrypted") throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  if (problem === "locked") throw new HttpError(423, "Dieses Journal ist gesperrt.");
  if (problem) throw new HttpError(403, "In dieses Journal darfst du nicht schreiben.");
  await run(
    `INSERT INTO my_task_targets(user_id,workspace_id,database_id,kind,updated_at) VALUES(?,?,?,'journal',?)
     ON CONFLICT(user_id,workspace_id) DO UPDATE SET database_id=excluded.database_id,kind=excluded.kind,updated_at=excluded.updated_at`,
    user.id,
    workspaceId,
    page!.id,
    Date.now(),
  );
  return { target: await myTaskTarget(user, workspaceId) };
}
