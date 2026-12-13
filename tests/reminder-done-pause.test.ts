// Reminders of done tasks (#1025, modules/notifications/page-reminders.ts reminderPaused,
// modules/databases/date-reminders.ts): a task ticked off before its reminder is not
// reminded of – a record done by its status or its checkbox, a task in a
// document – the reminder is kept and goes out once the task is open again;
// a recurring task's reminder moves on to its next one and reminds there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-reminder-done-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { processPageReminders, setPageReminder } = await import("../modules/notifications/page-reminders");
const { processDateReminders } = await import("../modules/databases/date-reminders");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const SET_AT = Date.parse("2027-03-01T00:00:00Z");
const inbox = async (kind: string) => (await all<{ row_id: string | null; body: string }>("SELECT row_id,body FROM notifications WHERE user_id=? AND kind=? ORDER BY seq", anna.id, kind)).length;

// A task database: a status (done: "Erledigt") and a done checkbox in another.
const database = async (title: string, fields: Field[]) => {
  const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  const db = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", pageId))!;
  await command(anna, { action: "database.update", pageId, version: db.version, fields: [{ id: "title", name: "Name", type: "text" }, ...fields], views: JSON.parse(db.views) });
  return pageId;
};
const rowVersion = async (rowId: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version;
const update = async (pageId: string, rowId: string, cells: { status: string } | { done: boolean }) =>
  command(anna, { action: "row.update", pageId, rowId, version: await rowVersion(rowId), cells });
const statusDb = await database("Aufgaben-DB", [
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
  { id: "due", name: "Fällig", type: "date" },
]);
const checkDb = await database("Checkliste", [
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "due", name: "Fällig", type: "date" },
]);

test("a record done by its status: its reminder waits, and goes out once it is open again", async () => {
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: statusDb, cells: { title: "Angebot", status: "Offen" } })).id;
  const reminder = (await setPageReminder(anna, { pageId: statusDb, rowId, at: "2027-04-01T09:00:00Z", note: "Angebot" }, SET_AT)).reminder;
  await update(statusDb, rowId, { status: "Erledigt" });
  const before = await inbox("page_reminder");
  assert.equal(await processPageReminders(Date.parse("2027-04-01T09:00:00Z")), 0);
  assert.equal(await inbox("page_reminder"), before);
  // Kept, paused – and listed so.
  const stored = (await one<{ paused_at: number | null }>("SELECT paused_at FROM page_reminders WHERE id=?", reminder.id))!;
  assert.ok(stored.paused_at);
  const list = async () => {
    const result = await command(anna, { action: "pageReminder.list", workspaceId: wid });
    return z.object({ reminders: z.array(z.object({ id: z.string(), paused: z.boolean().optional() })) }).parse(result);
  };
  const listed = await list();
  assert.equal(listed.reminders.find((r) => r.id === reminder.id)?.paused, true);
  // Still done: later rounds do not send it either.
  assert.equal(await processPageReminders(Date.parse("2027-04-01T10:00:00Z")), 0);
  // Open again: it goes out with the next round.
  await update(statusDb, rowId, { status: "Offen" });
  const open = await list();
  assert.equal(open.reminders.find((r) => r.id === reminder.id)?.paused, undefined);
  assert.equal(await processPageReminders(Date.parse("2027-04-01T10:01:00Z")), 1);
  assert.equal(await one("SELECT 1 FROM page_reminders WHERE id=?", reminder.id), undefined);
});

test("a record done by its checkbox: neither its own reminder nor its date's reminder goes out", async () => {
  // The date reminder needs a moment ahead of the real clock (it is armed now).
  const due = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: checkDb, cells: { title: "Steuer", done: false, due } })).id;
  await command(anna, { action: "reminder.set", pageId: checkDb, rowId, fieldId: "due", offset: 0, timeZone: "UTC" });
  await setPageReminder(anna, { pageId: checkDb, rowId, at: "2027-04-02T09:00:00Z" }, SET_AT);
  await update(checkDb, rowId, { done: true });
  const at = Date.parse(`${due}:00Z`);
  const dateBefore = await inbox("reminder");
  assert.equal(await processDateReminders(at), 0);
  assert.equal(await inbox("reminder"), dateBefore);
  assert.equal(await processPageReminders(Date.parse("2027-04-02T09:00:00Z")), 0);
  // Unticked: the date's reminder still due goes out, once.
  await update(checkDb, rowId, { done: false });
  assert.equal(await processDateReminders(at + 60_000), 1);
  assert.equal(await processDateReminders(at + 120_000), 0);
  assert.equal(await processPageReminders(Date.parse("2027-04-02T09:01:00Z")), 1);
});

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ownTask = async (text: string) => {
  const added = z.object({ pageId: z.string() }).parse(await command(anna, { action: "task.add", workspaceId: wid, text: `${text} morgen`, today: today(), locale: "de" }));
  const task = (await myTasks(anna, wid)).find((t) => t.pageId === added.pageId && t.text === text)!;
  assert.ok(task, text);
  return task;
};
const tick = async (task: { pageId: string; rowId: string | null; text: string }, checked: boolean, extra: { today?: string } = {}) => {
  const index = (await one<{ idx: number }>("SELECT idx FROM doc_tasks WHERE page_id=? AND text=? AND checked=? ORDER BY idx LIMIT 1", task.pageId, task.text, checked ? 0 : 1))!.idx;
  await command(anna, { action: "task.update", pageId: task.pageId, rowId: task.rowId, index: Number(index), text: task.text, checked, ...extra });
};

