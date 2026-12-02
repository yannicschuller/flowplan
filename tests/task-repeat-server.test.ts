// Recurring tasks in documents on the server (#810): ticked off from My
// tasks or a widget (task.update), the next one is written into the
// document and the task index at once; the short syntax of "Aufgabe
// hinzufügen".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-repeat-"));
const { run, id, one, all } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { myTasks } = await import("../lib/doc-tasks");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = ((await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Haushalt", kind: "document" })) as { id: string }).id;
const sync = async (html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async () => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);

test("ticking a recurring task off from My tasks adds the next one to the document and the list", async () => {
  await sync(
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2027-05-03" data-repeat="weekly/1/d=1"><p>Müll rausbringen</p></li><li data-type="taskItem" data-checked="false" data-due="2027-05-04"><p>Einkaufen</p></li></ul>',
  );
  const [task] = await myTasks(anna, wid);
  assert.equal(task.text, "Müll rausbringen");
  assert.equal(task.repeat, "weekly/1/d=1");
  await command(anna, { action: "task.update", pageId, index: task.index, text: task.text, checked: true, today: "2027-05-05" });
  const stored = await html();
  // The ticked one keeps its date and loses the rule; the next one follows it.
  const items = [...stored.matchAll(/<li ([^>]*)>.*?<p>([^<]*)<\/p>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(items, [
    ['data-checked="true" data-due="2027-05-03" data-type="taskItem"', "Müll rausbringen"],
    ['data-checked="false" data-due="2027-05-10" data-repeat="weekly/1/d=1" data-type="taskItem"', "Müll rausbringen"],
    ['data-checked="false" data-due="2027-05-04" data-type="taskItem"', "Einkaufen"],
  ]);
  const open = await myTasks(anna, wid);
  assert.deepEqual(
    open.map((t) => [t.text, t.due, t.repeat ?? null, t.index]),
    [
      ["Einkaufen", "2027-05-04", null, 2],
      ["Müll rausbringen", "2027-05-10", "weekly/1/d=1", 1],
    ],
  );
  // Ticking the old one off again (open, then done) adds nothing.
  await command(anna, { action: "task.update", pageId, index: 0, text: "Müll rausbringen", checked: false });
  await command(anna, { action: "task.update", pageId, index: 0, text: "Müll rausbringen", checked: true });
  assert.equal((await all("SELECT 1 FROM doc_tasks WHERE page_id=? AND text=?", pageId, "Müll rausbringen")).length, 2);
});

test("'after completion' counts from the day it is ticked off; task.update sets and removes rules", async () => {
  const shopping = (await myTasks(anna, wid)).find((t) => t.text === "Einkaufen")!;
  await assert.rejects(command(anna, { action: "task.update", pageId, index: shopping.index, text: shopping.text, repeat: "hourly/1" }), /Ungültige Wiederholung/);
  await command(anna, { action: "task.update", pageId, index: shopping.index, text: shopping.text, repeat: { freq: "daily", interval: 3, done: true } });
  assert.match(await html(), /data-repeat="daily\/3\/done" data-type="taskItem">.*?<p>Einkaufen/);
  await command(anna, { action: "task.update", pageId, index: shopping.index, text: shopping.text, status: "done", today: "2027-05-20" });
  const next = (await myTasks(anna, wid)).find((t) => t.text === "Einkaufen")!;
  assert.equal(next.due, "2027-05-23");
  await command(anna, { action: "task.update", pageId, index: next.index, text: next.text, repeat: null });
  assert.equal((await myTasks(anna, wid)).find((t) => t.text === "Einkaufen")!.repeat, undefined);
  // Cancelling a recurring task makes no next one.
  const garbage = (await myTasks(anna, wid)).find((t) => t.text === "Müll rausbringen")!;
  await command(anna, { action: "task.update", pageId, index: garbage.index, text: garbage.text, status: "cancelled" });
  assert.equal((await all("SELECT 1 FROM doc_tasks WHERE page_id=? AND text=?", pageId, "Müll rausbringen")).length, 2);
});

test("'Aufgabe hinzufügen' reads a repeat in the text", async () => {
  const today = "2027-05-12"; // a Wednesday
  const added = (await command(anna, { action: "task.add", workspaceId: wid, text: "Blumen gießen jeden Montag", today, locale: "de" })) as { pageId: string; task: { text: string; due: string; repeat: string } };
  assert.deepEqual(added.task, { text: "Blumen gießen", due: "2027-05-17", assignee: null, repeat: "weekly/1/d=1" });
  const task = (await myTasks(anna, wid)).find((t) => t.text === "Blumen gießen")!;
  assert.equal(task.repeat, "weekly/1/d=1");
  // A date in the text wins as the first due date; "nach Erledigung" is kept.
  const second = (await command(anna, { action: "task.add", workspaceId: wid, text: "Filter wechseln alle 2 Wochen nach Erledigung morgen", today, locale: "de" })) as { task: { text: string; due: string; repeat: string } };
  assert.deepEqual([second.task.text, second.task.due, second.task.repeat], ["Filter wechseln", "2027-05-13", "weekly/2/done"]);
});

test("ticked off from a widget, a recurring task makes its next one too", async () => {
  const { widgetAction } = await import("../lib/mobile-widget-actions");
  const { taskKey } = await import("../lib/doc-tasks");
  const watering = (await myTasks(anna, wid)).find((t) => t.text === "Blumen gießen")!;
  await widgetAction(anna, { action: "task.complete", source: "doc", pageId: watering.pageId, rowId: null, index: watering.index, key: taskKey(watering.text), done: true });
  const after = (await myTasks(anna, wid)).filter((t) => t.text === "Blumen gießen");
  assert.deepEqual(after.map((t) => [t.due, t.repeat]), [["2027-05-24", "weekly/1/d=1"]]);
});
