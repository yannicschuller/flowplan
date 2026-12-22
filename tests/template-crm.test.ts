// The built-in template "CRM" (#1443, modules/templates/template-catalog-crm.ts): a start
// page with the linked databases Contacts, Companies and Deals and a
// dashboard over the deals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-crm-tpl-"));
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { templateCatalog } = await import("../modules/templates/template-catalog");
const { templateCatalogEn } = await import("../modules/templates/template-catalog-en");
const { catalogFor } = await import("../modules/templates/template-catalogs");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { computedCells, queryRows } = await import("../modules/database-model/database");
const { isContactsDatabase } = await import("../modules/contacts/contacts");
const { offlineTemplate } = await import("../modules/offline/offline-create");
const { OFFICIAL_SKIPPED } = await import("../modules/marketplace/marketplace-official");
const { dashboardData } = await import("../modules/home/dashboard");
import { createdResult } from "./helpers/created-result";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Field, Page, Row, View } from "../modules/shared/types";

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const token = randomBytes(16).toString("hex");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
const ana = (await identityFromToken(token))!;

type Db = { id: string; title: string; fields: Field[]; views: View[]; settings: JsonMembers; rows: Row[] };
const storedCells = (text: string): Row["cells"] => JSON.parse(text);
const links = z.array(z.string());
const numberTile = z.object({ value: z.number() });
const viewTile = z.object({ view: z.string() });
const chartTile = z.object({
  rows: z.array(z.object({ cells: z.record(z.string(), z.json().optional()) })),
  view: z.object({ chart: z.object({ kind: z.string(), xField: z.string(), yField: z.string().optional(), aggregate: z.string(), dateBucket: z.string().optional() }) }),
});
async function make(locale: "de" | "en", workspaceName = "CRM") {
  const wid = await createWorkspace(uid, workspaceName);
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const { id: start } = createdResult(await withContentLocale(locale, () =>
    command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "", kind: "document", starterTemplate: "crmSuite" }),
  ));
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", start))!.html;
  const spec = catalogFor(locale).crmSuite.pages!;
  const children = await all<{ id: string; title: string }>("SELECT id,title FROM pages WHERE parent_id=? AND kind='database' ORDER BY position", start);
  assert.deepEqual(children.map((c) => c.title), spec.map((p) => p.name), "the databases below the start page, in order");
  const pages = new Map<string, Db>();
  for (const [i, child] of children.entries()) {
    const db = (await one<{ fields: string; views: string; settings: string | null; version: number }>("SELECT fields,views,settings,version FROM databases WHERE page_id=?", child.id))!;
    const rows = (await all<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", child.id)).map((r) => ({ ...r, cells: storedCells(r.cells) }));
    pages.set(spec[i].key, { id: child.id, title: child.title, fields: JSON.parse(db.fields), views: JSON.parse(db.views), settings: JSON.parse(db.settings || "{}"), rows });
    // The same validation as a change in the app.
    await command(ana, { action: "database.update", pageId: child.id, version: db.version, fields: JSON.parse(db.fields), views: JSON.parse(db.views) });
  }
  const dashboard = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND kind='dashboard'", start);
  return { wid, start, html, pages, dashboard };
}
const computed = (row: Row, db: Db, related: Db[]) =>
  computedCells(row, db.fields, Object.fromEntries(related.map((d) => [d.id, d.rows])), Object.fromEntries(related.map((d) => [d.id, d.fields])));

