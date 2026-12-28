import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, View } from "../modules/shared/types";
import type { TileLook } from "../modules/document-model/tile-look";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-dashboard-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { rollJournal } = await import("../modules/journal/journal");
const { tilesSchema, parseTiles, MAX_TILES } = await import("../modules/document-model/dashboard-schema");
const { compactLook, tileColor } = await import("../modules/document-model/tile-look");
const { dashboardData } = await import("../modules/home/dashboard");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { copyDashboard, dashboardSummary, dashboardTiles } = await import("../modules/document-model/dashboard-tiles");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { currentStreak } = await import("../modules/journal/ui/journal-view");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer"),
  stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Dashboards"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(body: Input, who = owner) => await command(who, body);
const readDashboard = async (user: Identity, pageId: string) => {
  const result = await pageData(user, pageId);
  assert.ok(result.dashboard);
  return result.dashboard;
};
// The links of a dashboard whose first tile is a list of them.
const linksOf = async (pageId: string) => {
  const [tile] = await dashboardTiles(pageId);
  assert.equal(tile.type, "links");
  return tile.type === "links" ? tile.links : [];
};
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

const tickets = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tickets" })).id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "hours", name: "Hours", type: "number" },
];
const views: View[] = [
  { id: "all", name: "All", type: "table", filters: [], sorts: [] },
  { id: "open", name: "Open", type: "table", filters: [{ field: "status", op: "eq", value: "Open" }], sorts: [] },
];
await act({ action: "database.update", pageId: tickets, version: (await database(tickets)).version, fields, views });
for (const [title, status, hours] of [
  ["A", "Open", 2],
  ["B", "Open", 6],
  ["C", "Done", 10],
] as const)
  await act({ action: "row.create", pageId: tickets, cells: { title, status, hours } });

// A database in the owner's private space: nobody else may read it.
const privateSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
const secret = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: privateSpace, kind: "database", title: "Geheime Gehälter" })).id;

const dashboard = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Übersicht" })).id;

test("tiles are validated: known types, defaults, unique ids, a maximum", () => {
  const [tile] = tilesSchema.parse([{ id: "a", type: "number", source: tickets }]);
  assert.deepEqual(tile, { id: "a", type: "number", size: "medium", title: "", source: tickets, view: "", aggregate: "count", field: "", target: null });
  assert.throws(() => tilesSchema.parse([{ id: "a", type: "iframe" }]));
  assert.throws(() => tilesSchema.parse([{ id: "a", type: "text", size: "huge" }]));
  assert.throws(() => tilesSchema.parse([{ id: "a", type: "number", source: "not-a-uuid" }]));
  assert.throws(() => tilesSchema.parse([{ id: "a", type: "tasks" }, { id: "a", type: "text" }]), /doppelt/);
  assert.throws(() => tilesSchema.parse(Array.from({ length: MAX_TILES + 1 }, (_, i) => ({ id: `t${i}`, type: "tasks" }))));
  // Stored JSON that no longer validates loses only the broken tiles.
  assert.deepEqual(
    parseTiles(JSON.stringify([{ id: "x", type: "gone" }, { id: "y", type: "tasks" }, { id: "y", type: "text" }])).map((t) => t.id),
    ["y"],
  );
  assert.deepEqual(parseTiles("{broken"), []);
});

test("a metric's look (#1809): checked, optional, the first rule that applies sets the colour", () => {
  const tile = { id: "a", type: "number", source: tickets };
  const look = { icon: "icon:Star", color: "green", hideSource: true, rules: [{ op: "below", value: 0, color: "red" }, { op: "from", value: 100, color: "teal" }] } satisfies TileLook;
  assert.deepEqual(z.object({ look: z.unknown() }).parse(tilesSchema.parse([{ ...tile, look }])[0]).look, look);
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { color: "#ff0000" } }]));
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { icon: "<b>" } }]));
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { rules: Array(4).fill(look.rules[0]) } }]));
  const color = (value: number | null) => tileColor(look, value);
  assert.deepEqual([-0.01, 0, 99.9, 100, null].map(color), ["red", "green", "green", "teal", "green"]);
  assert.equal(tileColor(undefined, 5), undefined);
  // Nothing chosen: the tile is stored without a look.
  assert.equal(compactLook({ icon: "", hideSource: false, rules: [] }), undefined);
  assert.deepEqual(compactLook({ icon: "🎯", hideSource: false }), { icon: "🎯" });
});

