// "In Seite verschieben …" in My tasks (#969, lib/my-task-move.ts): a task
// moves document → document, document → database and a record database →
// document; every move is undone exactly; rights, locked pages and the
// destinations offered are checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-move-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { myTasks } = await import("../lib/doc-tasks");
const { crossRecords } = await import("../lib/cross-records");
const { commandActionNames } = await import("../lib/openapi");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (title: string, kind = "document") =>
  ((await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })) as { id: string }).id;
const source = await page("Quelle");
const target = await page("Ziel");
const sync = async (pageId: string, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const mention = (u: Identity) => `<span data-mention="${u.id}" class="mention">@${u.name}</span>`;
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
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views,
  });
}
const SOURCE =
  `<p>Kopf</p><ul data-type="taskList">` +
  `<li data-type="taskItem" data-checked="false" data-due="2027-03-01"><p>Angebot <strong>schreiben</strong> ${mention(anna)}</p>` +
  `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Preise prüfen</p></li></ul></li>` +
  `<li data-type="taskItem" data-checked="false" data-due="2027-03-02"><p>Bleibt hier ${mention(anna)}</p></li></ul><p>Fuß</p>`;
const taskOf = async (text: string) => (await myTasks(anna, wid, true)).find((t) => t.text.startsWith(text))!;

test("the commands are documented", () => {
  for (const action of ["task.move", "task.move.undo", "task.moveTargets"]) assert.ok((commandActionNames as readonly string[]).includes(action), action);
});

test("document → document: the item with its state, date, person and subtasks; undo puts it back exactly", async () => {
  await sync(source, SOURCE);
  await sync(target, `<p>Ziel-Text</p>`);
  const before = await html(source);
  const task = await taskOf("Angebot");
  const moved = (await command(anna, { action: "task.move", source: { kind: "task", pageId: source, index: task.index, text: task.text }, targetId: target })) as {
    target: { id: string; kind: string };
    undo: unknown;
  };
  assert.deepEqual([moved.target.id, moved.target.kind], [target, "document"]);
  assert.ok(!(await html(source)).includes("Angebot"));
  assert.ok((await html(source)).includes("Bleibt hier"));
  const there = await html(target);
  assert.ok(there.indexOf("Ziel-Text") < there.indexOf("Angebot"), "at the end");
  assert.match(there, /data-due="2027-03-01"/);
  assert.match(there, /<strong>schreiben<\/strong>/);
  assert.ok(there.includes("Preise prüfen"), "subtasks come along");
  const listed = await taskOf("Angebot");
  assert.equal(listed.pageId, target);
  await command(anna, { action: "task.move.undo", ...(moved.undo as object) });
  assert.ok(!(await html(target)).includes("Angebot"));
  assert.equal(await html(source), before, "exactly as before");
});

test("document → database: a record with title, date, person and status; undo trashes it and restores the task", async () => {
  await sync(source, SOURCE.replace('data-checked="false" data-due="2027-03-01"', 'data-checked="true" data-due="2027-03-01"'));
  const before = await html(source);
  const task = await taskOf("Angebot");
  const moved = (await command(anna, { action: "task.move", source: { kind: "task", pageId: source, index: task.index, text: task.text }, targetId: db })) as {
    undo: { to: { rowId: string } };
  };
  const row = (await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", moved.undo.to.rowId))!;
  const cells = JSON.parse(row.cells);
  assert.equal(cells.title, "Angebot schreiben");
  assert.equal(cells.status, "Erledigt");
  assert.deepEqual([cells.who].flat(), [anna.id]);
  assert.equal(String(cells.due).slice(0, 10), "2027-03-01");
  const doc = await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", moved.undo.to.rowId);
  assert.ok(doc?.html.includes("Preise prüfen"), "subtasks in the record's document");
  assert.ok(!(await html(source)).includes("Angebot"));
  await command(anna, { action: "task.move.undo", ...(moved.undo as object) });
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", moved.undo.to.rowId), undefined);
  assert.equal(await html(source), before);
});

test("record → document: a task item from the record, the record in the trash; undo brings it back", async () => {
  await sync(target, `<p>Ziel</p>`);
  const created = (await command(anna, { action: "row.create", pageId: db, cells: { title: "Rechnung", status: "Offen", who: [anna.id], due: "2027-04-01" } })) as { id: string };
  const moved = (await command(anna, { action: "task.move", source: { kind: "record", pageId: db, rowId: created.id }, targetId: target })) as { undo: object };
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", created.id), undefined);
  const there = await html(target);
  assert.match(there, /Rechnung/);
  assert.match(there, /data-due="2027-04-01"/);
  assert.match(there, new RegExp(`data-assignees="[^"]*${anna.id}`));
  await command(anna, { action: "task.move.undo", ...moved.undo });
  assert.ok(await one("SELECT 1 FROM rows WHERE id=?", created.id));
  assert.ok(!(await html(target)).includes("Rechnung"));
  // A record goes to documents only.
  await assert.rejects(command(anna, { action: "task.move", source: { kind: "record", pageId: db, rowId: created.id }, targetId: db }));
});

test("rights: readers, locked pages, stale text and wrong destinations are refused; targets mark what can be chosen", async () => {
  await sync(source, SOURCE);
  const task = await taskOf("Angebot");
  const move = (user: Identity, targetId: string, text = task.text) => command(user, { action: "task.move", source: { kind: "task", pageId: source, index: task.index, text }, targetId });
  await assert.rejects(move(ben, target), /Berechtigung/);
  await assert.rejects(move(anna, target, "Etwas anderes"), /geändert/);
  await assert.rejects(move(anna, source), /lässt sich die Aufgabe nicht/);
  await run("UPDATE pages SET locked=1 WHERE id=?", target);
  await assert.rejects(move(anna, target), /gesperrt/);
  const { targets } = (await command(anna, { action: "task.moveTargets", workspaceId: wid, exclude: source })) as { targets: { value: string; disabled?: boolean }[] };
  const state = (pid: string) => {
    const found = targets.find((o) => o.value === `page:${pid}`);
    return found ? !!found.disabled : "missing";
  };
  assert.equal(state(target), true, "locked");
  assert.equal(state(source), true, "its own page");
  assert.equal(state(db), false, "a task database");
  await run("UPDATE pages SET locked=0 WHERE id=?", target);
  const forBen = (await command(ben, { action: "task.moveTargets", workspaceId: wid })) as { targets: { value: string; disabled?: boolean }[] };
  assert.ok(forBen.targets.every((o) => o.disabled), "a reader may write nowhere");
  assert.ok((await html(source)).includes("Angebot"), "nothing moved");
  void crossRecords;
});
