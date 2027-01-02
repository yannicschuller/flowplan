// A rollup that shows the values of a relation names the records it points to
// (#1945): settlement → region → continent. The third database was not read
// for the view, so the cell held the bare id.
// And "Duplicate as sub-record" (#1939).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, Row } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-rollup-links-"));
const { id, run, one } = await import("../lib/db");
const { bootstrap, command, database, rows } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { relatedForView, relatedForRows } = await import("../lib/related-data");
const { computedCells } = await import("../lib/database");
const { cellLabel, listedDatabase } = await import("../lib/cell-label");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const ana = await person("ana");
const wid = await createWorkspace(ana.id, "World");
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

const continents = await make("Continents", [{ id: "note", name: "Note", type: "text" }]);
const verdania = await add(continents, { title: "Verdania", note: "not needed" });
const regions = await make("Regions", [{ id: "within", name: "Within", type: "relation", relationPage: continents }]);
const spokelands = await add(regions, { title: "The Spokelands", within: [verdania] });
const roll = (aggregate: string, rollupField = "within", relationField = "region") => ({ id: aggregate, name: aggregate, type: "rollup", relationField, rollupField, aggregate }) as Field;
const settlements = await make("Settlements", [{ id: "region", name: "Region", type: "relation", relationPage: regions }, roll("show_unique"), roll("show_original"), roll("count_values")]);
const crestvale = await add(settlements, { title: "Crestvale", region: [spokelands] });

test("a rollup of a relation names the linked records, in the view and for single records", async () => {
  const page = await pageOf(settlements), { fields } = await database(settlements), list = (await rows(settlements)) as Row[];
  for (const { related, relatedSchemas } of [await relatedForView(ana, page), await relatedForRows(ana, page, fields, list)]) {
    const cells = computedCells(list[0], fields, related, relatedSchemas);
    const ctx = { fields, related, schemas: relatedSchemas };
    assert.deepEqual(cells.show_unique, [verdania]);
    for (const f of ["show_unique", "show_original"]) {
      const field = fields.find((x) => x.id === f)!;
      assert.equal(cellLabel(field, cells[f], ctx), "Verdania");
      assert.equal(listedDatabase(field, ctx), continents);
    }
    assert.equal(cells.count_values, 1);
    assert.equal(listedDatabase(fields.find((x) => x.id === "count_values")!, ctx), undefined);
  }
  // Only the names travel, not the other properties.
  const { related } = await relatedForView(ana, page);
  assert.deepEqual(related[continents][0].cells, { title: "Verdania" });
});

test("a calculation over a relation does not read the third database", async () => {
  const only = await make("Counted", [{ id: "region", name: "Region", type: "relation", relationPage: regions }, roll("count_values")]);
  assert.equal((await relatedForView(ana, await pageOf(only))).related[continents], undefined);
});

test("a rollup of such a rollup names them too", async () => {
  const people = await make("People", [{ id: "home", name: "Home", type: "relation", relationPage: settlements }, roll("show_original", "show_unique", "home")]);
  await add(people, { title: "Cara", home: [crestvale] });
  const page = await pageOf(people), { fields } = await database(people), list = (await rows(people)) as Row[];
  for (const { related, relatedSchemas } of [await relatedForView(ana, page), await relatedForRows(ana, page, fields, list)]) {
    const cells = computedCells(list[0], fields, related, relatedSchemas);
    const ctx = { fields, related, schemas: relatedSchemas };
    assert.equal(cellLabel(fields[2], cells.show_original, ctx), "Verdania");
    assert.equal(listedDatabase(fields[2], ctx), continents);
  }
});

