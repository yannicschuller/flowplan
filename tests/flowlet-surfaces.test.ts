// Flowlets on dashboards, in database views and on whiteboards (#1318,
// docs/specs/flowlets.md "Surfaces"): what is stored and who may change it,
// the view's filter and sort applied by the server, displays, share links
// and assistants that meet one, and the live messages – who hears whom,
// their limits, and that nothing of them stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Field, Identity, Page, View } from "../lib/types";
import type { Tile } from "../lib/dashboard-schema";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlet-surfaces-"));
process.env.APP_URL = "https://app.example.org";
const { all, id, one, run } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, database } = await import("../lib/api");
const { writeZip } = await import("../lib/archive");
const flowlets = await import("../lib/flowlets");
const live = await import("../lib/flowlet-live");
const { watchWorkspace } = await import("../lib/workspace-live");
const surfaces = await import("../lib/flowlet-surfaces");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { checkContent, renderContent } = await import("../lib/displays/render");
const { dashboardData, dashboardTiles } = await import("../lib/dashboard");
const { whiteboardData, whiteboardSnapshotItems } = await import("../lib/whiteboard");
const { whiteboardSvg } = await import("../lib/whiteboard-svg");
const canvas = await import("../lib/share-canvas");
const { wantedFor } = await import("../components/use-workspace-signals");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const status = async (fn: () => unknown) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    const e = error as { status?: number; name?: string };
    return e.status ?? (e.name === "ZodError" ? 400 : 500);
  }
};
const owner = await person("s-owner"),
  editor = await person("s-editor"),
  viewer = await person("s-viewer"),
  stranger = await person("s-stranger");
const wid = await createWorkspace(owner.id, "Surfaces");
for (const [who, role] of [[editor, "editor"], [viewer, "viewer"]] as const) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const create = async (title: string, kind = "document", more: Record<string, unknown> = {}) => (await act({ action: "page.create", workspaceId: wid, spaceId: space, title, kind, ...more })).id as string;
const pageRow = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

const db = await create("Aufgaben", "database");
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "due", name: "Due", type: "date" },
  { id: "salary", name: "Salary", type: "text", access: { read: "owners", write: "owners" } },
];
// The example Flowlet, made for every surface and with the grant "live".
const dir = "examples/flowlet-tasks";
const bundle = new Map(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name))]));
const manifest = JSON.parse(readFileSync(join(dir, "flowplan-plugin.json"), "utf8"));
const flowletZip = async (patch: Record<string, unknown>) => {
  const files = new Map(bundle);
  files.set("flowplan-plugin.json", Buffer.from(JSON.stringify({ ...manifest, ...patch })));
  return await writeZip(files);
};
const pluginId = ((await flowlets.uploadFlowlet(owner, { workspaceId: wid, zip: await flowletZip({ grants: [...manifest.grants, "live"] }) })) as { id: string }).id;
const doc = await create("Seite");
const infoOf = async (who: Identity, pageId: string) => (await (await import("../lib/plugins")).pluginsForPage(who, pageId)).plugins.find((p) => p.id === pluginId) as any;
await act({ action: "flowlet.approve", pluginId, hash: (await infoOf(owner, doc)).hash, pageId: doc, optional: [] });

const placement = (more: Record<string, unknown> = {}) => ({ pluginId, blockType: "tasks", label: "Task list", bindings: "", data: "null", ...more });
const binding = (view?: string) => ({ database: db, ...(view ? { view } : {}), properties: { title: "title", done: "done", due: "due" } });
{
  const d = await database(db);
  const view = (vid: string, more: Partial<View> = {}): View => ({ id: vid, name: vid, type: "table", filters: [], sorts: [], ...more });
  await act({
    action: "database.update",
    pageId: db,
    version: d.version,
    fields,
    views: [
      view("all"),
      view("sorted", { sorts: [{ field: "title", direction: "desc" }] }),
      view("flow", { type: "flowlet", filters: [{ field: "done", op: "unchecked", value: "" }], sorts: [{ field: "title", direction: "desc" }], flowlet: placement() }),
    ],
  });
}
const rows: Record<string, string> = {};
for (const [title, cells] of Object.entries<Record<string, unknown>>({ Apple: { done: false, salary: "secret" }, Banana: { done: true }, Cherry: { done: false }, Hidden: { done: false } }))
  rows[title] = (await act({ action: "row.create", pageId: db, cells: { title, ...cells } })).id;
