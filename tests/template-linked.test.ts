// Built-in templates of several linked databases below a start page
// (modules/templates/template-catalog-linked.ts): "Roman / Buchprojekt" (#1065–#1068,
// #1077) and "Service-Desk" (#1064, #1092).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-linked-tpl-"));
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command, rows: databaseRows } = await import("../modules/api/api");
const { templateCatalog } = await import("../modules/templates/template-catalog");
const { templateCatalogEn } = await import("../modules/templates/template-catalog-en");
const { catalogFor } = await import("../modules/templates/template-catalogs");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { computedCells } = await import("../modules/database-model/database");
const { isContactsDatabase } = await import("../modules/contacts/contacts");
const { mentionColorField } = await import("../modules/document-model/mention-colors");
const { offlineTemplate } = await import("../modules/offline/offline-create");
const { OFFICIAL_SKIPPED } = await import("../modules/marketplace/marketplace-official");
const { templateKindLabel } = await import("../modules/platform/template-categories");
const { formSettings } = await import("../modules/forms/forms");
const { draftOf, workflowState } = await import("../modules/workflows/store");
const { validateGraph } = await import("../modules/workflows/validate");
const { queryRows } = await import("../modules/database-model/database");
const { queryDatabaseRows } = await import("../modules/databases/database-query");
const { ME_FILTER } = await import("../modules/database-model/me-filter");
const { cellsFromFilters } = await import("../modules/database-model/filter-cells");
import type { Field, Row, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const token = randomBytes(16).toString("hex");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
const ana = (await identityFromToken(token))!;
const wid = await createWorkspace(uid, "Vorlagen");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;

const relationIds = z.array(z.string()).optional().default([]);
test("relation cells reject malformed lists", () => {
  assert.throws(() => relationIds.parse("r1"), z.ZodError);
  assert.throws(() => relationIds.parse(["r1", 2]), z.ZodError);
});

type Made = { start: string; html: string; pages: Map<string, { id: string; title: string; fields: Field[]; views: View[]; settings: Parameters<typeof mentionColorField>[1]; rows: Row[] }> };
async function make(key: "novel" | "serviceDesk", locale: "de" | "en"): Promise<Made> {
  const { id: start } = createdResult(await withContentLocale(locale, () =>
    command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "", kind: "document", starterTemplate: key }),
  ));
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", start))!.html;
  const pages: Made["pages"] = new Map();
  const children = await all<{ id: string; title: string }>("SELECT id,title FROM pages WHERE parent_id=? AND kind='database' ORDER BY position", start);
  const spec = catalogFor(locale)[key].pages!;
  assert.deepEqual(children.map((c) => c.title), spec.map((p) => p.name), `${key}: the databases below the start page, in order`);
  for (const [i, child] of children.entries()) {
    const db = (await one<{ fields: string; views: string; settings: string | null; version: number }>("SELECT fields,views,settings,version FROM databases WHERE page_id=?", child.id))!;
    const rows = await databaseRows(child.id);
    pages.set(spec[i].key, { id: child.id, title: child.title, fields: JSON.parse(db.fields), views: JSON.parse(db.views), settings: JSON.parse(db.settings || "{}"), rows });
    // The same validation as a change in the app.
    await command(ana, { action: "database.update", pageId: child.id, version: db.version, fields: JSON.parse(db.fields), views: JSON.parse(db.views) });
  }
  return { start, html, pages };
}

