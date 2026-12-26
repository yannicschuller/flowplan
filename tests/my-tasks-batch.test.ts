// Several tasks at once in My tasks (#971, modules/api/my-tasks-batch.ts): due date,
// done, delete and move for a selection of tasks and records in one
// command; read-only items are skipped and counted; one undo puts the whole
// batch back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tasks-batch-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { commandActionNames } = await import("../modules/api/openapi");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (user: Identity, title: string, kind = "document") =>
  createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const doc = await page(anna, "Liste");
const target = await page(anna, "Ziel");
const sync = async (pageId: string, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const mention = (u: Identity) => `<span data-mention="${u.id}" class="mention">@${u.name}</span>`;
const item = (text: string, attrs = "") => `<li data-type="taskItem" data-checked="false"${attrs}><p>${text} ${mention(ben)}</p></li>`;
const LIST = `<ul data-type="taskList">${item("Eins", ' data-due="2027-01-01"')}${item("Zwei", ' data-due="2027-01-02" data-repeat="weekly/1"')}${item("Drei")}</ul><p>Ende</p>`;
const db = await page(anna, "Backlog", "database");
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
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views,
  });
}
const items = async () =>
  (await myTasks(ben, wid, true)).filter((t) => t.pageId === doc).map((t) => ({ kind: "task" as const, pageId: t.pageId, rowId: t.rowId, index: t.index, text: t.text }));
const batchResult = z.looseObject({ done: z.number(), skipped: z.number(), undo: z.array(z.unknown()) });

test("the commands are documented", () => {
  for (const action of ["tasks.batch", "tasks.batch.undo"] as const) assert.ok(commandActionNames.includes(action), action);
});

test("due date for tasks and a record at once; one undo puts every date back", async () => {
  await sync(doc, LIST);
  const before = await html(doc);
  const record = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title: "Rechnung", status: "Offen", who: [ben.id], due: "2027-02-01" } }));
  const r = batchResult.parse(await command(ben, { action: "tasks.batch", items: [...(await items()), { kind: "record", pageId: db, rowId: record.id }], op: { kind: "due", due: "2027-05-05" } }));
  assert.deepEqual([r.done, r.skipped], [4, 0]);
  assert.equal((await html(doc)).match(/data-due="2027-05-05"/g)?.length, 3);
  assert.equal(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", record.id))!.cells).due.slice(0, 10), "2027-05-05");
  await command(ben, { action: "tasks.batch.undo", undo: r.undo });
  assert.equal(await html(doc), before);
  assert.equal(String(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", record.id))!.cells).due).slice(0, 10), "2027-02-01");
  await command(anna, { action: "row.delete", pageId: db, rowId: record.id });
});

test("done ticks them off (a recurring task adds its next one); undo takes that back too", async () => {
  await sync(doc, LIST);
  const before = await html(doc);
  const r = batchResult.parse(await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "done", today: "2027-01-01" } }));
  assert.equal(r.done, 3);
  assert.equal((await myTasks(ben, wid)).filter((t) => t.pageId === doc).length, 1, "only the next occurrence is open");
  await command(ben, { action: "tasks.batch.undo", undo: r.undo });
  assert.equal(await html(doc), before);
});

test("delete and move: gone at once, back with one undo", async () => {
  await sync(doc, LIST);
  await sync(target, "<p>Ziel</p>");
  const before = await html(doc);
  const deleted = batchResult.parse(await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "delete" } }));
  assert.equal(deleted.done, 3);
  assert.ok(!(await html(doc)).includes("Zwei"));
  await command(ben, { action: "tasks.batch.undo", undo: deleted.undo });
  assert.equal(await html(doc), before);
  const moved = batchResult.parse(await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "move", targetId: target } }));
  assert.equal(moved.done, 3);
  const there = await html(target);
  assert.ok(there.indexOf("Eins") < there.indexOf("Zwei") && there.indexOf("Zwei") < there.indexOf("Drei"), "in their order");
  await command(ben, { action: "tasks.batch.undo", undo: moved.undo });
  assert.equal(await html(doc), before);
  assert.ok(!(await html(target)).includes("Eins"));
});

test("read-only items are skipped and counted, the rest is done", async () => {
  await sync(doc, LIST);
  const locked = await page(anna, "Gesperrt");
  await sync(locked, `<ul data-type="taskList">${item("Fest")}</ul>`);
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  const fixed = (await myTasks(ben, wid)).find((t) => t.pageId === locked)!;
  const r = batchResult.parse(await command(ben, {
    action: "tasks.batch",
    items: [...(await items()), { kind: "task", pageId: fixed.pageId, rowId: null, index: fixed.index, text: fixed.text }, { kind: "task", pageId: doc, index: 0, text: "Veraltet" }],
    op: { kind: "due", due: "2027-06-06" },
  }));
  assert.deepEqual([r.done, r.skipped], [3, 2]);
  assert.ok(!(await html(locked)).includes("2027-06-06"));
  await assert.rejects(command(ben, { action: "tasks.batch", items: [], op: { kind: "delete" } }));
});