await act({ action: "row.access", pageId: db, rowId: rows.Hidden, access: "private", grants: [] });
const query = async (who: Identity, more: Record<string, unknown> = {}, bound: Record<string, unknown> = binding("flow"), pageId = db) =>
  ((await flowlets.flowletRecords(who, { pluginId, pageId, source: "tasks", binding: bound, op: "query", ...more })) as unknown as { records: { values: { title: string } }[] }).records.map((r) => r.values.title);

test("the page's list says where a block can stand", async () => {
  assert.deepEqual((await infoOf(owner, doc)).blocks[0].surfaces, ["page", "home", "dashboard", "database", "whiteboard"]);
  const plain = ((await flowlets.uploadFlowlet(owner, { workspaceId: wid, zip: await flowletZip({ name: "Plain", blocks: manifest.blocks.map(({ surfaces: _surfaces, ...block }: Record<string, unknown>) => block) }) })) as { id: string }).id;
  const { pluginsForPage } = await import("../lib/plugins");
  assert.deepEqual(((await pluginsForPage(owner, doc)).plugins.find((p) => p.id === plain) as any).blocks[0].surfaces, ["page", "home"], "said nothing: pages and the start page");
});

test("a bound view: its filter and its sort, the reader's search and own filters on top, the reader's rights", async () => {
  assert.deepEqual(await query(owner), ["Hidden", "Cherry", "Apple"]);
  assert.deepEqual(await query(editor), ["Cherry", "Apple"], "the private record stays out");
  assert.deepEqual(await query(editor, {}, binding("sorted"), doc), ["Cherry", "Banana", "Apple"], "from a document too");
  assert.deepEqual(await query(editor, { query: { sort: [{ property: "title", direction: "asc" }] } }), ["Apple", "Cherry"], "the Flowlet's own sort wins");
  assert.deepEqual(await query(editor, { view: { search: "cher" } }), ["Cherry"]);
  const mine = { kind: "group", join: "and", rules: [{ kind: "condition", field: "title", op: "contains", value: "app" }] };
  assert.deepEqual(await query(editor, { view: { filters: mine } }), ["Apple"]);
  // A property somebody may not read is neither searched nor filtered by.
  assert.deepEqual(await query(editor, { view: { search: "secret" } }), []);
  assert.deepEqual(await query(owner, { view: { search: "secret" } }), ["Apple"]);
  const secret = { kind: "group", join: "and", rules: [{ kind: "condition", field: "salary", op: "contains", value: "secret" }] };
  assert.deepEqual(await query(owner, { view: { filters: secret } }), ["Apple"]);
  const guessed = await status(() => query(editor, { view: { filters: secret } })) === 200 ? await query(editor, { view: { filters: secret } }) : [];
  assert.deepEqual(guessed, []);
  assert.equal(await status(() => query(editor, { view: { search: "x".repeat(201) } })), 400);
  assert.equal(await status(() => query(editor, {}, binding("gone"))), 404, "a view that is gone never shows everything");
  assert.equal(await status(() => query(stranger)), 403);
});

