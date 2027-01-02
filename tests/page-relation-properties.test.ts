// Relations and rollups as page properties (#1972): what they take, what
// each reader sees of them, and how they come along in templates, copies,
// scopes, exports, archives, Markdown and the tools of AI assistants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-relations-"));
const { one, all, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData, database } = await import("../lib/api");
const { searchWorkspace } = await import("../lib/search-index");
const { exportArchive, importArchive } = await import("../lib/archive");
const { evaluateQuery } = await import("../lib/collections");
const { metaFrontmatter, syncMetaFromFrontmatter, workspaceProperties } = await import("../lib/page-properties-server");
const { visibleProperties } = await import("../lib/page-properties");
const { setPageProperties, frontmatterPlan } = await import("../lib/mcp-page-properties");
const { cellLabel, linkedTitle } = await import("../lib/cell-label");
const { asFields, recordsByName } = await import("../lib/page-property-links");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  editor = await account("Emil");
const wid = await createWorkspace(owner.id, "Agentur");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const team = (await bootstrap(owner, wid)).spaces[0].id;
type Result = { id: string } & Record<string, unknown>;
const act = async (input: Record<string, unknown>, as = owner) => (await command(as, { workspaceId: wid, ...input })) as Result;
const page = async (title: string, spaceId = team, kind = "document") => (await act({ action: "page.create", spaceId, title, kind })).id;
type Meta = { tags: string[]; values: Record<string, unknown>; related?: Record<string, Row[]>; relatedSchemas?: Record<string, Field[]> };
const meta = async (pageId: string, as = owner) => ((await pageData(as, pageId)) as { properties: Meta }).properties;
const property = async (input: Record<string, unknown>) => (await act({ action: "property.save", ...input })).id;
const record = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id;

const customers = await page("Kunden", team, "database");
{
  const stored = await database(customers);
  await act({
    action: "database.update",
    pageId: customers,
    version: stored.version,
    views: stored.views,
    fields: [stored.fields[0], { id: "umsatz", name: "Umsatz", type: "number" }, { id: "ort", name: "Ort", type: "text" }],
  });
}
const acme = await record(customers, { title: "Acme", umsatz: 100, ort: "Bonn" });
const zeta = await record(customers, { title: "Zeta", umsatz: 50, ort: "Ulm" });
// Only its creator reads this one.
const secret = await record(customers, { title: "Geheim", umsatz: 1000, ort: "Köln" });
await run("UPDATE rows SET access='private',created_by=? WHERE id=?", owner.id, secret);
const angebot = await page("Angebot");
const leer = await page("Leer");
const kunde = await property({ name: "Kunde", type: "relation", relationPage: customers });
const summe = await property({ name: "Kundenumsatz", type: "rollup", relationField: kunde, rollupField: "umsatz", aggregate: "sum" });
const orte = await property({ name: "Orte", type: "rollup", relationField: kunde, rollupField: "ort", aggregate: "show_original" });

test("a definition names a readable database, a rollup a relation and a fitting calculation", async () => {
  await assert.rejects(property({ name: "Ohne", type: "relation" }), /Relationsziel/);
  await assert.rejects(property({ name: "Falsch", type: "relation", relationPage: angebot }), /Datenbank/);
  await assert.rejects(property({ name: "Ohne", type: "rollup", aggregate: "count" }), /Relation/);
  await assert.rejects(property({ name: "Ohne", type: "rollup", relationField: kunde, rollupField: "ort", aggregate: "sum" }), /Berechnung/);
  await assert.rejects(property({ name: "Ohne", type: "rollup", relationField: kunde, rollupField: "gibtsnicht", aggregate: "sum" }), /Eigenschaft/);
  const def = (await workspaceProperties(wid)).find((d) => d.id === summe)!;
  assert.deepEqual([def.relationField, def.rollupField, def.aggregate], [kunde, "umsatz", "sum"]);
  // Renaming keeps what it reads.
  await act({ action: "property.save", propertyId: summe, name: "Kundenumsatz" });
  assert.equal((await workspaceProperties(wid)).find((d) => d.id === summe)!.aggregate, "sum");
  // Only owners define them, and only over a database they may read.
  await assert.rejects(act({ action: "property.save", name: "X", type: "relation", relationPage: customers }, editor), /Eigentümer|Berechtigung/);
});

