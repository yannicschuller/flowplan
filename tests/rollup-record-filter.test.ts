// A rollup that lists linked records filters by them like a relation (#2003):
// the records that appear in it to choose from, only those the person may
// read, the same result in the browser, on the server and for a window of a
// large database, and conditions typed as text as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Filter, Identity, Page, Row, View } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-rollup-filter-"));
const { id, run, one } = await import("../lib/db");
const { bootstrap, command, database, rows } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { relatedForView } = await import("../lib/related-data");
const { visibleRows } = await import("../lib/row-access");
const { queryRows } = await import("../lib/database");
const { queryDatabaseRows } = await import("../lib/database-query");
const { comparesText, conditionOperators, recordNames, rollupChoices, rollupDatabase } = await import("../lib/rollup-records");
const { filterChipText, filterSentence } = await import("../lib/database-phone");
const { remapViewReferences } = await import("../lib/view-references");

const en = (_de: string, text: string) => text;
async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const ana = await person("ana"), ben = await person("ben");
const wid = await createWorkspace(ana.id, "World");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", wid, ben.id);
const space = (await bootstrap(ana, wid)).spaces[0].id;
const title = { id: "title", name: "Name", type: "text" } as Field;
const make = async (name: string, more: Partial<Field>[]) => {
  const pid = ((await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: name, kind: "database" })) as { id: string }).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([title, ...more]), pid);
  await run("DELETE FROM rows WHERE page_id=?", pid);
  return pid;
};
const add = async (pageId: string, cells: Record<string, unknown>) => ((await command(ana, { action: "row.create", pageId, cells })) as { id: string }).id;
const pageOf = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

const continents = await make("Continents", []);
const verdania = await add(continents, { title: "Verdania" });
const secret = await add(continents, { title: "Hidden land" });
const unused = await add(continents, { title: "Nowhere" });
const regions = await make("Regions", [{ id: "within", name: "Within", type: "relation", relationPage: continents }]);
const spokelands = await add(regions, { title: "The Spokelands", within: [verdania] });
const shade = await add(regions, { title: "Shade", within: [secret, verdania] });
await add(regions, { title: "Unlinked", within: [unused] });
const settlements = await make("Settlements", [
  { id: "region", name: "Region", type: "relation", relationPage: regions },
  { id: "land", name: "Continent", type: "rollup", relationField: "region", rollupField: "within", aggregate: "show_unique" },
  { id: "names", name: "Region names", type: "rollup", relationField: "region", rollupField: "title", aggregate: "show_original" },
]);
const crestvale = await add(settlements, { title: "Crestvale", region: [spokelands] });
const dusk = await add(settlements, { title: "Dusk", region: [shade] });
const lonely = await add(settlements, { title: "Lonely" });
const people = await make("People", [
  { id: "home", name: "Home", type: "relation", relationPage: settlements },
  { id: "land", name: "Continent", type: "rollup", relationField: "home", rollupField: "land", aggregate: "show_original" },
]);
await add(people, { title: "Cara", home: [crestvale] });
// Only Ana may read the hidden land.
await command(ana, { action: "row.access", pageId: continents, rowId: secret, access: "private", grants: [] });

async function open(user: Identity, pid: string) {
  const page = await pageOf(pid), { fields } = await database(pid);
  const { related, relatedSchemas } = await relatedForView(user, page);
  const list = await visibleRows(user, page, (await rows(pid)) as Row[]) as Row[];
  return { page, fields, list, ctx: { fields, related, schemas: relatedSchemas }, of: (f: string) => fields.find((x) => x.id === f)! };
}
const titles = (list: Row[]) => list.map((r) => r.cells.title);

