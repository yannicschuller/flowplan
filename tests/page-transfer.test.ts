import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-transfer-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { aiMayRead, aiBlockInfo, setAiBlock, aiRules } = await import("../modules/ai/access");
const { listRowTrash } = await import("../modules/databases/row-trash");
const { myTasks } = await import("../modules/tasks/doc-tasks");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: "", disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await account("Olga"),
  colleague = await account("Carl"),
  stranger = await account("Sven");
const from = await createWorkspace(owner.id, "Alt"),
  to = await createWorkspace(owner.id, "Neu");
await run("INSERT INTO members VALUES(?,?,?)", from, colleague.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", from, stranger.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", to, colleague.id, "editor");
const fromSpace = (await bootstrap(owner, from)).spaces[0].id,
  toSpace = (await bootstrap(owner, to)).spaces[0].id;
const create = async (title: string, kind = "document", parentId?: string) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: from, spaceId: fromSpace, title, kind, parentId })).id;
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

test("a page moves with its sub pages; rights and favourites of the old workspace go", async () => {
  const top = await create("Projekt"),
    child = await create("Unterseite", "document", top);
  const group = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, from, "Team Alt");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,?,?)", top, null, group, "editor");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,?,?)", top, stranger.id, null, "viewer");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,?,?)", top, colleague.id, null, "viewer");
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", stranger.id, child);
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", colleague.id, child);
  await command(owner, { action: "page.move", workspaceId: from, pageId: top, spaceId: toSpace, parentId: null });
  for (const pid of [top, child]) {
    assert.equal((await page(pid)).workspace_id, to);
    assert.equal((await page(pid)).space_id, toSpace);
  }
  assert.equal((await page(child)).parent_id, top, "the tree stays intact");
  const grants = await all<{ user_id: string | null; group_id: string | null }>("SELECT user_id,group_id FROM grants WHERE resource_id=?", top);
  assert.deepEqual(grants.map((g) => g.user_id), [colleague.id]);
  assert.deepEqual(
    (await all<{ user_id: string }>("SELECT user_id FROM favorites WHERE page_id=?", child)).map((f) => f.user_id),
    [colleague.id],
  );
  // Carl is in both workspaces and still reads it; Sven only in the old one.
  assert.ok(await pageData(colleague, child));
  await assert.rejects(async () => await pageData(stranger, child), /Keine Berechtigung|nicht gefunden/);
  assert.ok((await bootstrap(owner, to)).pages.some((p: Page) => p.id === top));
  assert.ok(!(await bootstrap(owner, from)).pages.some((p: Page) => p.id === top));
});

test("relations to databases staying behind block the move; moving both together works", async () => {
  const target = await create("Kunden", "database"),
    source = await create("Aufträge", "database");
  const d = (await one<{ views: string; version: number }>("SELECT views,version FROM databases WHERE page_id=?", source))!;
  await command(owner, {
    action: "database.update",
    pageId: source,
    version: d.version,
    fields: [
      { id: "title", name: "Titel", type: "text" },
      { id: "kunde", name: "Kunde", type: "relation", relationPage: target },
    ],
    views: JSON.parse(d.views),
  });
  await assert.rejects(
    async () => await command(owner, { action: "page.move", workspaceId: from, pageId: source, spaceId: toSpace }),
    /Kunde.*nicht mitverschoben/,
  );
  assert.equal((await page(source)).workspace_id, from, "nothing changed");
  // With the related database inside the moved tree it is fine.
  const folder = await create("Vertrieb");
  await command(owner, { action: "page.move", workspaceId: from, pageId: source, parentId: folder });
  await command(owner, { action: "page.move", workspaceId: from, pageId: target, parentId: folder });
  await command(owner, { action: "page.move", workspaceId: from, pageId: folder, spaceId: toSpace });
  assert.equal((await page(source)).workspace_id, to);
  assert.equal((await page(target)).workspace_id, to);
});

