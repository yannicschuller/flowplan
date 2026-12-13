// #976: the sidebar's "Meine Aufgaben" badge counted only the tasks from
// documents – My tasks with "Fällig: Heute" listed the records of a task
// database given to the person as well (2 against 6). Now the badge counts
// what My tasks lists with "Fällig: Heute" and its other defaults, from
// the same lists and the same filter (modules/tasks/my-tasks-filter.ts): open tasks
// and records due today or overdue, given to the person, that they may
// read – never done ones, other people's, those of a private space, a
// private record, a database behind a journal PIN or a database without a
// status or checkbox.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { sqliteOnly } from "./helpers/backend";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-badges-"));
const { run, id, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");
const { taskBadges, dueTasksAndRecords, serverToday } = await import("../modules/tasks/task-badges");
const { BADGE_FILTERS, MY_TASKS_DEFAULTS, docTaskShown, recordsFilter } = await import("../modules/tasks/my-tasks-filter");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async <Input extends { action: string }>(input: Input, as = anna) => await command(as, input);
const space = (await bootstrap(anna, wid)).spaces[0].id;
const privateSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;

const today = serverToday();
const OVERDUE = "2020-01-01";
const LATER = "2099-01-01";
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const item = (text: string, due?: string, checked = false) =>
  `<li data-type="taskItem" data-checked="${checked}"${due ? ` data-due="${due}"` : ""}><p>${text}</p></li>`;
const doc = async (spaceId: string, title: string, items: string[], extra: { parentId?: string } = {}) =>
  createdResult(await act({ action: "page.import", workspaceId: wid, spaceId, title, content: `<ul data-type="taskList">${items.join("")}</ul>`, format: "html", ...extra })).id;
const taskDatabase = async (spaceId: string, title: string, extra: { parentId?: string } = {}, done = true) => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, kind: "database", title, databaseKind: "empty", ...extra })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      ...(done ? [{ id: "status", name: "Status", type: "select", options: ["Open", "Done"] }] : []),
      { id: "who", name: "Assignee", type: "person", multiPerson: true },
      { id: "due", name: "Due", type: "date" },
    ],
    views: (await database(pageId)).views,
  });
  return pageId;
};
const record = async (pageId: string, title: string, who: string | string[], due: string | null, status = "Open") =>
  createdResult(await act({ action: "row.create", pageId, cells: { title, status, who, ...(!!due && { due }) } })).id;

// Tasks from documents.
await doc(space, "Sprint", [
  item(`Svar disc ${mention(ben)}`, today),
  item(`Bug: Tasks ticker ${mention(ben)}`, OVERDUE),
  item(`Later ${mention(ben)}`, LATER),
  item(`Done ${mention(ben)}`, today, true),
  item(`Annas ${mention(anna)}`, today),
  item(`Undated ${mention(ben)}`),
]);
// A locked page (read-only for everyone): still readable, so still listed.
const lockedPage = await doc(space, "Gesperrt", [item(`Locked page ${mention(ben)}`, today)]);
await run("UPDATE pages SET locked=1 WHERE id=?", lockedPage);
// A page Ben cannot read.
await doc(privateSpace, "Geheim", [item(`Secret ${mention(ben)}`, today)]);

// Records of a task database (issue #976: assigned to him, with a status).
const tasks = await taskDatabase(space, "Tasks");
await record(tasks, "Record today", ben.id, today);
await record(tasks, "Record overdue", ben.id, OVERDUE);
await record(tasks, "Record shared", [anna.id, ben.id], today);
await record(tasks, "Record later", ben.id, LATER);
await record(tasks, "Record undated", ben.id, null);
await record(tasks, "Record done", ben.id, today, "Done");
await record(tasks, "Record done overdue", ben.id, OVERDUE, "Done");
await record(tasks, "Record of Anna", anna.id, today);
// A private record of Anna's that names Ben: hidden from him.
const hiddenRow = await record(tasks, "Record private", ben.id, today);
await run("UPDATE rows SET access='private' WHERE id=?", hiddenRow);
// A database Ben cannot read.
await record(await taskDatabase(privateSpace, "Geheime Tasks"), "Record secret", ben.id, today);
// A database without a status or checkbox: its records cannot be done.
await record(await taskDatabase(space, "Kontakte", {}, false), "Record no status", ben.id, today);
// A database below a journal behind a PIN.
const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Tagebuch", kind: "journal" })).id;
await record(await taskDatabase(space, "Journal-Tasks", { parentId: journal }), "Record pinned", ben.id, today);
await act({ action: "journal.lock", pageId: journal, pin: "471108" });
await act({ action: "journal.relock", pageId: journal });