test("dashboard: a tile, its state apart from the tiles, editors only", async () => {
  const dash = await create("Dashboard", "dashboard");
  const tile = { id: "t1", type: "flowlet", size: "medium", title: "", ...placement() };
  await act({ action: "dashboard.save", pageId: dash, tiles: [tile] });
  await act({ action: "dashboard.flowlet", pageId: dash, tileId: "t1", data: '{"n":1}', bindings: JSON.stringify({ tasks: binding() }) }, editor);
  const stored = async () => (await dashboardTiles(dash))[0] as Extract<Tile, { type: "flowlet" }>;
  assert.equal((await stored()).data, '{"n":1}');
  // An editor's older copy of the tiles keeps the state; its size changes.
  await act({ action: "dashboard.save", pageId: dash, tiles: [{ ...tile, size: "large", data: '{"n":99}' }] });
  assert.equal((await stored()).data, '{"n":1}');
  assert.equal((await stored()).size, "large");
  assert.match((await stored()).bindings, new RegExp(db));
  // Another Flowlet in the same tile starts afresh.
  await act({ action: "dashboard.save", pageId: dash, tiles: [{ ...tile, blockType: "other" }] });
  assert.equal((await stored()).data, "null");
  await act({ action: "dashboard.save", pageId: dash, tiles: [tile] });
  const save = (who: Identity, more: Record<string, unknown> = {}) => status(() => act({ action: "dashboard.flowlet", pageId: dash, tileId: "t1", data: "1", ...more }, who));
  assert.equal(await save(viewer), 403);
  assert.equal(await save(stranger), 403);
  assert.equal(await save(owner, { tileId: "t2" }), 404);
  assert.equal(await save(owner, { data: "{" }), 400);
  assert.equal(await save(owner, { data: JSON.stringify("x".repeat(17_000)) }), 400);
  assert.equal(await save(owner, { data: undefined }), 400, "nothing to save");
  assert.equal(await save({ ...editor, apiScope: "read" } as Identity), 403, "a read token");
  await run("UPDATE pages SET locked=1 WHERE id=?", dash);
  assert.notEqual(await save(editor), 200, "a locked page");
  await run("UPDATE pages SET locked=0 WHERE id=?", dash);
  // Unknown bindings and settings never get in.
  assert.equal(await status(() => act({ action: "dashboard.save", pageId: dash, tiles: [{ ...tile, id: "t3", pluginId: "nope" }] })), 400);
  assert.deepEqual(((await dashboardData(viewer, await pageRow(dash), "viewer")) as any).data.t1, { available: true });
  // Duplicated: its own state, the bindings follow databases copied along.
  assert.equal(surfaces.movedBindings(JSON.stringify({ tasks: binding() }), new Map([[db, doc]])), JSON.stringify({ tasks: { ...binding(), database: doc } }));
});

test("database view: state without a new version, a schema save keeps it, not in linked databases", async () => {
  const before = (await database(db)).version;
  await act({ action: "database.flowlet", pageId: db, viewId: "flow", data: '{"tab":2}' }, editor);
  let d = await database(db);
  assert.equal(d.version, before, "nobody's change of the database fails because of it");
  const flow = () => d.views.find((v) => v.id === "flow")!;
  assert.equal(flow().flowlet!.data, '{"tab":2}');
  await act({ action: "database.update", pageId: db, version: d.version, fields: d.fields, views: d.views.map((v) => (v.id === "flow" ? { ...v, name: "Renamed", flowlet: { ...v.flowlet!, data: "0" } } : v)) });
  d = await database(db);
  assert.equal(flow().name, "Renamed");
  assert.equal(flow().flowlet!.data, '{"tab":2}');
  const save = (who: Identity, more: Record<string, unknown> = {}) => status(() => act({ action: "database.flowlet", pageId: db, viewId: "flow", data: "1", ...more }, who));
  assert.equal(await save(viewer), 403);
  assert.equal(await save(stranger), 403);
  assert.equal(await save(owner, { viewId: "all" }), 404, "no Flowlet view");
  assert.equal(await save(owner, { pageId: doc }), 400);
  // The first source is always the view itself, whatever is stored.
  const forced = JSON.parse(surfaces.viewBindings(JSON.stringify({ tasks: { database: doc, view: "x", properties: { title: "a" } } }), "tasks", db, "flow"));
  assert.deepEqual(forced.tasks, { database: db, view: "flow", properties: { title: "a" } });
});