test("CRM: deals, contacts and companies linked both ways, the pipeline board and the weighted value (#1443)", async () => {
  const made = await make("de");
  const deals = made.pages.get("deals")!,
    contacts = made.pages.get("contacts")!,
    companies = made.pages.get("companies")!;
  assert.ok(await isContactsDatabase(contacts.id), "a contacts database with its card");
  // Relations point at the template's own databases.
  const rel = (db: Db, f: string) => db.fields.find((x) => x.id === f)!.relationPage;
  assert.equal(rel(deals, "company"), companies.id);
  assert.equal(rel(deals, "contact"), contacts.id);
  assert.equal(rel(contacts, "companies"), companies.id);
  assert.equal(rel(contacts, "deals"), deals.id);
  assert.equal(rel(companies, "deals"), deals.id);
  assert.equal(rel(companies, "contacts"), contacts.id);
  // Three two-way pairs, and every link of the example records on both sides.
  const pairs = await all<{ left_page: string; left_field: string; right_page: string; right_field: string }>(
    "SELECT * FROM two_way_relations WHERE left_page IN (?,?,?)",
    deals.id,
    contacts.id,
    companies.id,
  );
  assert.equal(pairs.length, 3);
  const demir = companies.rows.find((r) => r.cells.title === "Demir & Partner")!;
  const aylin = contacts.rows.find((r) => r.cells.lastName === "Demir")!;
  const demirDeals = deals.rows.filter((r) => links.parse(r.cells.company).includes(demir.id));
  assert.equal(demirDeals.length, 2);
  assert.deepEqual(links.parse(demir.cells.deals).sort(), demirDeals.map((r) => r.id).sort());
  assert.deepEqual(demir.cells.contacts, [aylin.id]);
  assert.deepEqual(aylin.cells.companies, [demir.id]);
  assert.equal(links.parse(aylin.cells.deals).length, 2);
  // The stages, with colours; won and lost count as done.
  const stage = deals.fields.find((f) => f.id === "stage")!;
  assert.deepEqual(stage.options, ["Lead", "Qualifiziert", "Angebot", "Verhandlung", "Gewonnen", "Verloren"]);
  assert.equal(stage.optionColors!.Gewonnen, "green");
  assert.deepEqual(deals.settings.done, { field: "stage", values: ["Gewonnen", "Verloren"] });
  // The pipeline: a board by stage.
  const pipeline = deals.views[0];
  assert.deepEqual([pipeline.id, pipeline.type, pipeline.groupBy], ["pipeline", "board", "stage"]);
  // Amount, probability as percent, expected close date, weighted value as a formula.
  assert.deepEqual(deals.fields.find((f) => f.id === "amount"), { id: "amount", name: "Betrag", type: "number", format: "eur" });
  assert.equal(deals.fields.find((f) => f.id === "probability")!.format, "percent");
  assert.equal(deals.fields.find((f) => f.id === "close")!.type, "date");
  const weighted = deals.fields.find((f) => f.id === "weighted")!;
  assert.deepEqual([weighted.type, weighted.formula], ["formula", 'prop("Betrag") * prop("Wahrscheinlichkeit")']);
  const offer = deals.rows.find((r) => r.cells.title === "Jahreslizenz Nordlicht")!;
  assert.equal(computed(offer, deals, [contacts, companies]).weighted, 14400);
  assert.match(String(offer.cells.close), /^\d{4}-\d{2}-\d{2}/, "dates resolved");
  // Open leaves won and lost out; the company's deal volume adds up its deals.
  const open = deals.views.find((v) => v.id === "open")!;
  assert.equal(queryRows(deals.rows, deals.fields, open).length, 4);
  assert.equal(queryRows(deals.rows, deals.fields, deals.views.find((v) => v.id === "closed")!).length, 2);
  assert.equal(computed(demir, companies, [deals, contacts]).volume, 14000 + 6000);
});

