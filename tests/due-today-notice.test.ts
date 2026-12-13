// #1040 "Reminders for tasks with no reminder set": the notification the
// reporter got (inbox, group "Tasks": "Due today: Test · Tasks", "Open task")
// is "Heute fällig" (modules/tasks/doc-tasks.ts processDueTasks) – sent for every open
// document task given to a person on its due date, with no reminder set,
// because the kind "reminder" was on by default. Records themselves get no
// such notice. The inbox, the chat apps and the settings now say what it
// is and where it is switched off; it is a kind of its own, "task_due",
// only in the inbox by default, and the preferences people had for
// "reminder" are carried over (modules/api/data-steps.ts taskDueKind).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-due-today-"));
const { run, id, all, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { processDueTasks } = await import("../modules/tasks/doc-tasks");
const { processPageReminders } = await import("../modules/notifications/page-reminders");
const { processDateReminders } = await import("../modules/databases/date-reminders");
const { notificationDefaults, notificationKinds } = await import("../modules/platform/notification-kinds");
const { notificationLine, notificationSwitchOff } = await import("../modules/notifications/notification-display");
const { notificationMessage } = await import("../modules/notifications/messengers");
const { quickReminder } = await import("../modules/tasks/task-reminder-parse");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const lime = await person("Lime");
const wid = await createWorkspace(lime.id, "Team");
const space = (await bootstrap(lime, wid)).spaces[0].id;
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const taskList = (text: string) => `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${today}"><p>${text}</p></li></ul>`;
type Notice = Required<Parameters<typeof notificationLine>[0]>;
const { field } = await import("../modules/databases/database-schema");
const storedFields = async (pageId: string) => {
  const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))!.fields);
  field.array().parse(fields);
  return fields;
};
const notices = () => all<Notice>("SELECT * FROM notifications WHERE user_id=? ORDER BY created_at", lime.id);
// Everything that could notify a person about a due task, as the workers run it.
const allWorkers = async () => {
  await processDueTasks(today);
  await processPageReminders(Date.now());
  await processDateReminders(Date.now());
};
const noReminders = async () => {
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM page_reminders"))!.n, 0, "a page reminder exists");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM date_reminders"))!.n, 0, "a date reminder exists");
};
const en = (de: string, english: string) => english;

test("'Heute fällig' is a kind of its own, only in the inbox by default; reminders stay on everywhere", () => {
  assert.deepEqual(notificationDefaults.task_due, { inbox: true, push: false, email: false, messenger: false });
  assert.equal(notificationKinds.task_due, "Fällige Aufgaben");
  assert.deepEqual(notificationDefaults.reminder, { inbox: true, push: true, email: true, messenger: true });
  assert.equal(notificationKinds.reminder, "Erinnerungen");
});

test("a plain document task given to oneself, due today, no reminder set: 'Heute fällig'", async () => {
  await run("DELETE FROM notifications");
  const pageId = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notes", kind: "document" })).id;
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(lime, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(taskList(`Test ${mention(lime)}`))).toString("base64") });
  await noReminders();
  assert.equal((await notices()).length, 0, "giving oneself a task notifies nobody");
  await allWorkers();
  const [n, ...rest] = await notices();
  assert.equal(rest.length, 0);
  assert.equal(n.kind, "task_due");
  assert.equal(n.subtype, "task_due");
  const line = notificationLine(n, en);
  assert.equal(line.title, "Due today: Test @Lime");
  assert.equal(line.place, "Notes");
  assert.match(line.detail || "", /Not a reminder/);
  assert.deepEqual(notificationSwitchOff(line, en), { label: "Turn off notifications for due tasks", href: "#settings/notifications/kinds" });
  // Once a day only.
  await allWorkers();
  assert.equal((await notices()).length, 1);
});

test("a document task in a record (the reporter's case): 'Heute fällig' with the record's title", async () => {
  await run("DELETE FROM notifications");
  const db = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tasks", kind: "database" })).id;
  const rowId = createdResult(await command(lime, { action: "row.create", pageId: db, cells: {} })).id;
  const fields = await storedFields(db);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ [fields[0].id]: "Website" }), rowId);
  const { ensureRowDocument } = await import("../modules/document-model/row-document");
  const stored = await ensureRowDocument((await one<Row>("SELECT * FROM rows WHERE id=?", rowId))!);
  await command(lime, { action: "row.document.sync", pageId: db, rowId, generation: stored.generation, update: Buffer.from(htmlState(taskList(`Test ${mention(lime)}`))).toString("base64") });
  await noReminders();
  await allWorkers();
  const list = await notices();
  assert.equal(list.length, 1);
  const line = notificationLine(list[0], en);
  assert.equal(list[0].subtype, "task_due");
  assert.equal(list[0].row_id, rowId);
  assert.equal(line.place, "Website · Tasks");
  // The chat apps name it as what it is, not "Reminder".
  const message = await notificationMessage(list[0], "en", { preview: true, encrypted: false });
  assert.match(message.title, /· Due today$/);
});