test("a page takes one or several records; rollups follow, for each reader", async () => {
  await act({ action: "page.properties", pageId: angebot, values: { Kunde: [acme, secret] } });
  const mine = await meta(angebot);
  assert.deepEqual(mine.values[kunde], [acme, secret]);
  assert.equal(mine.values[summe], 1100);
  assert.deepEqual(mine.related![customers].map((r) => r.cells.title).sort(), ["Acme", "Geheim"]);
  // Only titles go along, no other cell.
  assert.deepEqual(Object.keys(mine.related![customers][0].cells), ["title"]);
  const theirs = await meta(angebot, editor);
  assert.equal(theirs.values[summe], 100);
  assert.deepEqual(theirs.values[orte], ["Bonn"]);
  assert.deepEqual(theirs.related![customers].map((r) => r.cells.title), ["Acme"]);
  assert.ok(!JSON.stringify(theirs).includes("Geheim"));
  const defs = asFields(await workspaceProperties(wid));
  const label = (m: Meta, key: string) => cellLabel(defs.find((f) => f.id === key)!, m.values[key], { fields: defs, related: m.related, schemas: m.relatedSchemas, t: (de) => de });
  assert.equal(label(theirs, kunde), "Acme, Nicht verfügbar");
  assert.equal(label(theirs, orte), "Bonn");
  // The other person adds one: the link they cannot see stays, a new one to
  // a record they cannot read is refused, and so is a record of nowhere.
  await act({ action: "page.properties", pageId: angebot, values: { [kunde]: [acme, secret, zeta] } }, editor);
  assert.equal((await meta(angebot)).values[summe], 1150);
  await act({ action: "page.properties", pageId: angebot, values: { [kunde]: [acme] } }, editor);
  await assert.rejects(act({ action: "page.properties", pageId: angebot, values: { [kunde]: [acme, secret] } }, editor), /fehlt/);
  await assert.rejects(act({ action: "page.properties", pageId: angebot, values: { [kunde]: [id()] } }), /fehlt/);
  await assert.rejects(act({ action: "page.properties", pageId: angebot, values: { [summe]: 3 } }), /automatisch/);
  // The bar shows a rollup with its relation only.
  const list = await workspaceProperties(wid);
  assert.deepEqual(visibleProperties(list, (await meta(angebot)).values).map((d) => d.name), ["Kunde", "Kundenumsatz", "Orte"]);
  assert.deepEqual(visibleProperties(list, (await meta(leer)).values), []);
  assert.deepEqual(visibleProperties(list, {}, [kunde]).map((d) => d.name), ["Kunde", "Kundenumsatz", "Orte"]);
  await act({ action: "page.properties", pageId: angebot, values: { [kunde]: [acme, secret] } });
});

test("the picker offers the readable records of a readable database", async () => {
  const target = async (as: Identity) => (await act({ action: "property.target", databaseId: customers }, as)) as unknown as { rows: Row[]; fields: Field[] };
  assert.deepEqual((await target(owner)).rows.map((r) => r.cells.title), ["Acme", "Zeta", "Geheim"]);
  assert.deepEqual((await target(editor)).rows.map((r) => r.cells.title), ["Acme", "Zeta"]);
  assert.deepEqual((await target(editor)).fields.map((f) => f.id), ["title", "umsatz", "ort"]);
  await assert.rejects(target(await account("Fremd")), /Seite nicht gefunden|Berechtigung/);
});