test("a record titled by a linked record brings that one along, and so on (#2081)", async () => {
  const titled = async (name: string, relationPage: string) => {
    const pid = await make(name, []);
    await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Of", type: "relation", relationPage }]), pid);
    return pid;
  };
  const visits = await titled("Visits", regions), reports = await titled("Reports", visits);
  const visit = await add(visits, { title: [spokelands] }), report = await add(reports, { title: [visit] });
  const only = { id: "about", name: "About", type: "relation", relationPage: reports } as Field;
  const notes = await make("Notes", [only]);
  await add(notes, { title: "Note", about: [report] });
  const page = await pageOf(notes), list = (await rows(notes)) as Row[];
  for (const { related, relatedSchemas } of [await relatedForView(ana, page), await relatedForRows(ana, page, [title, only], list, { named: [only] })])
    assert.equal(cellLabel(only, [report], { related, schemas: relatedSchemas }), "The Spokelands");
  // In a circle: an end, and no id for a name.
  const [one, two] = [await titled("One", regions), await titled("Two", regions)];
  for (const [a, b] of [[one, two], [two, one]]) await run("UPDATE databases SET fields=replace(fields,?,?) WHERE page_id=?", regions, b, a);
  const first = await add(one, {}), second = await add(two, { title: [first] });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: [second] }), first);
  const around = { ...only, relationPage: one };
  const { related, relatedSchemas } = await relatedForRows(ana, page, [around], [{ id: "", cells: { about: [first] } }], { named: [around] });
  assert.equal(cellLabel(around, [first], { related, schemas: relatedSchemas }), "Untitled");
  assert.equal((await relatedForView(ana, await pageOf(one))).ownRows, true);
});

test("a rollup of a relation that kept the id of the title, behind another first property", async () => {
  const trips = await make("Trips", []);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "code", name: "Code", type: "text" }, { id: "title", name: "To", type: "relation", relationPage: regions }]), trips);
  const trip = await add(trips, { code: "T1", title: [spokelands] });
  const plans = await make("Plans", [{ id: "trip", name: "Trip", type: "relation", relationPage: trips }, roll("show_original", "title", "trip")]);
  await add(plans, { title: "Plan", trip: [trip] });
  const page = await pageOf(plans), { fields } = await database(plans), list = (await rows(plans)) as Row[];
  for (const { related, relatedSchemas } of [await relatedForView(ana, page), await relatedForRows(ana, page, fields, list)]) {
    const ctx = { fields, related, schemas: relatedSchemas };
    assert.equal(cellLabel(fields[2], computedCells(list[0], fields, related, relatedSchemas).show_original, ctx), "The Spokelands");
    assert.equal(cellLabel(fields[1], [trip], ctx), "T1");
  }
});

test("a rollup leading back to its own database needs all of its records", async () => {
  await command(ana, { action: "database.update", pageId: continents, version: (await database(continents)).version, fields: [...(await database(continents)).fields, { id: "regions", name: "Regions", type: "relation", relationPage: regions }, roll("show_unique", "within", "regions")], views: (await database(continents)).views });
  assert.equal((await relatedForView(ana, await pageOf(continents))).ownRows, true);
});

test("duplicating as a sub-record copies properties and text below the original", async () => {
  const scenes = await make("Scenes", [{ id: "subject", name: "Subject", type: "text" }, { id: "parent", name: "Parent", type: "relation", parent: true, relationPage: "" }]);
  await run("UPDATE databases SET fields=replace(fields,?,?) WHERE page_id=?", '"relationPage":""', `"relationPage":"${scenes}"`, scenes);
  const epic = await add(scenes, { title: "Act" });
  const scene = await add(scenes, { title: "Scene", subject: "Ada", parent: [epic] });
  const child = await add(scenes, { title: "Beat", parent: [scene] });
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT(row_id) DO UPDATE SET html=excluded.html", scene, new Uint8Array(), "<p>Opening</p>", id());
  const version = async (r: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", r))!.version;
  const { ids } = (await command(ana, { action: "rows.bulk", pageId: scenes, operation: "duplicate", asSubRecord: true, rows: [{ id: scene, version: await version(scene) }] })) as { ids: string[] };
  const all = (await rows(scenes)) as Row[];
  const cells = (r: string) => all.find((x) => x.id === r)!.cells;
  assert.deepEqual(cells(ids[0]), { title: "Scene", subject: "Ada", parent: [scene] });
  assert.match(String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", ids[0]))!.html), /Opening/);
  // The original and its own sub-records stay as they are.
  assert.deepEqual(cells(scene).parent, [epic]);
  assert.deepEqual(cells(child).parent, [scene]);
  // Without a parent property there is nothing to sit below.
  await assert.rejects(async () => await command(ana, { action: "rows.bulk", pageId: settlements, operation: "duplicate", asSubRecord: true, rows: [{ id: crestvale, version: await version(crestvale) }] }), /Übergeordneter Eintrag/);
});
