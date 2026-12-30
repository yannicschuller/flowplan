// The graph of chosen places and of relations (#1956, lib/page-graph.ts):
// what shows, what someone without the rights gets to know, and the limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-graph-places-"));
const { run, id, one, transaction } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { pageGraph, GRAPH_MAX_LINES, GRAPH_MAX_NODES } = await import("../lib/page-graph");
const { keptPlaces, layoutGraph, layoutSteps } = await import("../components/page-graph");

const { createSession, cookieName } = await import("../lib/auth");
const { inRequestScope } = await import("./helpers/next-request");
const api = await import("../app/api/[...path]/handler");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const olga = await person("olga"),
  vera = await person("vera"),
  gast = await person("gast");
const wid = await createWorkspace(olga.id, "Welt");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gast.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gast.id);
const act = async (b: Record<string, unknown>, who = olga) => (await command(who, { workspaceId: wid, ...b })) as { id: string };
const home = (await bootstrap(olga, wid)).spaces[0].id;
const world = (await act({ action: "space.create", name: "Spielwelt" })).id;
const cities = (await act({ action: "space.create", name: "Städte", parentId: world })).id;
const vault = (await act({ action: "space.create", name: "Geheimbereich", private: true })).id;
const create = async (title: string, spaceId: string, kind = "document", parentId?: string) => (await act({ action: "page.create", spaceId, title, kind, ...(parentId ? { parentId } : {}) })).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
const link = (pageId: string, rowId?: string) => `<p><a href="/#page=${pageId}${rowId ? `&amp;row=${rowId}` : ""}">Link</a></p>`;
const fields = async (pageId: string, list: unknown[]) => await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields: list, views: (await database(pageId)).views });
const row = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id;

const map = await create("Landkarte", world);
const town = await create("Hafenstadt", cities);
const diary = await create("Notizen", home);
const placesDb = await create("Orte", cities, "database");
const npcs = await create("NPCs", world, "database");
const secretDb = await create("Geheimbund", vault, "database");
await fields(placesDb, [{ id: "title", name: "Name", type: "text" }]);
await fields(secretDb, [{ id: "title", name: "Name", type: "text" }]);
await fields(npcs, [
  { id: "title", name: "Name", type: "text" },
  { id: "lives", name: "Wohnt in", type: "relation", relationPage: placesDb },
  { id: "fears", name: "Fürchtet", type: "relation", relationPage: placesDb, access: { read: "owners" } },
  { id: "bund", name: "Bund", type: "relation", relationPage: secretDb },
]);
const harbour = await row(placesDb, { title: "Hafen" });
const tower = await row(placesDb, { title: "Turm" });
const cellar = await row(placesDb, { title: "Verborgener Keller" });
const order = await row(secretDb, { title: "Orden" });
const mira = await row(npcs, { title: "Mira", lives: [harbour], fears: [tower], bund: [order] });
const tom = await row(npcs, { title: "Tom", lives: [cellar] });
const lone = await row(npcs, { title: "Einzelgänger" });
const spy = await row(npcs, { title: "Spion", lives: [harbour] });
await act({ action: "row.access", pageId: placesDb, rowId: cellar, access: "private", grants: [] });
await act({ action: "row.access", pageId: npcs, rowId: spy, access: "private", grants: [] });
const about = await create("Über Mira", world, "document");
await write(diary, link(map) + link(npcs, mira) + link(npcs, spy));
await write(map, link(town));

type Graph = Awaited<ReturnType<typeof pageGraph>>;
const ids = (g: Graph) => new Set(g.nodes.map((n) => n.id));
const has = (g: Graph, a: string, b: string, kind: string) => g.edges.some((e) => e.kind === kind && ((e.from === a && e.to === b) || (e.from === b && e.to === a)));
// Whatever the answer says, in any field.
const says = (g: Graph, ...secrets: string[]) => secrets.filter((s) => JSON.stringify(g).includes(s));

test("without a filter everything shows as before, relations only when asked for", async () => {
  const graph = await pageGraph(olga, wid);
  for (const x of [map, town, diary, npcs, placesDb, mira, spy]) assert.ok(ids(graph).has(x));
  assert.ok(!ids(graph).has(lone) && !ids(graph).has(harbour), "a record without a link has no dot");
  assert.ok(!graph.edges.some((e) => e.kind === "relation"));
  assert.deepEqual(graph.omitted, { linked: 0, below: 0, alone: 0, lines: false });
});

