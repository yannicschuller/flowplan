import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-cross-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { crossRecords, recordViews } = await import("../modules/tasks/cross-records");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const me = await user("me"),
  other = await user("other");
const wid = await createWorkspace(me.id, "Projects"),
  boot = await bootstrap(me, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "editor");
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(me, body);
const project = async (title: string, prefix: string) => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
      { id: "who", name: "Assignee", type: "person" },
      { id: "due", name: "Due", type: "date" },
      { id: "key", name: "ID", type: "id", prefix },
    ],
    views: (await database(pageId)).views,
  });
  return pageId;
};
const web = await project("Website", "WEB"),
  app = await project("App", "APP");
await act({ action: "row.create", pageId: web, cells: { title: "Header", status: "Open", who: me.id, due: "2020-01-01" } });
await act({ action: "row.create", pageId: web, cells: { title: "Footer", status: "Done", who: me.id } });
await act({ action: "row.create", pageId: app, cells: { title: "Login", status: "Open", who: me.id } });
await act({ action: "row.create", pageId: app, cells: { title: "Other's", status: "Open", who: other.id } });

test("my open records across all databases", async () => {
  const mine = await crossRecords(me, wid, {});
  assert.deepEqual(mine.records.map((r) => [r.key, r.title]), [["WEB-1", "Header"], ["APP-1", "Login"]]);
  assert.deepEqual((await crossRecords(me, wid, { due: "overdue" })).records.map((r) => r.title), ["Header"]);
  assert.equal((await crossRecords(me, wid, { open: false })).records.length, 3);
  assert.equal((await crossRecords(me, wid, { mine: false, databases: [app] })).records.length, 2);
  assert.deepEqual((await crossRecords(me, wid, { query: "app-1" })).records.map((r) => r.title), ["Login"]);
});

test("records carry their people, status and whether they can be done", async () => {
  const all = await crossRecords(me, wid, { mine: false, open: false, databases: [app] });
  const others = all.records.find((r) => r.title === "Other's")!;
  assert.deepEqual(others.people, [{ id: other.id, name: "other" }]);
  assert.equal(others.status, "Open");
  assert.equal(others.tracked, true);
  assert.equal(others.rowIcon, "");
});

test("records carry their status option's colour (#719)", async () => {
  const status = (await database(app)).fields.find((f) => f.id === "status")!;
  const all = await crossRecords(me, wid, { mine: false, open: false, databases: [app] });
  const login = all.records.find((r) => r.title === "Login")!;
  assert.ok(status.optionColors?.Open);
  assert.equal(login.statusColor, status.optionColors?.Open);
  // An option without a colour of its own: none (its chip keeps the fixed look).
  await act({
    action: "database.update",
    pageId: app,
    version: (await database(app)).version,
    fields: (await database(app)).fields.map((f) => (f.id === "status" ? { ...f, optionColors: {} } : f)),
    views: (await database(app)).views,
  });
  const plain = (await crossRecords(me, wid, { mine: false, open: false, databases: [app] })).records.find((r) => r.title === "Login")!;
  assert.equal(plain.statusColor, null);
});

test("saved views are personal", async () => {
  await act({ action: "recordView.save", workspaceId: wid, name: "Overdue", filter: { due: "overdue" } });
  assert.deepEqual((await recordViews(me, wid)).map((v) => [v.name, v.filter.due]), [["Overdue", "overdue"]]);
  assert.equal((await recordViews(other, wid)).length, 0);
});

test("a saved view is deleted by its owner only", async () => {
  const { id: viewId } = await act({ action: "recordView.save", workspaceId: wid, name: "Mine", filter: { mine: true } });
  // Someone else's delete changes nothing (and tells nothing).
  await command(other, { action: "recordView.delete", viewId });
  assert.ok((await recordViews(me, wid)).some((v) => v.id === viewId));
  await act({ action: "recordView.delete", viewId });
  assert.equal((await recordViews(me, wid)).some((v) => v.id === viewId), false);
  await assert.rejects(async () => await act({ action: "recordView.delete", viewId: "nope" }));
});

