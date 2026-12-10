// Hierarchical tags (#1045, lib/tag-paths.ts): a tag named as a path
// ("Health/Skin/Eczema") counts as each of its ancestors – in the filters of
// properties with the tags as options (JavaScript and SQL agree, % and _
// escaped), in the search (#Health, -#Health) for pages and records, in the
// tag view and its counts; new paths are normalised and bring their
// ancestors; renaming a tag renames the tags below it; suggestions offer
// the tags right below first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Filter, FilterGroup, Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-nested-tags-"));
const { all, id, one, run, sql } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { bootstrap, command, database } = await import("../lib/api");
const { searchWorkspace } = await import("../lib/search-index");
const { tagListing } = await import("../lib/page-properties-server");
const { parseSearchTokens } = await import("../lib/page-properties");
const { matches, matchesFilterGroup } = await import("../lib/database-filters");
const { filterSql, queryDatabaseRows } = await import("../lib/database-query");
const { rankTags } = await import("../lib/tag-suggest");
const { evaluateQuery } = await import("../lib/collections");
const paths = await import("../lib/tag-paths");

// ---- The paths themselves ----

test("paths: segments, normal form, ancestors, labels, renames", () => {
  assert.deepEqual(paths.tagSegments(" Health / Skin//Eczema/ "), ["Health", "Skin", "Eczema"]);
  assert.equal(paths.tagPath("Health / Skin//Eczema/"), "Health/Skin/Eczema");
  assert.equal(paths.tagPath("Kunde A"), "Kunde A");
  assert.deepEqual(paths.tagAncestors("Health/Skin/Eczema"), ["Health", "Health/Skin"]);
  assert.deepEqual(paths.tagAncestors("Health"), []);
  assert.equal(paths.tagParent("Health/Skin"), "Health");
  assert.equal(paths.tagLeaf("Health/Skin/Eczema"), "Eczema");
  assert.equal(paths.tagDepth("Health/Skin/Eczema"), 2);
  // Chips: from three levels the last two behind "…/".
  assert.equal(paths.tagLabel("Health"), "Health");
  assert.equal(paths.tagLabel("Health/Skin"), "Health/Skin");
  assert.equal(paths.tagLabel("Health/Skin/Eczema"), "…/Skin/Eczema");
  // Within: the tag itself or below it, any case – not a mere prefix.
  assert.ok(paths.isTagWithin("Health/Skin/Eczema", "health"));
  assert.ok(paths.isTagWithin("health", "Health"));
  assert.ok(!paths.isTagWithin("Healthy", "Health"));
  assert.ok(!paths.isTagWithin("Health", "Health/Skin"));
  assert.ok(!paths.isTagBelow("Health", "health"));
  // Renames keep the rest of the path; other tags are left alone.
  assert.equal(paths.renamedTagPath("Health/Skin/Eczema", "Health", "Wellbeing"), "Wellbeing/Skin/Eczema");
  assert.equal(paths.renamedTagPath("health/skin", "Health", "Wellbeing"), "Wellbeing/skin");
  assert.equal(paths.renamedTagPath("Healthy", "Health", "Wellbeing"), null);
});

test("paths: LIKE patterns escape %, _ and the escape character", () => {
  assert.equal(paths.likeEscape("50%_a\\b"), "50\\%\\_a\\\\b");
  assert.equal(paths.belowPattern("Sale 50%"), "sale 50\\%/%");
  assert.equal(paths.belowPattern("A_B"), "a\\_b/%");
});

