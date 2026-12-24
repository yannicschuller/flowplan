// The filter in the relation picker (#1694): the list and the duplicate check
// (modules/databases/relation-search.ts), the properties it offers, and the records the
// server names for its conditions (modules/databases/relation-matching.ts) – never by what
// is hidden from the person who asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import { inRequestScope } from "./helpers/next-request";
import { hasStatus, rejectionMessage, rejectionStatus } from "./helpers/rejection";
import type { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import type { Field, Filter, FilterGroup, Identity } from "../modules/shared/types";
import { searchRelation } from "../modules/databases/relation-search";
import { relationFilterFields } from "../modules/database-model/relation-matching-schema";
import { filterChipText } from "../modules/database-model/database-phone";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-relation-filter-"));
const { id, run } = await import("../modules/platform/db");
const { bootstrap, command, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { matchingRecords } = await import("../modules/databases/relation-matching");
const handler = await import("../app/api/[...path]/handler");

test("the filter limits the list; a duplicate is judged against every record", () => {
  const rows = ["Acme", "Acme Labs", "Northwind", "Contoso"].map((title) => ({ id: title, title }));
  const search = (query: string, within: string[], keep: string[] = []) => {
    const r = searchRelation(rows, query, (row) => row.title, { within: new Set(within), keep: new Set(keep) });
    return { matches: r.matches.map((x) => x.id), outside: r.outside.map((x) => x.id), create: r.create, hidden: r.hidden?.id };
  };
  assert.deepEqual(search("", ["Acme Labs", "Northwind"]), { matches: ["Acme Labs", "Northwind"], outside: [], create: undefined, hidden: undefined });
  // The search looks within the filter.
  assert.deepEqual(search("acme", ["Acme Labs", "Northwind"], []), { matches: ["Acme Labs"], outside: [], create: undefined, hidden: "Acme" });
  // Hidden partial matches do not stand in the way of a new record.
  assert.deepEqual(search("Cont", ["Acme"]), { matches: [], outside: [], create: "Cont", hidden: undefined });
  // A linked record stays in the list, apart from the matches – and is there, so no note.
  assert.deepEqual(search("", ["Northwind"], ["Contoso", "Northwind"]), { matches: ["Northwind"], outside: ["Contoso"], create: undefined, hidden: undefined });
  assert.deepEqual(search("contoso", [], ["Contoso"]), { matches: [], outside: ["Contoso"], create: undefined, hidden: undefined });
  // Two records of one name, one of them shown: no note either.
  const twins = [{ id: "1", title: "Kim" }, { id: "2", title: "Kim" }];
  const found = searchRelation(twins, "kim", (r) => r.title, { within: new Set(["2"]), keep: new Set() });
  assert.deepEqual([found.matches.map((r) => r.id), found.hidden, found.create], [["2"], undefined, undefined]);
  // No filter: as before.
  assert.deepEqual(searchRelation(rows, "acme", (r) => r.title).matches.length, 2);
});

const title: Field = { id: "title", name: "Name", type: "text" };
test("a database with nothing but its title has no filter", () => {
  assert.deepEqual(relationFilterFields(undefined), []);
  assert.deepEqual(relationFilterFields([title]), []);
  assert.deepEqual(relationFilterFields([title, { id: "s", name: "Sprint", type: "sprint" }]), []);
  const status: Field = { id: "status", name: "Status", type: "select", options: ["A"] };
  assert.deepEqual(relationFilterFields([title, status]).map((f) => f.id), ["title", "status"]);
});

test("a chip names a linked record, not its id", () => {
  const fields: Field[] = [title, { id: "firm", name: "Firm", type: "relation", relationPage: "x" }];
  const text = (nameOf?: (v: string) => string | undefined) => filterChipText({ index: 0, field: "firm", condition: { kind: "condition", field: "firm", op: "any_of", value: "", values: ["r1", "r2"] } }, fields, (_, en) => en, [], nameOf);
  assert.equal(text((v) => ({ r1: "Acme", r2: "Contoso" })[v]), "Firm: Acme, Contoso");
  assert.equal(text(), "Firm: r1, r2");
});

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  const identity: Identity = { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return identity;
}
const owner = await person("owner"),
  editor = await person("editor"),
  stranger = await person("stranger");
const wid = await createWorkspace(owner.id, "Relations");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
async function database(name: string, fields: Field[]) {
  const pid = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: name, kind: "database" })).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  return pid;
}
const create = async (pid: string, cells: Record<string, z.core.util.JSONType>) => createdResult(await command(owner, { action: "row.create", pageId: pid, cells })).id;

