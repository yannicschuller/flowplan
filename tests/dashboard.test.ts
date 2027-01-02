import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, View, Row } from "../lib/types";
import type { TileLook } from "../lib/tile-look";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-dashboard-"));
const { id, run, one } = await import("../lib/db");
const { command, database, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { htmlState } = await import("../lib/document-server");
const { rollJournal } = await import("../lib/journal");
const { tilesSchema, parseTiles, MAX_TILES } = await import("../lib/dashboard-schema");
const { compactLook, tileColor } = await import("../lib/tile-look");
const { copyDashboard, dashboardData, dashboardSummary, dashboardTiles } = await import("../lib/dashboard");
const { exportMarkdown } = await import("../lib/markdown-export");
const { currentStreak } = await import("../components/journal-view");
const { chartPoints, chartSeries } = await import("../lib/database-chart");
const { recordTitleText } = await import("../lib/record-title-text");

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
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

const tickets = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tickets" })).id as string;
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
const privateSpace = (await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id as string;
const secret = (await act({ action: "page.create", workspaceId: wid, spaceId: privateSpace, kind: "database", title: "Geheime Gehälter" })).id as string;

const dashboard = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Übersicht" })).id as string;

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
  const look = { icon: "icon:Star", color: "green", hideSource: true, rules: [{ op: "below", value: 0, color: "red" }, { op: "from", value: 100, color: "teal" }] };
  assert.deepEqual((tilesSchema.parse([{ ...tile, look }])[0] as { look?: unknown }).look, look);
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { color: "#ff0000" } }]));
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { icon: "<b>" } }]));
  assert.throws(() => tilesSchema.parse([{ ...tile, look: { rules: Array(4).fill(look.rules[0]) } }]));
  const color = (value: number | null) => tileColor(look as TileLook, value);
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
  const chart = (tile: string) => (data[tile] as { view: View }).view.chart!;
  assert.deepEqual([chart("m").measures, chart("m").showLegend], [[measures[0]], true]);
  assert.deepEqual([chart("s").seriesField, chart("s").seriesMode, chart("s").showLegend], ["status", "stacked", true]);
  assert.deepEqual([chart("same").seriesField, chart("same").showLegend], [undefined, false]);
  assert.equal(chart("d").measures, undefined);
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("a chart over a database with a calculated title: its records are named, without the values the name is made of", async () => {
  const orders = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Orders" })).id as string;
  const calculated: Field[] = [
    { id: "title", name: "Name", type: "formula", formula: 'concat({number}, " ", {customer})' },
    { id: "number", name: "Number", type: "number" },
    { id: "customer", name: "Customer", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open"] },
  ];
  await act({ action: "database.update", pageId: orders, version: (await database(orders)).version, fields: calculated, views: [views[0]] });
  await act({ action: "row.create", pageId: orders, cells: { number: 7, customer: "Ada", status: "Open" } });
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "c", type: "chart", source: orders, kind: "bar", xField: "status", aggregate: "count" }] });
  const { c } = (await dashboardData(viewer, await page(dashboard), "viewer")).data as Record<string, { rows: Row[]; fields: Field[] }>;
  assert.equal(Object.hasOwn(c.rows[0].cells, "customer"), false);
  assert.equal(recordTitleText(c.rows[0], c.fields, { members: [], t: (de) => de, calculated: true }), "7 Ada");
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("page links (#1810): titles of readable pages only, renamed pages stay linked, copies point to copies", async () => {
  const hub = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Start" })).id as string;
  const doc = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "document", title: "Handbuch" })).id as string;
  await act({ action: "dashboard.save", pageId: hub, tiles: [{ id: "l", type: "links", title: "Los", links: [{ page: doc }, { page: tickets, label: "Support" }, { page: secret }] }] });
  await act({ action: "page.update", pageId: doc, patch: { title: "Handbuch 2" } });
  const seen = async (who: Identity) => ((await dashboardData(who, await page(hub), "viewer")).data.l as { pages: { id: string; title: string }[] }).pages.map((p) => p.title);
  assert.deepEqual(await seen(owner), ["Handbuch 2", "Tickets", "Geheime Gehälter"]);
  assert.deepEqual(await seen(viewer), ["Handbuch 2", "Tickets"]);
  assert.equal((await dashboardSummary(viewer, await page(hub)))[0].text, "- Handbuch 2\n- Support");
  await copyDashboard(await dashboardTiles(hub), dashboard, new Map([[doc, tickets]]));
  assert.equal((await dashboardTiles(dashboard) as { links?: { page: string }[] }[])[0].links![0].page, tickets);
  await copyDashboard([], dashboard, new Map());
  assert.throws(() => tilesSchema.parse([{ id: "l", type: "links", links: Array(13).fill({ page: doc }) }]));
});