test("paths: the tree, missing ancestors as nodes without a tag, credits for counts", () => {
  const tags = [
    { id: "1", name: "Work" },
    { id: "2", name: "Health/Skin/Eczema" },
    { id: "3", name: "Health" },
    { id: "4", name: "Health/Teeth" },
    { id: "5", name: "Old/Thing" },
  ];
  const flat = paths.flatTagTree(paths.tagTree(tags)).map((n) => `${"  ".repeat(n.depth)}${n.label}${n.tag ? "" : "?"}`);
  assert.deepEqual(flat, ["Work", "Health", "  Skin?", "    Eczema", "  Teeth", "Old?", "  Thing"]);
  // Without "/" the list keeps its order, flat.
  const plain = paths.tagTree([{ id: "a", name: "B" }, { id: "b", name: "A" }]);
  assert.deepEqual(plain.map((n) => [n.label, n.depth, n.children.length]), [["B", 0, 0], ["A", 0, 0]]);
  const credits = paths.tagCredits(tags);
  assert.deepEqual(credits.get("2"), ["2", "3"]);
  assert.deepEqual(credits.get("1"), ["1"]);
  assert.deepEqual(paths.tagIdsWithin(tags, tags[2]).sort(), ["2", "3", "4"]);
  // A space's tag counts for workspace ancestors, not for another space's.
  const scoped = [
    { id: "w", name: "Health", spaceId: null },
    { id: "a", name: "Health", spaceId: "A" },
    { id: "b", name: "Health/Skin", spaceId: "B" },
  ];
  assert.deepEqual(paths.tagCredits(scoped).get("b"), ["b", "w"]);
  assert.deepEqual(paths.tagIdsWithin(scoped, scoped[1]), ["a"]);
});

// ---- Filters in JavaScript ----

const tagField: Field = { id: "t", name: "Tags", type: "multiselect", options: [], tagOptions: true };
const plainField: Field = { id: "t", name: "Tags", type: "multiselect", options: [] };
const cond = (op: Filter["op"], values: string[], value = ""): Filter => ({ field: "t", op, value, values });

test("filters: has (any_of, all_of, none_of) counts the tags below, is (eq) stays exact", () => {
  const cells = { t: ["Health/Skin/Eczema", "Work"] };
  assert.ok(matches(cells, cond("any_of", ["Health"]), tagField));
  assert.ok(matches(cells, cond("any_of", ["health/skin"]), tagField));
  assert.ok(!matches(cells, cond("any_of", ["Health/Teeth"]), tagField));
  assert.ok(!matches(cells, cond("any_of", ["Heal"]), tagField));
  assert.ok(matches(cells, cond("all_of", ["Health", "Work"]), tagField));
  assert.ok(!matches(cells, cond("all_of", ["Health", "Home"]), tagField));
  assert.ok(!matches(cells, cond("none_of", ["Health"]), tagField));
  assert.ok(matches(cells, cond("none_of", ["Health/Teeth"]), tagField));
  assert.ok(!matches(cells, cond("eq", [], "Health"), tagField));
  assert.ok(matches(cells, cond("eq", [], "Health/Skin/Eczema"), tagField));
  // A multi-select with its own options is unchanged.
  assert.ok(!matches(cells, cond("any_of", ["Health"]), plainField));
  assert.ok(matches({ t: ["Health"] }, cond("any_of", ["Health"]), plainField));
});

// ---- People, a workspace, a database ----

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const owner = await person("Olga");
const wid = await createWorkspace(owner.id, "Nested");
const space = (await bootstrap(owner, wid)).spaces[0].id;
type Result = { id: string } & Record<string, unknown>;
const act = async (input: Record<string, unknown>) => (await command(owner, input)) as Result;
const tagNames = async () => (await all<{ name: string }>("SELECT name FROM page_tags WHERE workspace_id=? ORDER BY name", wid)).map((t) => t.name);
const tagId = async (name: string) => (await one<{ id: string }>("SELECT id FROM page_tags WHERE workspace_id=? AND name=?", wid, name))?.id;

// ---- Filters: SQL and JavaScript agree ----

