// "Relationen als Diagramm" on whiteboards (#1073, #1075, #1076): the walk
// along relation properties (levels up and down, beside, cycles, the node
// limit, two-way pairs), what the person may read, the layout and running
// a graph again on its frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-relation-graph-"));
const { id, run } = await import("../lib/db");
const { command, bootstrap, database } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { flushRelationChanges } = await import("../lib/relation-sync");
const { relationGraphFor, relationGraphProperties } = await import("../lib/whiteboard-relation-graph-server");
const {
  traverseRelations,
  layoutRelationGraph,
  relationGraphDrafts,
  refreshRelationGraph,
  changedFrameTitle,
  frameGraphSpec,
  guessRole,
  graphQuery,
  refKey,
  GRAPH_CARD,
} = await import("../lib/whiteboard-relation-graph");
import type { FollowSpec, RelationGraph, RelationGraphSpec, RelationSource, RowRef } from "../lib/whiteboard-relation-graph";
import type { WhiteboardItem } from "../lib/whiteboard-model";

// ---- the walk, on a graph in memory ----

const DB = "00000000-0000-4000-8000-000000000001";
const r = (rowId: string): RowRef => ({ pageId: DB, rowId });
// rows → property → linked rows (one database).
function memory(links: Record<string, Record<string, string[]>>, hidden = new Set<string>()): RelationSource & { calls: number } {
  const source = {
    calls: 0,
    async outgoing(ref: RowRef, spec: FollowSpec) {
      source.calls++;
      if (hidden.has(ref.rowId)) return [];
      return (links[ref.rowId]?.[spec.fieldId] || []).filter((x) => !hidden.has(x)).map(r);
    },
    async incoming(ref: RowRef, spec: FollowSpec) {
      source.calls++;
      if (hidden.has(ref.rowId)) return [];
      return Object.entries(links)
        .filter(([from, props]) => !hidden.has(from) && (props[spec.fieldId] || []).includes(ref.rowId))
        .map(([from]) => r(from));
    },
  };
  return source;
}
// A family: grandparents G1+G2 → P (married to Q) → C1, C2; C1 → K;
// P has a sibling S (child of G1). Only "parents" and "partner" are stored.
const family = {
  P: { parents: ["G1", "G2"], partner: ["Q"] },
  S: { parents: ["G1"] },
  C1: { parents: ["P", "Q"] },
  C2: { parents: ["P"] },
  K: { parents: ["C1"] },
  G1: { partner: ["G2"] },
};
const parents: FollowSpec = { pageId: DB, fieldId: "parents", role: "up" };
const partner: FollowSpec = { pageId: DB, fieldId: "partner", role: "beside" };
const layers = (g: RelationGraph) => Object.fromEntries(g.nodes.map((n) => [n.rowId, n.layer]));

test("the walk goes up and down the chosen levels, ancestors and descendants only", async () => {
  const g = await traverseRelations(memory(family), r("P"), [parents, partner], { up: 1, down: 1 });
  // Up: the parents; down: the children (who lists P as a parent); beside: the partner.
  assert.deepEqual(layers(g), { P: 0, G1: -1, G2: -1, Q: 0, C1: 1, C2: 1 });
  // No sibling S (reached only by going up and down again), no grandchild K (level 2).
  const deeper = await traverseRelations(memory(family), r("P"), [parents, partner], { up: 1, down: 2 });
  assert.equal(layers(deeper).K, 2);
  assert.equal(layers(deeper).S, undefined);
  // Only up, only down.
  assert.deepEqual(Object.keys(layers(await traverseRelations(memory(family), r("P"), [parents], { up: 2, down: 0 }))).sort(), ["G1", "G2", "P"]);
  assert.deepEqual(Object.keys(layers(await traverseRelations(memory(family), r("C1"), [parents], { up: 0, down: 5 }))).sort(), ["C1", "K"]);
  // Levels are clamped to 0–5.
  assert.deepEqual(layers(await traverseRelations(memory(family), r("K"), [parents], { up: 99, down: -3 })), { K: 0, C1: -1, P: -2, Q: -2, G1: -3, G2: -3 });
});

