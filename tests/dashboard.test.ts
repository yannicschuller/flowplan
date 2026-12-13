import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-dashboard-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { rollJournal } = await import("../modules/journal/journal");
const { tilesSchema, parseTiles, MAX_TILES } = await import("../modules/shared/dashboard-schema");
const { dashboardData } = await import("../modules/home/dashboard");
const { dashboardSummary } = await import("../modules/document-model/dashboard-tiles");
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