test("page links (#1810): names and ids of unreadable pages never leave the server, saving keeps them in place", async () => {
  const hub = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Links" })).id as string;
  const make = async (title: string, where = space) => (await act({ action: "page.create", workspaceId: wid, spaceId: where, kind: "document", title })).id as string;
  const [a, b, c] = [await make("A"), await make("B"), await make("C")], hidden = await make("Kündigungen", privateSpace);
  const secretLink = { page: hidden, label: "Streng geheim" }, link = (page: string) => ({ page, label: "" });
  // 14 digits: a shorter number also turns up in a time of day (ms since 1970
  // has 13) or in an id, and the test then takes that for the secret (#1249).
  const number = { id: "n", type: "number", size: "small", title: "Ziel", source: secret, view: "", aggregate: "sum", field: "gehalt", target: 98765432101234, look: { rules: [{ op: "below", value: 43210987654321, color: "red" }] } };
  const save = async (links: unknown[], who: Identity, rest: unknown[] = []) => await act({ action: "dashboard.save", pageId: hub, tiles: [{ id: "l", type: "links", links }, ...rest] }, who);
  await save([link(a), secretLink, link(b), link(c)], owner, [number]);
  const leaks = (value: unknown) => [hidden, "Streng geheim", "Kündigungen", "98765432101234", "43210987654321", "gehalt"].filter((x) => JSON.stringify(value).includes(x));
  type Links = { tiles: { links: { page: string }[] }[]; data: Record<string, { hidden?: number }> };
  for (const who of [viewer, editor]) {
    const sent = (await pageData(who, hub)) as unknown as { dashboard: Links };
    assert.deepEqual(leaks(sent), []);
    assert.deepEqual(sent.dashboard.tiles[0].links.map((l) => l.page), [a, b, c]);
    // Editors learn that one is there, readers nothing.
    assert.equal(sent.dashboard.data.l.hidden, who === editor ? 1 : undefined);
  }
  assert.deepEqual(leaks((await pageData(owner, hub) as any).dashboard), [hidden, "Streng geheim", "Kündigungen", "98765432101234", "43210987654321", "gehalt"]);
  const stored = async () => ((await dashboardTiles(hub))[0] as unknown as { links: { page: string }[] }).links.map((l) => l.page);
  // An editor turns the order round and adds nothing: behind A, where it was.
  const tiles = ((await pageData(editor, hub)) as any).dashboard.tiles;
  const answer = await save([link(c), link(b), link(a)], editor, [{ ...tiles[1], title: "Neu" }]);
  assert.deepEqual(leaks(answer), []);
  assert.deepEqual(await stored(), [c, b, a, hidden]);
  assert.deepEqual((await dashboardTiles(hub))[1], { ...number, title: "Neu" });
  // Its neighbour removed: behind the one before. Named by an older copy: not twice.
  await save([link(b), { page: hidden, label: "x" }], editor);
  assert.deepEqual((await dashboardTiles(hub) as any)[0].links, [link(b), secretLink]);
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
  const money = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Geld" })).id as string;
  await act({ action: "database.update", pageId: money, version: (await database(money)).version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "sum", name: "Summe", type: "number", format: "eur" }], views });
  await act({ action: "row.create", pageId: money, cells: { title: "A", sum: 1000 } });
  const tile = { type: "number", source: money, target: 4000 };
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ ...tile, id: "s", aggregate: "sum", field: "sum" }, { ...tile, id: "c" }] });
  const { data } = await dashboardData(viewer, await page(dashboard), "viewer") as { data: Record<string, { targetText: string }> };
  assert.match(data.s.targetText, /^4\.000,00\s€$/);
  assert.equal(data.c.targetText, "4.000");
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("a new dashboard page starts empty with the gauge icon", async () => {
  assert.equal((await page(dashboard)).kind, "dashboard");
  assert.equal((await page(dashboard)).icon, "dashboard");
  const data = (await pageData(owner, dashboard)) as any;
  assert.deepEqual(data.dashboard.tiles, []);
  assert.ok(data.dashboard.sources.databases.some((d: { id: string }) => d.id === tickets));
  // Viewers get no list of sources.
  assert.equal(((await pageData(viewer, dashboard)) as any).dashboard.sources, undefined);
});