// What My tasks shows with "Fällig: Heute": the documents' list filtered as
// the client does, the records as /api/records answers.
const listed = async (user: Identity) => {
  const f = BADGE_FILTERS;
  const docs = (await myTasks(user, wid, f.done)).filter((t) => docTaskShown(t, f, today)).map((t) => t.text);
  const records = (await crossRecords(user, wid, recordsFilter(f, today), undefined, { properties: true })).records.map((r) => r.title);
  return [...docs, ...records].sort();
};
const badge = async (user: Identity) => (await bootstrap(user, wid)).dueTasks;

test("the badge counts the tasks and the records My tasks shows for today", async () => {
  const shown = await listed(ben);
  assert.deepEqual(shown, [
    "Bug: Tasks ticker @Ben",
    "Locked page @Ben",
    "Record overdue",
    "Record shared",
    "Record today",
    "Svar disc @Ben",
  ]);
  const counted = await dueTasksAndRecords(ben, wid, today);
  assert.deepEqual([...counted.tasks.map((t) => t.text), ...counted.records.map((r) => r.title)].sort(), shown);
  assert.equal((await taskBadges(ben, wid, today)).due, shown.length);
  assert.equal(await badge(ben), shown.length);
});

test("the badge follows the records: done, due later, given to someone else", async () => {
  const before = await badge(ben);
  const row = (await all<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? AND cells LIKE '%Record today%'", tasks))[0];
  await act({ action: "row.update", pageId: tasks, rowId: row.id, version: row.version, cells: { status: "Done" } }, ben);
  assert.equal(await badge(ben), before - 1);
  const overdue = (await all<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? AND cells LIKE '%Record overdue%'", tasks))[0];
  await act({ action: "row.update", pageId: tasks, rowId: overdue.id, version: overdue.version, cells: { due: LATER } }, ben);
  assert.equal(await badge(ben), before - 2);
  const shared = (await all<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? AND cells LIKE '%Record shared%'", tasks))[0];
  await act({ action: "row.update", pageId: tasks, rowId: shared.id, version: shared.version, cells: { who: [anna.id] } });
  assert.equal(await badge(ben), before - 3);
  assert.equal(await badge(ben), (await listed(ben)).length);
});

test("other people get their own count, equal to their list", async () => {
  assert.equal(await badge(anna), (await listed(anna)).length);
  assert.ok((await listed(anna)).includes("Record of Anna"));
  assert.ok((await listed(anna)).includes("Record shared"));
});

test("only the day range differs from My tasks' defaults", () => {
  assert.deepEqual(BADGE_FILTERS, { ...MY_TASKS_DEFAULTS, range: "today" });
  assert.deepEqual(recordsFilter(BADGE_FILTERS, "2026-12-07"), { mine: true, open: true, due: "today", databases: [], query: "", tasks: true, today: "2026-12-07" });
  // Overdue and today are shown, later and undated not, done ones only when asked.
  const at = (due: string | null, checked = false) => docTaskShown({ due, checked }, BADGE_FILTERS, "2026-12-07");
  assert.deepEqual([at("2026-12-06"), at("2026-12-07"), at("2026-12-08"), at(null)], [true, true, false, false]);
});

test("the records' query reads only the rows that name the person", { skip: sqliteOnly }, async () => {
  const plan = (await all<{ detail: string }>(
    "EXPLAIN QUERY PLAN SELECT * FROM pages p WHERE p.workspace_id=? AND p.kind='database' AND p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM rows r WHERE r.page_id=p.id AND r.cells LIKE ?)",
    wid,
    `%${ben.id}%`,
  )).map((r) => r.detail);
  // The rows of each database through its index, never the whole table.
  assert.ok(plan.some((d) => /SEARCH r (EXISTS )?USING (COVERING )?INDEX rows_(page|number)/.test(d)), plan.join("\n"));
  assert.ok(!plan.some((d) => /SCAN r\b/.test(d)), plan.join("\n"));
});
