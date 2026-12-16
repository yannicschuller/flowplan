// A removed property's values leave the records with it (modules/databases/removed-field-
// values.ts): a value behind a read rule stays unreadable to people outside
// the rule once the property is gone – in windows, the search and public
// links – and "Rückgängig" brings it back from the version kept first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Field, Identity, Page, View } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-removed-values-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { windowRows } = await import("../modules/api/row-window");
const { sharedContent } = await import("../modules/publishing/shared-content");
const { publicFile } = await import("../modules/publishing/publication");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { undoFor } = await import("../modules/app-shell/undo");
const { stripCells } = await import("../modules/record-access/field-access");
const { versionHtml } = await import("../modules/document-model/version-payload");
const { dataSteps, REMOVED_PROPERTY_VALUES_STEP } = await import("../modules/api/data-steps");
const { storedObject } = await import("../modules/shared/stored-object");
const { storedFieldsSchema } = await import("../modules/shared/stored-fields");
const { createdResult } = await import("./helpers/created-result");
const { tokenResult } = await import("./helpers/token-result");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}-${uid}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false } satisfies Identity;
}
const owner = await person("Ana"),
  editor = await person("Ben"),
  viewer = await person("Cara");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;

async function newDatabase(title: string, fields: Field[]) {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields });
  return pageId;
}
async function setFields(user: Identity, pageId: string, fields: Field[], extra: { restoreValues?: boolean } = {}) {
  const d = await database(pageId);
  await command(user, { action: "database.update", pageId, version: d.version, views: d.views, fields, ...extra });
}
const cellsOf = async (user: Identity, pageId: string) => {
  const window = await windowRows(user, pageId, { all: true });
  assert.ok("rows" in window);
  return window.rows.map((r) => r.cells);
};
const found = async (user: Identity, pageId: string, query: string) =>
  (await windowRows(user, pageId, { view: (await database(pageId)).views[0].id, query })).total;
const stored = async (pageId: string) =>
  (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => storedObject.parse(JSON.parse(r.cells)));
const versionSchema = z.looseObject({ database: z.looseObject({ fields: storedFieldsSchema }), rows: z.array(z.looseObject({ cells: storedObject })) });
const trashedCells = z.looseObject({ row: z.looseObject({ cells: z.union([z.string(), storedObject]) }) });
const uploaded = z.looseObject({ id: z.string(), url: z.string() });
const sharedFiles = z.looseObject({ files: z.array(z.looseObject({ name: z.string() })) });
const httpStatus = z.looseObject({ status: z.number().optional() });

const TITLE: Field = { id: "title", name: "Name", type: "text" };
const SECRET: Field = { id: "secret", name: "Gehalt", type: "text", access: { read: "owners" } };

test("a removed owners-only property's values reach no editor or viewer: windows, search", async () => {
  const pageId = await newDatabase("Personal", [TITLE, SECRET]);
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "Alice", secret: "zebra-salary-9000" }, { title: "Bob", secret: "other" }] });
  for (const reader of [editor, viewer]) {
    assert.deepEqual(await cellsOf(reader, pageId), [{ title: "Alice" }, { title: "Bob" }]);
    assert.equal(await found(reader, pageId, "zebra"), 0);
  }
  await setFields(owner, pageId, [TITLE]);
  for (const reader of [editor, viewer, owner]) {
    assert.deepEqual(await cellsOf(reader, pageId), [{ title: "Alice" }, { title: "Bob" }]);
    assert.equal(await found(reader, pageId, "zebra"), 0);
  }
  // Gone from the records; the version kept before holds them.
  assert.deepEqual(await stored(pageId), [{ title: "Alice" }, { title: "Bob" }]);
  const latest = (await one<{ html: string | null; html_gzip: Uint8Array | null }>(
    "SELECT html,html_gzip FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 1",
    pageId,
  ))!;
  const version = versionSchema.parse(JSON.parse(versionHtml(latest)));
  assert.ok(version.database.fields.some((f) => f.id === "secret"));
  assert.deepEqual(version.rows.map((r) => r.cells.secret), ["zebra-salary-9000", "other"]);
});

test("undo of the removal brings the values back – with the rule, not without it", async () => {
  const pageId = await newDatabase("Personal 2", [TITLE, SECRET]);
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "Alice", secret: "zebra-salary-9000" }] });
  const before = await database(pageId);
  const removal = { action: "database.update", pageId, version: before.version, views: before.views, fields: [TITLE] };
  await command(owner, removal);
  assert.deepEqual(await stored(pageId), [{ title: "Alice" }]);
  // Someone else brings a property of that id back without the rule: no values.
  const unruled: Field = { id: "secret", name: "Gehalt", type: "text" };
  await setFields(editor, pageId, [TITLE, unruled], { restoreValues: true });
  assert.deepEqual(await stored(pageId), [{ title: "Alice" }]);
  assert.deepEqual(await cellsOf(editor, pageId), [{ title: "Alice" }]);
  await setFields(owner, pageId, [TITLE]);
  // The undo the app offers (modules/app-shell/undo.ts) restores the property as it was.
  const boot = await bootstrap(owner, wid);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  assert.ok(page);
  const plan = undoFor(removal, { boot, data: { page, database: before } });
  assert.ok(plan);
  const now = await database(pageId);
  for (const c of plan.commands({ boot, data: { page, database: now } })) {
    assert.equal(c.restoreValues, true);
    await command(owner, c);
  }
  assert.deepEqual(await stored(pageId), [{ title: "Alice", secret: "zebra-salary-9000" }]);
  // Still behind its rule.
  assert.deepEqual(await cellsOf(editor, pageId), [{ title: "Alice" }]);
  assert.deepEqual(await cellsOf(owner, pageId), [{ title: "Alice", secret: "zebra-salary-9000" }]);
});

