// The menu of a task in My tasks (#882): what it offers (modules/tasks/my-task-menu.ts),
// deleting a task from its document and putting it back (modules/tasks/doc-task-
// remove.ts), and the commands task.delete / task.restore with their rights
// and the `editable` marks My tasks reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Node as PMNode } from "@tiptap/pm/model";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-menu-"));
const { documentSchema } = await import("../modules/document-model/document-schema");
const { removeTaskAt, restoreTask, taskItemPath } = await import("../modules/tasks/doc-task-remove");
const { isMenuKey, menuSections, recordStatusChoices } = await import("../modules/tasks/my-task-menu");
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks, removedTaskSchema } = await import("../modules/tasks/doc-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");

const schema = documentSchema();
type TaskNode = Parameters<typeof import("../modules/tasks/doc-tasks").extractTasks>[0];
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const item = (text: string, ...more: TaskNode[]) => ({ type: "taskItem", attrs: { checked: false }, content: [p(text), ...more] });
const list = (...items: TaskNode[]) => ({ type: "taskList", content: items });
const doc = (...blocks: TaskNode[]) => PMNode.fromJSON(schema, { type: "doc", content: blocks });
const texts = (node: PMNode) => {
  const out: string[] = [];
  node.descendants((n) => {
    if (n.type.name === "taskItem") out.push(n.firstChild?.textContent || "");
  });
  return out;
};
const any = () => true;

test("menuSections shows only what the person may do", () => {
  assert.deepEqual(menuSections({ kind: "task", editable: true, movable: true, checked: false }), { status: true, move: true, open: true, remove: true });
  // Read-only: only "Öffnen".
  assert.deepEqual(menuSections({ kind: "task", editable: false, movable: true, checked: false }), { status: false, move: false, open: true, remove: false });
  // An older server sends no mark: offered, the server still checks.
  assert.equal(menuSections({ kind: "task", movable: true, checked: false }).remove, true);
  // Done: no moving, the states still.
  assert.deepEqual(menuSections({ kind: "task", editable: true, movable: true, checked: true }), { status: true, move: false, open: true, remove: true });
  // A record: its status only with options to choose and the right to write it.
  assert.equal(menuSections({ kind: "record", editable: true, statusEditable: true, movable: false, checked: false, statusChoices: 3 }).status, true);
  assert.equal(menuSections({ kind: "record", editable: true, statusEditable: false, movable: false, checked: false, statusChoices: 3 }).status, false);
  assert.equal(menuSections({ kind: "record", editable: true, statusEditable: true, movable: false, checked: false, statusChoices: 1 }).status, false);
  assert.equal(menuSections({ kind: "record", editable: true, movable: false, checked: false, statusChoices: 0 }).move, false);
});

test("recordStatusChoices follows the workflow's transitions", () => {
  const statuses = {
    databaseId: "d",
    field: "status",
    options: ["Offen", "In Arbeit", "Review", "Erledigt"].map((name) => ({ name, color: null })),
    transitions: { Offen: ["In Arbeit"], "In Arbeit": ["Review", "Offen"] },
  };
  assert.deepEqual(recordStatusChoices(statuses, "Offen").map((o) => o.name), ["Offen", "In Arbeit"]);
  assert.deepEqual(recordStatusChoices(statuses, "In Arbeit").map((o) => o.name), ["Offen", "In Arbeit", "Review"]);
  // No rule for it: every option.
  assert.equal(recordStatusChoices(statuses, "Review").length, 4);
  assert.deepEqual(recordStatusChoices(undefined, "Offen"), []);
});

test("isMenuKey: the context-menu key and Shift+F10", () => {
  assert.equal(isMenuKey({ key: "ContextMenu", shiftKey: false }), true);
  assert.equal(isMenuKey({ key: "F10", shiftKey: true }), true);
  assert.equal(isMenuKey({ key: "F10", shiftKey: false }), false);
  assert.equal(isMenuKey({ key: "F10", shiftKey: true, ctrlKey: true }), false);
  assert.equal(isMenuKey({ key: "Enter", shiftKey: true }), false);
});

test("removeTaskAt takes the task with its subtasks out and restoreTask puts it back", () => {
  const before = doc(p("Einkauf"), list(item("Brot"), item("Milch", list(item("Bio"), item("Laktosefrei"))), item("Eier")), p("Ende"));
  assert.deepEqual(texts(before), ["Brot", "Milch", "Bio", "Laktosefrei", "Eier"]);
  assert.deepEqual(taskItemPath(before, 3), [1, 1, 1, 1]);
  const out = removeTaskAt(before, 1, (n) => n.firstChild?.textContent === "Milch")!;
  assert.deepEqual(texts(out.doc), ["Brot", "Eier"]);
  assert.deepEqual(out.removed.path, [1, 1]);
  out.doc.check();
  const back = restoreTask(out.doc, JSON.parse(JSON.stringify(out.removed)))!;
  assert.ok(back.eq(before));
  // Not the task the person saw: nothing.
  assert.equal(removeTaskAt(before, 1, (n) => n.firstChild?.textContent === "Brot"), null);
  assert.equal(removeTaskAt(before, 9, any), null);
});