test("the records that appear in the rollup are offered, only the readable ones", async () => {
  const mine = await open(ana, settlements);
  assert.equal(rollupDatabase(mine.of("land"), mine.ctx), continents);
  assert.deepEqual(titles(rollupChoices(mine.of("land"), { value: "" }, mine.list, mine.ctx)), ["Verdania", "Hidden land"]);
  const his = await open(ben, settlements);
  assert.deepEqual(titles(rollupChoices(his.of("land"), { value: secret }, his.list, his.ctx)), ["Verdania"]);
  assert.equal(recordNames("land", his.ctx, en)(secret), "Not available");
  // Partly loaded: every readable record of the listed database.
  assert.deepEqual(titles(rollupChoices(his.of("land"), { value: "" }, null, his.ctx)), ["Verdania", "Nowhere"]);
  // A record that no longer appears stays while the condition names it.
  assert.deepEqual(titles(rollupChoices(mine.of("land"), { value: "", values: [unused] }, mine.list, mine.ctx)), ["Verdania", "Hidden land", "Nowhere"]);
  // Through a rollup of a rollup.
  const deep = await open(ana, people);
  assert.deepEqual(titles(rollupChoices(deep.of("land"), { value: "" }, deep.list, deep.ctx)), ["Verdania"]);
});

test("such a rollup takes a relation's conditions, others stay as they were", async () => {
  const { ctx, of } = await open(ana, settlements);
  assert.deepEqual(conditionOperators(of("land"), ctx), conditionOperators(of("region"), ctx));
  assert.equal(conditionOperators(of("land"), ctx)[0], "eq");
  assert.equal(conditionOperators(of("names"), ctx)[0], "contains");
  assert.equal(rollupDatabase(of("names"), ctx), undefined);
  // Written as text: still a text field.
  assert.equal(comparesText({ op: "contains", value: "" }), true);
  assert.equal(comparesText({ op: "eq", value: "Verdania" }), true);
  assert.equal(comparesText({ op: "eq", value: verdania }), false);
  assert.equal(comparesText({ op: "any_of", value: "" }), false);
});

test("browser, server and window agree", async () => {
  const cases: [Partial<Filter>, string[]][] = [
    [{ op: "eq", value: verdania }, [crestvale, dusk]],
    [{ op: "neq", value: verdania }, [lonely]],
    [{ op: "any_of", value: "", values: [secret] }, [dusk]],
    [{ op: "none_of", value: "", values: [secret] }, [crestvale, lonely]],
    [{ op: "all_of", value: "", values: [secret, verdania] }, [dusk]],
    [{ op: "empty", value: "" }, [lonely]],
    [{ op: "contains", value: verdania.slice(0, 13) }, [crestvale, dusk]],
  ];
  const { page, fields, list, ctx } = await open(ana, settlements);
  for (const [rule, expected] of cases) {
    const view = { id: "v", name: "V", type: "table", sorts: [], filters: [{ field: "land", ...rule }] } as unknown as View;
    assert.deepEqual(queryRows(list, fields, view, "", ctx.related, ctx.schemas).map((r) => r.id), expected, rule.op);
    const server = await queryDatabaseRows(ana, page, fields, view, { limit: 2 });
    assert.equal(server.total, expected.length, rule.op);
    assert.deepEqual(server.rows.map((r) => r.id), expected.slice(0, 2), rule.op);
  }
  const typed = { id: "v", name: "V", type: "table", sorts: [], filters: [{ field: "names", op: "contains", value: "spoke" }] } as unknown as View;
  assert.deepEqual(queryRows(list, fields, typed, "", ctx.related, ctx.schemas).map((r) => r.id), [crestvale]);
});

test("a condition names its records, a copy follows them", async () => {
  const { fields, ctx } = await open(ana, settlements);
  const chip = (rule: Filter) => ({ index: 0, field: rule.field, condition: { kind: "condition" as const, ...rule } });
  const one = { field: "land", op: "eq", value: verdania } as Filter, many = { field: "region", op: "any_of", value: "", values: [spokelands, shade] } as Filter;
  assert.equal(filterChipText(chip(one), fields, en, [], recordNames("land", ctx, en)), "Continent: Verdania");
  assert.equal(filterSentence(chip(many), fields, en, [], recordNames("region", ctx, en)), "Region is any of The Spokelands, Shade");
  const [copy] = remapViewReferences([{ id: "v", name: "V", type: "table", sorts: [], filters: [one] } as unknown as View], fields, new Map([[verdania, unused]]));
  assert.equal(copy.filters[0].value, unused);
});