test("every link between the records shown is an edge, partners included", async () => {
  const g = await traverseRelations(memory(family), r("P"), [parents, partner], { up: 1, down: 1 });
  const edges = g.edges.map((e) => `${e.from.split(":")[1]}-${e.fieldId}->${e.to.split(":")[1]}`).sort();
  assert.deepEqual(edges, [
    "C1-parents->P",
    "C1-parents->Q",
    "C2-parents->P",
    // Between two records beside/above each other, though not walked.
    "G1-partner->G2",
    "P-parents->G1",
    "P-parents->G2",
    "P-partner->Q",
  ]);
  assert.ok(g.edges.every((e) => (e.fieldId === "partner" ? e.role === "beside" : e.role === "up")));
});

test("cycles and records reached twice appear once", async () => {
  const loop = { A: { next: ["B"] }, B: { next: ["C"] }, C: { next: ["A", "B"] } };
  const next: FollowSpec = { pageId: DB, fieldId: "next", role: "down" };
  const g = await traverseRelations(memory(loop), r("A"), [next], { up: 5, down: 5 });
  assert.deepEqual(g.nodes.map((n) => n.rowId).sort(), ["A", "B", "C"]);
  assert.equal(new Set(g.nodes.map((n) => n.key)).size, 3);
  // Multiple edges stay (the cycle is visible).
  assert.equal(g.edges.length, 4);
  // A self link is no edge.
  const self = await traverseRelations(memory({ A: { next: ["A"] } }), r("A"), [next], { up: 1, down: 1 });
  assert.deepEqual([self.nodes.length, self.edges.length], [1, 0]);
});

test("the node limit stops the walk and says so", async () => {
  const wide: Record<string, Record<string, string[]>> = { root: { kids: Array.from({ length: 300 }, (_, i) => `k${i}`) } };
  const kids: FollowSpec = { pageId: DB, fieldId: "kids", role: "down" };
  const g = await traverseRelations(memory(wide), r("root"), [kids], { up: 0, down: 1 });
  assert.equal(g.nodes.length, 200);
  assert.equal(g.truncated, true);
  assert.ok(g.edges.every((e) => g.nodes.some((n) => n.key === e.to)));
  const small = await traverseRelations(memory(wide), r("root"), [kids], { up: 0, down: 1, limit: 10 });
  assert.deepEqual([small.nodes.length, small.truncated], [10, true]);
  const all = await traverseRelations(memory({ root: { kids: ["a", "b"] } }), r("root"), [kids], { up: 0, down: 1 });
  assert.equal(all.truncated, false);
});

test("records the source does not give are neither shown nor walked through", async () => {
  // G1 hidden: neither G1 nor its partner link; P's parent G2 stays.
  const g = await traverseRelations(memory(family, new Set(["G1", "C1"])), r("P"), [parents, partner], { up: 2, down: 2 });
  assert.deepEqual(Object.keys(layers(g)).sort(), ["C2", "G2", "P", "Q"]);
  // K is only reachable through the hidden C1.
  assert.equal(layers(g).K, undefined);
});

test("a two-way pair followed on both sides gives each link once", async () => {
  // Parents ⇄ Children, both stored (as two-way relations keep them).
  const links = { A: { parents: ["M"] }, M: { children: ["A"] } };
  const children: FollowSpec = { pageId: DB, fieldId: "children", role: "down" };
  const inverses = [{ a: { pageId: DB, fieldId: "parents" }, b: { pageId: DB, fieldId: "children" } }];
  const g = await traverseRelations(memory(links), r("A"), [parents, children], { up: 1, down: 1, inverses });
  assert.deepEqual(layers(g), { A: 0, M: -1 });
  assert.equal(g.edges.length, 1);
  assert.deepEqual([g.edges[0].from, g.edges[0].to, g.edges[0].fieldId], [refKey(r("A")), refKey(r("M")), "parents"]);
  // Without knowing the pair both links stay.
  assert.equal((await traverseRelations(memory(links), r("A"), [parents, children], { up: 1, down: 1 })).edges.length, 2);
});

test("role guesses by name", () => {
  assert.equal(guessRole("Eltern"), "up");
  assert.equal(guessRole("Reports to"), "up");
  assert.equal(guessRole("Partner"), "beside");
  assert.equal(guessRole("Ehepartner"), "beside");
  assert.equal(guessRole("Kinder"), "down");
  assert.equal(guessRole("Children"), "down");
});

// ---- layout and drafts ----

type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const spec = (extra: Partial<RelationGraphSpec> = {}): RelationGraphSpec => ({
  pageId: DB,
  rowId: "P",
  follow: [parents, partner],
  up: 2,
  down: 2,
  layout: "TB",
  labels: true,
  ...extra,
});

