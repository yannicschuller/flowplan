// #820: task records in My tasks show the properties of the database's
// board cards; each person can choose others per database; only what the
// person may read is shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-props-"));
const { id, run, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { crossRecords } = await import("../modules/tasks/cross-records");
const { allWorkspaceTasks } = await import("../modules/tasks/all-workspace-tasks");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const me = await user("me"),
  other = await user("other");
const wid = await createWorkspace(me.id, "Team"),
  boot = await bootstrap(me, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "editor");
const act = async <Input extends { action: string }>(body: Input, who: Identity = me) => await command(who, body);

// Projects: one shared, one in my private space (other cannot read it).
const newDatabase = async (title: string, spaceId: string) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;
const projects = await newDatabase("Projects", boot.spaces[0].id);
const privateSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Mine", private: true })).id;
const secrets = await newDatabase("Secret projects", privateSpace);
for (const pageId of [projects, secrets])
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: (await database(pageId)).views,
  });
const apollo = createdResult(await act({ action: "row.create", pageId: projects, cells: { title: "Apollo" } })).id;
const hermes = createdResult(await act({ action: "row.create", pageId: projects, cells: { title: "Hermes" } })).id;
const zeus = createdResult(await act({ action: "row.create", pageId: secrets, cells: { title: "Zeus" } })).id;
// Hermes is private to me: other may not see it.
await act({ action: "row.access", pageId: projects, rowId: hermes, access: "private", grants: [] });

