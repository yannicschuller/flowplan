// "Zuweisen …" in My tasks (#1089, modules/tasks/my-task-assign.ts, modules/api/my-tasks-batch.ts
// op `assign`): a document task's people (its attribute, through Yjs as open
// editors get it), a record's assignment property, a selection with one
// undo, the rights (edit the task, the person may read it) and the
// notification – once per person newly given the task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-assign-"));
const { run, id, all, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks, extractTasks } = await import("../modules/tasks/doc-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");
const { commandActionNames } = await import("../modules/api/openapi");
const { assignEditable, anchorPlace } = await import("../modules/tasks/my-task-menu");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const carla = await person("Carla");
const dora = await person("Dora");
const viewer = await person("Vera");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, carla.id, "editor");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, viewer.id, "viewer");
// Dora is a guest: she sees only what is shared with her.
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, dora.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, dora.id);
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (title: string, kind = "document") =>
  createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const doc = await page("Sprint");
const sync = async (pageId: string, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const state = async (pageId: string) => (await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", pageId))!.state;
const mention = (u: Identity) => `<span data-mention="${u.id}" class="mention">@${u.name}</span>`;
const LIST = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2027-01-01"><p>Angebot</p></li><li data-type="taskItem" data-checked="false"><p>Anrufen ${mention(ben)}</p></li></ul>`;
const assignments = async (u: Identity) => (await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND subtype='assignment'", u.id)).length;
const batchResult = z.looseObject({ done: z.number(), skipped: z.number(), reason: z.string().optional(), undo: z.array(z.unknown()) });
const assignmentOffer = z.looseObject({
  self: z.string(),
  people: z.array(z.looseObject({ id: z.string() })),
  current: z.array(z.string()),
  multiple: z.boolean(),
  max: z.number(),
});
const taskItem = (index: number, text: string) => ({ kind: "task" as const, pageId: doc, rowId: null, index, text });
const assign = async (user: Identity, items: unknown[], people: string[]) =>
  batchResult.parse(await command(user, { action: "tasks.batch", items, op: { kind: "assign", people } }));

const db = await page("Backlog", "database");
{
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))!.views));
  await command(anna, {
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Verantwortlich", type: "person" },
      { id: "review", name: "Prüfung", type: "person", multiPerson: true },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views,
  });
}
const cells = async (rowId: string) =>
  z.record(z.string(), z.json()).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));

test("the command is documented; the menu offers it only where the task may be changed", () => {
  assert.ok(commandActionNames.includes("tasks.assignable"));
  assert.equal(assignEditable({ kind: "task" }), true);
  assert.equal(assignEditable({ kind: "task", editable: false }), false);
  assert.equal(assignEditable({ kind: "record", editable: true, assignField: "who", assignEditable: true }), true);
  assert.equal(assignEditable({ kind: "record", editable: true, assignField: null }), false);
  assert.equal(assignEditable({ kind: "record", editable: true, assignField: "who", assignEditable: false }), false);
});

test("a document task: given to Ben through Yjs, Ben told once; undo gives it back", async () => {
  await sync(doc, LIST);
  const before = await html(doc);
  // An open editor holds the document as it was.
  const editor = new Y.Doc();
  Y.applyUpdate(editor, await state(doc));
  const r = await assign(anna, [taskItem(0, "Angebot")], [ben.id]);
  assert.deepEqual([r.done, r.skipped], [1, 0]);
  assert.match(await html(doc), new RegExp(`data-assignees="[^"]*${ben.id}`));
  // The stored Yjs state carries it, and merges into the open editor.
  const server = new Y.Doc();
  Y.applyUpdate(server, await state(doc));
  Y.applyUpdate(editor, Y.encodeStateAsUpdate(server, Y.encodeStateVector(editor)));
  const merged = yDocToProsemirrorJSON(editor, "default");
  const taskNode: z.ZodType<Parameters<typeof extractTasks>[0]> = z.lazy(() => z.looseObject({
    type: z.string(),
    text: z.string().optional(),
    attrs: z.looseObject({}).optional(),
    content: z.array(taskNode).optional(),
  }));
  assert.deepEqual(extractTasks(taskNode.parse(merged))[0].assignees, [ben.id]);
  assert.deepEqual((await myTasks(ben, wid)).map((t) => t.text), ["Angebot", "Anrufen @Ben"]);
  assert.equal(await assignments(ben), 2, "the mention of the list and the new task");
  // The same people again: nothing to do, nobody told again.
  const same = await assign(anna, [taskItem(0, "Angebot")], [ben.id]);
  assert.deepEqual([same.done, same.skipped], [0, 0]);
  // Ben and Carla: only Carla is told.
  const both = await assign(anna, [taskItem(0, "Angebot")], [ben.id, carla.id]);
  assert.equal(both.done, 1);
  assert.equal(await assignments(ben), 2);
  assert.equal(await assignments(carla), 1);
  await command(anna, { action: "tasks.batch.undo", undo: both.undo });
  await command(anna, { action: "tasks.batch.undo", undo: r.undo });
  assert.equal(await html(doc), before);
  assert.equal(await assignments(anna), 0, "giving oneself a task tells nobody");
});