test("a chart tile with several series (#1812): further values or a property, hidden and donut ones left out", async () => {
  const base = { type: "chart", source: tickets, xField: "status", aggregate: "count" };
  const measures = [{ field: "hours", aggregate: "sum" }, { field: "gone", aggregate: "max" }];
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [
    { ...base, id: "m", kind: "line", measures },
    { ...base, id: "s", kind: "bar", xField: "title", seriesField: "status", seriesMode: "stacked" },
    { ...base, id: "same", kind: "bar", seriesField: "status" },
    { ...base, id: "d", kind: "donut", measures },
  ] });
  const { data } = await dashboardData(viewer, await page(dashboard), "viewer");
  const drawn = z.object({ view: z.custom<View>((v) => z.object({ chart: z.object({}) }).safeParse(v).success) });
  const chart = (tile: string) => drawn.parse(data[tile]).view.chart!;
  assert.deepEqual([chart("m").measures, chart("m").showLegend], [[measures[0]], true]);
  assert.deepEqual([chart("s").seriesField, chart("s").seriesMode, chart("s").showLegend], ["status", "stacked", true]);
  assert.deepEqual([chart("same").seriesField, chart("same").showLegend], [undefined, false]);
  assert.equal(chart("d").measures, undefined);
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("page links (#1810): titles of readable pages only, renamed pages stay linked, copies point to copies", async () => {
  const hub = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Start" })).id;
  const doc = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "document", title: "Handbuch" })).id;
  await act({ action: "dashboard.save", pageId: hub, tiles: [{ id: "l", type: "links", title: "Los", links: [{ page: doc }, { page: tickets, label: "Support" }, { page: secret }] }] });
  await act({ action: "page.update", pageId: doc, patch: { title: "Handbuch 2" } });
  const seen = async (who: Identity) => z.object({ pages: z.array(z.object({ title: z.string() })) }).parse((await dashboardData(who, await page(hub), "viewer")).data.l).pages.map((p) => p.title);
  assert.deepEqual(await seen(owner), ["Handbuch 2", "Tickets", "Geheime Gehälter"]);
  assert.deepEqual(await seen(viewer), ["Handbuch 2", "Tickets"]);
  assert.equal((await dashboardSummary(viewer, await page(hub)))[0].text, "- Handbuch 2\n- Support");
  await copyDashboard(await dashboardTiles(hub), dashboard, new Map([[doc, tickets]]));
  assert.equal((await linksOf(dashboard))[0].page, tickets);
  await copyDashboard([], dashboard, new Map());
  assert.throws(() => tilesSchema.parse([{ id: "l", type: "links", links: Array(13).fill({ page: doc }) }]));
});

