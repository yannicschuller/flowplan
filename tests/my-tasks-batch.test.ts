// Several tasks at once in My tasks (#971, lib/my-tasks-batch.ts): due date,
// done, delete and move for a selection of tasks and records in one
// command; read-only items are skipped and counted; one undo puts the whole
// batch back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tasks-batch-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { myTasks } = await import("../lib/doc-tasks");
const { commandActionNames } = await import("../lib/openapi");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (user: Identity, title: string, kind = "document") =>
  ((await command(user, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })) as { id: string }).id;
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
type Result = { done: number; skipped: number; undo: unknown[] };

test("the commands are documented", () => {
  for (const action of ["tasks.batch", "tasks.batch.undo"]) assert.ok((commandActionNames as readonly string[]).includes(action), action);
});

test("due date for tasks and a record at once; one undo puts every date back", async () => {
  await sync(doc, LIST);
  const before = await html(doc);
  const record = (await command(anna, { action: "row.create", pageId: db, cells: { title: "Rechnung", status: "Offen", who: [ben.id], due: "2027-02-01" } })) as { id: string };
  const r = (await command(ben, { action: "tasks.batch", items: [...(await items()), { kind: "record", pageId: db, rowId: record.id }], op: { kind: "due", due: "2027-05-05" } })) as Result;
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
  const r = (await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "done", today: "2027-01-01" } })) as Result;
  assert.equal(r.done, 3);
  assert.equal((await myTasks(ben, wid)).filter((t) => t.pageId === doc).length, 1, "only the next occurrence is open");
  await command(ben, { action: "tasks.batch.undo", undo: r.undo });
  assert.equal(await html(doc), before);
});

test("delete and move: gone at once, back with one undo", async () => {
  await sync(doc, LIST);
  await sync(target, "<p>Ziel</p>");
  const before = await html(doc);
  const deleted = (await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "delete" } })) as Result;
  assert.equal(deleted.done, 3);
  assert.ok(!(await html(doc)).includes("Zwei"));
  await command(ben, { action: "tasks.batch.undo", undo: deleted.undo });
  assert.equal(await html(doc), before);
  const moved = (await command(ben, { action: "tasks.batch", items: await items(), op: { kind: "move", targetId: target } })) as Result;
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
  const r = (await command(ben, {
    action: "tasks.batch",
    items: [...(await items()), { kind: "task", pageId: fixed.pageId, rowId: null, index: fixed.index, text: fixed.text }, { kind: "task", pageId: doc, index: 0, text: "Veraltet" }],
    op: { kind: "due", due: "2027-06-06" },
  })) as Result;
  assert.deepEqual([r.done, r.skipped], [3, 2]);
  assert.ok(!(await html(locked)).includes("2027-06-06"));
  await assert.rejects(command(ben, { action: "tasks.batch", items: [], op: { kind: "delete" } }));
});