test("records titled by a linked record go by its name, as each person may read it (#2081)", async () => {
  const visits = await page("Besuche", team, "database");
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Kunde", type: "relation", relationPage: customers }]), visits);
  const open = await record(visits, { title: [acme] }), closed = await record(visits, { title: [secret] });
  const relation = await property({ name: "Besuch", type: "relation", relationPage: visits });
  const def = (await workspaceProperties(wid)).find((d) => d.id === relation)!;
  await act({ action: "page.properties", pageId: leer, values: { Besuch: [open, closed] } });
  for (const [as, name] of [[owner, "Geheim"], [editor, "Nicht verfügbar"]] as const) {
    // The picker, the chips, Markdown.
    const target = (await act({ action: "property.target", databaseId: visits }, as)) as unknown as Meta & { rows: Row[]; fields: Field[] };
    const names = { related: { ...target.related, [visits]: target.rows }, schemas: { ...target.relatedSchemas, [visits]: target.fields } };
    assert.deepEqual(target.rows.map((r) => linkedTitle(r, visits, { ...names, t: (de) => de })), ["Acme", name]);
    const shown = await meta(leer, as);
    assert.deepEqual(shown.related![visits].map((r) => linkedTitle(r, visits, { related: shown.related, schemas: shown.relatedSchemas, t: (de) => de })), ["Acme", name]);
    for (const sent of [target.related, target.relatedSchemas, shown.related]) assert.ok(!JSON.stringify(sent![customers]).includes("umsatz"), "only what names them");
    assert.deepEqual((await metaFrontmatter(leer, () => undefined, as)).Besuch, ["Acme", name]);
    assert.deepEqual((await recordsByName(as, def, wid, ["acme"])).ids, [open]);
    assert.equal((await recordsByName(as, def, wid, ["Geheim"])).ids.length, as === owner ? 1 : 0);
  }
  await act({ action: "property.delete", propertyId: relation });
});

test("a database in a private space: neutral for who cannot open it", async () => {
  const hidden = (await act({ action: "space.create", name: "Chef", private: true })).id;
  await run("UPDATE spaces SET visibility='private' WHERE id=?", hidden);
  const deals = await page("Deals", hidden, "database");
  const deal = await record(deals, { title: "Fusion" });
  const relation = await property({ name: "Deal", type: "relation", relationPage: deals });
  const count = await property({ name: "Deals", type: "rollup", relationField: relation, aggregate: "count" });
  await act({ action: "page.properties", pageId: angebot, values: { Deal: [deal] } });
  assert.equal((await meta(angebot)).values[count], 1);
  const theirs = await meta(angebot, editor);
  assert.equal(theirs.values[count], "#ACCESS");
  assert.equal(theirs.related?.[deals], undefined);
  assert.ok(!JSON.stringify(theirs).includes("Fusion"));
  await assert.rejects(act({ action: "property.target", databaseId: deals }, editor));
  await assert.rejects(act({ action: "page.properties", pageId: leer, values: { Deal: [deal] } }, editor));
  // Keeping or clearing it is theirs, like every value of the page.
  await act({ action: "page.properties", pageId: angebot, values: { Deal: [deal] } }, editor);
  assert.deepEqual(await metaFrontmatter(angebot, () => undefined, editor), { Kunde: ["Acme"], Kundenumsatz: 100, Orte: "Bonn" });
  await act({ action: "property.delete", propertyId: relation });
  // The rollup is left without its relation and no longer shown.
  assert.equal((await meta(angebot)).values[count], "#RELATION");
  await act({ action: "property.delete", propertyId: count });
});