test("page links (#1810): names and ids of unreadable pages never leave the server, saving keeps them in place", async () => {
  const hub = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Links" })).id;
  const make = async (title: string, where = space) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: where, kind: "document", title })).id;
  const [a, b, c] = [await make("A"), await make("B"), await make("C")], hidden = await make("Kündigungen", privateSpace);
  const secretLink = { page: hidden, label: "Streng geheim" }, link = (page: string) => ({ page, label: "" });
  const number = { id: "n", type: "number", size: "small", title: "Ziel", source: secret, view: "", aggregate: "sum", field: "gehalt", target: 98765, look: { rules: [{ op: "below", value: 43210, color: "red" }] } };
  const save = async (links: unknown[], who: Identity, rest: unknown[] = []) => await act({ action: "dashboard.save", pageId: hub, tiles: [{ id: "l", type: "links", links }, ...rest] }, who);
  await save([link(a), secretLink, link(b), link(c)], owner, [number]);
  const leaks = <T>(value: T) => [hidden, "Streng geheim", "Kündigungen", "98765", "43210", "gehalt"].filter((x) => JSON.stringify(value).includes(x));
  const shown = z.object({ tiles: z.array(z.looseObject({ links: z.array(z.object({ page: z.string() })).optional() })), data: z.object({ l: z.object({ hidden: z.number().optional() }) }) });
  for (const who of [viewer, editor]) {
    const sent = await pageData(who, hub);
    assert.deepEqual(leaks(sent), []);
    const seen = shown.parse(sent.dashboard);
    assert.deepEqual(seen.tiles[0].links?.map((l) => l.page), [a, b, c]);
    // Editors learn that one is there, readers nothing.
    assert.equal(seen.data.l.hidden, who === editor ? 1 : undefined);
  }
  assert.deepEqual(leaks((await pageData(owner, hub)).dashboard), [hidden, "Streng geheim", "Kündigungen", "98765", "43210", "gehalt"]);
  const stored = async () => (await linksOf(hub)).map((l) => l.page);
  // An editor turns the order round and adds nothing: behind A, where it was.
  const { tiles } = await readDashboard(editor, hub);
  const answer = await save([link(c), link(b), link(a)], editor, [{ ...tiles[1], title: "Neu" }]);
  assert.deepEqual(leaks(answer), []);
  assert.deepEqual(await stored(), [c, b, a, hidden]);
  assert.deepEqual((await dashboardTiles(hub))[1], { ...number, title: "Neu" });
  // Its neighbour removed: behind the one before. Named by an older copy: not twice.
  await save([link(b), { page: hidden, label: "x" }], editor);
  assert.deepEqual(await linksOf(hub), [link(b), secretLink]);
  await save([], editor);
  assert.deepEqual(await stored(), [hidden]);
  // With the hidden one no more than twelve.
  await assert.rejects(save(Array(12).fill(link(a)), editor));
  // Who may read it removes it; one of a page that is gone goes by itself.
  await save([link(a)], owner);
  assert.deepEqual(await stored(), [a]);
  await save([link(a), secretLink], owner);
  await run("DELETE FROM pages WHERE id=?", hidden);
  await save([link(a)], editor);
  assert.deepEqual(await stored(), [a]);
});

test("a metric's target is written as its value is", async () => {
  const money = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Geld" })).id;
  await act({ action: "database.update", pageId: money, version: (await database(money)).version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "sum", name: "Summe", type: "number", format: "eur" }], views });
  await act({ action: "row.create", pageId: money, cells: { title: "A", sum: 1000 } });
  const tile = { type: "number", source: money, target: 4000 };
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ ...tile, id: "s", aggregate: "sum", field: "sum" }, { ...tile, id: "c" }] });
  // The fork's default language is Japanese; the reader here is German.
  const target = z.object({ targetText: z.string() });
  const { data } = z.object({ data: z.object({ s: target, c: target }) }).parse(await withContentLocale("de", async () => dashboardData(viewer, await page(dashboard), "viewer")));
  assert.match(data.s.targetText, /^4\.000,00\s€$/);
  assert.equal(data.c.targetText, "4.000");
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("a new dashboard page starts empty with the gauge icon", async () => {
  assert.equal((await page(dashboard)).kind, "dashboard");
  assert.equal((await page(dashboard)).icon, "dashboard");
  const data = await readDashboard(owner, dashboard);
  assert.deepEqual(data.tiles, []);
  assert.ok(data.sources?.databases.some((d: { id: string }) => d.id === tickets));
  // Viewers get no list of sources.
  assert.equal((await readDashboard(viewer, dashboard)).sources, undefined);
});

