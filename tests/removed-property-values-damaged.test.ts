// "Rückgängig" after removing a property with damaged versions of the
// database (modules/databases/removed-field-values.ts, restoreRemovedValues):
// a version whose bytes do not unpack is passed over for the next one, and
// the newest version that defines the property settles it even when its
// records do not parse – no older value comes back as the current one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-removed-values-damaged-"));
const { id, one, run } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { restoreRemovedValues } = await import("../modules/databases/removed-field-values");
const { storedObject } = await import("../modules/shared/stored-object");
const { createdResult } = await import("./helpers/created-result");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(ana.id, "Firma");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const title = { id: "title", name: "Name", type: "text" } satisfies Field;
const removed = { id: "p", name: "Preis", type: "text" } satisfies Field;

async function withRecord() {
  const pageId = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Kunden", kind: "database" })).id;
  const rowId = id();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", rowId, pageId, JSON.stringify({ title: "A" }), 0, ana.id);
  return { pageId, rowId };
}
async function version(pageId: string, at: string, html: string | null, gzip: Uint8Array | null = null) {
  await run("INSERT INTO snapshots(id,page_id,html,html_gzip,title,created_by,created_at) VALUES(?,?,?,?,?,?,?)", id(), pageId, html, gzip, "Kunden", ana.id, at);
}
const oldVersion = (rowId: string) => JSON.stringify({ database: { fields: [title, removed] }, rows: [{ id: rowId, cells: { title: "A", p: "alt" } }] });
const cells = async (rowId: string) => storedObject.parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))?.cells ?? "{}"));

test("a version whose bytes do not unpack is passed over for the next one", async () => {
  const { pageId, rowId } = await withRecord();
  await version(pageId, "2026-01-01 10:00:00", oldVersion(rowId));
  await version(pageId, "2026-01-02 10:00:00", null, new TextEncoder().encode("not gzip"));
  assert.equal(await restoreRemovedValues(pageId, [title], [title, removed]), 1);
  assert.equal((await cells(rowId)).p, "alt");
});

test("the newest version defining the property settles it, also when its records do not parse", async () => {
  const { pageId, rowId } = await withRecord();
  await version(pageId, "2026-01-01 10:00:00", oldVersion(rowId));
  await version(pageId, "2026-01-02 10:00:00", JSON.stringify({ database: { fields: [title, removed] }, rows: null }));
  assert.equal(await restoreRemovedValues(pageId, [title], [title, removed]), 0);
  assert.equal(Object.hasOwn(await cells(rowId), "p"), false);
});