const uploadFields = (entries: Record<string, string>) => {
  const map = new Map(Object.entries(entries));
  return { get: (k: string) => map.get(k), has: (k: string) => map.has(k) };
};
async function upload(pageId: string, name: string) {
  const uploads = join(dir, "uploads");
  mkdirSync(uploads, { recursive: true });
  const content = "%PDF-1.4 dummy\n";
  const path = join(uploads, `incoming-${randomUUID()}`);
  writeFileSync(path, content);
  return uploaded.parse(await acceptUpload(owner, uploadFields({ pageId }), {
    name,
    type: "application/pdf",
    path,
    size: Buffer.byteLength(content),
    head: Buffer.from(content).subarray(0, 64),
  }));
}
const fileShown = async (token: string, fileId: string) => {
  try {
    await publicFile(token, fileId);
    return true;
  } catch (e) {
    assert.equal(httpStatus.parse(e).status, 404);
    return false;
  }
};
const listed = async (token: string, pageId: string) => sharedFiles.parse(await sharedContent(token, pageId)).files.map((f) => f.name);

test("files of a removed read-restricted files property stay off share links and the publication", async () => {
  const CONTRACT: Field = { id: "contract", name: "Vertrag", type: "files", access: { read: "owners" } };
  const OPEN: Field = { id: "open", name: "Anhang", type: "files" };
  const pageId = await newDatabase("Verträge", [TITLE, CONTRACT, OPEN]);
  const secret = await upload(pageId, "contract-dummy.pdf"),
    open = await upload(pageId, "flyer-dummy.pdf");
  const row = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "Alice" } }));
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))!.version;
  await command(owner, { action: "row.update", pageId, rowId: row.id, version, cells: { contract: [secret.url], open: [open.url] } });
  const link = tokenResult(await command(owner, { action: "share.create", pageId, role: "viewer", name: "Link" })).token;
  await command(owner, { action: "page.publish", pageId, enabled: true });
  const publication = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", pageId))!.public_token;
  for (const token of [link, publication]) {
    assert.equal(await fileShown(token, secret.id), false);
    assert.deepEqual(await listed(token, pageId), ["flyer-dummy.pdf"]);
  }
  await setFields(owner, pageId, [TITLE, OPEN]);
  for (const token of [link, publication]) {
    assert.equal(await fileShown(token, secret.id), false);
    assert.equal(await fileShown(token, open.id), true);
    assert.deepEqual(await listed(token, pageId), ["flyer-dummy.pdf"]);
  }
  // Left behind by an earlier version (before the data step): still not shown.
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Alice", open: [open.url], contract: [secret.url] }), row.id);
  for (const token of [link, publication]) {
    assert.equal(await fileShown(token, secret.id), false);
    assert.deepEqual(await listed(token, pageId), ["flyer-dummy.pdf"]);
  }
});

test("cells of no property left by earlier versions: not read, not searched, dropped by the data step", async () => {
  const pageId = await newDatabase("Alt", [TITLE]);
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "Alice" }] });
  const rowId = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pageId))!.id;
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Alice", gone: "zebra-salary-9000" }), rowId);
  await run(
    "INSERT INTO row_templates(id,page_id,name,cells,html) VALUES(?,?,?,?,?)",
    id(),
    pageId,
    "Vorlage",
    JSON.stringify({ title: "", gone: "zebra" }),
    "",
  );
  for (const reader of [editor, viewer])
    for (const query of ["zebra", "salary"]) assert.equal(await found(reader, pageId, query), 0);
  assert.deepEqual(stripCells({ title: "Alice", gone: "x" }, new Set(), [TITLE]), { title: "Alice" });
  assert.equal(stripCells(JSON.stringify({ title: "A", gone: "x", hidden: 1 }), new Set(["hidden"]), [TITLE, { id: "hidden" }]), JSON.stringify({ title: "A" }));
  // The one-time step.
  const step = dataSteps().find((s) => s.name === REMOVED_PROPERTY_VALUES_STEP)!;
  await step.run();
  assert.deepEqual(await stored(pageId), [{ title: "Alice" }]);
  assert.deepEqual(
    (await all<{ cells: string }>("SELECT cells FROM row_templates WHERE page_id=?", pageId)).map((t) => JSON.parse(t.cells)),
    [{ title: "" }],
  );
});

test("record templates and records in the trash lose a removed property's values too", async () => {
  const pageId = await newDatabase("Vorlagen", [TITLE, SECRET]);
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "Alice", secret: "zebra" }, { title: "Bob", secret: "zebra-2" }] });
  await run("INSERT INTO row_templates(id,page_id,name,cells,html) VALUES(?,?,?,?,?)", id(), pageId, "Vorlage", JSON.stringify({ secret: "zebra-3" }), "");
  const bob = (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)).find((r) => JSON.parse(r.cells).title === "Bob")!;
  await command(owner, { action: "row.delete", pageId, rowId: bob.id });
  await setFields(owner, pageId, [TITLE]);
  const views: View[] = (await database(pageId)).views;
  assert.ok(views.length);
  assert.deepEqual((await all<{ cells: string }>("SELECT cells FROM row_templates WHERE page_id=?", pageId)).map((t) => JSON.parse(t.cells)), [{}]);
  const trash = (await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", bob.id))!;
  const cells = trashedCells.parse(JSON.parse(trash.payload)).row.cells;
  const text = z.string().safeParse(cells);
  assert.deepEqual(text.success ? JSON.parse(text.data) : cells, { title: "Bob" });
  await command(owner, { action: "row.trash.restore", trashId: bob.id });
  assert.deepEqual((await stored(pageId)).map((c) => c.secret), [undefined, undefined]);
});