test("'Für KI gesperrt' and personal AI rules stay with a page that moves", async () => {
  const folder = await create("Vertraulich"),
    secret = await create("Geheim", "document", folder);
  await setAiBlock(owner, { targetId: secret, kind: "page", blocked: true });
  await command(owner, { action: "ai.rule", targetId: folder, mode: "exclude" });
  assert.equal(await aiMayRead(owner, secret), false);
  assert.equal(await aiMayRead(owner, folder), false);
  await command(owner, { action: "page.move", workspaceId: from, pageId: folder, spaceId: toSpace, parentId: null });
  assert.equal((await page(secret)).workspace_id, to);
  assert.equal(await aiMayRead(owner, secret), false, "still blocked after the move");
  assert.equal(await aiMayRead(colleague, secret), false, "for everyone");
  assert.equal((await aiBlockInfo(owner, secret, "page")).blocked, true);
  assert.equal((await one<{ workspace_id: string }>("SELECT workspace_id FROM ai_blocks WHERE target_id=?", secret))!.workspace_id, to);
  // The personal rule is listed with the new workspace and keeps excluding.
  assert.equal(await aiMayRead(owner, folder), false);
  assert.deepEqual((await aiRules(owner, to)).map((r) => r.targetId), [folder]);
  assert.deepEqual(await aiRules(owner, from), []);
});

test("document tasks and trashed records are listed in the new workspace", async () => {
  const notes = await create("Notizen"),
    orders = await create("Bestellungen", "database", notes);
  await run(
    "INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_by,updated_at) VALUES(?,?,'',0,'Rechnung prüfen',0,?,NULL,?,?,?)",
    id(),
    notes,
    owner.id,
    from,
    owner.id,
    Date.now(),
  );
  const rowId = createdResult(await command(owner, { action: "row.create", pageId: orders, cells: { title: "Schrauben" } })).id;
  await command(owner, { action: "row.delete", pageId: orders, rowId });
  assert.equal((await myTasks(owner, from)).length, 1);
  assert.equal((await listRowTrash(owner, from)).length, 1);
  await command(owner, { action: "page.move", workspaceId: from, pageId: notes, spaceId: toSpace, parentId: null });
  assert.deepEqual(
    (await myTasks(owner, to)).map((t) => t.text),
    ["Rechnung prüfen"],
  );
  assert.equal((await myTasks(owner, from)).length, 0);
  assert.deepEqual(
    (await listRowTrash(owner, to)).map((t) => t.title),
    ["Schrauben"],
  );
  assert.equal((await listRowTrash(owner, from)).length, 0);
});

test("moving needs write access in the target workspace", async () => {
  const mine = createdResult(await command(colleague, { action: "page.create", workspaceId: from, spaceId: fromSpace, title: "Carls Seite", kind: "document" })).id;
  const foreign = await createWorkspace(stranger.id, "Fremd");
  const foreignSpace = (await bootstrap(stranger, foreign)).spaces[0].id;
  await assert.rejects(
    async () => await command(colleague, { action: "page.move", workspaceId: from, pageId: mine, spaceId: foreignSpace }),
    /Keine Schreibrechte|Berechtigung/,
  );
  assert.equal((await page(mine)).workspace_id, from);
});

test("record rights, record favourites and today favourites of people and groups outside the new workspace go", async () => {
  const orders = await create("Aufträge", "database");
  const rowId = createdResult(await command(owner, { action: "row.create", pageId: orders, cells: { title: "Lieferung" } })).id;
  const oldGroup = id(),
    newGroup = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", oldGroup, from, "Team Alt 2");
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", newGroup, to, "Team Neu");
  for (const [userId, groupId] of [
    [stranger.id, ""],
    [colleague.id, ""],
    ["", oldGroup],
    ["", newGroup],
  ])
    await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", rowId, userId, groupId, "viewer");
  for (const who of [stranger, colleague]) {
    await run("INSERT INTO row_favorites(user_id,row_id,page_id) VALUES(?,?,?)", who.id, rowId, orders);
    await run("INSERT INTO today_favorites(user_id,page_id,created_at) VALUES(?,?,?)", who.id, orders, 1);
  }
  await command(owner, { action: "page.move", workspaceId: from, pageId: orders, spaceId: toSpace, parentId: null });
  assert.deepEqual(
    new Set((await all<{ user_id: string; group_id: string }>("SELECT user_id,group_id FROM row_grants WHERE row_id=?", rowId)).map((g) => g.user_id || g.group_id)),
    new Set([colleague.id, newGroup]),
  );
  assert.deepEqual((await all<{ user_id: string }>("SELECT user_id FROM row_favorites WHERE row_id=?", rowId)).map((f) => f.user_id), [colleague.id]);
  assert.deepEqual((await all<{ user_id: string }>("SELECT user_id FROM today_favorites WHERE page_id=?", orders)).map((f) => f.user_id), [colleague.id]);
});