test("in a record (#2092): that record alone, whatever the view filters; never one the reader cannot see", async () => {
  const bound = JSON.parse(surfaces.viewBindings(JSON.stringify({ tasks: binding() }), "tasks", db));
  assert.equal(bound.tasks.view, undefined);
  const ask = async (who: Identity, recordId: string, more: Record<string, unknown> = {}) =>
    ((await flowlets.flowletRecords(who, { pluginId, pageId: db, source: "tasks", binding: bound.tasks, op: "query", recordId, query: {}, ...more } as never)) as { records: { id: string }[] }).records.map((r) => r.id);
  const everyone = (await act({ action: "row.create", pageId: db, cells: { title: "Seen by all" } })) as { id: string };
  const hidden = (await act({ action: "row.create", pageId: db, cells: { title: "Only mine" } })) as { id: string };
  await act({ action: "row.access", pageId: db, rowId: hidden.id, access: "private", grants: [] });
  assert.deepEqual(await ask(owner, everyone.id), [everyone.id]);
  assert.deepEqual(await ask(viewer, everyone.id), [everyone.id]);
  assert.deepEqual(await ask(owner, hidden.id), [hidden.id]);
  assert.deepEqual(await ask(viewer, hidden.id), []);
  // Bound to the view: its search does not hide the record either.
  assert.deepEqual(await ask(owner, everyone.id, { view: { search: "nothing like it" } }), [everyone.id]);
  for (const created of [everyone, hidden]) await act({ action: "row.delete", pageId: db, rowId: created.id });
});

test("switched off: Flowlets cannot be saved, what is stored stays", async () => {
  await saveInstanceSettings({ modulesOff: ["marketplace"] });
  try {
    assert.equal(await status(() => act({ action: "database.flowlet", pageId: db, viewId: "flow", data: "5" })), 403);
    assert.notEqual(await status(() => query(owner)), 200);
    assert.equal(await infoOf(owner, db), undefined);
  } finally {
    await saveInstanceSettings({ modulesOff: [] });
  }
  assert.notEqual((await database(db)).views.find((v) => v.id === "flow")!.flowlet!.data, "5");
});

test("displays leave Flowlets out and show the rest", async () => {
  const ctx = { sharer: owner, workspaceId: wid, lang: "en", zone: "UTC", hour12: false, now: Date.parse("2026-12-22T12:00:00Z") } as Parameters<typeof renderContent>[2];
  const dash = await create("Screen", "dashboard");
  const tile = { id: "f", type: "flowlet", size: "medium", title: "Mine", ...placement() };
  await act({ action: "dashboard.save", pageId: dash, tiles: [tile] });
  assert.equal(await status(() => checkContent("dashboard", { pageId: dash }, ctx)), 409, "nothing a display could show");
  await act({ action: "dashboard.save", pageId: dash, tiles: [tile, { id: "t", type: "text", size: "medium", title: "Note", text: "Hello" }] });
  const shown = JSON.stringify(await renderContent("dashboard", { pageId: dash }, ctx));
  assert.match(shown, /Hello/);
  assert.ok(!shown.includes("Mine") && !shown.includes(pluginId), shown);
  // A tile of a Flowlet view has nothing to show either.
  await act({ action: "dashboard.save", pageId: dash, tiles: [{ id: "v", type: "view", size: "full", title: "", source: db, view: "flow" }, { id: "t", type: "text", size: "medium", title: "Note", text: "Hello" }] });
  assert.ok(!JSON.stringify(await renderContent("dashboard", { pageId: dash }, ctx)).includes("Cherry"));
  assert.notEqual(await status(() => checkContent("board", { pageId: db, viewId: "flow" }, ctx)), 200);
});