test("filters: SQL narrows exactly as JavaScript decides, with % and _ in names", async () => {
  const pid = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Lesezeichen", kind: "database" })).id;
  const fields: Field[] = [{ id: "title", name: "Name", type: "text" }, { ...tagField }, { id: "own", name: "Own", type: "multiselect", options: [] }];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  const values: unknown[] = [
    ["Health/Skin/Eczema"],
    ["Health"],
    ["health/teeth", "Work"],
    ["Healthy"],
    ["Healthcare/Clinic"],
    ["Sale 50%/Shoes"],
    ["Sale 50X/Shoes"],
    ["A_B/C"],
    ["AXB/C"],
    ["Back\\slash/x"],
    ["Ärger/Klein"],
    [],
    "Health/Skin",
    null,
  ];
  const ids: string[] = [];
  for (const [i, v] of values.entries()) {
    const rid = id();
    ids.push(rid);
    const cells: Record<string, unknown> = { title: `R${i}`, own: Array.isArray(v) ? v : [] };
    if (v !== null) cells.t = v;
    await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", rid, pid, JSON.stringify(cells), i, owner.id);
  }
  const rows = await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? ORDER BY position", pid);
  const from = sql.name === "postgres" ? "(SELECT rows.*,rows.cells::jsonb AS j FROM rows WHERE page_id=? OFFSET 0) r WHERE 1=1" : "rows r WHERE r.page_id=?";
  const group = (f: Filter): FilterGroup => ({ kind: "group", join: "and", rules: [{ ...f, kind: "condition" }] });
  const filters: Filter[] = [];
  for (const field of ["t", "own"])
    for (const op of ["any_of", "all_of", "none_of"] as const)
      for (const wanted of [["Health"], ["health/skin"], ["Health", "Work"], ["Sale 50%"], ["A_B"], ["Back\\slash"], ["Healthcare"], ["Nothing"]])
        filters.push({ field, op, value: "", values: wanted });
  for (const f of filters) {
    const js = rows.filter((r) => matchesFilterGroup(JSON.parse(r.cells), group(f), fields)).map((r) => r.id);
    const where = filterSql(group(f), fields);
    assert.ok(where, `${f.op} ${f.values} is judged in SQL`);
    const bySql = (await all<{ id: string }>(`SELECT r.id FROM ${from} AND (${where.sql}) ORDER BY r.position`, pid, ...where.params)).map((r) => r.id);
    // ASCII names: SQL decides exactly; a non-ASCII item only may pass.
    const sure = (rid: string) => rid !== ids[10];
    assert.deepEqual(bySql.filter(sure), js.filter(sure), `${f.field} ${f.op} ${JSON.stringify(f.values)}`);
    for (const rid of js) assert.ok(bySql.includes(rid), `SQL keeps what JavaScript keeps (${f.op} ${f.values})`);
  }
  // Spot checks of the meaning.
  const keep = async (f: Filter) => {
    const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
    const { rows: found } = await queryDatabaseRows(owner, page, fields, { filters: [], filterGroup: group(f), sorts: [] });
    return found.map((r) => String((r.cells as Record<string, unknown>).title)).sort();
  };
  assert.deepEqual(await keep({ field: "t", op: "any_of", value: "", values: ["Health"] }), ["R0", "R1", "R12", "R2"]);
  assert.deepEqual(await keep({ field: "t", op: "any_of", value: "", values: ["Sale 50%"] }), ["R5"]);
  assert.deepEqual(await keep({ field: "t", op: "any_of", value: "", values: ["A_B"] }), ["R7"]);
  assert.deepEqual(await keep({ field: "t", op: "all_of", value: "", values: ["Health", "Work"] }), ["R2"]);
  assert.ok(!(await keep({ field: "t", op: "none_of", value: "", values: ["Health"] })).includes("R0"));
  // The same names in a multi-select with its own options: exact.
  assert.deepEqual(await keep({ field: "own", op: "any_of", value: "", values: ["Health"] }), ["R1"]);
  await run("DELETE FROM rows WHERE page_id=?", pid);
});

// ---- Tags on pages and records ----