test("a space shows with its sub-spaces, nothing beyond them", async () => {
  const graph = await pageGraph(olga, wid, { spaces: [world] });
  for (const x of [map, town, npcs, placesDb, about]) assert.ok(ids(graph).has(x));
  assert.ok(!ids(graph).has(diary));
  // Its only link comes from outside.
  assert.ok(!ids(graph).has(mira));
  assert.ok(has(graph, map, town, "link"));
  assert.equal(graph.nodes.find((n) => n.id === map)!.links, 1);
  const sub = await pageGraph(olga, wid, { spaces: [cities] });
  assert.deepEqual([...ids(sub)].sort(), [town, placesDb].sort());
});

test("what is directly linked comes along on request, no further", async () => {
  const graph = await pageGraph(olga, wid, { spaces: [cities], linked: true });
  assert.ok(ids(graph).has(map) && has(graph, map, town, "link"));
  assert.ok(!ids(graph).has(diary), "one step, not two");
  const back = await pageGraph(olga, wid, { databases: [npcs], linked: true });
  assert.ok(ids(back).has(diary) && has(back, diary, mira, "link"), "links into the place count as well");
  // Without places the switch does nothing.
  assert.deepEqual(ids(await pageGraph(olga, wid, { linked: true })), ids(await pageGraph(olga, wid)));
});

test("a chosen database shows its records without links too, several places at once", async () => {
  const one = await pageGraph(olga, wid, { databases: [npcs] });
  assert.deepEqual([...ids(one)].sort(), [npcs, mira, tom, lone, spy].sort());
  const two = await pageGraph(olga, wid, { databases: [npcs, placesDb], relations: true });
  for (const x of [mira, tom, lone, spy, harbour, tower, cellar]) assert.ok(ids(two).has(x));
  assert.ok(has(two, mira, harbour, "relation") && has(two, mira, tower, "relation") && has(two, tom, cellar, "relation"));
  assert.equal(two.nodes.find((n) => n.id === mira)!.links, 2);
  // The relation leads out of the place: only with what is linked.
  const only = await pageGraph(olga, wid, { databases: [npcs], relations: true });
  assert.ok(!ids(only).has(harbour) && !only.edges.some((e) => e.kind === "relation"));
  const around = await pageGraph(olga, wid, { databases: [npcs], relations: true, linked: true });
  assert.ok(has(around, mira, harbour, "relation"));
  const mixed = await pageGraph(olga, wid, { spaces: [home], databases: [npcs] });
  assert.ok(ids(mixed).has(diary) && ids(mixed).has(lone) && !ids(mixed).has(map));
});

test("both sides of a two-way relation are one line", async () => {
  const a = await create("Personen", home, "database"),
    b = await create("Vereine", home, "database");
  await fields(a, [{ id: "title", name: "Name", type: "text" }, { id: "in", name: "In", type: "relation", relationPage: b }]);
  await fields(b, [{ id: "title", name: "Name", type: "text" }, { id: "has", name: "Hat", type: "relation", relationPage: a }]);
  const x = await row(a, { title: "X" }),
    y = await row(b, { title: "Y", has: [x] });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "X", in: [y] }), x);
  const graph = await pageGraph(olga, wid, { databases: [a, b], relations: true });
  assert.equal(graph.edges.filter((e) => e.kind === "relation").length, 1);
  assert.equal(graph.nodes.find((n) => n.id === x)!.links, 1);
  await act({ action: "page.delete", pageId: a });
  await act({ action: "page.delete", pageId: b });
});

test("nothing of what a person may not read shows, not even as a count", async () => {
  const secrets = [spy, cellar, secretDb, order, vault, "Spion", "Verborgener", "Geheimb", "Orden"];
  const variants = [{}, { relations: true }, { databases: [npcs], relations: true, linked: true }, { databases: [npcs, placesDb], relations: true }, { spaces: [world], relations: true, linked: true }, { spaces: [vault], databases: [secretDb], relations: true, linked: true }];
  for (const options of variants) {
    const graph = await pageGraph(vera, wid, options);
    assert.deepEqual(says(graph, ...secrets), [], JSON.stringify(options));
    // The property "Fürchtet" is for owners.
    assert.ok(!has(graph, mira, tower, "relation"));
  }
  const graph = await pageGraph(vera, wid, { databases: [npcs, placesDb], relations: true });
  assert.equal(graph.nodes.find((n) => n.id === mira)!.links, 1, "only Mira to the harbour is counted");
  assert.equal(graph.nodes.find((n) => n.id === harbour)!.links, 1, "the spy's relation is not");
  assert.equal(graph.nodes.find((n) => n.id === tom)!.links, 0, "nor the hidden cellar");
  assert.deepEqual(graph.omitted, { linked: 0, below: 0, alone: 0, lines: false });
  // A link to a record out of reach is no line to its database either.
  const open = await pageGraph(vera, wid);
  assert.ok(!has(open, diary, npcs, "link"));
  assert.equal(open.nodes.find((n) => n.id === diary)!.links, 2);
});