test("editors save tiles, viewers and strangers cannot", async () => {
  const tiles = [{ id: "t1", type: "text", size: "full", text: "**Hallo** <script>x()</script>" }];
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, viewer), (e: any) => e.status === 403);
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, stranger));
  const saved = await act({ action: "dashboard.save", pageId: dashboard, tiles }, editor);
  assert.equal(saved.tiles[0].size, "full");
  const data = (await pageData(viewer, dashboard)) as any;
  assert.equal(data.dashboard.tiles.length, 1);
  assert.match(data.dashboard.data.t1.html, /<strong>Hallo<\/strong>/);
  assert.doesNotMatch(data.dashboard.data.t1.html, /<script/);
  // Invalid tiles change nothing.
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "t1", type: "bogus" }] }, editor));
  assert.equal((await pageData(owner, dashboard)).dashboard!.tiles.length, 1);
  // Only dashboards take tiles; locked pages none.
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: tickets, tiles }), /Kein Dashboard/);
  await act({ action: "page.update", pageId: dashboard, patch: { locked: true } });
  await assert.rejects(async () => await act({ action: "dashboard.save", pageId: dashboard, tiles }, editor), (e: any) => e.status === 409);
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
  const data = ((await pageData(viewer, dashboard)) as any).dashboard.data;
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
  const chart = ((await pageData(owner, dashboard)) as any).dashboard.data.chart;
  assert.equal(chart.rows.length, 2);
  assert.equal(chart.view.type, "chart");
  assert.equal(chart.view.chart.kind, "donut");
  assert.equal(chart.view.chart.yField, "hours");
});