test("search, collections and query blocks filter by what the reader sees", async () => {
  const hits = async (q: string, as = owner) => (await searchWorkspace(as, wid, q)).map((h) => h.id);
  assert.deepEqual(await hits("Kunde:acme"), [angebot]);
  assert.deepEqual(await hits("Kunde:Geheim"), [angebot]);
  assert.deepEqual(await hits("Kunde:Geheim", editor), []);
  assert.deepEqual(await hits("Kunde:*", editor), [angebot]);
  assert.deepEqual(await hits("Kundenumsatz:>500"), [angebot]);
  assert.deepEqual(await hits("Kundenumsatz:>500", editor), []);
  assert.deepEqual(await hits("Orte:bonn", editor), [angebot]);
  // No name of a record in the page's own index entry.
  assert.equal((await hits("Geheim", editor)).length, 0);
  const query = async (q: string, as = owner) => (await evaluateQuery(as, wid, q, { types: ["document"], values: ["Kunde", "Kundenumsatz"] })).items;
  assert.deepEqual((await query("Kunde:Acme")).map((i) => [i.pageId, i.shown!.Kunde, i.values!.Kundenumsatz]), [[angebot, "Acme, Geheim", "1100"]]);
  assert.deepEqual((await query("Kunde:Acme", editor)).map((i) => [i.shown!.Kunde, i.values!.Kundenumsatz]), [["Acme, Nicht verfügbar", "100"]]);
  assert.deepEqual(await query("Kunde:Geheim", editor), []);
  assert.deepEqual((await query("Kundenumsatz:1000..2000")).map((i) => i.pageId), [angebot]);
  assert.ok((await query("Kunde:-")).some((i) => i.pageId === leer));
});

test("Markdown: titles out, titles and ids in, hidden links stay", async () => {
  assert.deepEqual(await metaFrontmatter(angebot, () => undefined, owner), { Kunde: ["Acme", "Geheim"], Kundenumsatz: 1100, Orte: "Bonn, Köln" });
  // What an AI or an emergency contact gets names none.
  assert.deepEqual(await metaFrontmatter(angebot, () => undefined), {});
  const row = (await one("SELECT * FROM pages WHERE id=?", angebot)) as never;
  await syncMetaFromFrontmatter(editor, row, { Kunde: ["zeta"] });
  assert.deepEqual((await meta(angebot)).values[kunde], [zeta, secret]);
  await syncMetaFromFrontmatter(owner, row, { Kunde: ["Acme", "Geheim"] });
  assert.deepEqual((await meta(angebot)).values[kunde], [acme, secret]);
});

test("AI assistants name records by title or id", async () => {
  const set = async (value: unknown, as = owner) => (await setPageProperties(as, { pageId: leer, properties: { Kunde: value } })) as { properties: Record<string, unknown>; availableProperties: Record<string, unknown>[] };
  const answer = await set(["zeta", acme]);
  assert.deepEqual(answer.properties, { Kunde: ["Zeta", "Acme"], Kundenumsatz: 150, Orte: "Bonn, Ulm" });
  assert.deepEqual(answer.availableProperties.find((p) => p.name === "Kunde"), { name: "Kunde", type: "relation", database: customers });
  assert.equal(answer.availableProperties.find((p) => p.name === "Kundenumsatz")!.automatic, true);
  await assert.rejects(set(["Geheim"], editor), /no record with this title/);
  const twin = await record(customers, { title: "Zeta" });
  await assert.rejects(set(["Zeta", "Zeta", "Nichts"]), /no record/);
  await act({ action: "page.properties", pageId: leer, values: { Kunde: null } });
  await assert.rejects(set(["Zeta"]), /several records/);
  await run("DELETE FROM rows WHERE id=?", twin);
  const target = (await one("SELECT * FROM pages WHERE id=?", leer)) as never;
  const plan = await frontmatterPlan(editor, target, "---\nKunde: [Acme, Geheim]\nKundenumsatz: 5\n---\nText");
  assert.deepEqual(plan.values, { [kunde]: [acme] });
  assert.match(plan.notes.join(" "), /no record with this title: Geheim/);
});