test("the only item of a list takes the list along; an empty document keeps a paragraph", () => {
  const nested = doc(list(item("Milch", list(item("Bio")))));
  const sub = removeTaskAt(nested, 1, any)!;
  // The sub-list went with its only item; the parent stays.
  assert.deepEqual(sub.removed.path, [0, 0, 1]);
  assert.equal(sub.removed.node.type, "taskList");
  assert.deepEqual(texts(sub.doc), ["Milch"]);
  assert.ok(restoreTask(sub.doc, sub.removed)!.eq(nested));

  const alone = doc(list(item("Brot")));
  const out = removeTaskAt(alone, 0, any)!;
  assert.equal(out.removed.placeholder, true);
  assert.equal(out.doc.childCount, 1);
  assert.equal(out.doc.firstChild!.type.name, "paragraph");
  out.doc.check();
  assert.ok(restoreTask(out.doc, out.removed)!.eq(alone));
});

test("restoreTask refuses what does not fit or holds no task", () => {
  const before = doc(p("A"), list(item("Brot"), item("Milch")));
  const out = removeTaskAt(before, 1, any)!;
  // The document lost the list meanwhile: no place for it.
  assert.equal(restoreTask(doc(p("A")), out.removed), null);
  assert.equal(restoreTask(out.doc, { path: [0], node: p("Kein Task") }), null);
  assert.equal(restoreTask(out.doc, { path: [5], node: out.removed.node }), null);
  assert.equal(restoreTask(out.doc, { path: [1, 0], node: { type: "nonsense" } }), null);
  // A task item cannot stand directly in the document.
  assert.equal(restoreTask(out.doc, { path: [0], node: out.removed.node }), null);
});

/* ---------- Commands ---------- */

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Haushalt", kind: "document" })).id;
const sync = async (html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async () => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const mention = (u: Identity) => `<span data-mention="${u.id}" class="mention">@${u.name}</span>`;

test("task.delete and task.restore: the task leaves its page and comes back; readers may not", async () => {
  await sync(
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2027-05-03"><p>Müll rausbringen ${mention(anna)}</p></li>` +
      `<li data-type="taskItem" data-checked="false" data-due="2027-05-04"><p>Einkaufen ${mention(ben)}</p></li></ul>`,
  );
  const mine = await myTasks(anna, wid);
  assert.deepEqual(mine.map((t) => [t.text, t.editable]), [["Müll rausbringen @Anna", true]]);
  // Ben only reads the page: his task is not editable, and the server says no.
  const his = await myTasks(ben, wid);
  assert.deepEqual(his.map((t) => [t.text, t.editable]), [["Einkaufen @Ben", false]]);
  await assert.rejects(command(ben, { action: "task.delete", pageId, index: his[0].index, text: his[0].text }), /Berechtigung/);
  await assert.rejects(command(ben, { action: "task.update", pageId, index: his[0].index, text: his[0].text, status: "progress" }), /Berechtigung/);

  // The wrong text: 409, nothing changes.
  await assert.rejects(command(anna, { action: "task.delete", pageId, index: 0, text: "Etwas anderes" }), /geändert/);
  const { removed } = z.looseObject({ removed: removedTaskSchema.loose() }).parse(
    await command(anna, { action: "task.delete", pageId, index: mine[0].index, text: mine[0].text }),
  );
  assert.ok(!(await html()).includes("Müll rausbringen"));
  assert.deepEqual(await myTasks(anna, wid), []);
  await assert.rejects(command(ben, { action: "task.restore", pageId, removed }), /Berechtigung/);
  await command(anna, { action: "task.restore", pageId, removed });
  assert.ok((await html()).indexOf("Müll rausbringen") < (await html()).indexOf("Einkaufen"));
  assert.deepEqual((await myTasks(anna, wid)).map((t) => [t.text, t.due, t.index]), [["Müll rausbringen @Anna", "2027-05-03", 0]]);
});

test("task.update with a state: in progress, cancelled, deferred", async () => {
  const [task] = await myTasks(anna, wid);
  await command(anna, { action: "task.update", pageId, index: task.index, text: task.text, status: "progress" });
  assert.match(await html(), /data-status="progress"[^>]*>|data-status="progress"/);
  assert.equal((await myTasks(anna, wid))[0].status, "progress");
  await command(anna, { action: "task.update", pageId, index: task.index, text: task.text, status: "deferred" });
  assert.equal((await myTasks(anna, wid))[0].status, "deferred");
  await command(anna, { action: "task.update", pageId, index: task.index, text: task.text, status: "cancelled" });
  // Cancelled is closed: only with the done ones.
  assert.deepEqual(await myTasks(anna, wid), []);
  assert.equal((await myTasks(anna, wid, true)).find((t) => t.text === task.text)?.status, "cancelled");
});

test("records carry what may be changed and their database's status options", async () => {
  const db = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aufgaben", kind: "database" })).id;
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))!.views));
  await command(anna, {
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views,
  });
  await command(anna, { action: "row.create", pageId: db, cells: { title: "Angebot", status: "Offen", who: [anna.id, ben.id] } });
  const forAnna = await crossRecords(anna, wid, { mine: true, tasks: true });
  assert.deepEqual(forAnna.records.map((r) => [r.title, r.editable, r.statusEditable, r.dueEditable]), [["Angebot", true, true, true]]);
  assert.deepEqual(forAnna.statuses.map((s) => [s.databaseId, s.field, s.options.map((o) => o.name)]), [[db, "status", ["Offen", "In Arbeit", "Erledigt"]]]);
  const forBen = await crossRecords(ben, wid, { mine: false, tasks: true });
  assert.deepEqual(forBen.records.map((r) => [r.editable, r.statusEditable]), [[false, false]]);
});
