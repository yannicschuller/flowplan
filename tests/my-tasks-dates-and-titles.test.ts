import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-my-tasks-dates-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { reminderLocalDate } = await import("../modules/tasks/task-reminder-parse");
const { listPageReminders } = await import("../modules/notifications/page-reminders");
const { dueCells } = await import("../modules/tasks/due-move");
const { crossRecords } = await import("../modules/tasks/cross-records");
const user = { id: id(), name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, user.name, user.email);
const workspaceId = await createWorkspace(user.id, "Tasks");
const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
const page = async (kind: "document" | "database") =>
  createdResult(await command(user, { action: "page.create", workspaceId, spaceId, kind, title: "Tasks" })).id;

async function documentWith(text: string, repeat = false) {
  const pageId = await page("document");
  const { generation } = (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!;
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2031-01-05"${repeat ? ' data-repeat="daily/1"' : ""}><p>${text}</p></li></ul>`;
  await command(user, { action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return pageId;
}

test("editing the end or middle of an emoji title keeps adjacent text and formatting", async () => {
  const pageId = await documentWith("📦 Buy <strong>milk</strong>");
  let text = "📦 Buy milk";
  for (const newText of ["📦 Buy bread", "📦 Buy bread today", "📦 Buy tea today", "📚 Buy tea today"]) {
    await command(user, { action: "task.update", pageId, index: 0, text, newText });
    assert.equal((await one<{ text: string }>("SELECT text FROM doc_tasks WHERE page_id=?", pageId))!.text, newText);
    text = newText;
  }
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html, /<strong>tea/);
});

test("a renamed task's own reminder still pauses when the task is completed", async () => {
  const text = "📦 Report";
  const newText = "📦 Send report";
  const pageId = await documentWith(text);
  const at = new Date(Date.now() + 86_400_000).toISOString();
  await command(user, { action: "pageReminder.set", pageId, at, timeZone: "UTC", note: text });
  await command(user, { action: "task.update", pageId, index: 0, text, newText });
  await command(user, { action: "task.update", pageId, index: 0, text: newText, checked: true });
  const { reminders } = await listPageReminders(user, { workspaceId });
  const reminder = reminders.find((r) => r.pageId === pageId);
  assert.equal(reminder?.note, newText);
  assert.equal(reminder?.paused, true);
});

test("the bell uses the due instant, a local time as written, or 09:00 on an all-day record", () => {
  assert.equal(reminderLocalDate("2031-01-05T06:30:00Z", 0)?.toISOString(), "2031-01-05T06:30:00.000Z");
  assert.equal(reminderLocalDate("2031-01-05T15:30:00+09:00", 60)?.toISOString(), "2031-01-05T05:30:00.000Z");
  assert.deepEqual(reminderLocalDate("2031-01-05T15:30", 60), new Date(2031, 0, 5, 14, 30));
  assert.deepEqual(reminderLocalDate("2031-01-05", 0), new Date(2031, 0, 5, 9));
});

test("moving a timed calendar range by day keeps both times", () => {
  assert.deepEqual(dueCells("end", "2031-01-05T01:00", "2031-01-07", { field: "start", value: "2031-01-04T22:00" }), {
    start: "2031-01-06T22:00", end: "2031-01-07T01:00",
  });
  const record = { dueAt: "2031-01-04T23:30:00Z", dueRange: { field: "start", value: "2031-01-04T22:00:00Z" } };
  assert.deepEqual(dueCells("end", record.dueAt, "2031-01-07", record.dueRange, "Asia/Tokyo"), {
    start: "2031-01-06T22:00:00Z", end: "2031-01-06T23:30:00Z",
  });
});

test("overdue filtering and grouping use the same local day for an instant", async () => {
  const pageId = await page("database");
  const date = "2031-01-04T23:30:00Z";
  const rowId = createdResult(await command(user, { action: "row.create", pageId, cells: { title: "Meeting", assignee: user.id, date } })).id;
  const find = async (due: string, zone: string) =>
    (await crossRecords(user, workspaceId, { tasks: true, today: "2031-01-05", due, zone })).records.find((r) => r.rowId === rowId);
  const { taskBadges, myTaskLists } = await import("../modules/tasks/task-badges");
  const badge = await taskBadges(user, workspaceId, "2031-01-05", "Asia/Tokyo");
  assert.equal(badge.overdue, 0);
  const list = await myTaskLists(user, workspaceId, "today", "2031-01-04", "Asia/Tokyo");
  assert.equal(list.records.some((record) => record.rowId === rowId), false);
  assert.equal(await find("overdue", "Asia/Tokyo"), undefined);
  assert.equal((await find("today", "Asia/Tokyo"))?.due, "2031-01-05");
  assert.equal((await find("overdue", "UTC"))?.dueAt, date);
});

test("each completed occurrence is logged once even after saving the document again", async () => {
  const text = "Daily standup";
  const pageId = await documentWith(text, true);
  for (const index of [0, 1]) {
    await command(user, { action: "task.update", pageId, index, text, checked: true, today: `2031-01-0${5 + index}` });
  }
  await command(user, { action: "task.update", pageId, index: 2, text, due: "2031-01-08" });
  assert.equal((await all("SELECT id FROM task_done_log WHERE page_id=?", pageId)).length, 2);
});

test("postponing a timed range from the watch keeps its local day on either side of UTC", async () => {
  const { watchActions } = await import("../modules/mobile/watch-actions");
  const device = { id: id(), platform: "ios", lastSeenAt: 0, createdAt: 0, approvalKey: null };
  const pageId = await page("database");
  const db = (await one<{ fields: string; views: string; version: number }>("SELECT fields, views, version FROM databases WHERE page_id=?", pageId))!;
  const fields = [...JSON.parse(db.fields), { id: "end", name: "End", type: "date" }];
  const views = [...JSON.parse(db.views), { id: id(), name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "date", endDateField: "end" }];
  await command(user, { action: "database.update", pageId, version: db.version, fields, views });
  for (const [zone, date, end] of [
    ["Asia/Tokyo", "2031-01-04T22:00:00Z", "2031-01-04T23:30:00Z"],
    ["America/New_York", "2031-01-06T00:30:00Z", "2031-01-06T01:30:00Z"],
  ]) {
    const rowId = createdResult(await command(user, { action: "row.create", pageId, cells: { title: "Shift", date, end } })).id;
    const actions = [{ clientId: id(), type: "task.postpone", task: `r:${pageId}:${rowId}`, until: "tomorrow" }];
    const { results } = await watchActions({ user, device, via: "watch", watchId: id() }, { today: "2031-01-05", zone, actions });
    assert.partialDeepStrictEqual(results[0], { ok: true, due: "2031-01-06" });
    const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);
    assert.equal(Date.parse(cells.date), Date.parse(date) + 86400000);
    assert.equal(Date.parse(cells.end), Date.parse(end) + 86400000);
  }
});