test("editors save tiles, viewers and strangers cannot", async () => {
  const tiles = [{ id: "t1", type: "text", size: "full", text: "**Hallo** <script>x()</script>" }];
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, viewer), { status: 403 });
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, stranger));
  const saved = z.object({ tiles: z.array(z.object({ size: z.string() })) }).parse(await act({ action: "dashboard.save", pageId: dashboard, tiles }, editor));
  assert.equal(saved.tiles[0].size, "full");
  const data = await readDashboard(viewer, dashboard);
  assert.equal(data.tiles.length, 1);
  const { html } = z.object({ html: z.string() }).parse(data.data.t1);
  assert.match(html, /<strong>Hallo<\/strong>/);
  assert.doesNotMatch(html, /<script/);
  // Invalid tiles change nothing.
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "t1", type: "bogus" }] }, editor));
  assert.equal((await pageData(owner, dashboard)).dashboard!.tiles.length, 1);
  // Only dashboards take tiles; locked pages none.
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: tickets, tiles }), /Kein Dashboard/);
  await act({ action: "page.update", pageId: dashboard, patch: { locked: true } });
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, editor), { status: 409 });
  await act({ action: "page.update", pageId: dashboard, patch: { locked: false } });
});

test("number tiles count records of a view and roll up numbers towards a target", async () => {
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [
      { id: "count", type: "number", source: tickets, view: "open" },
      { id: "sum", type: "number", source: tickets, aggregate: "sum", field: "hours", target: 36 },
      { id: "max", type: "number", source: tickets, aggregate: "max", field: "hours", view: "open" },
    ],
  });
  const data = z.object({ count: z.object({ value: z.number(), view: z.string() }), sum: z.object({ value: z.number(), progress: z.number() }), max: z.object({ value: z.number() }) }).parse((await readDashboard(viewer, dashboard)).data);
  assert.equal(data.count.value, 2);
  assert.equal(data.count.view, "Open");
  assert.equal(data.sum.value, 18);
  assert.equal(data.sum.progress, 0.5);
  assert.equal(data.max.value, 6);
});

test("chart tiles carry the filtered records and a chart view", async () => {
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [{ id: "chart", type: "chart", source: tickets, view: "open", kind: "donut", xField: "status", aggregate: "sum", yField: "hours" }],
  });
  const chart = z.object({ rows: z.array(z.json()), view: z.object({ type: z.string(), chart: z.object({ kind: z.string(), yField: z.string() }) }) }).parse((await readDashboard(owner, dashboard)).data.chart);
  assert.equal(chart.rows.length, 2);
  assert.equal(chart.view.type, "chart");
  assert.equal(chart.view.chart.kind, "donut");
  assert.equal(chart.view.chart.yField, "hours");
});

test("journal tiles give the streak and today's entry; locked journals stay closed", async () => {
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "journal", title: "Tagebuch" })).id;
  for (const [day, text] of [
    ["2026-10-18", "Erster Tag"],
    ["2026-10-19", "Zweiter Tag"],
    ["2026-10-20", ""],
    ["2026-10-21", "Heute geschrieben"],
  ]) {
    const { dayId } = await rollJournal(owner, await page(journal), day, day);
    const html = text ? `<p>${text}</p>` : "";
    await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, dayId);
  }
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "j", type: "journal", source: journal }] });
  const tile = z.object({ journalId: z.string(), days: z.array(z.object({ written: z.boolean(), date: z.string(), excerpt: z.string().optional() })) }).parse((await readDashboard(owner, dashboard)).data.j);
  assert.equal(tile.journalId, journal);
  const written = new Set<string>(tile.days.filter((d) => d.written).map((d) => d.date));
  assert.deepEqual([...written].sort(), ["2026-10-18", "2026-10-19", "2026-10-21"]);
  assert.equal(currentStreak(written, "2026-10-21"), 1);
  assert.equal(currentStreak(written, "2026-10-19"), 2);
  assert.equal(tile.days.find((d) => d.date === "2026-10-21")?.excerpt, "Heute geschrieben");
  // Behind a PIN the editor has not entered: nothing about the journal.
  await act({ action: "journal.lock", pageId: journal, pin: "123456" });
  const locked = (await readDashboard(editor, dashboard)).data.j;
  assert.deepEqual(locked, { available: false });
});