test("a person keeps at most 30 saved views per workspace", async () => {
  const before = (await recordViews(me, wid)).length;
  for (let i = before; i < 30; i++) await act({ action: "recordView.save", workspaceId: wid, name: `View ${i}`, filter: {} });
  const names = (await recordViews(me, wid)).map((v) => v.name);
  assert.equal(names.length, 30);
  await assert.rejects(async () => await act({ action: "recordView.save", workspaceId: wid, name: "One too many", filter: {} }), /Höchstens 30/);
  // Someone else's are their own.
  await command(other, { action: "recordView.save", workspaceId: wid, name: "Theirs", filter: {} });
  for (const v of await recordViews(me, wid)) if (/^View \d+$/.test(v.name)) await act({ action: "recordView.delete", viewId: v.id });
});

test("the record layout keeps the title visible and drops unknown properties; viewers cannot change it", async () => {
  const layout = await act({
    action: "database.recordLayout",
    pageId: web,
    layout: { open: "side", properties: "side", hideEmpty: true, hidden: ["title", "due", "due", "gone"] },
  });
  assert.deepEqual(layout.hidden, ["due"]);
  const stored = (await database(web)).recordLayout!;
  assert.deepEqual([stored.open, stored.properties, stored.hideEmpty, stored.hidden], ["side", "side", true, ["due"]]);
  await assert.rejects(async () => await act({ action: "database.recordLayout", pageId: web, layout: { open: "sideways" } }));
  const viewer = await user("viewer");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  await assert.rejects(
    async () => await command(viewer, { action: "database.recordLayout", pageId: web, layout: { hidden: [] } }),
    (e: { status?: number }) => e.status === 403,
  );
  assert.deepEqual((await database(web)).recordLayout!.hidden, ["due"]);
});

test("properties hidden from the reader neither show nor filter, search or sort", async () => {
  const owners = { read: "owners" };
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Secret" })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"], access: owners },
      { id: "who", name: "Assignee", type: "person", access: owners },
      { id: "due", name: "Due", type: "date", access: owners },
      { id: "key", name: "ID", type: "id", prefix: "SEC", access: owners },
    ],
    views: (await database(pageId)).views,
  });
  await act({ action: "row.create", pageId, cells: { title: "Raise", status: "Done", who: other.id, due: "2020-01-01" } });
  // The owner sees it all.
  const own = (await crossRecords(me, wid, { mine: false, open: false, databases: [pageId] })).records;
  assert.deepEqual(own.map((r) => [r.key, r.status, r.due, r.done, r.people.length]), [["SEC-1", "Done", "2020-01-01", true, 1]]);
  // "Assigned to me" cannot probe a hidden person property.
  assert.equal((await crossRecords(other, wid, { databases: [pageId], open: false })).records.length, 0);
  // A hidden status is unknown: the record counts as open, without a pill.
  const [seen, ...rest] = (await crossRecords(other, wid, { mine: false, databases: [pageId] })).records;
  assert.equal(rest.length, 0);
  assert.deepEqual(
    { title: seen.title, key: seen.key, status: seen.status, due: seen.due, done: seen.done, tracked: seen.tracked, people: seen.people },
    { title: "Raise", key: "", status: "", due: null, done: false, tracked: false, people: [] },
  );
  // A hidden due date is no date; a hidden ticket key does not match.
  for (const due of ["overdue", "week", "dated"])
    assert.equal((await crossRecords(other, wid, { mine: false, databases: [pageId], due })).records.length, 0, due);
  assert.equal((await crossRecords(other, wid, { mine: false, databases: [pageId], query: "sec-1" })).records.length, 0);
});