test("a place that is not readable answers like one that does not exist", async () => {
  const hidden = await pageGraph(vera, wid, { spaces: [vault], databases: [secretDb] });
  const unknown = await pageGraph(vera, wid, { spaces: [id()], databases: [id()] });
  assert.deepEqual(hidden, unknown);
  assert.deepEqual(hidden.nodes, []);
  // Ids of another kind count for nothing.
  assert.deepEqual((await pageGraph(olga, wid, { spaces: [npcs], databases: [map, world] })).nodes, []);
  // Next to a readable one it is left out silently.
  assert.deepEqual(await pageGraph(vera, wid, { databases: [placesDb, secretDb] }), await pageGraph(vera, wid, { databases: [placesDb] }));
});

test("the address checks what it is given", async () => {
  const { token } = await createSession(olga.id, [], undefined, {}, new Headers());
  const get = async (query: string) => {
    const request = new Request(`http://127.0.0.1:3000/api/graph?workspace=${wid}&${query}`, { headers: { cookie: `${cookieName}=${token}` } });
    return (await inRequestScope(request, () => api.GET(request, { params: Promise.resolve({ path: ["graph"] }) }))).value as Response;
  };
  const good = await get(`databases=${npcs},${npcs}&relations=1&linked=1`);
  assert.equal(good.status, 200);
  assert.ok(has((await good.json()) as Graph, mira, harbour, "relation"));
  for (const bad of ["spaces=x", `databases=${npcs},'`, `spaces=${Array.from({ length: 51 }, () => id()).join(",")}`]) assert.equal((await get(bad)).status, 400, bad);
});

test("guests see and choose only what is shared with them", async () => {
  await run("INSERT INTO grants(workspace_id,resource_id,resource_kind,user_id,role) VALUES(?,?,?,?,?)", wid, npcs, "page", gast.id, "viewer");
  const graph = await pageGraph(gast, wid, { relations: true });
  assert.deepEqual(graph.places.databases.map((d) => d.id), [npcs]);
  assert.deepEqual(says(graph, "Hafen", "Notizen", "Geheim", placesDb, diary, cities), []);
  // Workflows are not for guests, even below something shared.
  const flow = await create("Ablauf", world, "workflow");
  await run("INSERT INTO grants(workspace_id,resource_id,resource_kind,user_id,role) VALUES(?,?,?,?,?)", wid, flow, "page", gast.id, "viewer");
  assert.deepEqual(says(await pageGraph(gast, wid), flow, "Ablauf"), []);
  assert.ok(ids(await pageGraph(olga, wid)).has(flow));
});

test("trash, archive, locked and protected pages are no place and have no dots", async () => {
  const gone = async (g: Graph) => assert.deepEqual(says(g, "Akten", "Aktenfall"), []);
  const variants = (db: string) => [{ relations: true }, { databases: [db], relations: true, linked: true }, { databases: [npcs], relations: true, linked: true }];
  const fresh = async (parent?: string) => {
    const db = await create("Akten", home, "database", parent);
    await fields(db, [{ id: "title", name: "Name", type: "text" }, { id: "who", name: "Wer", type: "relation", relationPage: npcs }]);
    const r = await row(db, { title: "Aktenfall", who: [mira] });
    assert.ok(has(await pageGraph(olga, wid, { databases: [db], relations: true, linked: true }), r, mira, "relation"));
    return db;
  };
  const trashed = await fresh();
  await act({ action: "page.delete", pageId: trashed });
  for (const o of variants(trashed)) await gone(await pageGraph(olga, wid, o));
  const archived = await fresh();
  await act({ action: "page.archive", pageId: archived });
  for (const o of variants(archived)) await gone(await pageGraph(olga, wid, o));
  const journal = await create("Tagebuch", home, "journal");
  const locked = await fresh(journal);
  await act({ action: "journal.lock", pageId: journal, pin: "123456" });
  await act({ action: "journal.relock", pageId: journal });
  for (const o of variants(locked)) await gone(await pageGraph(olga, wid, o));
  const safe = await fresh();
  await act({ action: "protection.set", spaceId: home, password: "geheim-123" });
  await act({ action: "protection.page", pageId: safe, protected: true });
  await act({ action: "protection.lock", spaceId: null });
  for (const o of variants(safe)) await gone(await pageGraph(olga, wid, o));
  // The spaces of end-to-end encrypted pages are not offered.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const graph = await pageGraph(olga, wid, { spaces: [vault], databases: [secretDb], relations: true, linked: true });
  assert.deepEqual(graph.nodes, []);
  assert.deepEqual(says(graph, vault, secretDb, "Orden", "Geheimb"), []);
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", vault);
});