test("a tile over a database the viewer cannot read yields no data and no hint", async () => {
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [
      { id: "n", type: "number", source: secret, title: "" },
      { id: "c", type: "chart", source: secret },
      { id: "v", type: "view", source: secret },
      { id: "gone", type: "number", source: id() },
      { id: "ok", type: "number", source: tickets },
    ],
  });
  const viewerData = await readDashboard(viewer, dashboard);
  for (const key of ["n", "c", "v", "gone"]) assert.deepEqual(viewerData.data[key], { available: false });
  assert.equal(z.object({ value: z.number() }).parse(viewerData.data.ok).value, 3);
  assert.doesNotMatch(JSON.stringify(viewerData), /Geheime Gehälter/);
  // The owner reads the same tiles.
  const ownerData = z.object({ n: z.object({ value: z.number() }), v: z.object({ title: z.string() }) }).parse((await readDashboard(owner, dashboard)).data);
  assert.equal(ownerData.n.value, 0);
  assert.equal(ownerData.v.title, "Geheime Gehälter");
  assert.equal(z.object({ available: z.boolean() }).parse((await dashboardData(owner, await page(dashboard), "owner")).data.v).available, true);
  // Exports name the source only for people who can read it.
  assert.ok((await dashboardSummary(owner, await page(dashboard))).some((t) => t.source === "Geheime Gehälter"));
  assert.ok(!(await dashboardSummary(viewer, await page(dashboard))).some((t) => t.source === "Geheime Gehälter"));
});

test("tasks and recent pages tiles, duplication, export and trash", async () => {
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [
      { id: "tasks", type: "tasks", size: "small" },
      { id: "recent", type: "recent", limit: 3 },
      { id: "text", type: "text", title: "Notiz", text: "Ein *Text*" },
      { id: "local", type: "number", source: tickets },
    ],
  });
  const data = z.object({ tasks: z.object({ tasks: z.array(z.json()) }), recent: z.object({ pages: z.array(z.object({ id: z.string() })), unread: z.number() }) }).parse((await readDashboard(owner, dashboard)).data);
  assert.ok(Array.isArray(data.tasks.tasks));
  assert.equal(data.recent.pages.length, 3);
  assert.ok(!data.recent.pages.some((p: { id: string }) => p.id === dashboard));
  assert.equal(Number.isFinite(data.recent.unread), true);
  // A copy keeps the tiles (and copies of copied sources).
  const copy = createdResult(await act({ action: "page.duplicate", pageId: dashboard })).id;
  assert.equal((await page(copy)).kind, "dashboard");
  assert.deepEqual((await readDashboard(owner, copy)).tiles.map((t: { id: string }) => t.id), ["tasks", "recent", "text", "local"]);
  // Markdown export: a text summary.
  const { markdownExportSchema } = await import("../modules/api/openapi");
  const options = markdownExportSchema.parse({ pageId: dashboard, format: "markdown" });
  const exported = await exportMarkdown(owner, options);
  const text = Buffer.from(exported.bytes).toString("utf8");
  assert.match(text, /## Notiz\n\nEin \*Text\*/);
  assert.match(text, /Tickets/);
  // Trash and restore keep the tiles.
  await act({ action: "page.delete", pageId: copy });
  await act({ action: "page.restore", pageId: copy });
  assert.equal((await readDashboard(owner, copy)).tiles.length, 4);
});
