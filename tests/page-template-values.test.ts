// #653 follow-up: the "New page" dialog lists a template's page properties
// (template.properties) and page.create takes the values typed there
// (`properties`) – set over the template's, checked like page.properties,
// before the placeholders are filled, all in the one command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-template-values-"));
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@test.invalid`);
  return { id: uid, name, email: `${uid}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
};
const owner = await person("Ada Lovelace");
const editor = await person("Grace Hopper");
const viewer = await person("Vera Viewer");
const stranger = await person("Sam Stranger");
const wid = await createWorkspace(owner.id, "Template values");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0];
const act = async (body: Record<string, unknown>, who: Identity = owner): Promise<any> => await command(who, body);
const titleOf = async (pageId: string) => (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", pageId))!.title;
const htmlOf = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const valuesOf = async (pageId: string) => (await act({ action: "page.properties", pageId })).values as Record<string, unknown>;
const pageCount = async () => (await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE workspace_id=?", wid))!.n;

const property = async (name: string, type: string, options?: string[], spaceId?: string) =>
  ((await act({ action: "property.save", workspaceId: wid, name, type, ...(options ? { options } : {}), ...(spaceId ? { spaceId } : {}) })) as { id: string }).id;
const customer = await property("Customer", "text");
const budget = await property("Budget", "number");
const due = await property("Due", "date");
const stage = await property("Stage", "select", ["Lead", "Won", "Lost"]);
const labels = await property("Labels", "multiselect", ["A", "B", "C"]);
const signed = await property("Signed", "checkbox");
const lead = await property("Lead", "person");
const site = await property("Site", "url");
const mail = await property("Mail", "email");
const phone = await property("Phone", "phone");
const created = await property("Created", "created_at");
await property("Unused", "text");

const source = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, title: "Kickoff {{Customer}}", kind: "document" })).id as string;
await run("UPDATE documents SET html=? WHERE page_id=?", "<p>{{Customer}} pays {{Budget}} at stage {{Stage}} ({{Labels}}), lead {{Lead}}, {{Site}}</p>", source);
await act({
  action: "page.properties",
  pageId: source,
  values: { Stage: "Lead", Customer: "ACME", Budget: 1500, Due: "2026-12-01", Labels: ["A"], Signed: true, Lead: owner.id, Site: "https://acme.test", Mail: "a@acme.test", Phone: "+49 30 1" },
});
const template = (await act({ action: "template.save", pageId: source, name: "Kickoff", private: false })) as { id: string };

test("template.properties lists the template's properties in their order, with its values, without the computed ones", async () => {
  const { properties } = (await act({ action: "template.properties", workspaceId: wid, templateId: template.id, spaceId: space.id })) as {
    properties: { key: string; id: string | null; name: string; type: string; options: string[]; value: unknown }[];
  };
  const byName = Object.fromEntries(properties.map((p) => [p.name, p]));
  assert.ok(!byName.Created && !byName.Unused, JSON.stringify(properties));
  assert.deepEqual(
    properties.map((p) => p.type).sort(),
    ["checkbox", "date", "email", "multiselect", "number", "person", "phone", "select", "text", "url"],
  );
  assert.equal(byName.Customer.key, customer);
  assert.equal(byName.Customer.id, customer);
  assert.equal(byName.Customer.value, "ACME");
  assert.equal(byName.Budget.value, 1500);
  assert.equal(byName.Stage.value, "Lead");
  assert.deepEqual(byName.Stage.options, ["Lead", "Won", "Lost"]);
  assert.deepEqual(byName.Labels.value, ["A"]);
  assert.equal(byName.Signed.value, true);
  assert.equal(byName.Lead.value, owner.id);
  // The order the template carries: the properties' order, not the order
  // the values were set in.
  assert.deepEqual(
    properties.map((p) => p.name),
    ["Customer", "Budget", "Due", "Stage", "Labels", "Signed", "Lead", "Site", "Mail", "Phone"],
  );
});

test("template.properties needs write rights in the space", async () => {
  await assert.rejects(act({ action: "template.properties", workspaceId: wid, templateId: template.id, spaceId: space.id }, viewer), /403|Schreibrechte|Keine/);
  await assert.rejects(act({ action: "template.properties", workspaceId: wid, templateId: template.id, spaceId: space.id }, stranger));
});

test("values typed in the dialog become the page's values and fill the placeholders", async () => {
  const page = (
    await act(
      {
        action: "page.create",
        workspaceId: wid,
        spaceId: space.id,
        templateId: template.id,
        properties: {
          [customer]: "Globex",
          [budget]: "2500,5",
          [due]: "2027-01-15",
          [stage]: "won",
          [labels]: ["b", "C"],
          [signed]: false,
          [lead]: editor.id,
          [site]: "https://globex.test",
          [mail]: "x@globex.test",
          Phone: "+1 555",
        },
      },
      editor,
    )
  ).id as string;
  const values = await valuesOf(page);
  assert.equal(values[customer], "Globex");
  assert.equal(values[budget], 2500.5);
  assert.equal(values[due], "2027-01-15");
  assert.equal(values[stage], "Won");
  assert.deepEqual(values[labels], ["B", "C"]);
  assert.equal(values[signed], undefined);
  assert.equal(values[lead], editor.id);
  assert.equal(values[site], "https://globex.test");
  assert.equal(values[mail], "x@globex.test");
  assert.equal(values[phone], "+1 555");
  assert.equal(await titleOf(page), "Kickoff");
  const html = await htmlOf(page);
  assert.ok(html.includes("Globex pays 2.500,5 at stage Won (B, C), lead Grace Hopper, https://globex.test"), html);
  // The template stays as it is.
  assert.equal((await valuesOf(source))[customer], "ACME");
});