const cities = await database("Cities", [title, { id: "people", name: "People", type: "number" }]);
const berlin = await create(cities, { title: "Berlin", people: 3 }),
  kiel = await create(cities, { title: "Kiel", people: 1 });
const customers = await database("Customers", [
  title,
  { id: "state", name: "State", type: "select", options: ["Active", "Old"] },
  { id: "since", name: "Since", type: "date" },
  { id: "contact", name: "Contact", type: "person" },
  { id: "city", name: "City", type: "relation", relationPage: cities },
  { id: "size", name: "Size", type: "rollup", relationField: "city", rollupField: "people", aggregate: "sum" },
  { id: "big", name: "Big", type: "formula", formula: 'prop("Size") > 2' },
  { id: "revenue", name: "Revenue", type: "number", access: { read: "owners", write: "owners" } },
  { id: "double", name: "Double", type: "formula", formula: 'prop("Revenue") * 2' },
]);
const today = new Date().toISOString().slice(0, 10);
const acme = await create(customers, { title: "Acme", state: "Active", since: "2020-05-01", contact: editor.id, city: [berlin], revenue: 900 }),
  contoso = await create(customers, { title: "Contoso", state: "Active", since: today, contact: owner.id, city: [kiel], revenue: 10 }),
  northwind = await create(customers, { title: "Northwind", state: "Old", revenue: 900 });
const and = (...rules: (Partial<Filter> & Pick<Filter, "field" | "op">)[]): FilterGroup => ({ kind: "group", join: "and", rules: rules.map((r) => ({ value: "", ...r, kind: "condition" })) });
const ids = async (user: Identity, ...rules: Parameters<typeof and>) => (await matchingRecords(user, customers, { filter: and(...rules) })).ids;

test("the conditions are judged like the database's own filters, joined with AND", async () => {
  assert.deepEqual(await ids(editor, { field: "state", op: "eq", value: "Active" }), [acme, contoso]);
  assert.deepEqual(await ids(editor, { field: "state", op: "eq", value: "Active" }, { field: "title", op: "contains", value: "con" }), [contoso]);
  assert.deepEqual(await ids(editor, { field: "since", op: "before", value: "2021-01-01", timeZone: "UTC" }), [acme]);
  assert.deepEqual(await ids(editor, { field: "since", op: "in_relative", value: "last_7_days", timeZone: "UTC" }), [contoso]);
  // "Me" is whoever asks.
  assert.deepEqual(await ids(editor, { field: "contact", op: "eq", value: "@me" }), [acme]);
  assert.deepEqual(await ids(owner, { field: "contact", op: "eq", value: "@me" }), [contoso]);
  // The database's own relations, rollups and formulas over them.
  assert.deepEqual(await ids(editor, { field: "city", op: "any_of", values: [berlin] }), [acme]);
  assert.deepEqual(await ids(editor, { field: "city", op: "empty" }), [northwind]);
  assert.deepEqual(await ids(editor, { field: "size", op: "eq", value: "1" }), [contoso]);
  assert.deepEqual(await ids(editor, { field: "big", op: "checked" }), [acme]);
});

