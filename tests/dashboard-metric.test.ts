import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-metric-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { computeMetric, metricSchema, metricSources } = await import("../modules/databases/dashboard-metric");
const { withContentLocale } = await import("../modules/platform/content-locale");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Dashboards"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
const source = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Tickets" }))
  .id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "hours", name: "Hours", type: "number" },
  { id: "double", name: "Double", type: "formula", formula: "{Hours} * 2" },
  { id: "price", name: "Price", type: "number", format: "eur" },
  { id: "gross", name: "Gross", type: "formula", formula: "{Price} * 2", format: "eur" },
];
const views: View[] = [
  { id: "all", name: "All", type: "table", filters: [], sorts: [] },
  { id: "open", name: "Open", type: "table", filters: [{ field: "status", op: "eq", value: "Open" }], sorts: [] },
];
await act({ action: "database.update", pageId: source, version: (await database(source)).version, fields, views });
for (const [title, status, hours] of [
  ["A", "Open", 2],
  ["B", "Open", 4.5],
  ["C", "Done", 10],
  ["D", "Done", ""],
] as const)
  await act({ action: "row.create", pageId: source, cells: { title, status, hours } });

const metric = async (query: Record<string, string>, who = owner) =>
  await computeMetric(who, metricSchema.parse({ source, ...query }));

test("counts records, all or as a view filters them", async () => {
  assert.equal((await metric({})).value, 4);
  const open = await metric({ view: "open" });
  assert.equal(open.value, 2);
  assert.equal(open.view, "Open");
  assert.equal(open.source, "Tickets");
});

test("sum, average, minimum and maximum of a number property", async () => {
  assert.equal((await metric({ aggregate: "sum", field: "hours" })).value, 16.5);
  assert.equal((await metric({ aggregate: "average", field: "hours" })).value, 5.5);
  assert.equal((await metric({ aggregate: "min", field: "hours" })).value, 2);
  assert.equal((await metric({ aggregate: "max", field: "hours", view: "open" })).value, 4.5);
  await assert.rejects(async () => await metric({ aggregate: "sum" }), /Eigenschaft fehlt/);
  // Formulas are calculated before they are added up.
  assert.equal((await metric({ aggregate: "sum", field: "double", view: "open" })).value, 13);
});

test("only for people who can read the database", async () => {
  await assert.rejects(async () => await metric({}, stranger));
  const sources = await metricSources(owner, wid);
  const tickets = sources.find((s) => s.id === source)!;
  assert.deepEqual(tickets.numbers.map((n) => n.id), ["hours", "double", "price", "gross"]);
  assert.deepEqual(tickets.views.map((v) => v.id), ["all", "open"]);
  assert.equal((await metricSources(stranger, wid)).length, 0);
});

// #1802: a formula's currency was dropped, and number properties were always
// written the German way.
test("numbers keep the property's format, formulas too, in the reader's language", async () => {
  const added = await act({ action: "row.create", pageId: source, cells: { title: "E", status: "Priced", price: 676.64 } });
  assert.ok(added);
  const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
  const shown = async (locale: "de" | "en" | "fr", field: string) =>
    plain(await withContentLocale(locale, async () => (await metric({ aggregate: "sum", field })).formatted));
  assert.equal(await shown("fr", "price"), "676,64 €");
  assert.equal(await shown("fr", "gross"), "1 353,28 €");
  assert.equal(await shown("de", "gross"), "1.353,28 €");
  assert.equal(await shown("en", "gross"), "€1,353.28");
  // Without a format as before, and a count is never money.
  assert.equal(await shown("fr", "double"), "33");
  assert.equal((await metric({ aggregate: "count", field: "gross" })).formatted, "5");
});
