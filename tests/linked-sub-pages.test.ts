// "Show with the sub-pages" of a relation (#2013, lib/linked-sub-pages.ts):
// its linked records below the sub-pages of a record or page – display only,
// each reader's own records, kept in copies, templates and archives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../lib/types";
import { linkedPages, NOTHING_LINKED, sameLinked } from "../lib/linked-pages";
import { cleanShowWithSubPages, linkedSubPageGroups, MAX_SUBPAGE_FOLDS, parseSubPageFolds, withSubPageFold } from "../lib/linked-sub-pages";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-linked-sub-pages-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { exportArchive, importArchive } = await import("../lib/archive");
const { workspaceProperties } = await import("../lib/page-properties-server");

const THREADS = "11111111-1111-4111-8111-111111111111",
  LOG = "22222222-2222-4222-8222-222222222222",
  WAR = "33333333-3333-4333-8333-333333333333";
const threads: Field = { id: "threads", name: "Threads", type: "relation", relationPage: THREADS, showWithSubPages: true };
const related = { [THREADS]: [{ id: LOG, icon: "📜", cells: { title: "Changelog" } }, { id: WAR, cells: { title: "War" } }] };
const titles = (fields: Field[], cells: Record<string, unknown>, pref: "all" | "unlinked" | "hide" = "all", linked = NOTHING_LINKED) =>
  linkedSubPageGroups(fields, cells, related, pref, linked).map((g) => [g.name, ...g.records.map((r) => r.title)]);

test("a group per relation with the switch, in the order of the relation", () => {
  assert.deepEqual(linkedSubPageGroups([threads], { threads: [WAR, LOG] }, related, "all", NOTHING_LINKED), [
    { id: "threads", name: "Threads", pageId: THREADS, records: [{ id: WAR, icon: "", title: "War" }, { id: LOG, icon: "📜", title: "Changelog" }] },
  ]);
  const second = { ...threads, id: "more", name: "More" };
  assert.deepEqual(titles([threads, second], { threads: [LOG], more: [WAR] }), [["Threads", "Changelog"], ["More", "War"]]);
  // Without the switch, without a value, for the parent record or another type: nothing.
  assert.deepEqual(titles([{ ...threads, showWithSubPages: undefined }], { threads: [LOG] }), []);
  assert.deepEqual(titles([{ ...threads, parent: true }], { threads: [LOG] }), []);
  assert.deepEqual(titles([{ ...threads, type: "text" }], { threads: [LOG] }), []);
  assert.deepEqual(titles([threads], {}), []);
});

test("a record the reader may not read is neither listed nor counted", () => {
  const hidden = "99999999-9999-4999-8999-999999999999";
  assert.deepEqual(titles([threads], { threads: [hidden, LOG] }), [["Threads", "Changelog"]]);
  assert.deepEqual(titles([threads], { threads: [hidden] }), []);
  assert.deepEqual(linkedSubPageGroups([threads], { threads: [LOG] }, {}, "all", NOTHING_LINKED), []);
});

test("the sub-page list setting counts for them", () => {
  const text = linkedPages(`<p><a href="#page=${THREADS}&amp;row=${LOG.toUpperCase()}">Changelog</a></p>`);
  assert.deepEqual([...text.rows], [LOG]);
  assert.equal(text.ids.size, 0);
  assert.equal(sameLinked(text, NOTHING_LINKED), false);
  assert.deepEqual(titles([threads], { threads: [LOG, WAR] }, "unlinked", text), [["Threads", "War"]]);
  assert.deepEqual(titles([threads], { threads: [LOG] }, "unlinked", text), []);
  assert.deepEqual(titles([threads], { threads: [LOG] }, "all", text), [["Threads", "Changelog"]]);
  assert.deepEqual(titles([threads], { threads: [LOG] }, "hide"), []);
  // A sub-pages block lists the sub-pages, not the linked records.
  assert.deepEqual(titles([threads], { threads: [WAR] }, "unlinked", linkedPages(`<div data-sub-pages="{}"></div>`)), [["Threads", "War"]]);
});

test("folds: read leniently, one entry per group, bounded", () => {
  assert.deepEqual(parseSubPageFolds(null), []);
  assert.deepEqual(parseSubPageFolds("{broken"), []);
  assert.deepEqual(parseSubPageFolds('["a",1,"b"]'), ["a", "b"]);
  assert.deepEqual(withSubPageFold(["a", "b"], "a", true), ["b", "a"]);
  assert.deepEqual(withSubPageFold(["a", "b"], "a", false), ["b"]);
  assert.equal(withSubPageFold(Array.from({ length: MAX_SUBPAGE_FOLDS }, (_, i) => `${i}`), "x", true).length, MAX_SUBPAGE_FOLDS);
});

