// "New" with a view's own record template (#2004): which one it uses, that a
// deleted one counts as none, what it may write, and that copies, versions
// and linked views keep it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, View } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-view-template-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const api = await import("../lib/api");
const { ownTemplate, viewTemplate } = await import("../lib/view-template");
const { view: viewSchema } = await import("../lib/database-schema");
const { linkedViewsSchema, availableLinkedViews } = await import("../lib/linked-views");
const { exportArchive, importArchive } = await import("../lib/archive");
const { remapViewReferences } = await import("../lib/view-references");
const { databaseSnapshot } = await import("../lib/database-operations");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
type Result = { id: string } & Record<string, unknown>;
const owner = await account("Olga"),
  editor = await account("Eddi");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const act = async (input: Record<string, unknown>, as = owner) => (await api.command(as, input)) as Result;
const team = (await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const db = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Aufgaben", kind: "database", databaseKind: "empty" })).id;
const d = await api.database(db);
const title = d.fields[0];
const setViews = async (views: View[], fields = undefined as unknown) => {
  const now = await api.database(db);
  await act({ action: "database.update", pageId: db, version: now.version, fields: fields ?? now.fields, views });
};
await setViews(d.views, [title, { id: "kind", name: "Art", type: "text" }, { id: "salary", name: "Gehalt", type: "number", access: { read: "owners", write: "owners" } }]);
const template = async (name: string, cells: Record<string, unknown>) => {
  const row = (await act({ action: "row.create", pageId: db, cells: { [title.id]: name, ...cells } })).id;
  const tid = (await act({ action: "row.template.save", pageId: db, rowId: row, name })).id;
  await act({ action: "row.delete", pageId: db, rowId: row, version: (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!.version });
  return tid;
};
const bug = await template("Fehler", { kind: "bug", salary: 5 }),
  idea = await template("Idee", { kind: "idea" });
const base = { id: "all", name: "Alle", type: "table", filters: [], sorts: [] } as unknown as View;
const cellsOf = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);

test("the view's default goes before the database's; a deleted one counts as none", () => {
  const list = [{ id: bug, name: "Fehler", is_default: 1 }, { id: idea, name: "Idee", is_default: 0 }];
  assert.equal(viewTemplate({}, list)?.id, bug);
  assert.equal(viewTemplate({ template: idea }, list)?.id, idea);
  assert.equal(ownTemplate({}, list), undefined);
  assert.equal(viewTemplate({ template: id() }, list)?.id, bug);
  assert.equal(viewTemplate({ template: id() }, [list[1]]), undefined);
  assert.equal(viewTemplate({ template: idea }, undefined), undefined);
});

test("every view type and linked views carry it; anything but an id is refused", () => {
  for (const type of ["table", "board", "calendar", "gallery", "list", "timeline", "feed", "checklist"])
    assert.equal(viewSchema.parse({ ...base, type, template: idea }).template, idea, type);
  assert.equal(viewSchema.safeParse({ ...base, template: "x" }).success, false);
  const linked = linkedViewsSchema.parse([{ ...base, template: idea }]) as View[];
  assert.equal(availableLinkedViews(linked, d.fields, [])[0].template, idea);
});

test("it is stored with the view, and only by who may change the view", async () => {
  await setViews([{ ...base, template: idea }]);
  assert.equal((await api.database(db)).views[0].template, idea);
  const viewer = await account("Vera");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const now = await api.database(db);
  await assert.rejects(act({ action: "database.update", pageId: db, version: now.version, fields: now.fields, views: [base] }, viewer));
  assert.equal((await api.database(db)).views[0].template, idea);
});

test("a record from it follows the property rules, a deleted template leaves it empty", async () => {
  const made = (await act({ action: "row.create", pageId: db, cells: {}, templateId: bug, templateOptional: true }, editor)).id;
  const cells = await cellsOf(made);
  assert.equal(cells.kind, "bug");
  assert.equal(cells.salary, undefined);
  const gone = id();
  await assert.rejects(act({ action: "row.create", pageId: db, cells: {}, templateId: gone }), /Datensatzvorlage nicht gefunden/);
  const empty = (await act({ action: "row.create", pageId: db, cells: { [title.id]: "Leer" }, templateId: gone, templateOptional: true })).id;
  assert.equal((await cellsOf(empty)).kind, undefined);
  // A template of another database is none of this one either.
  const other = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Andere", kind: "database", databaseKind: "empty" })).id;
  const there = (await act({ action: "row.create", pageId: other, cells: {}, templateId: bug, templateOptional: true })).id;
  assert.equal((await cellsOf(there)).kind, undefined);
});

const names = async (page: string) => {
  const own = (await api.database(page)).views[0].template;
  return (await one<{ name: string }>("SELECT name FROM row_templates WHERE id=? AND page_id=?", own ?? "", page))?.name;
};

test("a copy, a page template, an archive and an older version keep it", async () => {
  const copy = (await act({ action: "page.duplicate", pageId: db })).id;
  assert.equal(await names(copy), "Idee");
  assert.notEqual((await api.database(copy)).views[0].template, idea);

  const saved = (await act({ action: "template.save", pageId: db, name: "Aufgaben", description: "", category: "", visibility: "workspace" })).id;
  const fresh = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Neu", templateId: saved })).id;
  assert.equal(await names(fresh), "Idee");

  const snapshot = await databaseSnapshot(owner, (await one("SELECT * FROM pages WHERE id=?", db)) as never);
  await act({ action: "row.template.delete", pageId: db, templateId: idea });
  assert.equal(await names(db), undefined);
  await act({ action: "snapshot.restore", pageId: db, snapshotId: snapshot });
  assert.equal(await names(db), "Idee");

  const { pageIds } = await importArchive(owner, await createWorkspace(owner.id, "Kopie"), await exportArchive(owner, wid));
  assert.equal(await names(pageIds[db]), "Idee");
});

test("a linked view of a copied database names the copied template", () => {
  const [mapped] = remapViewReferences([{ ...base, template: idea }], d.fields, new Map([[idea, bug]]));
  assert.equal(mapped.template, bug);
  // Of a database that is not copied: still its template.
  assert.equal(remapViewReferences([{ ...base, template: idea }], d.fields, new Map())[0].template, idea);
});