test("a task in a document ticked off: its reminder waits; unticked it reminds again", async () => {
  const task = await ownTask("Bericht schreiben");
  const reminder = (await setPageReminder(anna, { pageId: task.pageId, rowId: null, at: "2027-04-03T09:00:00Z", note: task.text }, SET_AT)).reminder;
  // Another reminder of the same page, not of a task: goes out as before.
  await setPageReminder(anna, { pageId: task.pageId, rowId: null, at: "2027-04-03T09:00:00Z", note: "Etwas anderes" }, SET_AT);
  await tick(task, true);
  assert.equal(await processPageReminders(Date.parse("2027-04-03T09:00:00Z")), 1);
  assert.ok((await one<{ paused_at: number | null }>("SELECT paused_at FROM page_reminders WHERE id=?", reminder.id))!.paused_at);
  await tick(task, false);
  assert.equal(await processPageReminders(Date.parse("2027-04-03T09:05:00Z")), 1);
  assert.equal(await one("SELECT 1 FROM page_reminders WHERE id=?", reminder.id), undefined);
});

test("a recurring task in a document: ticked off, its reminder moves to the next one and goes out there", async () => {
  const task = await ownTask("Blumen gießen");
  await command(anna, { action: "task.update", pageId: task.pageId, rowId: null, index: task.index, text: task.text, repeat: "weekly/1" });
  const due = (await one<{ due: string }>("SELECT due FROM doc_tasks WHERE page_id=? AND text=?", task.pageId, task.text))!.due;
  const at = Date.parse(`${due}T09:00:00Z`);
  const reminder = (await setPageReminder(anna, { pageId: task.pageId, rowId: null, at, timeZone: "UTC", note: task.text }, Date.now())).reminder;
  await tick(task, true, { today: today() });
  const tasks = await all<{ due: string; checked: number }>("SELECT due,checked FROM doc_tasks WHERE page_id=? AND text=? ORDER BY idx", task.pageId, task.text);
  const next = tasks.find((t) => !Number(t.checked))!;
  assert.ok(next && next.due > due, "the next one is there");
  const moved = (await one<{ at: number }>("SELECT at FROM page_reminders WHERE id=?", reminder.id))!;
  const days = (Date.parse(next.due) - Date.parse(due)) / 86_400_000;
  assert.equal(Number(moved.at), at + days * 86_400_000);
  // Not at the old moment; at the new one.
  assert.equal(await processPageReminders(at), 0);
  assert.equal(await processPageReminders(Number(moved.at)), 1);
});

test("a repeating record done: its reminders go to the next one, which reminds normally", async () => {
  const due = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const rowId = createdResult(await command(anna, { action: "row.create", pageId: statusDb, cells: { title: "Miete", status: "Offen", due } })).id;
  await command(anna, { action: "row.repeat", pageId: statusDb, rowId, version: await rowVersion(rowId), repeat: { freq: "monthly", interval: 1, field: "due" } });
  await command(anna, { action: "reminder.set", pageId: statusDb, rowId, fieldId: "due", offset: 0, timeZone: "UTC" });
  const bell = (await setPageReminder(anna, { pageId: statusDb, rowId, at: Date.parse(`${due}T08:00:00Z`), timeZone: "UTC", note: "Miete" }, Date.now())).reminder;
  await update(statusDb, rowId, { status: "Erledigt" });
  const next = (await one<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? AND repeat<>'' AND id<>?", statusDb, rowId))!;
  assert.ok(next, "the successor is there");
  const nextDue = z.string().parse(JSON.parse(next.cells).due);
  assert.ok(nextDue > due);
  // Both reminders are the successor's now.
  assert.equal((await one<{ row_id: string }>("SELECT row_id FROM date_reminders WHERE user_id=? AND field_id='due' AND row_id=?", anna.id, next.id))?.row_id, next.id);
  const moved = (await one<{ row_id: string; at: number }>("SELECT row_id,at FROM page_reminders WHERE id=?", bell.id))!;
  assert.equal(moved.row_id, next.id);
  assert.equal(new Date(Number(moved.at)).toISOString().slice(0, 16), `${nextDue}T08:00`);
  // The successor's date reminds (09:00 of its day) and its own reminder too.
  const dateBefore = await inbox("reminder");
  assert.equal(await processDateReminders(Date.parse(`${nextDue}T09:00:00Z`)), 1);
  assert.equal(await inbox("reminder"), dateBefore + 1);
  assert.equal(await processPageReminders(Number(moved.at)), 1);
});