test("templates bring relations and rollups; the dialog names the records", async () => {
  const template = (await act({ action: "template.save", pageId: angebot, name: "Angebot", private: false })).id;
  const fields = async (as: Identity) => ((await act({ action: "template.properties", templateId: template, spaceId: team }, as)) as unknown as { properties: { name: string; value: unknown; relationPage?: string; related?: Record<string, Row[]> }[] }).properties;
  const own = await fields(editor);
  assert.deepEqual(own.map((p) => p.name), ["Kunde"]);
  assert.deepEqual([own[0].relationPage, own[0].related![customers].map((r) => r.cells.title)], [customers, ["Acme"]]);
  const made = (await act({ action: "page.create", spaceId: team, templateId: template, properties: { [kunde]: [zeta] } }, editor)).id;
  assert.equal((await meta(made)).values[summe], 50);
  const plain = (await act({ action: "page.create", spaceId: team, templateId: template }, editor)).id;
  assert.deepEqual((await meta(plain)).values[kunde], [acme, secret]);
});

test("copies and moves between spaces keep the link; the copied relation brings its rollups", async () => {
  const [a, b] = [(await act({ action: "space.create", name: "A" })).id, (await act({ action: "space.create", name: "B" })).id];
  const partner = await property({ name: "Partner", type: "relation", relationPage: customers, spaceId: a });
  await property({ name: "Partnerzahl", type: "rollup", relationField: partner, aggregate: "count", spaceId: a });
  const source = await page("Projekt", a);
  await act({ action: "page.properties", pageId: source, values: { Partner: [acme], Kunde: [zeta] } });
  const copy = (await act({ action: "page.duplicate", pageId: source })).id;
  assert.deepEqual([(await meta(copy)).values[partner], (await meta(copy)).values[kunde]], [[acme], [zeta]]);
  await act({ action: "page.move", pageId: source, spaceId: b, meta: "copy" });
  const there = (await workspaceProperties(wid)).filter((d) => d.spaceId === b);
  assert.deepEqual(there.map((d) => [d.name, d.type]).sort(), [["Partner", "relation"], ["Partnerzahl", "rollup"]]);
  const moved = await meta(source);
  assert.equal(moved.values[there.find((d) => d.type === "rollup")!.id], 1);
  // A template of A used in B creates neither twice.
  const template = (await act({ action: "template.save", pageId: copy, name: "Projekt", private: false, spaceId: a })).id;
  const used = (await act({ action: "page.create", spaceId: b, templateId: template, meta: "auto" })).id;
  assert.deepEqual((await meta(used)).values[there.find((d) => d.type === "relation")!.id], [acme]);
  assert.equal((await workspaceProperties(wid)).filter((d) => d.spaceId === b).length, 2);
});

test("a workspace archive restores relations to the restored records", async () => {
  const other = await createWorkspace(owner.id, "Neu");
  await importArchive(owner, other, Buffer.from((await exportArchive(owner, wid)) as Uint8Array));
  const defs = await workspaceProperties(other);
  const relation = defs.find((d) => d.name === "Kunde")!;
  const database = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Kunden' AND kind='database'", other))!.id;
  assert.equal(relation.relationPage, database);
  const rollup = defs.find((d) => d.name === "Kundenumsatz")!;
  assert.deepEqual([rollup.relationField, rollup.rollupField, rollup.aggregate], [relation.id, "umsatz", "sum"]);
  const restored = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Angebot'", other))!.id;
  assert.equal((await meta(restored)).values[rollup.id], 1100);
  assert.equal((await all("SELECT 1 FROM page_property_defs WHERE workspace_id=? AND name='Kunde'", other)).length, 1);
});

test("changing the database or the type drops values that no longer fit", async () => {
  const others = await page("Andere", team, "database");
  await act({ action: "property.save", propertyId: kunde, name: "Kunde", type: "relation", relationPage: others });
  assert.equal((await meta(angebot)).values[kunde], undefined);
  await act({ action: "property.save", propertyId: kunde, name: "Kunde", type: "text" });
  assert.equal((await meta(angebot)).values[summe], "#RELATION");
  assert.equal((await one<{ config: string | null }>("SELECT config FROM page_property_defs WHERE id=?", kunde))!.config, null);
});