test("a record of a task database, assigned and due today, no reminder: no notification at all", async () => {
  await run("DELETE FROM notifications");
  const db = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Board", kind: "database" })).id;
  const fields = await storedFields(db);
  const due = { id: "due", name: "Due", type: "date" };
  const who = { id: "who", name: "Assignee", type: "person" };
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([...fields, due, who]), db);
  await command(lime, { action: "row.create", pageId: db, cells: { [fields[0].id]: "Release", due: today, who: [lime.id] } });
  await noReminders();
  await allWorkers();
  assert.deepEqual(await notices(), []);
});

test("switched off ('Fällige Aufgaben' in the inbox): no 'Heute fällig'", async () => {
  await run("DELETE FROM notifications");
  await run("DELETE FROM task_reminders");
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger) VALUES(?,?,0,0,0,0)", lime.id, "task_due");
  await allWorkers();
  assert.deepEqual(await notices(), []);
  await run("DELETE FROM notification_prefs WHERE user_id=?", lime.id);
});

test("reminders switched off do not switch off 'Heute fällig' any more – and the other way round", async () => {
  await run("DELETE FROM notifications");
  await run("DELETE FROM task_reminders");
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger) VALUES(?,?,0,0,0,0)", lime.id, "reminder");
  await allWorkers();
  const list = await notices();
  assert.ok(list.length > 0);
  assert.ok(list.every((n) => n.kind === "task_due"));
  await run("DELETE FROM notification_prefs WHERE user_id=?", lime.id);
});

test("a person on the defaults gets 'Heute fällig' in the inbox only – no push, e-mail or chat app", async () => {
  const { notificationOn } = await import("../modules/platform/notification-kinds");
  const on = async (channel: "inbox" | "push" | "email" | "messenger", kind: string) =>
    !!(await one(`SELECT 1 x WHERE ${notificationOn(channel, `'${lime.id}'`, `'${kind}'`)}`));
  assert.equal(await on("inbox", "task_due"), true);
  for (const channel of ["push", "email", "messenger"] as const) assert.equal(await on(channel, "task_due"), false, channel);
  // Reminders someone set still arrive everywhere.
  for (const channel of ["inbox", "push", "email", "messenger"] as const) assert.equal(await on(channel, "reminder"), true, channel);
  // No push is queued for it (the trigger reads the same preference).
  await run("DELETE FROM notifications");
  await run("DELETE FROM task_reminders");
  await run("DELETE FROM push_deliveries");
  await allWorkers();
  assert.ok((await notices()).length > 0);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM push_deliveries"))!.n, 0);
});

test("two records of one database with the same task due the same day: a notice for each", async () => {
  await run("DELETE FROM notifications");
  await run("DELETE FROM task_reminders");
  await run("DELETE FROM doc_tasks");
  const db = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Projects", kind: "database" })).id;
  const { ensureRowDocument } = await import("../modules/document-model/row-document");
  const rows: string[] = [];
  for (let i = 0; i < 2; i++) {
    const rowId = createdResult(await command(lime, { action: "row.create", pageId: db, cells: {} })).id;
    const stored = await ensureRowDocument((await one<Row>("SELECT * FROM rows WHERE id=?", rowId))!);
    await command(lime, { action: "row.document.sync", pageId: db, rowId, generation: stored.generation, update: Buffer.from(htmlState(taskList(`Review ${mention(lime)}`))).toString("base64") });
    rows.push(rowId);
  }
  assert.equal(await processDueTasks(today), 2);
  assert.deepEqual((await notices()).map((n) => n.row_id).sort(), [...rows].sort());
  // Once a day each.
  assert.equal(await processDueTasks(today), 0);
  assert.equal((await notices()).length, 2);
});

test("a '!' inside a word or without a date sets no reminder", () => {
  assert.equal(quickReminder("Urgent! today", { today }), null);
  assert.equal(quickReminder("Fix it !", { today }), null);
  assert.equal(quickReminder("Hallo!", { today }), null);
});
