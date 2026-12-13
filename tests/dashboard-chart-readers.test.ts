import { z } from "zod";
import { rejectionStatus } from "./helpers/rejection";
import { chartSchema } from "../modules/shared/chart-schema";
// A chart tile on a dashboard someone may only read (#850): nothing about
// the tile or the view's chart can be changed by them (403), and "Results
// as CSV" – which readers keep, as "CSV (current view)" of the database –
// holds only the records and properties they may read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-dashboard-chart-readers-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { chartCsvRows, chartPoints, chartSeries } = await import("../modules/database-model/database-chart");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  reader = await user("reader");
const wid = await createWorkspace(owner.id, "Dashboards"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);
const status = async <Result>(fn: () => Promise<Result>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? String(e);
  }
};

const tickets = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tickets" })).id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "hours", name: "Hours", type: "number" },
  { id: "budget", name: "Budget", type: "number", access: { read: "owners" } },
];
const views: View[] = [{ id: "all", name: "All", type: "table", filters: [], sorts: [] }];
await act({ action: "database.update", pageId: tickets, version: (await database(tickets)).version, fields, views });
const rows: Record<string, string> = {};
for (const [title, status, hours] of [
  ["A", "Open", 2],
  ["B", "Open", 6],
  ["C", "Done", 10],
] as const)
  rows[title] = (await act({ action: "row.create", pageId: tickets, cells: { title, status, hours, budget: 1000 } })).id;
// "B" only for the people the owner names: nobody else.
await act({ action: "row.access", pageId: tickets, rowId: rows.B, access: "private", grants: [] });

const dashboard = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Overview" })).id;
const tile = { id: "chart", type: "chart", source: tickets, view: "all", kind: "bar", xField: "status", aggregate: "sum", yField: "hours" };
await act({ action: "dashboard.save", pageId: dashboard, tiles: [tile] });

test("a reader cannot change the chart tile or the chart of its view", async () => {
  assert.equal(await status(() => act({ action: "dashboard.save", pageId: dashboard, tiles: [{ ...tile, kind: "donut" }] }, reader)), 403);
  assert.equal(await status(() => act({ action: "dashboard.save", pageId: dashboard, tiles: [] }, reader)), 403);
  const db = await database(tickets);
  const charted = db.views.map((v: View) => ({ ...v, type: "chart", chart: { kind: "donut", xField: "status", aggregate: "count" } }));
  assert.equal(await status(() => act({ action: "database.update", pageId: tickets, version: db.version, fields: db.fields, views: charted }, reader)), 403);
  // Nothing changed.
  const stored = JSON.parse((await one<{ tiles: string }>("SELECT tiles FROM dashboards WHERE page_id=?", dashboard))!.tiles);
  assert.equal(stored[0].kind, "bar");
  assert.equal((await database(tickets)).views[0].type, "table");
});

const chartRow = z.object({ id: z.string(), cells: z.object({}) });
type ChartTile = { fields: Field[]; rows: Row[]; related: Record<string, Row[]>; view: View };
function hasChartTile(data: Awaited<ReturnType<typeof pageData>>): data is typeof data & { dashboard: { data: { chart: ChartTile } } } {
  return z.object({
    fields: z.array(z.object({ id: z.string(), type: z.string(), name: z.string() })),
    rows: z.array(chartRow),
    related: z.record(z.string(), z.array(chartRow)),
    view: z.object({ type: z.literal("chart"), chart: chartSchema }),
  }).safeParse(data.dashboard?.data.chart).success;
}

// The CSV as the tile's "Results as CSV" makes it from the tile's data.
async function tileCsv(who: Identity) {
  const page = await pageData(who, dashboard);
  if (!hasChartTile(page)) throw new Error("Expected a chart tile");
  const data = page.dashboard.data.chart;
  const config = data.view.chart!;
  const points = chartPoints(data.rows, data.fields, config, data.related, []);
  const { series, values } = chartSeries(points, data.fields, config, data.related, []);
  const csv = chartCsvRows(points, series, values, { withSeries: false, measured: false }, (_de, en) => en);
  return { data, csv: csv.sort((a, b) => String(a.Group).localeCompare(String(b.Group))) };
}

test("the chart's CSV of a reader holds only the records and properties they may read", async () => {
  const mine = await tileCsv(owner);
  assert.deepEqual(mine.csv, [
    { Group: "Done", Value: 10, Records: 1 },
    { Group: "Open", Value: 8, Records: 2 },
  ]);
  const theirs = await tileCsv(reader);
  assert.deepEqual(theirs.csv, [
    { Group: "Done", Value: 10, Records: 1 },
    { Group: "Open", Value: 2, Records: 1 },
  ]);
  // The tile's records as the browser gets them: not "B", and no value or
  // definition of the hidden property.
  const sent: typeof theirs.data = JSON.parse(JSON.stringify(theirs.data));
  assert.deepEqual(sent.rows.map((r) => r.cells.title).sort(), ["A", "C"]);
  assert.ok(sent.rows.every((r) => r.cells.budget === undefined));
  assert.ok(!sent.fields.some((f) => f.id === "budget"));
  assert.doesNotMatch(JSON.stringify(sent.related), /"B"|"budget"/);
});