test("a mention of someone who stays stays; one of someone who goes is taken out (undo by the new text)", async () => {
  await sync(doc, LIST);
  const kept = await assign(anna, [taskItem(1, "Anrufen @Ben")], [ben.id, carla.id]);
  assert.equal(kept.done, 1);
  assert.match(await html(doc), /<p>Anrufen <span data-mention/);
  const gone = await assign(anna, [taskItem(1, "Anrufen @Ben")], [carla.id]);
  assert.equal(gone.done, 1);
  assert.doesNotMatch(await html(doc), new RegExp(`data-mention="${ben.id}"`));
  assert.deepEqual((await myTasks(ben, wid)).map((t) => t.text), []);
  await command(anna, { action: "tasks.batch.undo", undo: gone.undo });
  assert.ok((await myTasks(ben, wid)).some((t) => t.text === "Anrufen"), "Ben has it again");
  // Nobody: every mention goes.
  const none = await assign(anna, [taskItem(1, "Anrufen")], []);
  assert.equal(none.done, 1);
  assert.doesNotMatch(await html(doc), /data-assignees/);
});

test("rights: only who may edit the task; only to someone who may read it", async () => {
  await sync(doc, LIST);
  const before = await html(doc);
  const readOnly = await assign(viewer, [taskItem(0, "Angebot")], [viewer.id]);
  assert.deepEqual([readOnly.done, readOnly.skipped], [0, 1]);
  const guest = await assign(anna, [taskItem(0, "Angebot")], [dora.id]);
  assert.deepEqual([guest.done, guest.skipped], [0, 1]);
  assert.equal(guest.reason, "„Dora“ kann diese Aufgabe nicht sehen. Gib zuerst Zugriff auf die Seite.");
  assert.equal(localizedMessage(guest.reason!, "en"), "“Dora” can't see this task. Give them access to the page first.");
  assert.equal(await html(doc), before);
  assert.equal(await assignments(dora), 0);
  // task.update itself refuses the same way.
  await assert.rejects(command(anna, { action: "task.update", pageId: doc, index: 0, text: "Angebot", assignees: [dora.id] }), /Dora/);
  // Whom the dialog offers: members who may read it, the person choosing first.
  const offer = assignmentOffer.parse(await command(anna, { action: "tasks.assignable", items: [{ kind: "task", pageId: doc, index: 1 }] }));
  assert.equal(offer.self, anna.id);
  assert.equal(offer.people[0].id, anna.id);
  assert.deepEqual(new Set(offer.people.map((p) => p.id)), new Set([anna.id, ben.id, carla.id, viewer.id]));
  assert.deepEqual(offer.current, [ben.id]);
  assert.equal(offer.multiple, true);
  // A guest sees only themselves.
  await assert.rejects(command(dora, { action: "tasks.assignable", items: [{ kind: "task", pageId: doc, index: 1 }] }));
});

