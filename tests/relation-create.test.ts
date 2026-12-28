// "+ Create …" in the relation picker (#1517): when the typed text becomes a
// new record's title (modules/databases/relation-search.ts), in which related databases a
// person may create one (modules/database-model/related-data.ts creatableRelations, sent as
// `relatedCreate`), and that asking twice makes one record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, Page, Row } from "../modules/shared/types";
import { MAX_NEW_RELATION_TITLE, searchRelation } from "../modules/databases/relation-search";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-relation-create-"));
const { all, id, one, run } = await import("../modules/platform/db");
const { bootstrap, command, pageData } = await import("../modules/api/api");
const { creatableRelations } = await import("../modules/database-model/related-data");
const { createWorkspace } = await import("../modules/workspaces/seed");

test("the typed text is offered unless a record is called exactly that", () => {
  const rows = ["Example Foundation", "René", ""].map((title, i) => ({ id: String(i), title }));
  const search = (query: string) => {
    const { matches, create } = searchRelation(rows, query, (r) => r.title);
    return { matches: matches.map((r) => r.title), create };
  };
  assert.deepEqual(search(""), { matches: rows.map((r) => r.title), create: undefined });
  assert.deepEqual(search("   "), { matches: rows.map((r) => r.title), create: undefined });
  // Partial matches keep the offer, an exact one ends it.
  assert.deepEqual(search("Example"), { matches: ["Example Foundation"], create: "Example" });
  assert.deepEqual(search(" example FOUNDATION "), { matches: ["Example Foundation"], create: undefined });
  assert.deepEqual(search("  New customer "), { matches: [], create: "New customer" });
  // Accents make another name; how the device writes them does not.
  assert.equal(search("Rene").create, "Rene");
  assert.equal(search("Rene\u0301").create, undefined);
  assert.equal(search("x".repeat(MAX_NEW_RELATION_TITLE)).create?.length, MAX_NEW_RELATION_TITLE);
  assert.equal(search("x".repeat(MAX_NEW_RELATION_TITLE + 1)).create, undefined);
});

const madeId = z.object({ id: z.string() });
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await person("owner"),
  editor = await person("editor");
const wid = await createWorkspace(owner.id, "Relations");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const title: Field = { id: "title", name: "Name", type: "text" };
async function database(name: string, fields: Field[]) {
  const pid = madeId.parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: name, kind: "database" })).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  return pid;
}
const titles = async (pid: string) => (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", pid)).map((r): Row["cells"] => JSON.parse(r.cells));

const customers = await database("Customers", [title, { id: "state", name: "State", type: "select", options: ["New", "Old"], required: true }]);
const orders = await database("Orders", [title]);
const relation = (relationPage: string, fieldId = "customer"): Field => ({ id: fieldId, name: fieldId, type: "relation", relationPage });
const relate = (...targets: string[]) =>
  run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([title, ...targets.map((t, i) => relation(t, `r${i}`))]), orders);
async function ordersData(user: Identity) {
  const data = await pageData(user, orders, { presence: false });
  assert.ok("relatedCreate" in data);
  return data;
}
const offered = async (user: Identity) => (await ordersData(user)).relatedCreate;

test("only databases the person may create a record in are offered", async () => {
  await relate(customers, customers, orders);
  assert.deepEqual(await offered(owner), [customers, orders]);
  assert.deepEqual(await offered(editor), [customers, orders]);

  // Reading only: offered to nobody who would be refused.
  await run("UPDATE members SET role='viewer' WHERE user_id=?", editor.id);
  assert.deepEqual(await offered(editor), []);
  await assert.rejects(async () => await command(editor, { action: "row.create", pageId: customers, rowId: id(), cells: { title: "X" } }), /Berechtigung/);
  await run("UPDATE members SET role='editor' WHERE user_id=?", editor.id);
  // A token that only reads.
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", orders))!;
  assert.deepEqual(await creatableRelations(owner, page, [relation(customers)]), [customers]);
  assert.deepEqual(await creatableRelations({ ...owner, apiScope: "read" }, page, [relation(customers)]), []);

  // Locked.
  await run("UPDATE pages SET locked=1 WHERE id=?", customers);
  assert.deepEqual(await offered(owner), [orders]);
  await assert.rejects(async () => await command(owner, { action: "row.create", pageId: customers, rowId: id(), cells: { title: "X" } }), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", customers);
  assert.deepEqual(await offered(owner), [customers, orders]);
});

test("titles that take no typed text, or not from this person, are left out", async () => {
  const dated = await database("Days", [{ ...title, type: "date" }]);
  const computed = await database("Computed", [{ ...title, type: "formula", formula: "1" }]);
  const other = await database("Other title", [{ ...title, id: "name" }]);
  const guarded = await database("Guarded", [{ ...title, access: { write: "owners" } }]);
  await relate(dated, computed, other, guarded, id());
  assert.deepEqual(await offered(editor), []);
});

test("one record however often it is asked for, with the database's defaults", async () => {
  await relate(customers);
  const rowId = id();
  const create = { action: "row.create", pageId: customers, rowId, cells: { title: "Example Foundation" }, timeZone: "Europe/Berlin" };
  assert.equal(madeId.parse(await command(editor, create)).id, rowId);
  assert.equal(madeId.parse(await command(editor, create)).id, rowId);
  // The required status takes its first option, as with "+ New".
  assert.deepEqual(await titles(customers), [{ title: "Example Foundation", state: "New" }]);
  const order = madeId.parse(await command(editor, { action: "row.create", pageId: orders, cells: { title: "Order", r0: [rowId] } })).id;
  const data = await ordersData(editor);
  assert.deepEqual(data.rows.find((r) => r.id === order)?.cells.r0, [rowId]);
  assert.equal(data.related[customers][0].cells.title, "Example Foundation");
});
