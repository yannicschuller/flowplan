// #1040 "Reminders for tasks with no reminder set": the notification the
// reporter got (inbox, group "Tasks": "Due today: Test · Tasks", "Open task")
// is "Heute fällig" (lib/doc-tasks.ts processDueTasks) – sent for every open
// document task given to a person on its due date, with no reminder set,
// because the kind "reminder" is on by default. Records themselves get no
// such notice. The inbox, the chat apps and the settings now say what it
// is and where it is switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-due-today-"));
const { run, id, all, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { processDueTasks } = await import("../lib/doc-tasks");
const { processPageReminders } = await import("../lib/page-reminders");
const { processDateReminders } = await import("../lib/date-reminders");
const { notificationDefaults, notificationKinds } = await import("../lib/notification-kinds");
const { notificationLine, notificationSwitchOff } = await import("../lib/notification-display");
const { notificationMessage } = await import("../lib/messengers");
const { quickReminder } = await import("../lib/task-reminder-parse");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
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
type Notice = { id: string; body: string; kind: string; subtype: string | null; params: string | null; page_id: string | null; row_id: string | null; actor_id: string | null; excerpt: string | null; severity: string | null; read_at: string | null; created_at: string; markup: string | null; link: string | null };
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

test("the reason: 'Heute fällig' is on for every channel by default, under the kind of date reminders", () => {
  assert.deepEqual(notificationDefaults.reminder, { inbox: true, push: true, email: true, messenger: true });
  assert.equal(notificationKinds.reminder, "Fällige Aufgaben und Datums-Erinnerungen");
});

test("a plain document task given to oneself, due today, no reminder set: 'Heute fällig'", async () => {
  await run("DELETE FROM notifications");
  const pageId = ((await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notes", kind: "document" })) as { id: string }).id;
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(lime, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(taskList(`Test ${mention(lime)}`))).toString("base64") });
  await noReminders();
  assert.equal((await notices()).length, 0, "giving oneself a task notifies nobody");
  await allWorkers();
  const [n, ...rest] = await notices();
  assert.equal(rest.length, 0);
  assert.equal(n.kind, "reminder");
  assert.equal(n.subtype, "task_due");
  const line = notificationLine(n as never, en);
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
  const db = ((await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tasks", kind: "database" })) as { id: string }).id;
  const rowId = ((await command(lime, { action: "row.create", pageId: db, cells: {} })) as { id: string }).id;
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields) as { id: string }[];
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ [fields[0].id]: "Website" }), rowId);
  const { ensureRowDocument } = await import("../lib/row-documents");
  const stored = await ensureRowDocument((await one("SELECT * FROM rows WHERE id=?", rowId)) as never);
  await command(lime, { action: "row.document.sync", pageId: db, rowId, generation: stored.generation, update: Buffer.from(htmlState(taskList(`Test ${mention(lime)}`))).toString("base64") });
  await noReminders();
  await allWorkers();
  const list = await notices();
  assert.equal(list.length, 1);
  const line = notificationLine(list[0] as never, en);
  assert.equal(list[0].subtype, "task_due");
  assert.equal(list[0].row_id, rowId);
  assert.equal(line.place, "Website · Tasks");
  // The chat apps name it as what it is, not "Reminder".
  const message = await notificationMessage(list[0], "en", { preview: true, encrypted: false });
  assert.match(message.title, /· Due today$/);
});

test("a record of a task database, assigned and due today, no reminder: no notification at all", async () => {
  await run("DELETE FROM notifications");
  const db = ((await command(lime, { action: "page.create", workspaceId: wid, spaceId: space, title: "Board", kind: "database" })) as { id: string }).id;
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields) as { id: string; type: string; name: string }[];
  const due = { id: "due", name: "Due", type: "date" };
  const who = { id: "who", name: "Assignee", type: "person" };
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([...fields, due, who]), db);
  await command(lime, { action: "row.create", pageId: db, cells: { [fields[0].id]: "Release", due: today, who: [lime.id] } });
  await noReminders();
  await allWorkers();
  assert.deepEqual(await notices(), []);
});

test("switched off ('Fällige Aufgaben und Datums-Erinnerungen' in the inbox): no 'Heute fällig'", async () => {
  await run("DELETE FROM notifications");
  await run("DELETE FROM task_reminders");
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger) VALUES(?,?,0,0,0,0)", lime.id, "reminder");
  await allWorkers();
  assert.deepEqual(await notices(), []);
  await run("DELETE FROM notification_prefs WHERE user_id=?", lime.id);
});

test("a '!' inside a word or without a date sets no reminder", () => {
  assert.equal(quickReminder("Urgent! today", { today }), null);
  assert.equal(quickReminder("Fix it !", { today }), null);
  assert.equal(quickReminder("Hallo!", { today }), null);
});