test("new paths are normalised and bring their ancestors", async () => {
  await act({ action: "tag.save", workspaceId: wid, name: "Health / Skin // Eczema" });
  const names = await tagNames();
  for (const name of ["Health", "Health/Skin", "Health/Skin/Eczema"]) assert.ok(names.includes(name), name);
  assert.ok(!names.some((n) => n.includes(" /")));
  // Tagging a page with a new path does the same.
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Zahnarzt", kind: "document" })).id;
  await act({ action: "page.properties", pageId: page, addTags: ["Health/Teeth"] });
  assert.ok((await tagNames()).includes("Health/Teeth"));
  // An existing tag is found with spaces around "/".
  await act({ action: "page.properties", pageId: page, addTags: ["Health / Teeth"] });
  assert.equal((await tagNames()).filter((n) => n.toLowerCase() === "health/teeth").length, 1);
});

const article = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Neue Ekzem-Behandlung", kind: "document" })).id;
const recipe = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Rezept", kind: "document" })).id;
const links = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Links", kind: "database" })).id;

test("pages and records with a tag below one count for it: search, exclusion, tag view", async () => {
  await act({ action: "page.properties", pageId: article, addTags: ["Health/Skin/Eczema", "Research"] });
  await act({ action: "page.properties", pageId: recipe, addTags: ["Food"] });
  const db = await database(links);
  const fields = [...db.fields, { id: "labels", name: "Labels", type: "multiselect", options: [], tagOptions: true } as Field];
  await act({ action: "database.update", pageId: links, version: db.version, fields, views: db.views });
  const title = fields[0].id;
  await act({ action: "row.create", pageId: links, cells: { [title]: "Studie", labels: ["Health/Skin/Eczema"] } });
  await act({ action: "row.create", pageId: links, cells: { [title]: "Kochbuch", labels: ["Food"] } });
  const hits = async (q: string) => (await searchWorkspace(owner, wid, q)).map((h) => (h.rowId ? `row:${h.title}` : h.title)).sort();
  assert.deepEqual(await hits("#Health"), ["Neue Ekzem-Behandlung", "Zahnarzt", "row:Studie"].sort());
  assert.deepEqual(await hits("#Health/Skin"), ["Neue Ekzem-Behandlung", "row:Studie"].sort());
  assert.deepEqual(await hits("#health/skin/eczema"), ["Neue Ekzem-Behandlung", "row:Studie"].sort());
  assert.ok(!(await hits("#Health/Teeth")).includes("Neue Ekzem-Behandlung"));
  assert.ok((await hits("Studie")).includes("row:Studie"));
  assert.ok(!(await hits("Studie -#Health")).includes("row:Studie"));
  assert.ok(!(await hits("Ekzem -#Health")).includes("Neue Ekzem-Behandlung"));
  assert.ok((await hits("Kochbuch -#Health")).includes("row:Kochbuch"));
  // Saved collections and queries with OR / NOT (lib/collections.ts) too.
  const collected = async (q: string) => (await evaluateQuery(owner, wid, q)).items.map((i) => (i.rowId ? `row:${i.title}` : i.title)).sort();
  assert.deepEqual(await collected("#Health/Skin OR #Food"), ["Neue Ekzem-Behandlung", "Rezept", "row:Kochbuch", "row:Studie"].sort());
  assert.ok(!(await collected("#Research -#Health")).includes("Neue Ekzem-Behandlung"));
  // The tokens name the tags below too, even without a tag of that name.
  const tags = (await bootstrap(owner, wid)).taxonomy!.tags;
  const parsed = parseSearchTokens("#Health/Skin", { tags, properties: [] });
  assert.deepEqual(new Set(parsed.tags[0].tagIds ?? [parsed.tags[0].tagId]), new Set([await tagId("Health/Skin"), await tagId("Health/Skin/Eczema")]));
  const virtual = parseSearchTokens("#Garden", { tags: [{ id: "x", name: "Garden/Roses" }], properties: [] });
  assert.equal(virtual.tags[0]?.tagId, "x");
  // The tag view: the list of Health holds the pages and records below,
  // the counts include them (each once).
  type Listing = { tags: { id: string; name: string; pages: number; records: number; pagesWithin: number; recordsWithin: number }[]; pages: { id: string }[]; records: { title: string }[] };
  const listing = (await tagListing(owner, wid, (await tagId("Health"))!)) as unknown as Listing;
  assert.deepEqual(listing.pages.map((p) => p.id).sort(), [article, (await one<{ id: string }>("SELECT id FROM pages WHERE title='Zahnarzt'"))!.id].sort());
  assert.deepEqual(listing.records.map((r) => r.title), ["Studie"]);
  const healthId = await tagId("Health");
  const health = listing.tags.find((t) => t.id === healthId)!;
  assert.equal(health.pages, 0);
  assert.equal(health.pagesWithin, 2);
  assert.equal(health.recordsWithin, 1);
  // The page with both Health/Skin/Eczema and Research counts once for Health.
  await act({ action: "page.properties", pageId: article, addTags: ["Health"] });
  const again = (await tagListing(owner, wid)) as unknown as Listing;
  assert.equal(again.tags.find((t) => t.name === "Health")!.pagesWithin, 2);
});

