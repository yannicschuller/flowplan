// A read-only page changes in nothing but that switch (#1934): not its
// title, icon or appearance, and it is neither moved, archived nor deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tests-"));
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
import type { Identity, Page } from "../lib/types";

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "owner", "owner@example.test");
const owner: Identity = { id: uid, name: "owner", email: "owner@example.test", disabled: 0, created_at: "", groups: [], isAdmin: false };
const wid = await createWorkspace(uid, "Read-only", true);
const spaceId = (await bootstrap(owner, wid)).spaces[0].id;
const act = (body: Record<string, unknown>) => command(owner, body);
const create = async (title: string, parentId?: string) => ((await act({ action: "page.create", workspaceId: wid, spaceId, title, parentId })) as { id: string }).id;
const lock = (pageId: string, locked = true) => act({ action: "page.update", pageId, patch: { locked } });
const row = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const refused = { status: 409, message: /schreibgeschützt/ };

test("a read-only page keeps its title, icon, appearance and aliases", async () => {
  const pageId = await create("Vertrag");
  await lock(pageId);
  const before = await row(pageId);
  for (const patch of [{ title: "Neu" }, { icon: "rocket" }, { icon_size: "large" }, { cover: "" }, { full_width: true }, { caption_numbers: true }, { font: "serif" }, { locked: true, title: "Neu" }])
    await assert.rejects(() => act({ action: "page.update", pageId, patch }), refused, JSON.stringify(patch));
  await assert.rejects(() => act({ action: "page.aliases", pageId, aliases: ["V"] }), refused);
  assert.deepEqual(await row(pageId), before);
  // Switched off, also together with a change, it is a page like any other.
  await act({ action: "page.update", pageId, patch: { locked: false, title: "Neu" } });
  assert.equal((await row(pageId)).title, "Neu");
  await act({ action: "page.update", pageId, patch: { icon: "rocket" } });
  assert.equal((await row(pageId)).icon, "rocket");
});

test("a read-only page is neither moved, archived nor deleted, alone or in a selection", async () => {
  const pageId = await create("Fest"),
    other = await create("Lose");
  await lock(pageId);
  await assert.rejects(() => act({ action: "page.move", pageId, targetId: other, placement: "inside" }), refused);
  await assert.rejects(() => act({ action: "page.archive", pageId }), refused);
  await assert.rejects(() => act({ action: "page.delete", pageId }), refused);
  for (const operation of ["delete", "move"])
    await assert.rejects(() => act({ action: "pages.bulk", workspaceId: wid, operation, pageIds: [other, pageId], spaceId }), { status: 409, message: /Auswahl enthält schreibgeschützte/ });
  assert.equal((await row(other)).deleted_at, null);
  // Archiving a selection leaves it out and counts it.
  const result = (await act({ action: "pages.bulk", workspaceId: wid, operation: "archive", pageIds: [other, pageId] })) as { count: number; skipped: number };
  assert.deepEqual([result.count, result.skipped], [1, 1]);
  const now = await row(pageId);
  assert.deepEqual([now.archived_at, now.deleted_at, now.parent_id], [null, null, null]);
});

test("a read-only sub-page goes along with its parent, and comes back from the archive", async () => {
  const parent = await create("Projekt"),
    child = await create("Protokoll", parent);
  await lock(child);
  await act({ action: "page.archive", pageId: parent });
  assert.ok((await row(child)).archived_at);
  await act({ action: "page.unarchive", pageId: parent });
  assert.equal((await row(child)).archived_at, null);
  await act({ action: "page.delete", pageId: parent });
  assert.ok((await row(child)).deleted_at);
  // One made read-only while in the archive comes back as well.
  const old = await create("Alt");
  await act({ action: "page.archive", pageId: old });
  await lock(old);
  await act({ action: "page.unarchive", pageId: old });
  assert.equal((await row(old)).archived_at, null);
});