test("#1776: a record with a range keeps its length, for one and for several; undo puts both dates back", async () => {
  const plan = await page(anna, "Plan", "database");
  const stored = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", plan))!;
  const range = {
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "from", name: "Start", type: "date" },
      { id: "to", name: "Ende", type: "date" },
    ],
    views: [...JSON.parse(stored.views), { id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "from", endDateField: "to" }],
  };
  await command(anna, { action: "database.update", pageId: plan, version: Number(stored.version), ...range });
  const row = createdResult(await command(anna, { action: "row.create", pageId: plan, cells: { title: "Umzug", status: "Offen", who: [ben.id], from: "2027-02-01", to: "2027-02-03" } }));
  const dates = async () => {
    const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", row.id))!.cells);
    return [cells.from, cells.to];
  };
  const { crossRecords } = await import("../modules/tasks/cross-records");
  const listed = async () => (await crossRecords(ben, wid, { tasks: true })).records.find((r) => r.rowId === row.id)!;
  // Due on its last day; the first one comes along.
  assert.deepEqual([(await listed()).dueField, (await listed()).dueRange], ["to", { field: "from", value: "2027-02-01" }]);
  const move = async (due: string | null) => batchResult.parse(await command(ben, { action: "tasks.batch", items: [{ kind: "record", pageId: plan, rowId: row.id }], op: { kind: "due", due } }));
  const later = await move("2027-02-10");
  assert.deepEqual(await dates(), ["2027-02-08", "2027-02-10"]);
  await command(ben, { action: "tasks.batch.undo", undo: later.undo });
  assert.deepEqual(await dates(), ["2027-02-01", "2027-02-03"]);
  const none = await move(null);
  assert.deepEqual((await dates()).map((d) => d || ""), ["", ""]);
  await command(ben, { action: "tasks.batch.undo", undo: none.undo });
  // The start chosen as the due date (as reported): the end comes along.
  await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify({ due: { field: "from" } }), plan);
  assert.deepEqual([(await listed()).dueField, (await listed()).dueRange], ["from", { field: "to", value: "2027-02-03" }]);
  await move("2027-02-05");
  assert.deepEqual(await dates(), ["2027-02-05", "2027-02-07"]);
});

test("undoing a completed parent restores the previous states of its children and removes the next occurrence", async () => {
  const pageId = await page(anna, "Packing");
  const children = `<ul data-type="taskList">${item("Shoes")}${item("Socks").replace('data-checked="false"', 'data-checked="true"')}</ul>`;
  const parent = item("Pack", ' data-due="2031-01-05" data-repeat="daily/1"').replace("</li>", children + "</li>");
  await sync(pageId, `<ul data-type="taskList">${parent}</ul>`);
  const before = await html(pageId);
  const task = (await myTasks(ben, wid)).find((t) => t.pageId === pageId && t.index === 0)!;
  const at = "2031-01-05T09:00:00.000Z";
  await command(ben, { action: "pageReminder.set", pageId, note: task.text, at, timeZone: "UTC" });
  const reminder = async () => (await one<{ at: number }>("SELECT at FROM page_reminders WHERE page_id=? AND user_id=?", pageId, ben.id))!.at;
  const { undo } = batchResult.parse(await command(ben, { action: "tasks.batch", items: [{ kind: "task", pageId, index: 0, text: task.text }], op: { kind: "done", today: "2031-01-05" } }));
  assert.equal((await html(pageId)).match(/Pack/g)?.length, 2);
  assert.equal(await reminder(), Date.parse(at) + 86400000);
  await command(ben, { action: "tasks.batch.undo", undo });
  assert.equal(await html(pageId), before);
  assert.equal(await reminder(), Date.parse(at));
});

test("undoing a monthly record restores its rule and leaves no second open record", async () => {
  const pageId = await page(anna, "Payments", "database");
  const rowId = createdResult(await command(anna, { action: "row.create", pageId, cells: { title: "Rent", date: "2031-01-05" } })).id;
  const read = () => one<{ version: number; repeat: string; cells: string }>("SELECT version,repeat,cells FROM rows WHERE id=?", rowId);
  await command(anna, { action: "row.repeat", pageId, rowId, version: (await read())!.version, repeat: { field: "date", freq: "monthly", interval: 1, timeZone: "UTC" } });
  await command(anna, { action: "database.settings", pageId, settings: { automations: [
    { id: "assign", name: "Assign new", trigger: { type: "created" }, actions: [{ type: "set", field: "assignee", value: "@actor" }] },
  ] } });
  const before = (await read())!;
  const finish = async () => batchResult.parse(await command(anna, { action: "tasks.batch", items: [{ kind: "record", pageId, rowId }], op: { kind: "done" } }));
  const next = () => one<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? AND id<>?", pageId, rowId);
  const result = await finish();
  assert.ok((await next())!.version > 1);
  await command(anna, { action: "tasks.batch.undo", undo: result.undo });
  assert.ok(!(await next()));
  assert.deepEqual(JSON.parse((await read())!.repeat), JSON.parse(before.repeat));
  const again = await finish();
  const successor = (await next())!;
  await command(anna, { action: "row.update", pageId, rowId: successor.id, version: successor.version, cells: { title: "Rent revised" } });
  await assert.rejects(command(anna, { action: "tasks.batch.undo", undo: again.undo }), (e: { status?: number }) => e.status === 409);
  assert.equal((await next())!.id, successor.id);
  assert.equal((await read())!.repeat, "");
});