test("renaming a tag renames the tags below it, in pages and records", async () => {
  const health = (await tagId("Health"))!;
  const eczema = (await tagId("Health/Skin/Eczema"))!;
  await act({ action: "tag.save", workspaceId: wid, tagId: health, name: "Wellbeing" });
  const names = await tagNames();
  for (const name of ["Wellbeing", "Wellbeing/Skin", "Wellbeing/Skin/Eczema", "Wellbeing/Teeth"]) assert.ok(names.includes(name), name);
  assert.ok(!names.some((n) => n.startsWith("Health")));
  // The same tag (id) – the pages keep it.
  assert.equal(await tagId("Wellbeing/Skin/Eczema"), eczema);
  const cells = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", links)).map((r) => JSON.parse(r.cells).labels);
  assert.ok(cells.some((t) => JSON.stringify(t) === JSON.stringify(["Wellbeing/Skin/Eczema"])));
  assert.ok((await database(links)).fields.find((f) => f.id === "labels")!.options!.includes("Wellbeing/Skin/Eczema"));
  // A name below that is taken refuses the whole rename.
  await act({ action: "tag.save", workspaceId: wid, name: "Body/Skin" });
  await act({ action: "tag.delete", workspaceId: wid, tagId: (await tagId("Body"))! });
  const before = await tagNames();
  await assert.rejects(act({ action: "tag.save", workspaceId: wid, tagId: health, name: "Body" }), /Body\/Skin/);
  assert.deepEqual(await tagNames(), before);
  // A tag of the same beginning but no path below stays.
  await act({ action: "tag.save", workspaceId: wid, name: "Wellbeingness" });
  await act({ action: "tag.save", workspaceId: wid, tagId: health, name: "Health" });
  assert.ok((await tagNames()).includes("Wellbeingness"));
  assert.ok((await tagNames()).includes("Health/Skin/Eczema"));
});

test("tags without a path are unaffected", async () => {
  const hits = async (q: string) => (await searchWorkspace(owner, wid, q)).map((h) => h.title);
  assert.deepEqual((await hits("#Food")).sort(), ["Kochbuch", "Rezept"]);
  const listing = (await tagListing(owner, wid)) as unknown as { tags: { name: string; pages: number; pagesWithin: number }[] };
  const food = listing.tags.find((t) => t.name === "Food")!;
  assert.equal(food.pages, food.pagesWithin);
});

test("suggestions: typing a parent and / offers the tags right below it first", () => {
  const tags = ["Health/Skin/Eczema", "Health/Teeth", "Health/Skin", "Health", "Healthy"].map((name, i) => ({ id: String(i), name }));
  assert.deepEqual(
    rankTags(tags, "Health/").map((t) => t.name),
    ["Health/Skin", "Health/Teeth", "Health/Skin/Eczema"],
  );
  assert.equal(rankTags(tags, "eczema")[0].name, "Health/Skin/Eczema");
});