test("CRM: the dashboard shows pipeline per stage, forecast per month, won and lost (#1443)", async () => {
  const made = await make("de", "CRM Dashboard");
  const deals = made.pages.get("deals")!;
  assert.ok(made.dashboard, "a dashboard below the start page");
  assert.equal(made.dashboard!.title, "Vertriebs-Dashboard");
  assert.ok(made.html.includes(`/#page=${made.dashboard!.id}`), "the start page links to the dashboard");
  for (const page of made.pages.values()) assert.ok(made.html.includes(`/#page=${page.id}`), `link to ${page.title}`);
  assert.doesNotMatch(made.html, /#page=@/);
  const { tiles, data } = await dashboardData(ana, made.dashboard!, "owner");
  assert.deepEqual(tiles.map((t) => [t.id, t.type]), [["open", "number"], ["forecast", "number"], ["won", "number"], ["lost", "number"], ["stages", "chart"], ["months", "chart"], ["closed", "chart"], ["board", "view"]]);
  assert.ok(tiles.every((t) => "source" in t && t.source === deals.id), "every tile reads the deals");
  for (const t of tiles) assert.equal(data[t.id].available, true, `${t.id} available`);
  assert.equal(numberTile.parse(data.open).value, 24000 + 9500 + 14000 + 4000);
  assert.equal(numberTile.parse(data.forecast).value, 14400 + 2850 + 11200 + 400);
  assert.equal(numberTile.parse(data.won).value, 6000);
  assert.equal(numberTile.parse(data.lost).value, 3000);
  // The charts: per stage over the open deals, per month of the close date
  // summing the weighted value (computed on the server), won against lost.
  const months = chartTile.parse(data.months);
  assert.deepEqual([months.view.chart.xField, months.view.chart.yField, months.view.chart.aggregate, months.view.chart.dateBucket], ["close", "weighted", "sum", "month"]);
  assert.equal(months.rows.reduce((n, r) => n + Number(r.cells.weighted), 0), 28850);
  const stages = chartTile.parse(data.stages);
  assert.deepEqual([stages.view.chart.xField, stages.view.chart.yField, stages.rows.length], ["stage", "amount", 4]);
  const closed = chartTile.parse(data.closed);
  assert.deepEqual([closed.view.chart.kind, closed.rows.map((r) => r.cells.stage).sort()], ["donut", ["Gewonnen", "Verloren"]]);
  assert.equal(viewTile.parse(data.board).view, "pipeline");
});

test("CRM: in English, the same structure, and no dashboard where dashboards are off (#1443)", async () => {
  const made = await make("en", "CRM en");
  const deals = made.pages.get("deals")!;
  assert.deepEqual([...made.pages.values()].map((p) => p.title), ["Deals", "Contacts", "Companies"]);
  assert.equal(deals.fields.find((f) => f.id === "weighted")!.formula, 'prop("Amount") * prop("Probability")');
  assert.deepEqual(deals.fields.find((f) => f.id === "stage")!.options, ["Lead", "Qualified", "Proposal", "Negotiation", "Won", "Lost"]);
  assert.ok(deals.rows.some((r) => r.cells.title === "Annual licence Northern Lights"));
  assert.equal(made.dashboard!.title, "Sales dashboard");
  assert.ok(made.html.includes("How your CRM is organised"));
  const de = templateCatalog.crmSuite,
    en = templateCatalogEn.crmSuite;
  const outline = (t: typeof de) => [
    t.pages!.map((p) => [p.key, p.fields.map((f) => [f.id, f.type, f.relationPage]), p.views.map((v) => v.id), (p.rows || []).map((r) => r.ref)]),
    t.dashboards!.map((d) => [d.key, d.tiles.map((x) => [x.id, x.type])]),
    t.links,
  ];
  assert.deepEqual(outline(en), outline(de));
  // Made on the server only; no marketplace package (it carries one page).
  assert.equal(offlineTemplate("crmSuite", de), false);
  assert.ok(OFFICIAL_SKIPPED.includes("crmSuite"));
  // Dashboards switched off for the workspace: the databases only, the
  // start page names the dashboard without a link.
  const wid = await createWorkspace(uid, "CRM off");
  await run("UPDATE workspaces SET modules_off=? WHERE id=?", JSON.stringify(["dashboards"]), wid);
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const { id: start } = createdResult(await withContentLocale("de", () =>
    command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "", kind: "document", starterTemplate: "crmSuite" }),
  ));
  assert.equal(await one("SELECT id FROM pages WHERE parent_id=? AND kind='dashboard'", start), undefined);
  assert.equal((await all("SELECT id FROM pages WHERE parent_id=? AND kind='database'", start)).length, 3);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", start))!.html;
  assert.doesNotMatch(html, /#page=@/);
  assert.ok(html.includes("Vertriebs-Dashboard"));
});