test("the switch is kept on relations only", () => {
  const fields: Field[] = [{ ...threads }, { ...threads, id: "p", parent: true }, { ...threads, id: "t", type: "text" }, { ...threads, id: "off", showWithSubPages: false }];
  cleanShowWithSubPages(fields);
  assert.deepEqual(fields.map((f) => "showWithSubPages" in f), [true, false, false, false]);
});

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("owner"),
  editor = await person("editor");
const wid = await createWorkspace(owner.id, "World");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>, as = owner) => (await command(as, { workspaceId: wid, ...input })) as { id: string } & Record<string, unknown>;
const make = async (title: string, kind = "database") => (await act({ action: "page.create", spaceId: space, title, kind })).id;
type Data = { database: { fields: Field[]; views: unknown[]; version: number }; rows: Row[]; related: Record<string, Row[]> };
const data = async (pageId: string, as = owner) => (await pageData(as, pageId)) as unknown as Data;
const save = async (pageId: string, change: (fields: Field[]) => Field[]) => {
  const { fields, views, version } = (await data(pageId)).database;
  await act({ action: "database.update", pageId, version, views, fields: change(fields) });
};
const narrative = await make("Narrative threads"),
  cities = await make("Settlements");
await save(cities, (fields) => [fields[0], { ...threads, relationPage: narrative }]);
const log = (await act({ action: "row.create", pageId: narrative, cells: { title: "Changelog" } })).id,
  secret = (await act({ action: "row.create", pageId: narrative, cells: { title: "Secret plot" } })).id;
await run("UPDATE rows SET access='private',created_by=? WHERE id=?", owner.id, secret);
const city = (await act({ action: "row.create", pageId: cities, cells: { title: "Crestvale", threads: [log, secret] } })).id;
const switchOf = async (pageId: string) => (await data(pageId)).database.fields.find((f) => f.type === "relation")?.showWithSubPages;
const shown = async (as: Identity) => {
  const d = await data(cities, as);
  return linkedSubPageGroups(d.database.fields, d.rows.find((r) => r.id === city)!.cells, d.related, "all", NOTHING_LINKED).map((g) => [g.name, ...g.records.map((r) => r.title)]);
};

test("a record's list holds what each reader may read; nothing is moved", async () => {
  assert.equal(await switchOf(cities), true);
  assert.deepEqual(await shown(owner), [["Threads", "Changelog", "Secret plot"]]);
  assert.deepEqual(await shown(editor), [["Threads", "Changelog"]]);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", log))!.page_id, narrative);
});

test("off and another type drop it; a copy and an archive keep it", async () => {
  const copy = (await act({ action: "page.duplicate", pageId: cities })).id;
  assert.equal(await switchOf(copy), true);
  await save(copy, (fields) => fields.map((f) => (f.type === "relation" ? { ...f, showWithSubPages: false } : f)));
  assert.equal(await switchOf(copy), undefined);
  await save(copy, (fields) => fields.map((f) => (f.type === "relation" ? ({ ...f, type: "text", showWithSubPages: true } as Field) : f)));
  assert.ok(!JSON.stringify((await data(copy)).database.fields).includes("showWithSubPages"));
});

test("a page's relation: saved, kept by a rename, switched off, brought along", async () => {
  const property = async (input: Record<string, unknown>) => (await act({ action: "property.save", ...input })).id;
  const def = async (workspace = wid) => (await workspaceProperties(workspace)).find((d) => d.type === "relation");
  const relation = await property({ name: "Threads", type: "relation", relationPage: narrative, showWithSubPages: true });
  await property({ propertyId: relation, name: "Story threads" });
  assert.equal((await def())!.showWithSubPages, true);
  const notes = await make("Notes", "document");
  await act({ action: "page.properties", pageId: notes, values: { [relation]: [log, secret] } });
  const groups = async (as: Identity) => {
    const { properties: meta } = (await pageData(as, notes)) as unknown as { properties: { values: Record<string, unknown>; related: Record<string, Row[]> } };
    return linkedSubPageGroups(await workspaceProperties(wid), meta.values, meta.related, "all", NOTHING_LINKED).map((g) => g.records.map((r) => r.title));
  };
  assert.deepEqual(await groups(owner), [["Changelog", "Secret plot"]]);
  assert.deepEqual(await groups(editor), [["Changelog"]]);
  // An archive brings the switch of both kinds of property.
  const other = await createWorkspace(owner.id, "Elsewhere");
  await importArchive(owner, other, Buffer.from((await exportArchive(owner, wid)) as Uint8Array));
  assert.equal((await def(other))!.showWithSubPages, true);
  const restored = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Settlements'", other))!.id;
  assert.equal(await switchOf(restored), true);
  await property({ propertyId: relation, name: "Story threads", showWithSubPages: false });
  assert.equal((await def())!.showWithSubPages, undefined);
  await property({ propertyId: relation, name: "Story threads", showWithSubPages: true });
  await property({ propertyId: relation, name: "Story threads", type: "text" });
  assert.ok(!JSON.stringify(await workspaceProperties(wid)).includes("showWithSubPages"));
});