test("a chart tile carries only what the chart draws, with the names of its groups", async () => {
  const create = async (title: string, own: Field[], views = [{ id: "all", name: "All", type: "table", filters: [], sorts: [] }] as View[]) => {
    const pid = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title })).id as string;
    await act({ action: "database.update", pageId: pid, version: (await database(pid)).version, fields: own, views });
    return pid;
  };
  const row = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id as string;
  const countries = await create("Countries", [{ id: "title", name: "Name", type: "text" }]);
  const [at, de] = [await row(countries, { title: "Austria" }), await row(countries, { title: "Germany" })];
  const customers = await create("Customers", [
    { id: "title", name: "Name", type: "text" },
    { id: "country", name: "Country", type: "relation", relationPage: countries },
    { id: "note", name: "Note", type: "text" },
    { id: "fee", name: "Fee", type: "number", format: "euro" },
  ]);
  const [acme, zeta, unused] = [
    await row(customers, { title: "Acme", country: [de], note: "customer note", fee: 5 }),
    await row(customers, { title: "Zeta", country: [at], note: "customer note", fee: 7 }),
    await row(customers, { title: "Unused", note: "customer note" }),
  ];
  const orders = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Orders" })).id as string;
  await act({
    action: "database.update",
    pageId: orders,
    version: (await database(orders)).version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "customer", name: "Customer", type: "relation", relationPage: customers },
      { id: "after", name: "After", type: "relation", relationPage: orders },
      { id: "amount", name: "Amount", type: "number" },
      { id: "twice", name: "Twice", type: "formula", formula: 'prop("Amount") * 2' },
      { id: "land", name: "Land", type: "rollup", relationField: "customer", rollupField: "country", aggregate: "show_unique" },
      { id: "fees", name: "Fees", type: "rollup", relationField: "customer", rollupField: "fee", aggregate: "sum" },
      { id: "open", name: "Open", type: "checkbox" },
      { id: "memo", name: "Memo", type: "text" },
    ] as Field[],
    views: [{ id: "open", name: "Open", type: "table", filters: [{ field: "open", op: "eq", value: "true" }], sorts: [] }] as View[],
  });
  const first = await row(orders, { title: "Closed", customer: [unused], amount: 1, open: false, memo: "order memo" });
  for (const [title, customer, amount] of [["One", [acme], 10], ["Two", [zeta], 20], ["Three", [acme, zeta], 30]] as const)
    await row(orders, { title, customer, after: [first], amount, open: true, memo: "order memo" });
  const tile = (pid: string, more: Record<string, unknown>) => ({ id: pid, type: "chart", source: orders, view: "open", aggregate: "sum", yField: "twice", ...more });
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [tile("names", { xField: "customer" }), tile("lists", { xField: "land", yField: "fees" }), tile("series", { xField: "title", aggregate: "count", seriesField: "customer" }), tile("self", { xField: "after", aggregate: "count" }), tile("money", { xField: "title", yField: "fees" })],
  });
  const answer = ((await pageData(owner, dashboard)) as any).dashboard.data;
  const points = (t: any) => chartPoints(t.rows, t.fields, t.view.chart, t.related, [], undefined, { schemas: t.schemas }).map((p) => [p.label, p.value]);
  assert.deepEqual(points(answer.names), [["Acme", 80], ["Zeta", 100]]);
  assert.deepEqual(points(answer.lists), [["Austria", 19], ["Germany", 17]]);
  assert.deepEqual(points(answer.self), [["Closed", 3]], "a record the view leaves out is named as well");
  const { series: names } = chartSeries(chartPoints(answer.series.rows, answer.series.fields, answer.series.view.chart, answer.series.related), answer.series.fields, answer.series.view.chart, answer.series.related);
  assert.deepEqual(names.map((x) => x.label), ["Acme", "Zeta"]);
  // The values it draws and the titles, nothing else of any record.
  for (const [key, ids] of [["names", ["customer", "title", "twice"]], ["lists", ["fees", "land", "title"]], ["series", ["customer", "title"]], ["self", ["after", "title"]]] as const)
    for (const r of answer[key].rows) assert.deepEqual([Object.keys(r).sort(), Object.keys(r.cells).sort()], [["cells", "id"], [...ids]], key);
  assert.deepEqual(answer.names.related, { [customers]: [{ id: acme, cells: { title: "Acme" } }, { id: zeta, cells: { title: "Zeta" } }] });
  assert.doesNotMatch(JSON.stringify(answer), /order memo|customer note|Unused/);
  // The rollup's numbers are written in the currency of what it sums up.
  for (const key of ["lists", "money"]) assert.equal(answer[key].schemas[customers].find((f: Field) => f.id === "fee").format, "euro", key);
  assert.deepEqual(answer.money.related, {}, "no record of the customers for a sum");
  // Groups by records named after a person read that person's name.
  const staff = await create("Staff", [{ id: "title", name: "Name", type: "person" }]);
  const mara = await row(staff, { title: [owner.id] });
  const shifts = await create("Shifts", [{ id: "title", name: "Name", type: "text" }, { id: "who", name: "Who", type: "relation", relationPage: staff }]);
  await row(shifts, { title: "Early", who: [mara] });
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "people", type: "chart", source: shifts, view: "all", aggregate: "count", xField: "who" }] });
  const { people } = ((await pageData(owner, dashboard)) as any).dashboard.data;
  assert.deepEqual(chartPoints(people.rows, people.fields, people.view.chart, people.related, [{ id: owner.id, name: "Mara Plan" }] as any, undefined, { schemas: people.schemas }).map((p) => p.label), ["Mara Plan"]);
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("a chart tile tells nobody more than they may read: related databases, hidden properties, hidden records", async () => {
  const row = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id as string;
  const kind = async (title: string, own: Field[], spaceId = space) => {
    const pid = (await act({ action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id as string;
    await act({ action: "database.update", pageId: pid, version: (await database(pid)).version, fields: own, views: [{ id: "high", name: "High", type: "table", filters: [{ field: "pay", op: "gt", value: "50" }], sorts: [] }] });
    return pid;
  };
  const closed = await kind("Closed", [{ id: "title", name: "Name", type: "text" }, { id: "pay", name: "Pay", type: "number" }], privateSpace);
  const clients = await kind("Clients", [
    { id: "title", name: "Name", type: "text" },
    { id: "pay", name: "Pay", type: "number", access: { read: "owners", write: "owners" } },
  ]);
  const boss = await row(closed, { title: "Secret boss", pay: 1234.5 });
  const [open, hush] = [await row(clients, { title: "Open client", pay: 4321.5 }), await row(clients, { title: "Hush client", pay: 5 })];
  await run("UPDATE rows SET access='private' WHERE id=?", hush);
  const work = await kind("Work", [
    { id: "title", name: "Name", type: "text" },
    { id: "boss", name: "Boss", type: "relation", relationPage: closed },
    { id: "client", name: "Client", type: "relation", relationPage: clients },
    { id: "pay", name: "Pay", type: "number", access: { read: "owners", write: "owners" } },
    { id: "bossPay", name: "Boss pay", type: "rollup", relationField: "boss", rollupField: "pay", aggregate: "sum" },
    { id: "clientPay", name: "Client pay", type: "rollup", relationField: "client", rollupField: "pay", aggregate: "sum" },
    { id: "clientNames", name: "Client names", type: "rollup", relationField: "client", rollupField: "title", aggregate: "show_unique" },
  ]);
  await row(work, { title: "Job", boss: [boss], client: [open, hush], pay: 777.5 });
  const tile = (pid: string, more: Record<string, unknown>) => ({ id: pid, type: "chart", source: work, view: "", aggregate: "sum", ...more });
  await act({
    action: "dashboard.save",
    pageId: dashboard,
    tiles: [
      tile("boss", { xField: "boss", yField: "bossPay" }),
      tile("client", { xField: "client", yField: "clientPay" }),
      tile("names", { xField: "clientNames", yField: "pay" }),
      tile("split", { xField: "pay", aggregate: "count", seriesField: "client" }),
      tile("filtered", { view: "high", xField: "title", aggregate: "count" }),
    ],
  });
  const tiles = async (who: Identity) => ((await pageData(who, dashboard)) as any).dashboard.data;
  const all = JSON.stringify(await tiles(owner));
  for (const seen of ["Secret boss", "1234\\.5", "Open client", "777\\.5"]) assert.match(all, new RegExp(seen));
  const few = await tiles(viewer);
  assert.doesNotMatch(JSON.stringify(few), /Secret boss|1234\.5|4321\.5|4326\.5|Hush client|777\.5|"pay"/);
  assert.match(JSON.stringify(few), /Open client/);
  assert.deepEqual(few.boss.related, {});
  assert.deepEqual(few.filtered.rows, [], "a filter on a hidden property says nothing of its values");
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [] });
});

test("journal tiles give the streak and today's entry; locked journals stay closed", async () => {
  const journal = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "journal", title: "Tagebuch" })).id as string;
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
  const tile = ((await pageData(owner, dashboard)) as any).dashboard.data.j;
  assert.equal(tile.journalId, journal);
  const written = new Set<string>(tile.days.filter((d: any) => d.written).map((d: any) => d.date));
  assert.deepEqual([...written].sort(), ["2026-10-18", "2026-10-19", "2026-10-21"]);
  assert.equal(currentStreak(written, "2026-10-21"), 1);
  assert.equal(currentStreak(written, "2026-10-19"), 2);
  assert.equal(tile.days.find((d: any) => d.date === "2026-10-21").excerpt, "Heute geschrieben");
  // Behind a PIN the editor has not entered: nothing about the journal.
  await act({ action: "journal.lock", pageId: journal, pin: "123456" });
  const locked = ((await pageData(editor, dashboard)) as any).dashboard.data.j;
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
  const viewerData = ((await pageData(viewer, dashboard)) as any).dashboard;
  for (const key of ["n", "c", "v", "gone"]) assert.deepEqual(viewerData.data[key], { available: false });
  assert.equal(viewerData.data.ok.value, 3);
  assert.doesNotMatch(JSON.stringify(viewerData), /Geheime Gehälter/);
  // The owner reads the same tiles.
  const ownerData = ((await pageData(owner, dashboard)) as any).dashboard.data;
  assert.equal(ownerData.n.value, 0);
  assert.equal(ownerData.v.title, "Geheime Gehälter");
  assert.equal(((await dashboardData(owner, await page(dashboard), "owner")).data.v as { available: boolean }).available, true);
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
  const data = ((await pageData(owner, dashboard)) as any).dashboard.data;
  assert.ok(Array.isArray(data.tasks.tasks));
  assert.equal(data.recent.pages.length, 3);
  assert.ok(!data.recent.pages.some((p: { id: string }) => p.id === dashboard));
  assert.equal(typeof data.recent.unread, "number");
  // A copy keeps the tiles (and copies of copied sources).
  const copy = (await act({ action: "page.duplicate", pageId: dashboard })).id as string;
  assert.equal((await page(copy)).kind, "dashboard");
  assert.deepEqual(((await pageData(owner, copy)) as any).dashboard.tiles.map((t: { id: string }) => t.id), ["tasks", "recent", "text", "local"]);
  // Markdown export: a text summary.
  const exported = await exportMarkdown(owner, { pageId: dashboard, format: "markdown" } as any);
  const text = Buffer.from((exported as { bytes: Uint8Array }).bytes).toString("utf8");
  assert.match(text, /## Notiz\n\nEin \*Text\*/);
  assert.match(text, /Tickets/);
  // Trash and restore keep the tiles.
  await act({ action: "page.delete", pageId: copy });
  await act({ action: "page.restore", pageId: copy });
  assert.equal(((await pageData(owner, copy)) as any).dashboard.tiles.length, 4);
});
