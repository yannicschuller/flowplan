// page.delete with onlyIfEmpty ("Datenbank" on an empty page, use-add-page.ts):
// the page goes to the trash only while it has no content and no sub-page,
// checked in the deletion's transaction; otherwise 412 and it stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-delete-if-empty-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Lena", "lena@example.test");
const lena = { id: uid, unlockKey: id(), name: "Lena", email: "lena@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Leer");
const space = (await bootstrap(lena, wid)).spaces[0].id;
const create = async (title: string, parentId?: string) =>
  createdResult(await command(lena, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document", ...(parentId && { parentId }) })).id;
const trashed = async (pageId: string) => !!(await one<{ deleted_at: string | null }>("SELECT deleted_at FROM pages WHERE id=?", pageId))?.deleted_at;
const refused = async (pageId: string) =>
  await assert.rejects(command(lena, { action: "page.delete", pageId, onlyIfEmpty: true }), (error: { status?: number }) => error.status === 412);

test("an empty page goes to the trash", async () => {
  const page = await create("Leer");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p></p><p><br></p>", page);
  await command(lena, { action: "page.delete", pageId: page, onlyIfEmpty: true });
  assert.equal(await trashed(page), true);
});

test("a page with text written meanwhile stays", async () => {
  const page = await create("Text");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Schon geschrieben</p>", page);
  await refused(page);
  assert.equal(await trashed(page), false);
});

test("a page with a sub-page stays, and so does the sub-page", async () => {
  const page = await create("Eltern");
  const child = await create("Kind", page);
  await refused(page);
  assert.equal(await trashed(page), false);
  assert.equal(await trashed(child), false);
});

test("an encrypted page stays: its text is not readable on the server", async () => {
  const page = await create("Verschlüsselt");
  // The page's space turned encrypted: the server holds only ciphertext, no readable html.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  try {
    await refused(page);
    assert.equal(await trashed(page), false);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  }
});

test("without onlyIfEmpty a page with content is trashed as before", async () => {
  const page = await create("Normal");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Inhalt</p>", page);
  await command(lena, { action: "page.delete", pageId: page });
  assert.equal(await trashed(page), true);
});

test("even an unlocked protected page cannot become an unprotected sibling", async () => {
  const page = await create("Geschützt");
  await command(lena, { action: "protection.set", spaceId: space, password: "geheim-123" });
  await command(lena, { action: "protection.page", pageId: page, protected: true });
  await refused(page);
  assert.equal(await trashed(page), false);
});

test("a page with tags or property values stays", async () => {
  const tagged = await create("Tag");
  await command(lena, { action: "page.properties", pageId: tagged, addTags: ["Kunde"] });
  await refused(tagged);
  assert.equal(await trashed(tagged), false);
  const valued = await create("Wert");
  const field = createdResult(await command(lena, { action: "property.save", workspaceId: wid, name: "Budget", type: "number" })).id;
  await command(lena, { action: "page.properties", pageId: valued, values: { [field]: 0 } });
  await refused(valued);
  assert.equal(await trashed(valued), false);
});
