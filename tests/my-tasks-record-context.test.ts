// My tasks from Discord (Limelord_):
// - #1027: a task in a record's document shows the record it belongs to
//   ("Projekte › Website-Relaunch") – only where the person may see the
//   record's title.
// - #1028: records with a time on their day come in the order of that
//   time (the start page's "Meine Aufgaben" here; My tasks sorts the same
//   way on the client with modules/database-model/task-order.ts).
// - #1026: what "Rückgängig" / ⌘Z needs to bring a ticked-off record back
//   to its status from before (`doneState`), run by tasks.batch.undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-context-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks, indexRowTasks } = await import("../modules/tasks/doc-tasks");
const { allWorkspaceTasks } = await import("../modules/tasks/all-workspace-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");
const { homeData, homeAction } = await import("../modules/home/home-widgets");
const { withContentLocale, enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { requirePage } = await import("../modules/workspaces/permissions");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,'de')", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const TODAY = "2026-12-10";
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const task = (text: string, due = TODAY) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text}</p></li>`;

// "Projekte": a record per project, with tasks for Ben in its document.
const projects = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Projekte", kind: "database" })).id;
const project = async (title: string, icon = "") => {
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: projects, cells: { title } })).id;
  if (icon) await run("UPDATE rows SET icon=? WHERE id=?", icon, rowId);
  const html = `<ul data-type="taskList">${task(`${title}: Texte prüfen ${mention(ben)}`)}</ul>`;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rowId, Buffer.from(htmlState(html)), html, id());
  await indexRowTasks(anna, await requirePage(anna, projects), rowId);
  return rowId;
};
const relaunch = await project("Website-Relaunch", "🚀");
const longName = await project("Ein sehr langer Projektname, der auf dem Telefon nicht in eine Zeile passt");
// And a task in a plain document: no record.
const notes = createdResult(await command(anna, { action: "page.import", workspaceId: wid, spaceId: space, title: "Notizen", content: `<ul data-type="taskList">${task(`Notiz ${mention(ben)}`)}</ul>`, format: "html" })).id;

test("a task in a record's document carries the record's title and icon", async () => {
  const tasks = await myTasks(ben, wid, false, { records: true });
  const of = (text: RegExp) => tasks.find((t) => text.test(t.text))!;
  assert.equal(of(/^Website-Relaunch/).title, "Projekte");
  assert.deepEqual(of(/^Website-Relaunch/).record, { title: "Website-Relaunch", icon: "🚀" });
  assert.equal(of(/^Website-Relaunch/).rowId, relaunch);
  // Long names stay whole (the row cuts them with an ellipsis).
  assert.equal(of(/^Ein sehr langer/).record?.title, "Ein sehr langer Projektname, der auf dem Telefon nicht in eine Zeile passt");
  assert.equal(of(/^Ein sehr langer/).rowId, longName);
  // A task in a document has none.
  assert.equal(of(/^Notiz/).record, null);
  assert.equal(of(/^Notiz/).pageId, notes);
  // Without the option (the badge, the widgets) nothing is looked up.
  assert.ok(!("record" in (await myTasks(ben, wid)).find((t) => t.text.startsWith("Website-Relaunch"))!));
});

test("“All workspaces” carries it too, and a renamed record shows its new title", async () => {
  await command(anna, { action: "row.update", pageId: projects, rowId: relaunch, version: Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", relaunch))!.version), cells: { title: "Relaunch 2027" } });
  const all = await allWorkspaceTasks(ben, { records: false });
  assert.equal(all.tasks.find((t) => t.text.startsWith("Website-Relaunch"))!.record?.title, "Relaunch 2027");
});

// The title property is always readable (modules/record-access/field-access.ts) – unless it
// is derived from a property the person may not read: then it is hidden.
test("a record title hidden from the person: the database alone", async () => {
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", projects);
  const fields = z.array(z.looseObject({ id: z.string(), type: z.string() })).parse(JSON.parse(stored!.fields));
  const hidden = [
    { ...fields[0], type: "formula", formula: 'prop("Geheim")' },
    ...fields.slice(1),
    { id: "secret", name: "Geheim", type: "text", access: { read: "owners" } },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(hidden), projects);
  try {
    const forBen = (await myTasks(ben, wid, false, { records: true })).find((t) => t.text.startsWith("Ein sehr langer"))!;
    assert.equal(forBen.title, "Projekte");
    assert.equal(forBen.record, null);
    // The owner still sees it.
    await run("UPDATE doc_tasks SET assignee=? WHERE row_id=?", anna.id, longName);
    const forAnna = (await myTasks(anna, wid, false, { records: true })).find((t) => t.text.startsWith("Ein sehr langer"))!;
    assert.equal(forAnna.record?.title, "Ein sehr langer Projektname, der auf dem Telefon nicht in eine Zeile passt");
    await run("UPDATE doc_tasks SET assignee=? WHERE row_id=?", ben.id, longName);
  } finally {
    await run("UPDATE databases SET fields=? WHERE page_id=?", stored!.fields, projects);
  }
  // A private record's tasks are not listed at all (unchanged).
  await run("UPDATE rows SET access='private', created_by=? WHERE id=?", anna.id, relaunch);
  try {
    assert.ok(!(await myTasks(ben, wid, false, { records: true })).some((t) => t.rowId === relaunch));
  } finally {
    await run("UPDATE rows SET access='inherit' WHERE id=?", relaunch);
  }
});

// #1028 and #1026 on a task database: records with a date and a time.
const board = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Aufgaben" })).id;
const entry = async (title: string, date: string, status = "Nicht begonnen") =>
  createdResult(await command(anna, { action: "row.create", pageId: board, cells: { title, status, assignee: anna.id, date } })).id;
await entry("Zahnarzt", `${TODAY}T14:00`);
await entry("Ohne Uhrzeit", TODAY);
// 07:00 UTC: 08:00 in Berlin.
await entry("Standup", `${TODAY}T07:00:00Z`);
await entry("Mittagessen", `${TODAY}T12:30`);
const blocked = await entry("Review", `${TODAY}T10:00`, "In Arbeit");

test("records carry their due time and their done state", async () => {
  const { records } = await crossRecords(anna, wid, { mine: true, open: true, today: TODAY, databases: [board] });
  const of = (title: string) => records.find((r) => r.title === title)!;
  assert.equal(of("Zahnarzt").due, TODAY);
  assert.equal(of("Zahnarzt").dueAt, `${TODAY}T14:00`);
  assert.equal(of("Standup").dueAt, `${TODAY}T07:00:00Z`);
  assert.equal(of("Ohne Uhrzeit").dueAt, null);
  assert.ok(of("Review").doneState);
  assert.equal(of("Review").doneState!.value, "In Arbeit");
});

test("the start page's “My tasks” orders a day's records by their time", async () => {
  const widget = async (zone: string) => {
    const [answer] = (await withContentLocale("de", async () => await homeData(anna, { workspaceId: wid, today: TODAY, zone, widgets: [{ id: "t", kind: "tasks", config: { max: 10, filter: "today" } }] }))).widgets;
    assert.ok(answer.ok);
    const { items } = z.looseObject({ items: z.array(z.looseObject({ text: z.string() })) }).parse(answer.data);
    return items.map((i) => i.text).filter((t) => ["Zahnarzt", "Ohne Uhrzeit", "Standup", "Mittagessen", "Review"].includes(t));
  };
  assert.deepEqual(await widget("Europe/Berlin"), ["Ohne Uhrzeit", "Standup", "Review", "Mittagessen", "Zahnarzt"]);
  // In New York the standup is at 02:00 – still first; wall times stay as written.
  assert.deepEqual(await widget("America/New_York"), ["Ohne Uhrzeit", "Standup", "Review", "Mittagessen", "Zahnarzt"]);
  // In Tokyo 07:00 UTC is 16:00: after the dentist.
  assert.deepEqual(await widget("Asia/Tokyo"), ["Ohne Uhrzeit", "Review", "Mittagessen", "Zahnarzt", "Standup"]);
});

test("ticked off and brought back: the status from before, not the first open one", async () => {
  const before = (await crossRecords(anna, wid, { mine: true, open: true, today: TODAY, databases: [board] })).records.find((r) => r.rowId === blocked)!;
  // As My tasks ticks it off (the widgets' action) …
  await homeAction(anna, { action: "task.complete", source: "row", pageId: board, rowId: blocked, done: true });
  assert.ok(!(await crossRecords(anna, wid, { mine: true, open: true, today: TODAY, databases: [board] })).records.some((r) => r.rowId === blocked));
  // … and ⌘Z: the step it keeps, run by tasks.batch.undo.
  await command(anna, { action: "tasks.batch.undo", undo: [{ kind: "row.cells", pageId: board, rowId: blocked, cells: { [before.doneState!.field]: before.doneState!.value } }] });
  const after = (await crossRecords(anna, wid, { mine: true, open: true, today: TODAY, databases: [board] })).records.find((r) => r.rowId === blocked)!;
  assert.equal(after.status, "In Arbeit");
  assert.equal(after.done, false);
});

test("a task in a document ticked off comes back with its state from before", async () => {
  const doc = createdResult(await command(anna, { action: "page.import", workspaceId: wid, spaceId: space, title: "Plan", content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-status="progress" data-due="${TODAY}"><p>Angebot</p></li></ul>`, format: "html" })).id;
  const found = (await myTasks(anna, wid)).find((t) => t.pageId === doc)!;
  assert.equal(found.status, "progress");
  await command(anna, { action: "task.update", pageId: doc, rowId: null, index: found.index, text: found.text, checked: true });
  assert.ok(!(await myTasks(anna, wid)).some((t) => t.pageId === doc));
  await command(anna, { action: "tasks.batch.undo", undo: [{ kind: "task.update", pageId: doc, rowId: null, index: found.index, text: found.text, status: found.status }] });
  const back = (await myTasks(anna, wid)).find((t) => t.pageId === doc)!;
  assert.equal(back.status, "progress");
  assert.equal(back.checked, false);
});