test("a record: its first person property – one person, replaced; undo puts the old one back", async () => {
  const record = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title: "Rechnung", status: "Offen", who: anna.id } }));
  const item = { kind: "record" as const, pageId: db, rowId: record.id };
  const listed = (await crossRecords(anna, wid, { tasks: true })).records.find((r) => r.rowId === record.id)!;
  assert.deepEqual([listed.assignField, listed.assignMultiple, listed.assignEditable], ["who", false, true]);
  const offer = assignmentOffer.parse(await command(anna, { action: "tasks.assignable", items: [item] }));
  assert.deepEqual([offer.current, offer.multiple, offer.max], [[anna.id], false, 1]);
  const two = await assign(anna, [item], [ben.id, carla.id]);
  assert.equal(two.done, 0);
  assert.match(two.reason!, /nur eine Person/);
  const r = await assign(anna, [item], [ben.id]);
  assert.equal(r.done, 1);
  assert.equal((await cells(record.id)).who, ben.id);
  // No longer Anna's: out of her list, in Ben's.
  assert.ok(!(await crossRecords(anna, wid, { tasks: true })).records.some((x) => x.rowId === record.id));
  assert.ok((await crossRecords(ben, wid, { tasks: true })).records.some((x) => x.rowId === record.id));
  // Not to someone who may not read it.
  const guest = await assign(ben, [item], [dora.id]);
  assert.match(guest.reason!, /Dora/);
  await command(anna, { action: "tasks.batch.undo", undo: r.undo });
  assert.equal((await cells(record.id)).who, anna.id);
  // Read-only for Vera: skipped.
  const viewerItem = await assign(viewer, [item], [viewer.id]);
  assert.equal(viewerItem.done, 0);
});

test("a selection: tasks and records at once, one undo for all", async () => {
  await sync(doc, LIST);
  const record = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title: "Bericht", status: "Offen", who: anna.id } }));
  const items = [taskItem(0, "Angebot"), taskItem(1, "Anrufen @Ben"), { kind: "record" as const, pageId: db, rowId: record.id }];
  const offer = assignmentOffer.parse(await command(anna, { action: "tasks.assignable", items }));
  assert.deepEqual([offer.current, offer.multiple], [[], false], "a record with one person: one for all");
  const r = await assign(anna, items, [carla.id]);
  assert.deepEqual([r.done, r.skipped], [3, 0]);
  assert.deepEqual((await myTasks(carla, wid)).filter((t) => t.pageId === doc).map((t) => t.text).sort(), ["Angebot", "Anrufen"]);
  assert.equal((await cells(record.id)).who, carla.id);
  await command(anna, { action: "tasks.batch.undo", undo: r.undo });
  // Ben has his task again (as the attribute: his mention went with the change).
  assert.deepEqual((await myTasks(ben, wid)).filter((t) => t.pageId === doc).map((t) => t.text), ["Anrufen"]);
  assert.ok(!(await html(doc)).includes(carla.id));
  assert.equal((await cells(record.id)).who, anna.id);
});

test("a record whose person property takes several: the chosen people replace the old ones", async () => {
  const team = await page("Team-Aufgaben", "database");
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", team))!.version);
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", team))!.views));
  await command(anna, {
    action: "database.update",
    pageId: team,
    version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "people", name: "Personen", type: "person", multiPerson: true },
    ],
    views,
  });
  const record = createdResult(await command(anna, { action: "row.create", pageId: team, cells: { title: "Planung", people: [anna.id] } }));
  const item = { kind: "record" as const, pageId: team, rowId: record.id };
  const offer = assignmentOffer.parse(await command(anna, { action: "tasks.assignable", items: [item] }));
  assert.deepEqual([offer.multiple, offer.max], [true, 20]);
  const r = await assign(anna, [item], [ben.id, carla.id]);
  assert.equal(r.done, 1);
  assert.deepEqual((await cells(record.id)).people, [ben.id, carla.id]);
  await command(anna, { action: "tasks.batch.undo", undo: r.undo });
  assert.deepEqual((await cells(record.id)).people, [anna.id]);
});

// #1131: a record's people chip opens "Zuweisen …" – only where the menu
// offers it (assignEditable above) – at the chip: below it, right edges
// aligned; above it when there is no room below; inside the window.
test("the dialog opened from a people chip sits at the chip, inside the window", () => {
  const view = { width: 1200, height: 800 };
  const size = { width: 420, height: 300 };
  // Room below: under the chip, right edges aligned.
  assert.deepEqual(anchorPlace({ left: 900, right: 960, top: 100, bottom: 124 }, size, view), { left: 540, top: 130 });
  // No room below: above it.
  assert.deepEqual(anchorPlace({ left: 900, right: 960, top: 700, bottom: 724 }, size, view), { left: 540, top: 394 });
  // A chip near the left edge: kept inside.
  assert.equal(anchorPlace({ left: 10, right: 60, top: 100, bottom: 124 }, size, view).left, 12);
  // Room neither below nor above: as low as fits, never above the window.
  assert.deepEqual(anchorPlace({ left: 900, right: 960, top: 200, bottom: 224 }, { width: 420, height: 700 }, { width: 1200, height: 720 }), { left: 540, top: 12 });
});