test("10,000 records with relations: limits hold, the best connected stay", async () => {
  const ws = await createWorkspace(olga.id, "Groß");
  const sp = (await bootstrap(olga, ws)).spaces[0].id;
  const make = async (title: string) => ((await command(olga, { action: "page.create", workspaceId: ws, spaceId: sp, title, kind: "database" })) as { id: string }).id;
  const people = await make("Figuren"),
    towns = await make("Städte");
  await command(olga, {
    action: "database.update",
    pageId: people,
    version: (await database(people)).version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "lives", name: "Wohnt in", type: "relation", relationPage: towns }],
    views: (await database(people)).views,
  });
  const townIds = Array.from({ length: 200 }, () => id());
  await transaction(async () => {
    for (const [i, t] of townIds.entries()) await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", t, towns, JSON.stringify({ title: `Stadt ${i}` }), i, olga.id);
    // Every third lives nowhere, the others in four towns.
    for (let i = 0; i < 10_000; i++)
      await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), people, JSON.stringify({ title: `Figur ${i}`, lives: i % 3 ? [0, 1, 2, 3].map((n) => townIds[(i + n * 7) % 200]) : [] }), i, olga.id);
  });
  const started = performance.now();
  const graph = await pageGraph(olga, ws, { databases: [people, towns], relations: true });
  const server = Math.round(performance.now() - started);
  assert.equal(graph.nodes.length, GRAPH_MAX_NODES);
  assert.ok(townIds.every((t) => ids(graph).has(t)), "the towns have the most connections");
  const pagesThere = (await one<{ n: number }>("SELECT count(*) n FROM pages WHERE workspace_id=? AND (id=? OR id=?)", ws, people, towns))!.n;
  assert.equal(graph.omitted.linked + graph.omitted.below + graph.omitted.alone + GRAPH_MAX_NODES, 10_200 + Number(pagesThere));
  assert.equal(graph.omitted.linked, 6_666 + 200 - GRAPH_MAX_NODES);
  assert.ok(graph.edges.length <= GRAPH_MAX_LINES && graph.omitted.lines);
  // What stays hangs together: no dot of a linked record without a line.
  const tied = new Set(graph.edges.flatMap((e) => [e.from, e.to]));
  assert.ok(graph.nodes.filter((n) => tied.has(n.id)).length === GRAPH_MAX_NODES);
  const from = performance.now();
  layoutGraph(graph.nodes, graph.edges);
  console.log(`large graph: server ${server} ms, layout ${Math.round(performance.now() - from)} ms, answer ${Math.round(JSON.stringify(graph).length / 1024)} KB`);
  assert.ok(server < 15_000);
});

test("the layout takes fewer rounds the more dots there are; kept places are checked", () => {
  assert.equal(layoutSteps(100), 300);
  assert.equal(layoutSteps(1_000), 231);
  assert.ok(layoutSteps(GRAPH_MAX_NODES) < 120 && layoutSteps(GRAPH_MAX_NODES) >= 60);
  const nowhere = { spaces: [], databases: [] };
  for (const raw of [null, "", "null", "{", "[]", '{"spaces":"x","databases":[1,"a,b"]}']) assert.deepEqual(keptPlaces(raw), nowhere);
  const place = id();
  assert.deepEqual(keptPlaces(JSON.stringify({ spaces: [place] })), { spaces: [place], databases: [] });
});
