// #1132 (Limelord_): a record in My tasks showed its bell as set although
// only a task in the record's document had a reminder. Both reminders are
// of the same page and record (page_id, row_id); a task's has the task's
// text as its note. pageReminder.list now marks those of a task (`task`),
// and the record's bell takes only one that is not (recordReminder) – a
// task's bell only one with its own text (isTaskReminder).
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-bell-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { indexRowTasks } = await import("../modules/tasks/doc-tasks");
const { requirePage } = await import("../modules/workspaces/permissions");
const { setPageReminder } = await import("../modules/notifications/page-reminders");
const { recordReminder, isTaskReminder } = await import("../modules/tasks/task-reminder-parse");
type PageReminder = import("../modules/notifications/page-reminders").PageReminder;

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const SET_AT = Date.parse("2027-03-01T00:00:00Z");
const act = async (input: Record<string, JsonValue | undefined>) => createdResult(await command(anna, input));
const reminder = z.object({ id: z.string(), pageId: z.string(), rowId: z.string().nullable(), workspaceId: z.string(), at: z.string(), timeZone: z.string(), note: z.string(), title: z.string(), icon: z.string(), paused: z.boolean().optional(), task: z.boolean().optional() });
const list = async () => z.object({ reminders: z.array(reminder) }).parse(await command(anna, { action: "pageReminder.list", workspaceId: wid })).reminders;

// "Tasks": a record with a task in its document, as in the report.
const tasksDb = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Tasks", kind: "database" })).id;
const record = async (title: string, taskText: string) => {
  const rowId = (await act({ action: "row.create", pageId: tasksDb, cells: { title } })).id;
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${taskText}</p></li></ul>`;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rowId, Buffer.from(htmlState(html)), html, id());
  await indexRowTasks(anna, await requirePage(anna, tasksDb), rowId);
  return rowId;
};

test("a reminder of a task in a record's document lights the task's bell, not the record's", async () => {
  const rowId = await record("Lidt Klogere CF12", "Denne mangler");
  const own = (await setPageReminder(anna, { pageId: tasksDb, rowId, at: "2027-04-01T09:00:00Z", note: "Denne mangler" }, SET_AT)).reminder;
  assert.equal(own.task, true);
  const reminders = await list();
  const listed = reminders.find((r) => r.id === own.id)!;
  assert.equal(listed.task, true);
  // The record has no reminder of its own: its bell is off.
  assert.equal(recordReminder(reminders, { pageId: tasksDb, rowId }), undefined);
  // The task's bell is on.
  assert.equal(
    reminders.find((r) => r.pageId === tasksDb && r.rowId === rowId && isTaskReminder(r, "Denne mangler"))?.id,
    own.id,
  );
});

test("the record's own reminder (its title or no note) lights the record's bell, not the task's", async () => {
  const rowId = await record("Angebot", "Preise prüfen");
  const titled = (await setPageReminder(anna, { pageId: tasksDb, rowId, at: "2027-04-02T09:00:00Z", note: "Angebot" }, SET_AT)).reminder;
  assert.equal(titled.task, undefined);
  let reminders = await list();
  assert.equal(recordReminder(reminders, { pageId: tasksDb, rowId })?.id, titled.id);
  assert.equal(reminders.find((r) => r.rowId === rowId && isTaskReminder(r, "Preise prüfen")), undefined);
  // Without a note it is the record's too.
  await command(anna, { action: "pageReminder.delete", id: titled.id });
  const bare = (await setPageReminder(anna, { pageId: tasksDb, rowId, at: "2027-04-02T10:00:00Z" }, SET_AT)).reminder;
  reminders = await list();
  assert.equal(recordReminder(reminders, { pageId: tasksDb, rowId })?.id, bare.id);
});

test("recordReminder: only the record's own reminder, of that very record", () => {
  const r = (over: Partial<PageReminder>): PageReminder => ({
    id: id(),
    pageId: "db",
    rowId: "row",
    workspaceId: "w",
    at: "2027-04-01T09:00:00.000Z",
    timeZone: "UTC",
    note: "",
    title: "",
    icon: "",
    ...over,
  });
  const ofTask = r({ note: "Aufgabe", task: true });
  const otherRow = r({ rowId: "other" });
  const page = r({ rowId: null });
  assert.equal(recordReminder([ofTask, otherRow, page], { pageId: "db", rowId: "row" }), undefined);
  const own = r({ note: "Eintrag" });
  assert.equal(recordReminder([ofTask, own], { pageId: "db", rowId: "row" }), own);
});