test("the layout puts levels in rows (or columns) and never overlaps cards", async () => {
  const g = await traverseRelations(memory(family), r("P"), [parents, partner], { up: 2, down: 2 });
  for (const layout of ["TB", "LR"] as const) {
    const at = layoutRelationGraph(g, layout);
    const boxes = g.nodes.map((n) => ({ ...at.get(n.key)!, w: GRAPH_CARD.w, h: GRAPH_CARD.h, n }));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), `${boxes[i].n.rowId} overlaps ${boxes[j].n.rowId}`);
    const along = (n: (typeof g.nodes)[number]) => (layout === "TB" ? at.get(n.key)!.y : at.get(n.key)!.x);
    // Same level, same row; a higher level comes first.
    const byKey = new Map(g.nodes.map((n) => [n.rowId, n]));
    assert.equal(along(byKey.get("P")!), along(byKey.get("Q")!));
    assert.ok(along(byKey.get("G1")!) < along(byKey.get("P")!));
    assert.ok(along(byKey.get("P")!) < along(byKey.get("C1")!));
    assert.ok(along(byKey.get("C1")!) < along(byKey.get("K")!));
  }
  // A larger random graph stays free of overlaps too.
  const big: Record<string, Record<string, string[]>> = {};
  for (let i = 1; i < 150; i++) big[`n${i}`] = { parents: [`n${Math.floor((i * 7919) % i)}`, `n${Math.floor(i / 3)}`] };
  const large = await traverseRelations(memory(big), r("n0"), [parents], { up: 0, down: 5 });
  const at = layoutRelationGraph(large, "TB");
  const boxes = large.nodes.map((n) => ({ ...at.get(n.key)!, w: GRAPH_CARD.w, h: GRAPH_CARD.h }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]));
});

test("drafts: a frame named after the start, live record cards, connectors by relation", async () => {
  const g = await traverseRelations(memory(family), r("P"), [parents, partner], { up: 1, down: 1 });
  for (const e of g.edges) e.name = e.fieldId === "parents" ? "Eltern" : "Partner";
  const drafts = relationGraphDrafts(g, spec(), "Paula");
  const frame = drafts[0];
  assert.equal(frame.type, "frame");
  assert.equal(frame.text, "Paula");
  assert.deepEqual(frameGraphSpec(frame as WhiteboardItem), spec());
  const cards = drafts.filter((d) => d.type === "card");
  assert.equal(cards.length, g.nodes.length);
  assert.ok(cards.every((c) => c.pageId === DB && c.rowId && c.x >= frame.x && c.y >= frame.y && c.x + c.w <= frame.x + frame.w && c.y + c.h <= frame.y + frame.h));
  const connectors = drafts.filter((d) => d.type === "connector");
  assert.equal(connectors.length, g.edges.length);
  const ids = new Set(cards.map((c) => c.id));
  assert.ok(connectors.every((c) => ids.has(c.from!.id!) && ids.has(c.to!.id!)));
  // Parents: from the parent down to the child, with an arrow; partners dashed without.
  const card = (id: string) => cards.find((c) => c.id === id)!;
  const parentLinks = connectors.filter((c) => c.text === "Eltern");
  assert.ok(parentLinks.length && parentLinks.every((c) => c.endArrow && card(c.from!.id!).y < card(c.to!.id!).y));
  assert.ok(connectors.filter((c) => c.text === "Partner").every((c) => c.dashed && !c.endArrow));
  // Without labels the lines carry no text; two properties, two colours.
  const plain = relationGraphDrafts(g, spec({ labels: false }), "Paula").filter((d) => d.type === "connector");
  assert.ok(plain.every((c) => !c.text));
  assert.equal(new Set(plain.map((c) => c.stroke)).size, 2);
  // A spec that cannot be read is no graph frame.
  assert.equal(frameGraphSpec({ type: "frame", relationGraph: { ...spec(), up: 9 } } as WhiteboardItem), null);
  assert.equal(frameGraphSpec({ type: "sticky", relationGraph: spec() } as WhiteboardItem), null);
  assert.match(graphQuery(spec()), /follow=/);
  assert.doesNotMatch(graphQuery({ pageId: DB, rowId: "P" }), /follow=/);
});