// ---- Whiteboards ----
const board = await create("Board", "whiteboard");
await whiteboardData(await pageRow(board));
const generation = async () => (await one<{ generation: string }>("SELECT generation FROM whiteboards WHERE page_id=?", board))!.generation;
async function edit(change: (items: Y.Map<Y.Map<unknown>>) => void, who = owner) {
  const data = await act({ action: "whiteboard.sync", pageId: board, generation: await generation() }, who);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.transact(() => change(doc.getMap<Y.Map<unknown>>("items")));
  await act({ action: "whiteboard.sync", pageId: board, generation: await generation(), update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") }, who);
}
const element = { type: "embed", x: 0, y: 0, w: 400, h: 300, z: 1, flowlet: { pluginId, blockType: "tasks", label: "Tasks <b>" }, flowletBindings: JSON.stringify({ tasks: binding() }), flowletData: '{"secret":"state"}' };
await edit((items) => items.set("fl", new Y.Map<unknown>(Object.entries(element))));

test("whiteboard: stored as an embed older clients keep; exports and displays show no frame", async () => {
  const [item] = await whiteboardSnapshotItems(await pageRow(board));
  assert.deepEqual(surfaces.boardFlowlet(item), element.flowlet);
  assert.equal(surfaces.boardFlowletData(item), element.flowletData);
  assert.equal(surfaces.boardFlowlet({ type: "embed", flowlet: { pluginId: "x", blockType: "tasks" } }), null);
  assert.equal(surfaces.boardFlowletData({ type: "embed", flowletData: "{broken" }), "null");
  const svg = (await whiteboardSvg([item], { page: () => null, record: () => null, image: () => null, label: (_de: string, en: string) => en } as never)) || "";
  assert.match(svg, /Tasks &lt;b&gt;/);
  assert.ok(!svg.includes("iframe") && !svg.includes("secret") && !svg.includes(pluginId));
  assert.equal(surfaces.isBoardFlowlet(item), true);
});

test("share links: guests see the name, never the state, the data sources or a frame, and add none", async () => {
  const { token } = await act({ action: "share.create", pageId: board, role: "editor", name: "Workshop" });
  const first = await canvas.syncSharedBoard(token, { pageId: board });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(first.state, "base64"));
  const items = doc.getMap<Y.Map<unknown>>("items");
  const shown = items.get("fl")!.toJSON();
  assert.deepEqual(shown.flowlet, { label: "Tasks <b>" });
  assert.ok(!JSON.stringify(shown).includes("secret") && !JSON.stringify(shown).includes(db));
  const before = Y.encodeStateVector(doc);
  doc.transact(() => {
    items.get("fl")!.set("flowlet", { pluginId: id(), blockType: "evil", label: "x" });
    items.get("fl")!.set("flowletData", '"guest"');
    items.get("fl")!.set("x", 50);
    items.set("own", new Y.Map<unknown>(Object.entries({ ...element, x: 500 })));
  });
  await canvas.syncSharedBoard(token, { pageId: board, generation: first.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  const stored = new Map((await whiteboardSnapshotItems(await pageRow(board))).map((i) => [i.id, i]));
  assert.deepEqual(stored.get("fl")!.flowlet, element.flowlet);
  assert.equal(stored.get("fl")!.flowletData, element.flowletData);
  assert.equal(stored.get("fl")!.x, 50, "moving it is fine");
  assert.equal(stored.get("own")?.flowlet, undefined, "a guest places no Flowlet");
});

// ---- Live messages ----
const client = (n: string) => n.repeat(24);
const say = (who: Identity, op: string, more: Record<string, unknown> = {}) => live.flowletLive(who, { op, pluginId, pageId: doc, block: "b1", client: client(who.name.slice(2, 3)), ...more }) as Promise<any>;
function listen(who: Identity) {
  const got: any[] = [];
  const stop = watchWorkspace(who, wid, (event) => {
    const message = JSON.parse(event.replace(/^data: /, ""));
    if (message.type === "flowlet") got.push(message);
  });
  return { got, stop };
}

test("live: only who has the same block open hears it, under an id that names nobody", async () => {
  live.resetFlowletLive();
  const a = listen(owner), b = listen(editor), c = listen(viewer);
  const joined = await say(owner, "join");
  await say(editor, "join");
  await say(owner, "send", { data: { x: 1 } });
  assert.equal(a.got.length, 0, "not the sender");
  assert.deepEqual(b.got, [{ type: "flowlet", room: `${pluginId}|${doc}|b1`, from: joined.id, data: { x: 1 } }]);
  assert.equal(c.got.length, 0, "has the page, not the block, open");
  assert.ok(!JSON.stringify(b.got).includes(owner.id) && !JSON.stringify(b.got).includes(owner.name));
  // Another block of the same page is another room; a viewer may send.
  await say(viewer, "join", { block: "b2" });
  await say(viewer, "send", { block: "b2", data: 1 });
  assert.equal(b.got.length, 1);
  await say(viewer, "send", { data: "hi" });
  assert.deepEqual([a.got.length, b.got.length], [1, 2]);
  await say(editor, "leave");
  await say(owner, "send", { data: 2 });
  assert.equal(b.got.length, 2, "left");
  // Nobody takes over somebody else's id.
  assert.notEqual(await status(() => say(editor, "join", { client: client("o") })), 200);
  assert.equal(live.liveMembers(pluginId, doc, "b1"), 2);
  assert.equal(wantedFor(b.got[0] as Parameters<typeof wantedFor>[0], doc), null, "and the tab fetches nothing");
  for (const l of [a, b, c]) l.stop();
});

test("live: refused without rights, grant, account or in the wrong shape", async () => {
  live.resetFlowletLive();
  assert.notEqual(await status(() => say(stranger, "join")), 200);
  assert.equal(await status(() => say({ ...editor, demo: true } as Identity, "join")), 403);
  for (const apiScope of ["read", "write"]) assert.equal(await status(() => say({ ...editor, apiScope } as Identity, "send", { data: 1 })), 403);
  assert.equal(await status(() => say(editor, "send", { data: "x".repeat(2100) })), 413);
  assert.equal(await status(() => say(editor, "join", { block: "a|b" })), 400);
  assert.equal(await status(() => say(editor, "join", { client: "short" })), 400);
  assert.equal(await status(() => say(editor, "delete")), 400);
  // A page of somebody's private space.
  const own = id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", own, wid, "Own", "🔒", "private", owner.id);
  const secret = await create("Privat", "document", { spaceId: own });
  assert.equal(await status(() => say(owner, "join", { pageId: secret })), 200);
  assert.notEqual(await status(() => say(editor, "join", { pageId: secret })), 200);
  // A Flowlet without the grant.
  const plain = ((await flowlets.uploadFlowlet(owner, { workspaceId: wid, zip: await flowletZip({ name: "No live" }) })) as { id: string }).id;
  assert.equal(await status(() => say(owner, "join", { pluginId: plain })), 403);
  // Blocked by the administrators, or an encrypted space.
  live.resetFlowletLive();
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", own);
  assert.notEqual(await status(() => say(owner, "join", { pageId: secret })), 200);
  await run("UPDATE plugins SET enabled=0 WHERE id=?", pluginId);
  assert.equal(await status(() => say(owner, "join")), 404);
  await run("UPDATE plugins SET enabled=1 WHERE id=?", pluginId);
});

test("live: a block in a private record is only for who may read the record", async () => {
  live.resetFlowletLive();
  const database = await create("Records", "database");
  const rowId = id();
  await command(owner, { action: "row.create", pageId: database, rowId, cells: { title: "Private" } });
  const at = { pageId: database, rowId };
  assert.equal(await status(() => say(editor, "join", at)), 200);
  const ear = listen(editor);
  await say(owner, "send", { ...at, data: 1 });
  assert.equal(ear.got.length, 1);
  await run("UPDATE rows SET access='private',created_by=? WHERE id=?", owner.id, rowId);
  live.resetFlowletLive();
  assert.equal(await status(() => say(editor, "join", at)), 404);
  // Leaving the record out leads to another room.
  assert.equal(await status(() => say(editor, "join", { pageId: database })), 200);
  await say(owner, "send", { ...at, data: 2 });
  assert.equal(ear.got.length, 1);
  assert.equal(await status(() => say(editor, "join", { ...at, pageId: doc })), 404);
  ear.stop();
});

test("live: who lost the page meanwhile hears nothing more", async () => {
  live.resetFlowletLive();
  const guest = await person("s-guest");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  const ear = listen(guest);
  await say(guest, "join");
  await say(owner, "send", { data: 1 });
  assert.equal(ear.got.length, 1);
  await run("DELETE FROM members WHERE user_id=?", guest.id);
  const realNow = Date.now;
  Date.now = () => realNow() + 4_000;
  try {
    await say(owner, "send", { data: 2 });
  } finally {
    Date.now = realNow;
  }
  assert.equal(ear.got.length, 1);
  ear.stop();
});

test("live: at most ten messages a second, and nothing is stored", async () => {
  live.resetFlowletLive();
  const marker = `live-${id()}`;
  const results: number[] = [];
  for (let i = 0; i < 14; i++) results.push(await status(() => say(editor, "send", { block: "rate", data: marker })));
  assert.ok(results.filter((s) => s === 200).length <= 10 && results.includes(429), results.join(" "));
  const tables = /^postgres/.test(process.env.DATABASE_URL || "")
    ? await all<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()")
    : await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  for (const { name } of tables) {
    const rows = await all<Record<string, unknown>>(`SELECT * FROM "${name}"`).catch(() => []);
    assert.ok(!JSON.stringify(rows).includes(marker), name);
  }
});

test("copies: bindings of tiles, views and board elements follow databases copied along, others are cleared", async () => {
  const bindings = JSON.stringify({ tasks: binding() });
  assert.equal(surfaces.movedBindings(bindings, new Map()), "");
  assert.equal(surfaces.movedViews([{ flowlet: placement({ bindings }) }], new Map([[db, doc]]))[0].flowlet!.bindings, JSON.stringify({ tasks: { ...binding(), database: doc } }));
  const { writeWhiteboard } = await import("../lib/whiteboard");
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Copy", kind: "whiteboard" })).id as string;
  const from = new Y.Doc();
  from.getMap("items").set("f", new Y.Map<unknown>(Object.entries({ type: "embed", x: 0, y: 0, w: 300, h: 200, z: 1, flowlet: { pluginId, blockType: "tasks", label: "Task list" }, flowletBindings: bindings, flowletData: '{"n":1}' })));
  const read = async () => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", page))!.state);
    return (copy.getMap("items").get("f") as Y.Map<unknown>).toJSON();
  };
  await writeWhiteboard(page, Y.encodeStateAsUpdate(from), new Map([[db, doc]]));
  assert.equal((await read()).flowletBindings, JSON.stringify({ tasks: { ...binding(), database: doc } }));
  assert.equal((await read()).flowletData, '{"n":1}');
  await writeWhiteboard(page, Y.encodeStateAsUpdate(from));
  assert.equal((await read()).flowletBindings, "");
});

test("published databases: a Flowlet view is no layout for visitors", async () => {
  const { publicLayout } = await import("../components/public-views");
  const { database } = await import("../lib/api");
  const d = await database(db);
  const flow = d.views.find((v: { type: string }) => v.type === "flowlet")!;
  assert.equal(publicLayout(flow, d.fields), false);
  const page = readFileSync("components/public-page.tsx", "utf8");
  assert.match(page, /type: "table", flowlet: undefined/, "shown as a plain table without its bindings and state");
});