test("a hidden property is neither sent nor to be found out through the filter", async () => {
  const orders = await database("Orders", [title, { id: "customer", name: "Customer", type: "relation", relationPage: customers }]);
  const offered = async (user: Identity) => {
    const data = await pageData(user, orders, { presence: false });
    assert.ok("relatedSchemas" in data);
    return relationFilterFields(data.relatedSchemas[customers]).map((f) => f.id);
  };
  assert.ok((await offered(owner)).includes("revenue"));
  assert.ok(!(await offered(editor)).includes("revenue"));

  assert.deepEqual(await ids(owner, { field: "revenue", op: "gt", value: "100" }), [acme, northwind]);
  const refusal = (field: string) =>
    ids(editor, { field, op: "gt", value: "100" }).then(
      () => assert.fail("Expected a refusal"),
      (error) => [rejectionStatus(error), rejectionMessage(error)],
    );
  // The same answer as for a property that is not there – also in a group.
  assert.deepEqual(await refusal("revenue"), [400, "Eigenschaft nicht gefunden."]);
  assert.deepEqual(await refusal("nowhere"), await refusal("revenue"));
  const nested = { kind: "group", join: "and", rules: [{ kind: "group", join: "or", rules: [{ kind: "condition", field: "revenue", op: "notempty", value: "" }] }] };
  await assert.rejects(matchingRecords(editor, customers, { filter: nested }), /Eigenschaft nicht gefunden/);
  // A formula that reads it is hidden with it.
  assert.deepEqual(await ids(owner, { field: "double", op: "eq", value: "1800" }), [acme, northwind]);
  assert.ok(!(await offered(editor)).includes("double"));
  assert.deepEqual(await refusal("double"), await refusal("nowhere"));
});

test("records and databases the person may not see stay out", async () => {
  await run("UPDATE rows SET access='private' WHERE id=?", contoso);
  try {
    assert.deepEqual(await ids(editor, { field: "state", op: "eq", value: "Active" }), [acme]);
  } finally {
    await run("UPDATE rows SET access='inherit' WHERE id=?", contoso);
  }
  await assert.rejects(ids(stranger, { field: "state", op: "eq", value: "Active" }), (error) => hasStatus(error, 403, 404));
});

test("the values of the database's own relations by title, only what the person sees", async () => {
  const titles = async (user: Identity) => (await matchingRecords(user, customers, { relation: "city" })).titles;
  assert.deepEqual(await titles(editor), [{ id: berlin, title: "Berlin" }, { id: kiel, title: "Kiel" }]);
  await run("UPDATE rows SET access='private' WHERE id=?", kiel);
  assert.deepEqual(await titles(editor), [{ id: berlin, title: "Berlin" }]);
  await run("UPDATE rows SET access='inherit' WHERE id=?", kiel);
  await assert.rejects(matchingRecords(editor, customers, { relation: "state" }), /Eigenschaft nicht gefunden/);
});

test("the database view still gets the linked records without their cells", async () => {
  const orders = await database("More orders", [title, { id: "customer", name: "Customer", type: "relation", relationPage: customers }]);
  const data = await pageData(owner, orders, { presence: false });
  assert.ok("related" in data);
  assert.deepEqual(data.related[customers].map((r) => Object.keys(r.cells)), [["title"], ["title"], ["title"]]);
});

test("POST /api/pages/{id}/matching answers, and only from the app itself", async () => {
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), editor.id, "[]", Date.now() + 3600_000);
  const post = async (body: z.core.util.JSONType, origin = "http://localhost:3000") => {
    const req = new Request(`http://localhost:3000/api/pages/${customers}/matching`, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin, host: "localhost:3000", cookie: `flowplan_session=${token}` },
      body: JSON.stringify(body),
    });
    return (await inRequestScope(req, () => handler.POST(req, { params: Promise.resolve({ path: ["pages", customers, "matching"] }) }))).value;
  };
  const answer = await post({ filter: and({ field: "state", op: "eq", value: "Old" }) });
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), { ids: [northwind] });
  assert.equal((await post({ filter: and({ field: "revenue", op: "notempty" }) })).status, 400);
  assert.equal((await post({ filter: { kind: "group", join: "or", rules: [] } })).status, 400);
  assert.equal((await post({}, "https://elsewhere.example")).status, 403);
});