test("a changed graph: the frame never keeps the name of another start record (#2081)", () => {
  assert.equal(changedFrameTitle(r("P"), r("C1"), "Carl", "Untitled"), "Carl");
  assert.equal(changedFrameTitle(r("P"), r("C1"), "", "Untitled"), "Untitled");
  // The same start with other levels: a title given by hand stays.
  assert.equal(changedFrameTitle(r("P"), r("P"), "", "Untitled"), undefined);
});

test("refresh keeps the cards where they are and adds new records beside them", async () => {
  const before = await traverseRelations(memory(family), r("P"), [parents], { up: 1, down: 0 });
  const drafts = relationGraphDrafts(before, spec({ follow: [parents], up: 1, down: 1 }), "P");
  // On the board: the start card moved by hand, a note of someone's own.
  const items = drafts.map((d, i) => ({ ...d, id: `b${i}`, z: i }) as WhiteboardItem);
  const ids = new Map(drafts.map((d, i) => [d.id, `b${i}`]));
  for (const item of items) {
    if (item.from?.id) item.from = { ...item.from, id: ids.get(item.from.id) };
    if (item.to?.id) item.to = { ...item.to, id: ids.get(item.to.id) };
  }
  const frame = items[0];
  const start = items.find((i) => i.rowId === "P")!;
  start.x += 30;
  const members = items.slice(1);
  const after = await traverseRelations(memory(family), r("P"), [parents], { up: 1, down: 1 });
  const plan = refreshRelationGraph(frame, members, after, spec({ follow: [parents], up: 1, down: 1 }));
  // Nothing moves; the two children arrive with their links.
  assert.deepEqual(plan.move, []);
  assert.equal(plan.added, 2);
  const added = plan.add.filter((d) => d.type === "card");
  assert.deepEqual(added.map((d) => d.rowId).sort(), ["C1", "C2"]);
  const all = [...members.filter((m) => m.type === "card"), ...added];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(!overlap(all[i], all[j]));
  // Below the moved start card, inside the grown frame.
  assert.ok(added.every((d) => d.y > start.y));
  assert.ok(all.every((c) => c.x >= plan.frame.x && c.y >= plan.frame.y && c.x + c.w <= plan.frame.x + plan.frame.w && c.y + c.h <= plan.frame.y + plan.frame.h));
  // Links: to the existing start card by its board id; existing links not again.
  const links = plan.add.filter((d) => d.type === "connector");
  assert.equal(links.length, 2);
  assert.ok(links.every((l) => l.from!.id === start.id && /^n\d$/.test(l.to!.id!)));
  // Running it again with nothing new adds nothing.
  const placed = [...members, ...added.map((d) => ({ ...d, z: 0 }) as WhiteboardItem)];
  const again = refreshRelationGraph({ ...plan.frame, id: frame.id }, placed, after, spec({ follow: [parents], up: 1, down: 1 }));
  assert.equal(again.add.filter((d) => d.type === "card").length, 0);
  // "Neu anordnen" moves every card of the graph to its layout place.
  const arranged = refreshRelationGraph(frame, members, after, spec({ follow: [parents], up: 1, down: 1 }), true);
  assert.equal(arranged.move.length, members.filter((m) => m.type === "card").length);
  assert.ok(arranged.move.some((m) => m.id === start.id && m.x !== start.x));
});