const tasks = await newDatabase("Team tasks", boot.spaces[0].id);
const base = (await database(tasks)).views[0];
await act({
  action: "database.update",
  pageId: tasks,
  version: (await database(tasks)).version,
  fields: [
    { id: "title", name: "Task", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
    { id: "who", name: "Assignee", type: "person" },
    { id: "due", name: "Due", type: "date" },
    { id: "type", name: "Type", type: "select", options: ["REV", "PROD"], optionColors: { REV: "purple", PROD: "green" } },
    { id: "tags", name: "Tags", type: "multiselect", options: ["ui", "api"] },
    { id: "project", name: "Project", type: "relation", relationPage: projects },
    { id: "secret", name: "Secret project", type: "relation", relationPage: secrets },
    { id: "points", name: "Points", type: "number" },
    { id: "salary", name: "Budget", type: "number", access: { read: "owners" } },
    { id: "urgent", name: "Urgent", type: "checkbox" },
    { id: "note", name: "Note", type: "text" },
  ],
  // The board shows Project before Type, hides Note and Points.
  views: [
    base,
    { ...base, id: id(), name: "Board", type: "board", groupBy: "status", fieldOrder: ["title", "project", "type"], hiddenFields: ["note", "points"] },
  ],
});
const record = createdResult(
  await act({
    action: "row.create",
    pageId: tasks,
    cells: {
      title: "Release",
      status: "Open",
      who: other.id,
      due: "2026-12-10",
      type: "REV",
      tags: ["ui"],
      project: [apollo, hermes],
      secret: [zeus],
      points: 3,
      salary: 5000,
      urgent: true,
      note: "Ship it",
    },
  })
).id;
await act({ action: "row.create", pageId: tasks, cells: { title: "Mine too", status: "Open", who: me.id, type: "PROD" } });

const find = async (who: Identity) => {
  const result = await crossRecords(who, wid, { mine: false, tasks: true, databases: [tasks] }, undefined, { properties: true });
  return { result, release: result.records.find((r) => r.rowId === record)!, choice: result.properties!.find((d) => d.databaseId === tasks)! };
};

test("by default the properties of the board's cards, in the board's order, without what the row shows anyway", async () => {
  const { release, choice } = await find(me);
  // Not offered: the title, status, due date, people.
  assert.deepEqual(
    choice.fields.map((f) => f.id),
    ["project", "type", "tags", "secret", "points", "salary", "urgent", "note"],
  );
  assert.deepEqual(choice.shown, ["project", "type", "tags", "secret", "salary", "urgent"]);
  assert.equal(choice.custom, false);
  assert.deepEqual(release.properties!.type, { kind: "options", values: [{ text: "REV", color: "purple" }] });
  assert.equal(release.properties!.tags.kind, "options");
  assert.deepEqual(release.properties!.project, {
    kind: "records",
    values: [
      { pageId: projects, rowId: apollo, title: "Apollo", icon: "" },
      { pageId: projects, rowId: hermes, title: "Hermes", icon: "" },
    ],
  });
  assert.deepEqual(release.properties!.secret, { kind: "records", values: [{ pageId: secrets, rowId: zeus, title: "Zeus", icon: "" }] });
  assert.deepEqual(release.properties!.urgent, { kind: "checkbox", value: true });
  assert.deepEqual(release.properties!.salary, { kind: "number", value: 5000 });
  // Hidden on the board: not sent.
  assert.equal(release.properties!.note, undefined);
  assert.equal(release.properties!.points, undefined);
});

test("without a board view nothing extra is shown; without the option nothing is computed", async () => {
  const plain = await crossRecords(me, wid, { mine: false, tasks: true, databases: [tasks] });
  assert.equal(plain.properties, undefined);
  assert.equal(plain.records[0].properties, undefined);
  const list = await newDatabase("No board", boot.spaces[0].id);
  await act({
    action: "database.update",
    pageId: list,
    version: (await database(list)).version,
    fields: [
      { id: "title", name: "Task", type: "text" },
      { id: "done", name: "Done", type: "checkbox" },
      { id: "type", name: "Type", type: "select", options: ["REV"] },
    ],
    views: (await database(list)).views.filter((v) => v.type !== "board"),
  });
  await act({ action: "row.create", pageId: list, cells: { title: "Plain", type: "REV" } });
  const result = await crossRecords(me, wid, { mine: false, tasks: true, databases: [list] }, undefined, { properties: true });
  assert.deepEqual(result.properties!.map((d) => [d.databaseId, d.fields.map((f) => f.id), d.shown]), [[list, ["type"], []]]);
  assert.deepEqual(result.records[0].properties, {});
});

test("only properties, values and related records the reader may see", async () => {
  const { release, choice } = await find(other);
  // The budget is for owners only: neither offered nor sent.
  assert.equal(choice.fields.some((f) => f.id === "salary"), false);
  assert.equal(release.properties!.salary, undefined);
  // Hermes is private, the secret projects in a private space: left out, not named.
  assert.deepEqual(release.properties!.project, { kind: "records", values: [{ pageId: projects, rowId: apollo, title: "Apollo", icon: "" }] });
  assert.equal(release.properties!.secret, undefined);
  assert.ok(!JSON.stringify(release).includes("Zeus"));
  assert.ok(!JSON.stringify(release).includes("Hermes"));
  // Choosing a property one may not read stores nothing of it.
  const saved = await act({ action: "tasks.properties", databaseId: tasks, fields: ["salary", "points"] }, other);
  assert.deepEqual(z.looseObject({ fields: z.array(z.string()) }).parse(saved).fields, ["points"]);
  await act({ action: "tasks.properties", databaseId: tasks, fields: null }, other);
});

test("each person chooses per database; null goes back to the board's", async () => {
  const saved = await act({ action: "tasks.properties", databaseId: tasks, fields: ["note", "points", "title", "status", "nope"] });
  assert.deepEqual(saved, { databaseId: tasks, fields: ["note", "points"] });
  const { release, choice } = await find(me);
  assert.equal(choice.custom, true);
  // In the order of the choices offered.
  assert.deepEqual(choice.shown, ["points", "note"]);
  assert.deepEqual(release.properties, { points: { kind: "number", value: 3 }, note: { kind: "text", value: "Ship it" } });
  // Only for me: other still sees the board's.
  assert.equal((await find(other)).choice.custom, false);
  // An empty choice shows nothing.
  await act({ action: "tasks.properties", databaseId: tasks, fields: [] });
  assert.deepEqual((await find(me)).release.properties, {});
  // All workspaces (#564) answer the same.
  const everywhere = await allWorkspaceTasks(me, { filter: { mine: false } });
  assert.equal(everywhere.properties.find((d) => d.databaseId === tasks)?.custom, true);
  await act({ action: "tasks.properties", databaseId: tasks, fields: null });
  assert.equal((await find(me)).choice.custom, false);
  assert.deepEqual(await all("SELECT * FROM my_task_properties WHERE user_id=?", me.id), []);
});

test("a database one cannot read cannot be chosen for", async () => {
  await assert.rejects(async () => await act({ action: "tasks.properties", databaseId: secrets, fields: [] }, other));
  await assert.rejects(async () => await act({ action: "tasks.properties", databaseId: "not-a-uuid", fields: [] }));
});
