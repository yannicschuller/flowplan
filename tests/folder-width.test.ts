// Full width for a folder and its subfolders (#1899, lib/folder-width.ts):
// inherited through folders only, at every level, by folders added or moved
// in later; kept by copies; shared folders look the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-folder-width-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { foldersWideFromAbove, folderWidthPatch } = await import("../lib/folder-width");
const { folderWideFromAbove } = await import("../lib/folder-width-server");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Kim", "kim@example.test");
const user = { id: uid, name: "Kim", email: "kim@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const workspaceId = await createWorkspace(uid, "Folders");
const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
const make = async (title: string, parentId: string | null = null, kind = "folder") =>
  ((await command(user, { action: "page.create", workspaceId, spaceId, parentId, title, kind })) as { id: string }).id;
const update = (pageId: string, patch: Record<string, unknown>) => command(user, { action: "page.update", pageId, patch });
const stored = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const wide = async () => foldersWideFromAbove((await bootstrap(user, workspaceId)).pages);

test("the two switches follow each other", () => {
  assert.deepEqual(folderWidthPatch({ full_width_below: true }), { full_width_below: true, full_width: true });
  assert.deepEqual(folderWidthPatch({ full_width: false }), { full_width: false, full_width_below: false });
  assert.deepEqual(folderWidthPatch({ full_width: true }), { full_width: true });
  assert.deepEqual(folderWidthPatch({ full_width_below: false }), { full_width_below: false });
});

test("a circle of parents ends", () => {
  const page = (own: string, parent: string, below = 0) => ({ id: own, parent_id: parent, kind: "folder" as const, full_width_below: below });
  assert.deepEqual([...foldersWideFromAbove([page("a", "b"), page("b", "a"), page("c", "c", 1)])], []);
});

test("existing and later subfolders at every level; other pages and other folders are left alone", async () => {
  const top = await make("Projekte");
  const sub = await make("2026", top);
  const deep = await make("Fotos", sub);
  const doc = await make("Notiz", top, "document");
  const belowDoc = await make("Anhang", doc);
  const beside = await make("Privat");
  assert.equal((await wide()).size, 0);
  await update(top, { full_width_below: true });
  assert.equal((await stored(top)).full_width, 1, "the folder itself too");
  assert.deepEqual([...(await wide())].sort(), [sub, deep].sort());
  assert.equal((await stored(sub)).full_width, 0, "nothing is written to a subfolder");
  // Created and moved in later.
  const later = await make("Später", deep);
  assert.ok((await wide()).has(later));
  await command(user, { action: "page.move", pageId: beside, spaceId, parentId: sub });
  assert.ok((await wide()).has(beside));
  assert.ok(!(await wide()).has(belowDoc) && !(await wide()).has(doc));
  // A shared folder asks the server, also for what is above it.
  for (const [pageId, expected] of [[later, true], [sub, true], [top, false], [belowDoc, false], [doc, false]] as const)
    assert.equal(await folderWideFromAbove(await stored(pageId)), expected);
  // A copy keeps it; switching the folder to narrow ends it.
  const copy = ((await command(user, { action: "page.duplicate", pageId: top })) as { id: string }).id;
  assert.equal((await stored(copy)).full_width_below, 1);
  await update(copy, { full_width: false });
  assert.equal((await stored(copy)).full_width_below, 0);
  await update(top, { full_width_below: false });
  assert.equal((await stored(top)).full_width, 1, "the folder keeps its own");
  assert.equal((await wide()).size, 0);
});

test("only for folders", async () => {
  const doc = await make("Text", null, "document");
  await assert.rejects(update(doc, { full_width_below: true }), (e: unknown) => (e as { status?: number }).status === 400);
});
