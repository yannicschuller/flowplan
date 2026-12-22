// #1410: a text property that becomes a select or multi-select takes its
// records' distinct values as options, so a card moves between the
// board's columns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity, View } from "../modules/shared/types";
import { CONVERTED_OPTIONS_MAX, optionsFromValues } from "../modules/database-model/select-conversion";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-select-conversion-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const wid = await createWorkspace(owner.id, "Conversion"),
  boot = await bootstrap(owner, wid);
const act = async (body: JsonMembers): Promise<any> => await command(owner, body);
const table: View = { id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] };
const board: View = { id: "b", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [] };

async function databaseWith(values: string[]) {
  const pageId: string = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Orders" })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "text" },
    ],
    views: [table],
  });
  const ids: string[] = [];
  for (const [i, status] of values.entries()) ids.push((await act({ action: "row.create", pageId, cells: { title: `R${i}`, status } })).id);
  return { pageId, ids };
}
const cell = async (rowId: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells).status;
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;

test("text to select: the distinct values become options and a card moves", async () => {
  const { pageId, ids } = await databaseWith(["Ordered", " Delivered ", "ordered", "", "Requested"]);
  const d = await database(pageId);
  // The dialog sent no options (as in the issue).
  await act({
    action: "database.update",
    pageId,
    version: d.version,
    fields: [d.fields[0], { id: "status", name: "Status", type: "select" }],
    views: [table, board],
  });
  const status = (await database(pageId)).fields.find((f) => f.id === "status")!;
  assert.deepEqual(status.options, ["Ordered", "Delivered", "Requested"]);
  // Every new option has a colour (#242).
  assert.deepEqual(Object.keys(status.optionColors || {}).sort(), ["Delivered", "Ordered", "Requested"]);
  // Values take the option's spelling.
  assert.equal(await cell(ids[1]), "Delivered");
  assert.equal(await cell(ids[2]), "Ordered");
  assert.equal(await cell(ids[3]), "");
  // Moving a card (row.update to another column) works now.
  await act({ action: "row.update", pageId, rowId: ids[0], version: await version(ids[0]), cells: { status: "Delivered" } });
  assert.equal(await cell(ids[0]), "Delivered");
});

test("options the dialog sent come first; the other values follow", async () => {
  const { pageId } = await databaseWith(["B", "A", "C"]);
  const d = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: d.version,
    fields: [d.fields[0], { id: "status", name: "Status", type: "select", options: ["C", "a"] }],
    views: [table],
  });
  assert.deepEqual((await database(pageId)).fields[1].options, ["C", "a", "B"]);
});

test("text to multi-select: values split at commas become a list", async () => {
  const { pageId, ids } = await databaseWith(["Red, Blue", "blue", "Green"]);
  const d = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: d.version,
    fields: [d.fields[0], { id: "status", name: "Status", type: "multiselect" }],
    views: [table],
  });
  assert.deepEqual((await database(pageId)).fields[1].options, ["Red", "Blue", "Green"]);
  assert.deepEqual(await cell(ids[0]), ["Red", "Blue"]);
  assert.deepEqual(await cell(ids[1]), ["Blue"]);
});

test("at most CONVERTED_OPTIONS_MAX options, the most frequent ones", () => {
  const values = [...Array.from({ length: CONVERTED_OPTIONS_MAX + 5 }, (_, i) => `v${i}`), "v1003", "v1004"];
  const { options, capped } = optionsFromValues(values, false);
  assert.equal(capped, true);
  assert.equal(options.length, CONVERTED_OPTIONS_MAX);
  assert.ok(options.includes("v1003") && options.includes("v1004"));
  assert.equal(options[0], "v0");
  // Values longer than an option may be stay out.
  assert.deepEqual(optionsFromValues(["x".repeat(101), "ok"], false).options, ["ok"]);
  // Accents aside as well, as a new option is compared (#423): no twin the save would refuse.
  assert.deepEqual(optionsFromValues(["Café", "cafe", "In  Arbeit", "in arbeit"], false).options, ["Café", "In Arbeit"]);
});
