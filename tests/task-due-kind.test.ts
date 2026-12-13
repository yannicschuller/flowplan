// #1040: "Heute fällig" became its own notification kind "task_due" (only in
// the inbox by default), split off "reminder" (on everywhere). The data step
// (modules/api/data-steps.ts taskDueKind) carries over what people and the instance
// had for "reminder"; schema 197 keys the sent notices by record as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-due-kind-"));
const { run, id, all, one, migrateTaskRemindersRow } = await import("../modules/platform/db");
const { runDataSteps, TASK_DUE_KIND_STEP } = await import("../modules/api/data-steps");
const { notificationDefaults } = await import("../modules/platform/notification-kinds");
const { notificationPrefs } = await import("../modules/notifications/notification-prefs");
import type { Identity } from "../modules/shared/types";

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const onDefaults = await person("Ada");
const quiet = await person("Quinn"); // reminders: push and e-mail off
const pushy = await person("Pia"); // reminders: push on, e-mail and chat apps off
const old = await person("Otto"); // a row saved before the chat apps existed
const reminderRow = (user: Identity, inbox: number, push: number, email: number, messenger: number | null) =>
  run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger) VALUES(?,'reminder',?,?,?,?)", user.id, inbox, push, email, messenger);
await reminderRow(quiet, 1, 0, 0, 0);
await reminderRow(pushy, 1, 1, 0, 0);
await reminderRow(old, 1, 1, 1, null);

// The step as at the update: not done yet.
const step = async () => {
  await run("DELETE FROM data_migrations WHERE name=?", TASK_DUE_KIND_STEP);
  await runDataSteps([TASK_DUE_KIND_STEP]);
  assert.ok(await one("SELECT 1 FROM data_migrations WHERE name=?", TASK_DUE_KIND_STEP), "the step failed");
};
const defaults = async (kind: string) =>
  (await one<{ inbox: number; push: number; email: number; messenger: number }>("SELECT inbox,push,email,messenger FROM notification_defaults WHERE kind=?", kind))!;
const setReminderDefault = (inbox: number, push: number, email: number, messenger: number) =>
  run("UPDATE notification_defaults SET inbox=?,push=?,email=?,messenger=? WHERE kind='reminder'", inbox, push, email, messenger);
const code = (on: { inbox: boolean; push: boolean; email: boolean; messenger: boolean }) => ({
  inbox: +on.inbox,
  push: +on.push,
  email: +on.email,
  messenger: +on.messenger,
});

test("the instance's default for 'task_due' is the inbox only", async () => {
  assert.deepEqual({ ...(await defaults("task_due")) }, { inbox: 1, push: 0, email: 0, messenger: 0 });
});

test("a person on the defaults gets 'Heute fällig' in the inbox only", async () => {
  await step();
  assert.equal((await all("SELECT 1 FROM notification_prefs WHERE user_id=?", onDefaults.id)).length, 0, "no row needed");
  assert.deepEqual((await notificationPrefs(onDefaults)).task_due, { inbox: true, push: false, email: false, messenger: false });
  assert.deepEqual((await notificationPrefs(onDefaults)).reminder, { inbox: true, push: true, email: true, messenger: true });
});

test("whoever set reminders keeps those channels for 'Heute fällig'", async () => {
  await step();
  // Push and e-mail off stay off.
  assert.deepEqual((await notificationPrefs(quiet)).task_due, { inbox: true, push: false, email: false, messenger: false });
  // Push on stays on.
  assert.deepEqual((await notificationPrefs(pushy)).task_due, { inbox: true, push: true, email: false, messenger: false });
  // Chat apps never set followed the reminders' default (on) – and still do.
  assert.deepEqual((await notificationPrefs(old)).task_due, { inbox: true, push: true, email: true, messenger: true });
  // The reminders themselves are untouched.
  assert.deepEqual((await notificationPrefs(quiet)).reminder, { inbox: true, push: false, email: false, messenger: false });
});

test("an administrator's changed 'reminder' default is carried over, else the new default applies", async () => {
  await setReminderDefault(1, 0, 1, 0);
  await step();
  assert.deepEqual({ ...(await defaults("task_due")) }, { inbox: 1, push: 0, email: 1, messenger: 0 });
  // As in code again: the new default.
  await setReminderDefault(1, 1, 1, 1);
  await step();
  assert.deepEqual({ ...(await defaults("task_due")) }, code(notificationDefaults.task_due));
  assert.deepEqual({ ...(await defaults("reminder")) }, code(notificationDefaults.reminder));
});

test("the step is idempotent: run again, nothing doubles and a later choice stays", async () => {
  await step();
  const before = await all("SELECT user_id,kind,inbox,push,email,messenger FROM notification_prefs ORDER BY user_id,kind");
  await step();
  assert.deepEqual(await all("SELECT user_id,kind,inbox,push,email,messenger FROM notification_prefs ORDER BY user_id,kind"), before);
  // Pia turns push off for due tasks afterwards: a new run does not undo it.
  await run("UPDATE notification_prefs SET push=0 WHERE user_id=? AND kind='task_due'", pushy.id);
  await step();
  assert.equal((await notificationPrefs(pushy)).task_due.push, false);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM notification_prefs WHERE kind='task_due'"))!.n, 3);
});

test("schema 197: task_reminders gets row_id in its key – once, keeping the rows", () => {
  const d = new DatabaseSync(":memory:");
  d.exec("CREATE TABLE task_reminders(user_id TEXT NOT NULL,page_id TEXT NOT NULL,text TEXT NOT NULL,due TEXT NOT NULL,PRIMARY KEY(user_id,page_id,text,due))");
  d.prepare("INSERT INTO task_reminders VALUES(?,?,?,?)").run("u", "p", "Review", "2026-12-10");
  migrateTaskRemindersRow(d);
  migrateTaskRemindersRow(d);
  assert.deepEqual(
    d.prepare("PRAGMA table_info(task_reminders)").all().filter((c) => c.pk).map((c) => c.name),
    ["user_id", "page_id", "row_id", "text", "due"],
  );
  assert.deepEqual({ ...d.prepare("SELECT * FROM task_reminders").get() }, { user_id: "u", page_id: "p", row_id: "", text: "Review", due: "2026-12-10" });
  // Two records, same text, same day: two rows.
  d.prepare("INSERT INTO task_reminders VALUES(?,?,?,?,?)").run("u", "p", "r1", "Review", "2026-12-10");
  d.prepare("INSERT INTO task_reminders VALUES(?,?,?,?,?)").run("u", "p", "r2", "Review", "2026-12-10");
  assert.equal(d.prepare("SELECT COUNT(*) n FROM task_reminders").get()?.n, 3);
  d.close();
});