// Every relation points at a database of the template, every two-way pair
// is registered, and each link of the example records is on both sides.
async function checkLinks(key: "novel" | "serviceDesk", made: Made) {
  const template = templateCatalog[key];
  const byId = new Map([...made.pages.values()].map((p) => [p.id, p]));
  for (const [name, page] of made.pages) {
    assert.ok((template.pages!.find((p) => p.key === name)!.rows || []).length >= 2, `${key}.${name}: example records`);
    assert.equal(page.rows.length, template.pages!.find((p) => p.key === name)!.rows!.length, `${key}.${name}: all example records`);
    for (const f of page.fields.filter((f) => f.type === "relation")) {
      const target = byId.get(f.relationPage!);
      assert.ok(target, `${key}.${name}.${f.id} points at a page of the template`);
      for (const row of page.rows)
        for (const linked of relationIds.parse(row.cells[f.id])) assert.ok(target!.rows.some((r) => r.id === linked), `${key}.${name}.${f.id}: ${linked}`);
    }
  }
  const pairs = await all<{ left_page: string; left_field: string; right_page: string; right_field: string }>(
    `SELECT * FROM two_way_relations WHERE left_page IN (${[...byId.keys()].map(() => "?").join(",")})`,
    ...byId.keys(),
  );
  assert.equal(pairs.length, template.links!.length, `${key}: two-way relations`);
  for (const [front, back] of template.links!) {
    const [a, af] = front.split("."),
      [b, bf] = back.split(".");
    const left = made.pages.get(a)!,
      right = made.pages.get(b)!;
    assert.ok(pairs.some((p) => p.left_page === left.id && p.left_field === af && p.right_page === right.id && p.right_field === bf), `${front} ↔ ${back}`);
    let links = 0;
    for (const row of left.rows)
      for (const other of relationIds.parse(row.cells[af])) {
        links++;
        assert.ok(relationIds.parse(right.rows.find((r) => r.id === other)!.cells[bf]).includes(row.id), `${back} has ${front}`);
      }
    const backLinks = right.rows.reduce((n, r) => n + relationIds.parse(r.cells[bf]).length, 0);
    assert.equal(backLinks, links, `${front} ↔ ${back}: the same links on both sides`);
  }
  // The start page links to the new databases, none left as "@key".
  for (const page of made.pages.values()) assert.ok(made.html.includes(`/#page=${page.id}`), `${key}: link to ${page.title}`);
  assert.doesNotMatch(made.html, /#page=@/);
}

test("Roman / Buchprojekt: scenes, chapters, characters, places and sources, linked both ways (#1065–#1068, #1077)", async () => {
  const made = await make("novel", "de");
  await checkLinks("novel", made);
  const scenes = made.pages.get("scenes")!,
    chapters = made.pages.get("chapters")!,
    characters = made.pages.get("characters")!;
  // Board by status with plotlines as swimlanes; the plot matrix: chapters × plotlines.
  const byStatus = scenes.views.find((v) => v.id === "status")!;
  assert.deepEqual([byStatus.type, byStatus.groupBy, byStatus.subGroupBy], ["board", "status", "plotline"]);
  const matrix = scenes.views.find((v) => v.id === "matrix")!;
  assert.deepEqual([matrix.type, matrix.groupBy, matrix.subGroupBy], ["board", "chapter", "plotline"]);
  assert.deepEqual(scenes.views.map((v) => v.type), ["board", "board", "table", "list"]);
  assert.equal(characters.views[0].type, "gallery");
  assert.equal(made.pages.get("places")!.views[0].type, "gallery");
  assert.equal(chapters.views[0].type, "list");
  // Statuses with their colours; mentions coloured by plotline, role and type (#1066).
  assert.deepEqual(scenes.fields.find((f) => f.id === "status")!.optionColors, { Idee: "gray", Entwurf: "yellow", Überarbeitung: "orange", Fertig: "green" });
  assert.equal(mentionColorField(scenes.fields, scenes.settings)?.id, "plotline");
  assert.equal(mentionColorField(characters.fields, characters.settings)?.id, "role");
  assert.equal(mentionColorField(made.pages.get("places")!.fields, made.pages.get("places")!.settings)?.id, "type");
  // The pattern of #1077: "Belege" from scenes and characters to the sources.
  assert.equal(scenes.fields.find((f) => f.id === "sources")!.relationPage, made.pages.get("sources")!.id);
  assert.equal(characters.fields.find((f) => f.id === "sources")!.relationPage, made.pages.get("sources")!.id);
  // The chapters add up their scenes' words (a rollup over the relation).
  const arrival = chapters.rows.find((r) => r.cells.title === "Ankunft")!;
  assert.equal(computedCells(arrival, chapters.fields, { [scenes.id]: scenes.rows }, { [scenes.id]: scenes.fields }).words, 1800 + 2400);
  // The relations of the example records: the second scene in chapter 1, at the lighthouse.
  const light = scenes.rows.find((r) => r.cells.title === "Licht im Leuchtturm")!;
  assert.deepEqual(light.cells.chapter, [arrival.id]);
  assert.equal((await one<{ icon: string }>("SELECT icon FROM pages WHERE id=?", scenes.id))!.icon, "🎬");
});

test("Service-Desk: a small ticket system – numbers, done statuses, requester address, locked comments, form, views and a draft workflow (#1064, #1092)", async () => {
  const made = await make("serviceDesk", "de");
  await checkLinks("serviceDesk", made);
  const tickets = made.pages.get("tickets")!,
    contacts = made.pages.get("contacts")!,
    assets = made.pages.get("assets")!;
  assert.ok(await isContactsDatabase(contacts.id), "a contacts database with its card");
  // Ticket numbers SD-1 … in the order of the example records.
  assert.deepEqual(tickets.fields.find((f) => f.id === "number"), { id: "number", name: "Ticket-Nr.", type: "id", prefix: "SD" });
  const numbers = await all<{ number: number }>("SELECT number FROM rows WHERE page_id=? ORDER BY position", tickets.id);
  assert.deepEqual(numbers.map((r) => Number(r.number)), [1, 2, 3, 4]);
  assert.deepEqual(tickets.fields.find((f) => f.id === "status")!.options, ["Neu", "In Arbeit", "Wartet auf Rückmeldung", "Gelöst", "Geschlossen"]);
  // The requester: an e-mail property by the name an inbound address with replies looks for.
  assert.deepEqual(tickets.fields.find((f) => f.id === "requester"), { id: "requester", name: "Anfragende Person", type: "email" });
  const { ensureRequesterField } = await import("../modules/capture/requester-mail");
  assert.equal(await ensureRequesterField(tickets.id), "requester");
  // Done statuses, locked comments, requester addresses cleared after 180 days.
  assert.deepEqual(tickets.settings, { done: { field: "status", values: ["Gelöst", "Geschlossen"] }, lockComments: true, requesterRetentionDays: 180 });
  // The views: the board of open tickets, mine, new and unassigned, the form, all.
  assert.deepEqual(tickets.views.map((v) => [v.id, v.type]), [["open", "board"], ["mine", "table"], ["unassigned", "table"], ["form", "form"], ["table", "table"]]);
  const open = tickets.views.find((v) => v.id === "open")!;
  assert.equal(open.groupBy, "status");
  assert.deepEqual(open.filters.map((f) => [f.field, f.op, f.values]), [["status", "none_of", ["Gelöst", "Geschlossen"]]]);
  assert.ok(tickets.views.filter((v) => v.type !== "form").every((v) => v.recordOpen === "side"));
  const unassigned = tickets.views.find((v) => v.id === "unassigned")!;
  assert.deepEqual(queryRows(tickets.rows, tickets.fields, unassigned).map((r) => r.cells.title), ["Laptop startet nicht mehr"]);
  // "Meine Tickets": "Ich" stands for whoever looks at it.
  const mine = tickets.views.find((v) => v.id === "mine")!;
  assert.deepEqual(mine.filters[0], { field: "assignee", op: "eq", value: ME_FILTER });
  const vpn = tickets.rows.find((r) => r.cells.title === "VPN-Zugang fürs Homeoffice")!;
  const assigned = tickets.rows.map((r) => (r.id === vpn.id ? { ...r, cells: { ...r.cells, assignee: uid } } : r));
  assert.deepEqual(queryRows(assigned, tickets.fields, mine, "", {}, {}, new Date(), { me: uid }).map((r) => r.id), [vpn.id]);
  assert.deepEqual(queryRows(assigned, tickets.fields, mine, "", {}, {}, new Date(), { me: id() }), []);
  assert.deepEqual(queryRows(assigned, tickets.fields, mine), [], "without a reader nobody is “me”");
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...vpn.cells, assignee: uid }), vpn.id);
  assert.deepEqual((await queryDatabaseRows(ana, (await one("SELECT * FROM pages WHERE id=?", tickets.id))!, tickets.fields, mine)).rows.map((r) => r.id), [vpn.id]);
  // A record made in the view is not given the token; resolved, it gets the reader.
  assert.deepEqual(cellsFromFilters(tickets.fields, mine), {});
  // The request form: members only, asking subject, description, requester address, category and priority.
  const form = (await formSettings(tickets.id))!;
  assert.deepEqual([form.enabled, form.internal, form.anonymous], [1, 1, 0]);
  assert.deepEqual(form.config.fieldOrder, ["title", "description", "requester", "category", "priority"]);
  assert.deepEqual(form.config.requiredFields, ["title", "requester"]);
  assert.equal(form.config.title, "Anfrage an den Service-Desk");
  // The workflow: a draft below the start page – nothing runs until someone activates it.
  const flow = (await one<{ id: string; title: string; kind: string }>("SELECT id,title,kind FROM pages WHERE parent_id=? AND kind='workflow'", made.start))!;
  assert.equal(flow.title, "Bei Gelöst: Antwort an Anfragende");
  assert.ok(made.html.includes(`/#page=${flow.id}`), "the start page links to the workflow");
  const state = z.looseObject({ status: z.string() }).parse(await workflowState(ana, flow.id));
  assert.equal(state.status, "draft");
  const graph = await draftOf((await one("SELECT * FROM pages WHERE id=?", flow.id))!);
  assert.deepEqual(graph.nodes.map((n) => n.type), ["trigger.record.changed", "action.record.reply"]);
  assert.deepEqual(graph.nodes[0].config, { database: tickets.id, fields: ["status"], to: "Gelöst" });
  assert.match(String(graph.nodes[1].config.message), /\{\{n_sdsolved\.record\.title\}\}/);
  // The check before activating: no errors; a warning while no inbound address has replies on.
  const issues = await validateGraph(graph, { workspaceId: wid, runner: ana, pageId: flow.id });
  assert.deepEqual(issues.filter((i) => i.level === "error"), []);
  assert.ok(issues.some((i) => i.code === "no_reply_address"));
  // The start page: the setup checklist and the docs page.
  assert.ok(made.html.includes('data-type="taskList"'));
  assert.ok(made.html.includes("https://docs.flowplan.org/de/inbound-email#service-desk-einrichten"));
  assert.equal(assets.views.find((v) => v.id === "owner")!.groupBy, "owner");
  // The contact's details next to the ticket (rollups over the relation).
  const first = tickets.rows.find((r) => r.cells.title === "Laptop startet nicht mehr")!;
  assert.equal(first.cells.requester, "lena@example.com");
  const cells = computedCells(first, tickets.fields, { [contacts.id]: contacts.rows }, { [contacts.id]: contacts.fields });
  assert.deepEqual([cells.phone, cells.department, cells.location], [["+49 30 1234567"], ["Buchhaltung"], ["Berlin"]]);
  // Lena's devices, from the owner side.
  const lena = contacts.rows.find((r) => r.cells.lastName === "Hoffmann")!;
  assert.equal(relationIds.parse(lena.cells.assets).length, 2);
  assert.equal(relationIds.parse(lena.cells.tickets).length, 2);
});