test("the title's placeholders take the typed values too", async () => {
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, title: "Kickoff {{Customer}}", properties: { [customer]: "Initech" } })).id as string;
  assert.equal(await titleOf(page), "Kickoff Initech");
});

test("without `properties`, or with only some, the template's values stay", async () => {
  const plain = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id })).id as string;
  const values = await valuesOf(plain);
  assert.equal(values[customer], "ACME");
  assert.equal(values[budget], 1500);
  assert.ok((await htmlOf(plain)).includes("ACME pays 1.500 at stage Lead (A), lead Ada Lovelace"));
  const some = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: { [customer]: "Umbrella" } })).id as string;
  const after = await valuesOf(some);
  assert.equal(after[customer], "Umbrella");
  assert.equal(after[budget], 1500);
  assert.equal(after[stage], "Lead");
  const empty = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: {} })).id as string;
  assert.equal((await valuesOf(empty))[customer], "ACME");
});

test("null (or an empty text) removes the template's value; the placeholder becomes empty", async () => {
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: { [customer]: null, [budget]: "" } })).id as string;
  const values = await valuesOf(page);
  assert.equal(values[customer], undefined);
  assert.equal(values[budget], undefined);
  assert.ok((await htmlOf(page)).includes("<p> pays  at stage Lead"), await htmlOf(page));
});

test("a refused value creates nothing", async () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ [budget]: "lots" }, /Budget: Ungültiger Wert/],
    [{ [stage]: "Maybe" }, /Stage: Unbekannte Auswahl/],
    [{ [labels]: ["A", "Z"] }, /Labels: Unbekannte Auswahl/],
    [{ [due]: "tomorrow" }, /Due: Ungültiger Wert/],
    [{ [signed]: "yes" }, /Signed: Ungültiger Wert/],
    [{ [lead]: stranger.id }, /Lead: Mitglied fehlt/],
    [{ [customer]: "x".repeat(2001) }, /Customer: Höchstens 2000 Zeichen/],
    [{ [created]: "2020-01-01" }, /automatisch gesetzt|Unbekannte Eigenschaft/],
    [{ Nope: "x" }, /Unbekannte Eigenschaft/],
  ];
  for (const [properties, message] of cases) {
    const before = await pageCount();
    await assert.rejects(act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties }), message, JSON.stringify(properties));
    assert.equal(await pageCount(), before, JSON.stringify(properties));
  }
  // Not an object of values.
  await assert.rejects(act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: ["Globex"] }));
  await assert.rejects(
    act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`p${i}`, "x"])) }),
  );
});

test("the same rights as page.properties: viewers create nothing, a property of another space is not the page's", async () => {
  await assert.rejects(act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: { [customer]: "X" } }, viewer));
  const other = (await act({ action: "space.create", workspaceId: wid, name: "Elsewhere" })).id as string;
  const foreign = await property("Region", "text", undefined, other);
  const before = await pageCount();
  await assert.rejects(act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: template.id, properties: { [foreign]: "North" } }), /Unbekannte Eigenschaft/);
  assert.equal(await pageCount(), before);
});

test("properties work without a template as well, and for database templates", async () => {
  const plain = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, title: "Plain", kind: "document", properties: { Customer: "Hooli" } })).id as string;
  assert.equal((await valuesOf(plain))[customer], "Hooli");
  const db = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, title: "Deals", kind: "database" })).id as string;
  await act({ action: "page.properties", pageId: db, values: { Stage: "Lost" } });
  const dbTemplate = (await act({ action: "template.save", pageId: db, name: "Deals", private: false })) as { id: string };
  const fromDb = (await act({ action: "page.create", workspaceId: wid, spaceId: space.id, templateId: dbTemplate.id, properties: { [stage]: "Won" } })).id as string;
  assert.equal((await valuesOf(fromDb))[stage], "Won");
});

test("a template of another space: a property copied there is keyed by its name", async () => {
  const sales = (await act({ action: "space.create", workspaceId: wid, name: "Sales" })).id as string;
  const target = (await act({ action: "space.create", workspaceId: wid, name: "Support" })).id as string;
  await property("Tier", "select", ["Gold", "Silver"], sales);
  const p = (await act({ action: "page.create", workspaceId: wid, spaceId: sales, title: "Account {{Tier}}", kind: "document" })).id as string;
  await act({ action: "page.properties", pageId: p, values: { Tier: "Gold" } });
  const t = (await act({ action: "template.save", pageId: p, name: "Account", private: false, spaceId: sales })) as { id: string };
  const { properties } = (await act({ action: "template.properties", workspaceId: wid, templateId: t.id, spaceId: target, meta: "copy" })) as {
    properties: { key: string; id: string | null; name: string; value: unknown; options: string[] }[];
  };
  const tier = properties.find((x) => x.name === "Tier")!;
  assert.equal(tier.id, null);
  assert.equal(tier.key, "Tier");
  assert.equal(tier.value, "Gold");
  assert.deepEqual(tier.options, ["Gold", "Silver"]);
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: target, templateId: t.id, title: "Account {{Tier}}", meta: "copy", properties: { [tier.key]: "Silver" } })).id as string;
  assert.equal(await titleOf(page), "Account Silver");
  const copied = (await act({ action: "template.properties", workspaceId: wid, templateId: t.id, spaceId: target })).properties as { name: string; id: string | null }[];
  // Now the copy exists there: "auto" maps to it, by its id.
  assert.ok(copied.find((x) => x.name === "Tier")?.id);
});