test("a title derived from a hidden property is not shown or searched", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Derived" })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "name", name: "Name", type: "formula", formula: 'prop("Code")' },
      { id: "code", name: "Code", type: "text", access: { read: "owners" } },
    ],
    views: (await database(pageId)).views,
  });
  const { id: rowId } = await act({ action: "row.create", pageId, cells: { code: "Zeus" } });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ name: "Zeus", code: "Zeus" }), rowId);
  assert.equal((await crossRecords(me, wid, { mine: false, databases: [pageId] })).records[0].title, "Zeus");
  const seen = (await crossRecords(other, wid, { mine: false, databases: [pageId] })).records;
  assert.deepEqual(seen.map((r) => r.title), [""]);
  assert.equal((await crossRecords(other, wid, { mine: false, databases: [pageId], query: "zeus" })).records.length, 0);
});

// #314: "Meine Aufgaben" lists records as tasks only where they can be done.
test("tasks only: databases without a status or checkbox hold no tasks", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Reading list" })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "who", name: "Owner", type: "person" },
      { id: "due", name: "Due", type: "date" },
    ],
    views: (await database(pageId)).views,
  });
  await act({ action: "row.create", pageId, cells: { title: "Essay", who: me.id, due: "2020-01-01" } });
  const plain = await crossRecords(me, wid, {});
  assert.ok(plain.records.some((r) => r.title === "Essay" && !r.tracked));
  assert.ok(plain.databases.some((d) => d.id === pageId));
  const tasks = await crossRecords(me, wid, { tasks: true, databases: [web, app, pageId] });
  assert.deepEqual(tasks.records.map((r) => r.title), ["Header", "Login"]);
  assert.ok(tasks.records.every((r) => r.tracked));
  // Not offered in the database picker either.
  assert.equal(tasks.databases.some((d) => d.id === pageId), false);
  // A status hidden from the reader: no task for them.
  const secret = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Hidden status" })).id;
  await act({
    action: "database.update",
    pageId: secret,
    version: (await database(secret)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"], access: { read: "owners" } },
      { id: "who", name: "Owner", type: "person" },
    ],
    views: (await database(secret)).views,
  });
  await act({ action: "row.create", pageId: secret, cells: { title: "Audit", status: "Open", who: other.id } });
  assert.equal((await crossRecords(other, wid, { tasks: true, databases: [secret] })).records.length, 0);
  assert.equal((await crossRecords(other, wid, { databases: [secret] })).records.length, 1);
});

test("date ranges: today and the next 7 days keep what is overdue, undated is the rest", async () => {
  const pageId = await project("Ranges", "RNG");
  const rows: [string, string?, string?][] = [
    ["Late", "2026-03-09"],
    ["Late but done", "2026-03-09", "Done"],
    ["Now", "2026-03-10"],
    ["Soon", "2026-03-17"],
    ["Later", "2026-03-18"],
    ["Someday"],
  ];
  for (const [title, due, status = "Open"] of rows)
    await act({ action: "row.create", pageId, cells: { title, status, who: me.id, ...(!!due && { due }) } });
  const titles = async (due: string, today = "2026-03-10") =>
    (await crossRecords(me, wid, { databases: [pageId], open: false, due, today, tasks: true })).records.map((r) => r.title).sort();
  assert.deepEqual(await titles("overdue"), ["Late"]);
  assert.deepEqual(await titles("today"), ["Late", "Now"]);
  assert.deepEqual(await titles("week"), ["Late", "Now", "Soon"]);
  assert.deepEqual(await titles("dated"), ["Late", "Late but done", "Later", "Now", "Soon"]);
  assert.deepEqual(await titles("undated"), ["Someday"]);
  assert.equal((await titles("any")).length, 6);
  // The reader's day decides: a day later, "Now" is overdue as well.
  assert.deepEqual(await titles("overdue", "2026-03-11"), ["Late", "Now"]);
  await assert.rejects(async () => await crossRecords(me, wid, { today: "morgen" }));
});

test("a saved view keeps neither the day nor tasks-only", async () => {
  const { id: viewId } = await act({
    action: "recordView.save",
    workspaceId: wid,
    name: "Today",
    filter: { due: "today", today: "2026-03-10", tasks: true },
  });
  const view = (await recordViews(me, wid)).find((v) => v.id === viewId)!;
  assert.equal(view.filter.due, "today");
  assert.equal(view.filter.today, undefined);
  assert.equal(view.filter.tasks, false);
});