test("in English, and kept out of what needs one page", async () => {
  const made = await make("novel", "en");
  await checkLinks("novel", made);
  assert.equal(made.pages.get("scenes")!.title, "Scenes");
  assert.ok(made.html.includes("How your book is organised"));
  const desk = await make("serviceDesk", "en");
  await checkLinks("serviceDesk", desk);
  assert.deepEqual(desk.pages.get("tickets")!.fields.find((f) => f.id === "status")!.options, ["New", "In progress", "Waiting for reply", "Resolved", "Closed"]);
  assert.equal(desk.pages.get("tickets")!.fields.find((f) => f.id === "requester")!.name, "Requester");
  assert.ok(desk.html.includes("https://docs.flowplan.org/en/inbound-email#set-up-a-service-desk"));
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE parent_id=? AND kind='workflow'", desk.start))!.title, "When resolved: reply to requester");
  for (const key of ["novel", "serviceDesk"]) {
    const de = templateCatalog[key],
      en = templateCatalogEn[key];
    // Same structure in both languages.
    assert.deepEqual(
      en.pages!.map((p) => [p.key, p.fields.map((f) => [f.id, f.type, f.relationPage]), p.views.map((v) => v.id), (p.rows || []).map((r) => r.ref)]),
      de.pages!.map((p) => [p.key, p.fields.map((f) => [f.id, f.type, f.relationPage]), p.views.map((v) => v.id), (p.rows || []).map((r) => r.ref)]),
    );
    // Made on the server only; no marketplace package (it carries one page).
    assert.equal(offlineTemplate(key, de), false);
    assert.ok(OFFICIAL_SKIPPED.includes(key));
    assert.equal(templateKindLabel((_d, e) => e, de), `Start page and ${de.pages!.length} databases`);
    // The workflows too, with the same nodes.
    assert.deepEqual((en.workflows || []).map((w) => [w.key, w.graph.nodes.map((n) => [n.id, n.type])]), (de.workflows || []).map((w) => [w.key, w.graph.nodes.map((n) => [n.id, n.type])]));
  }
});