// ---- on the server: only what the person may read ----

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("on the server: two-way relations, hidden records and properties, private databases", async () => {
  const owner = await account("rg-owner"),
    member = await account("rg-member");
  const wid = await createWorkspace(owner.id, "Familie");
  await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const act = async (body: Record<string, unknown>, actor = owner): Promise<any> => await command(actor, body);
  const people = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Personen", kind: "database" })).id as string;
  const secret = (await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id as string;
  const notes = (await act({ action: "page.create", workspaceId: wid, spaceId: secret, title: "Notizen", kind: "database" })).id as string;
  const board = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Tafel", kind: "whiteboard" })).id as string;
  const schema = async (page: string, fields: Field[], relation?: Record<string, unknown>) => {
    const d = await database(page);
    await act({ action: "database.update", pageId: page, version: d.version, views: d.views, fields, relation });
  };
  await schema(notes, [
    { id: "title", name: "Name", type: "text" },
    { id: "about", name: "Über", type: "relation", relationPage: people },
  ]);
  await schema(people, [
    { id: "title", name: "Name", type: "text" },
    { id: "parents", name: "Eltern", type: "relation", relationPage: people },
    { id: "partner", name: "Partner", type: "relation", relationPage: people },
    { id: "secret", name: "Geheim", type: "relation", relationPage: people, access: { read: "owners" } },
  ]);
  // Eltern ⇄ Kinder (#1075).
  await schema(people, (await database(people)).fields, { fieldId: "parents", enabled: true, name: "Kinder", targetVersion: (await database(people)).version });
  const row = async (page: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId: page, cells })).id as string;
  const lover = await row(people, { title: "Affäre" }),
    oma = await row(people, { title: "Oma" }),
    opa = await row(people, { title: "Opa", partner: [oma] }),
    mama = await row(people, { title: "Mama", parents: [oma, opa], secret: [lover] }),
    hidden = await row(people, { title: "Versteckt", parents: [mama] });
  await row(people, { title: "Kind", parents: [mama] });
  await row(people, { title: "Enkel", parents: [hidden] });
  await row(notes, { title: "Tagebuch", about: [mama] });
  await act({ action: "row.access", pageId: people, rowId: hidden, access: "private", grants: [] });
  await flushRelationChanges(owner);

  const offer = await relationGraphProperties(owner, board, { pageId: people, rowId: mama });
  assert.equal(offer.start.title, "Mama");
  assert.equal(offer.start.database, "Personen");
  const names = offer.properties.map((p) => p.name).sort();
  // Also the relations of other databases leading here ("Über" in Notizen).
  assert.deepEqual(names, ["Eltern", "Geheim", "Kinder", "Partner", "Über"]);
  const kinder = offer.properties.find((p) => p.name === "Kinder")!;
  assert.deepEqual(offer.properties.find((p) => p.name === "Eltern")!.inverse, { pageId: people, fieldId: kinder.fieldId });
  // The member sees neither the hidden property nor the private database.
  const memberOffer = await relationGraphProperties(member, board, { pageId: people, rowId: mama });
  assert.deepEqual(memberOffer.properties.map((p) => p.name).sort(), ["Eltern", "Kinder", "Partner"]);

  const follow: FollowSpec[] = [
    { pageId: people, fieldId: "parents", role: "up" },
    { pageId: people, fieldId: kinder.fieldId, role: "down" },
    { pageId: people, fieldId: "partner", role: "beside" },
    { pageId: people, fieldId: "secret", role: "beside" },
    { pageId: notes, fieldId: "about", role: "down" },
  ];
  const title = (g: { nodes: { title?: string }[] }) => g.nodes.map((n) => n.title).sort();
  const mine = await relationGraphFor(owner, board, { pageId: people, rowId: mama }, follow, { up: 2, down: 2 });
  assert.deepEqual(title(mine), ["Affäre", "Enkel", "Kind", "Mama", "Oma", "Opa", "Tagebuch", "Versteckt"]);
  // Eltern and Kinder are one pair: each link once, named after the side followed first.
  const parentLinks = mine.edges.filter((e) => e.name === "Eltern" || e.name === "Kinder");
  assert.ok(parentLinks.every((e) => e.name === "Eltern"));
  assert.equal(parentLinks.length, 5);
  assert.equal(new Set(mine.edges.map((e) => `${e.from}>${e.to}`)).size, mine.edges.length);
  // The member: no private record (nor what lies only behind it), no hidden
  // property, no record of the private space.
  const theirs = await relationGraphFor(member, board, { pageId: people, rowId: mama }, follow, { up: 2, down: 2 });
  assert.deepEqual(title(theirs), ["Kind", "Mama", "Oma", "Opa"]);
  assert.ok(theirs.edges.every((e) => e.fieldId !== "secret"));
  assert.equal(theirs.truncated, false);
  // One-way only (just "Eltern", up and down): the children come by looking backwards.
  const oneWay = await relationGraphFor(owner, board, { pageId: people, rowId: oma }, [{ pageId: people, fieldId: "parents", role: "up" }], { up: 0, down: 2 });
  assert.deepEqual(title(oneWay), ["Kind", "Mama", "Oma", "Versteckt"]);
  // A limit, and a start record the person may not read.
  const limited = await relationGraphFor(owner, board, { pageId: people, rowId: mama }, follow, { up: 2, down: 2, limit: 3 });
  assert.deepEqual([limited.nodes.length, limited.truncated], [3, true]);
  await assert.rejects(relationGraphFor(member, board, { pageId: people, rowId: hidden }, follow, { up: 1, down: 1 }), /nicht gefunden/);
  await assert.rejects(relationGraphProperties(await account("rg-stranger"), board, { pageId: people, rowId: mama }), /Berechtigung/);
});
