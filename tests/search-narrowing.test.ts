// The quick search's filters (modules/search/search-index.ts SearchNarrowing):
// created by, in a page, last edited and title only, with the author of each hit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-narrowing-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { searchWorkspace, recentlyVisited, drainSearchIndex } = await import("../modules/search/search-index");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const lena = await person("Lena");
const tom = await person("Tom");
const wid = await createWorkspace(lena.id, "Suche");
const space = (await bootstrap(lena, wid)).spaces[0].id;
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, tom.id, "editor");
const create = async (who: Identity, title: string, extra: { parentId?: string; kind?: string } = {}) =>
  createdResult(await command(who, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document", ...extra })).id;
const root = await create(lena, "Okapi Projekt");
const child = await create(lena, "Okapi Plan", { parentId: root });
const outside = await create(lena, "Okapi Notizen");
const byTom = await create(tom, "Okapi von Tom");
const board = await create(lena, "Tafel Projekt", { kind: "whiteboard" });
const body = await create(lena, "Allgemeines");
await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Okapi steht nur im Text</p>", body);
await run("UPDATE pages SET updated_at=? WHERE id=?", "2020-01-01 10:00:00", outside);
await drainSearchIndex();
const titles = async (query: string, options: NonNullable<Parameters<typeof searchWorkspace>[3]> = {}) =>
  (await searchWorkspace(lena, wid, query, { ...options })).map((r) => r.title).sort();

test("every hit names who created it", async () => {
  const hits = await searchWorkspace(lena, wid, "Okapi");
  assert.equal(hits.find((h) => h.id === child)?.author, "Lena");
  assert.equal(hits.find((h) => h.id === byTom)?.author, "Tom");
});

test("created by: only what that person created", async () => {
  assert.deepEqual(await titles("Okapi", { createdBy: tom.id }), ["Okapi von Tom"]);
  assert.deepEqual(await titles("Okapi", { createdBy: lena.id }), ["Allgemeines", "Okapi Notizen", "Okapi Plan", "Okapi Projekt"]);
});

test("in a page: the page and what is below it", async () => {
  assert.deepEqual(await titles("Okapi", { inPage: root }), ["Okapi Plan", "Okapi Projekt"]);
  // Without words: the pages inside.
  assert.deepEqual(await titles("", { inPage: root }), ["Okapi Plan", "Okapi Projekt"]);
});

test("last edited: a date expression narrows by the last change", async () => {
  assert.ok(!(await titles("Okapi", { edited: "-7d" })).includes("Okapi Notizen"));
  assert.deepEqual(await titles("Okapi", { edited: "2020" }), ["Okapi Notizen"]);
  assert.deepEqual(await titles("", { createdBy: lena.id, edited: "2020" }), ["Okapi Notizen"]);
});

test("title only: no hit that stands in the text only", async () => {
  assert.ok((await titles("Okapi")).includes("Allgemeines"));
  assert.ok(!(await titles("Okapi", { titleOnly: true })).includes("Allgemeines"));
  assert.ok((await titles("Okapi", { titleOnly: true })).includes("Okapi Plan"));
});

test("without words, whiteboards are listed when a person, a page or a date narrows them", async () => {
  assert.deepEqual(await titles("", { createdBy: lena.id, kind: "whiteboard" }), ["Tafel Projekt"]);
  assert.deepEqual(await titles("", { edited: "-7d", kind: "whiteboard" }), ["Tafel Projekt"]);
  assert.deepEqual(await titles("", { kind: "whiteboard" }), []);
  assert.ok(board);
});

test("filters apply to queries with operators too", async () => {
  assert.deepEqual(await titles("Okapi OR Allgemeines", { createdBy: tom.id }), ["Okapi von Tom"]);
  assert.deepEqual(await titles("Okapi OR Allgemeines", { inPage: root }), ["Okapi Plan", "Okapi Projekt"]);
});

test("title only keeps the query's OR and NOT", async () => {
  // Each side of an OR is checked against the title on its own.
  const either = await titles("Okapi OR Allgemeines", { titleOnly: true });
  assert.ok(either.includes("Allgemeines"));
  assert.ok(either.includes("Okapi Plan"));
  // A NOT word in the title excludes the page; one only in the text does not count.
  const without = await titles("Okapi NOT Plan", { titleOnly: true });
  assert.ok(without.includes("Okapi Projekt"));
  assert.ok(!without.includes("Okapi Plan"));
  // Without the word in the title, a hit through the text alone stays out.
  assert.ok(!(await titles("Okapi", { titleOnly: true })).includes("Allgemeines"));
});

test("title only: NOT and OR look at the title, not the text", async () => {
  // "Plan" only in the text of "Okapi Projekt" does not exclude it.
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Der Plan steht nur im Text</p>", root);
  await drainSearchIndex();
  assert.ok(!(await titles("Okapi NOT Plan")).includes("Okapi Projekt"));
  assert.ok((await titles("Okapi NOT Plan", { titleOnly: true })).includes("Okapi Projekt"));
  // A text hit ("Okapi" in the text of "Allgemeines") does not pass through an OR with a missing title.
  assert.ok(!(await titles("Okapi OR title:Missing", { titleOnly: true })).includes("Allgemeines"));
});

test("recently visited pages carry their author", async () => {
  await run("INSERT INTO search_visits(user_id,page_id,row_id,last_at,visits) VALUES(?,?,?,?,?)", lena.id, byTom, "", Date.now(), 1);
  const recent = await recentlyVisited(lena, wid);
  assert.equal(recent.find((r) => r.id === byTom)?.author, "Tom");
});

test("tag-only record searches respect the page tree and the record creator", async () => {
  await command(lena, { action: "page.properties", pageId: outside, addTags: ["Kunde"] });
  const pageId = await create(lena, "Kunden", { kind: "database", parentId: root });
  const schema = await database(pageId);
  await command(lena, {
    action: "database.update",
    pageId,
    version: schema.version,
    fields: [...schema.fields, { id: "themen", name: "Themen", type: "multiselect", options: [], tagOptions: true }],
    views: schema.views,
  });
  for (const who of [lena, tom])
    await command(who, { action: "row.create", pageId, cells: { [schema.fields[0].id]: who.name, themen: ["Kunde"] } });
  assert.deepEqual(await titles("#Kunde", { kind: "row", inPage: root }), ["Lena", "Tom"]);
  assert.deepEqual(await titles("#Kunde", { kind: "row", inPage: outside }), []);
  assert.deepEqual(await titles("#Kunde", { kind: "row", createdBy: tom.id }), ["Tom"]);
  assert.deepEqual(await titles("#Kunde", { kind: "row", createdBy: lena.id, inPage: root }), ["Lena"]);
});
