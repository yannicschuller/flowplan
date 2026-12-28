// Private spaces stay private (0.17.1, lib/private-spaces.ts): content leaves
// one only by who manages it, somebody made a guest keeps their own, and
// templates of one stay with who may open it. Also: a Flowlet's permissions
// and the names of members are nothing for guests, and a reminder of a page
// behind a journal PIN tells no title.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page, Space } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-private-spaces-"));
const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { pageRole, requirePage, spaceRole } = await import("../lib/permissions");
const { canManageSpace } = await import("../lib/workspace-lifecycle");
const { listPageTemplates } = await import("../lib/page-templates");
const { exportArchive, readZip } = await import("../lib/archive");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (who: Identity, input: Record<string, unknown>): Promise<any> => await command(who, input);
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;
const refused = async (promise: Promise<unknown>, status = 403) => await assert.rejects(promise, (e: { status?: number }) => e.status === status);

// Anna's private space: Ben writes in it, Chris only in one page of it. The
// workspace belongs to Olga, who sees nothing of it.
async function fixture() {
  const [olga, anna, ben, chris] = [await user("Olga"), await user("Anna"), await user("Ben"), await user("Chris")];
  const wid = await createWorkspace(olga.id, "Acme", false, false);
  for (const who of [anna, ben, chris]) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
  const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const newSpace = async (who: Identity, name: string, more = {}) => (await act(who, { action: "space.create", workspaceId: wid, name, ...more })).id as string;
  const newPage = async (who: Identity, spaceId: string, title: string, more = {}) => (await act(who, { action: "page.create", workspaceId: wid, spaceId, title, ...more })).id as string;
  const secret = await newSpace(anna, "Secret", { private: true });
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','space',?)", secret, ben.id, wid);
  const plan = await newPage(anna, secret, "Plan");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','page',?)", plan, chris.id, wid);
  const teamDb = await newPage(anna, team, "Tasks", { kind: "database" });
  return { olga, anna, ben, chris, wid, team, secret, plan, teamDb, newSpace, newPage };
}

test("pages leave a private space only by who manages it", async () => {
  const f = await fixture();
  for (const who of [f.ben, f.chris]) {
    await refused(act(who, { action: "page.move", pageId: f.plan, spaceId: f.team }));
    await refused(act(who, { action: "page.move", pageId: f.plan, targetId: f.teamDb, placement: "after" }));
    await refused(act(who, { action: "page.toRecord", pageId: f.plan, databaseId: f.teamDb }));
    const bulk = await act(who, { action: "pages.toRecords", workspaceId: f.wid, pageIds: [f.plan], databaseId: f.teamDb });
    assert.deepEqual([bulk.records.length, bulk.skipped[0].status], [0, 403]);
    const checked = await act(who, { action: "pages.toRecordsPlan", workspaceId: f.wid, pageIds: [f.plan], databaseId: f.teamDb });
    assert.deepEqual([checked.pages.length, checked.refused[0].status], [0, 403]);
  }
  // Nor into a private space of one's own.
  await refused(act(f.ben, { action: "page.move", pageId: f.plan, spaceId: await f.newSpace(f.ben, "Ben's", { private: true }) }));
  assert.equal((await page(f.plan)).space_id, f.secret);
  // Within the space nothing changes for who writes there.
  const other = await f.newPage(f.ben, f.secret, "Other");
  await act(f.ben, { action: "page.move", pageId: f.plan, targetId: other, placement: "inside" });
  assert.equal((await page(f.plan)).parent_id, other);
  // Nor on the way in.
  const open = await f.newPage(f.ben, f.team, "Open");
  await act(f.ben, { action: "page.move", pageId: open, spaceId: f.secret });
  assert.equal((await page(open)).space_id, f.secret);
  await act(f.anna, { action: "page.move", pageId: f.plan, spaceId: f.team });
  assert.equal((await page(f.plan)).space_id, f.team);
});

test("managing the workspace is not enough without seeing the space", async () => {
  const f = await fixture();
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','page',?)", f.plan, f.olga.id, f.wid);
  assert.equal(await pageRole(f.olga, await page(f.plan)), "editor");
  await refused(act(f.olga, { action: "page.move", pageId: f.plan, spaceId: f.team }));
});

test("a copy in a private space only by who writes in that place", async () => {
  const f = await fixture();
  const count = async () => (await all("SELECT id FROM pages WHERE space_id=?", f.secret)).length;
  const before = await count();
  await refused(act(f.chris, { action: "page.duplicate", pageId: f.plan }));
  assert.equal(await count(), before);
  await act(f.ben, { action: "page.duplicate", pageId: f.plan });
  assert.equal(await count(), before + 1);
  // Below the page shared with Chris a copy is fine.
  const child = await f.newPage(f.anna, f.secret, "Child", { parentId: f.plan });
  await act(f.chris, { action: "page.duplicate", pageId: child });
  assert.equal(await count(), before + 3);
});

test("records become pages outside a private space only by who manages it", async () => {
  const f = await fixture();
  const list = await f.newPage(f.anna, f.secret, "List", { kind: "database" });
  const row = id();
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,0)", row, list, JSON.stringify({ title: "Entry" }));
  const convert = { action: "record.toPage", pageId: list, rowId: row, parentId: null, keepProperties: false };
  await refused(act(f.ben, { ...convert, spaceId: f.team }), 400);
  assert.ok(await one("SELECT 1 FROM rows WHERE id=?", row));
  await act(f.anna, { ...convert, spaceId: f.team });
});

test("records and files leave a private space only by who manages it", async () => {
  const f = await fixture();
  const list = await f.newPage(f.anna, f.secret, "List", { kind: "database" }),
    row = id();
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,0)", row, list, JSON.stringify({ title: "Entry" }));
  const where = async () => (await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", row))!.page_id;
  const move = { action: "rows.transfer", pageId: list, rowIds: [row], targetPageId: f.teamDb, mode: "move" };
  await refused(act(f.ben, move));
  assert.equal(await where(), list);
  // Within the space it stays theirs to move.
  const second = await f.newPage(f.ben, f.secret, "Second", { kind: "database" });
  await act(f.ben, { ...move, targetPageId: second });
  assert.equal(await where(), second);
  await act(f.anna, { ...move, pageId: second });
  assert.equal(await where(), f.teamDb);

  const folder = await f.newPage(f.anna, f.secret, "Files", { kind: "folder" }),
    open = await f.newPage(f.anna, f.team, "Shared files", { kind: "folder" }),
    file = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder) VALUES(?,?,?,?,?,?,1)", file, folder, "a.txt", "text/plain", 1, f.anna.id);
  const home = async () => (await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", file))!.page_id;
  await refused(act(f.ben, { action: "file.move", fileIds: [file], targetId: open }));
  assert.equal(await home(), folder);
  await act(f.anna, { action: "file.move", fileIds: [file], targetId: open });
  assert.equal(await home(), open);
});

test("a sub-space with inherited access leaves a private space only by who manages that", async () => {
  const f = await fixture();
  const sub = await f.newSpace(f.ben, "Sub", { parentId: f.secret });
  for (const parentId of [null, f.team]) await refused(act(f.ben, { action: "space.move", workspaceId: f.wid, spaceId: sub, parentId }));
  assert.equal((await space(sub)).parent_id, f.secret);
  await act(f.anna, { action: "space.move", workspaceId: f.wid, spaceId: sub, parentId: f.team });
  assert.equal((await space(sub)).parent_id, f.team);
});

test("somebody made a guest keeps their private spaces, readable to nobody new", async () => {
  const f = await fixture();
  const sub = await f.newSpace(f.anna, "Sub", { parentId: f.secret });
  const shared = await f.newSpace(f.anna, "Shared");
  const open = await f.newPage(f.olga, f.team, "Open");
  await act(f.olga, { action: "member.guest", workspaceId: f.wid, userId: f.anna.id, guest: true });
  assert.deepEqual([(await space(f.secret)).owner_id, (await space(sub)).owner_id, (await space(shared)).owner_id], [f.anna.id, f.anna.id, f.olga.id]);
  assert.equal(await spaceRole(f.olga, await space(f.secret)), null);
  await assert.rejects(async () => await requirePage(f.olga, f.plan));
  // Anna still finds and edits it, but manages nothing and opens it to nobody.
  assert.equal((await requirePage(f.anna, f.plan, true)).id, f.plan);
  assert.ok((await bootstrap(f.anna, f.wid)).spaces.some((s: { id: string }) => s.id === f.secret));
  assert.equal(await canManageSpace(f.anna, await space(f.secret)), false);
  await refused(act(f.anna, { action: "space.update", spaceId: f.secret, name: "Secret", private: false }));
  // What is shared with a guest does not go into their own space.
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','page',?)", open, f.anna.id, f.wid);
  await refused(act(f.anna, { action: "page.move", pageId: open, spaceId: f.secret }));
  await refused(act(f.anna, { action: "page.move", pageId: open, targetId: f.plan, placement: "inside" }));
  // Back to a member: as before.
  await act(f.olga, { action: "member.guest", workspaceId: f.wid, userId: f.anna.id, guest: false });
  assert.equal(await canManageSpace(f.anna, await space(f.secret)), true);
});

test("somebody removed hands their private spaces to the owner acting", async () => {
  const f = await fixture();
  await act(f.olga, { action: "member.role", workspaceId: f.wid, userId: f.anna.id, role: "remove" });
  assert.equal((await space(f.secret)).owner_id, f.olga.id);
  assert.equal((await requirePage(f.olga, f.plan)).id, f.plan);
});

test("templates of a private space stay with who may open it", async () => {
  const f = await fixture();
  const template = async (spaceId: string, name: string) =>
    await run(
      "INSERT INTO templates(id,workspace_id,space_id,name,kind,visibility,payload,created_by) VALUES(?,?,?,?,'document','workspace',?,?)",
      id(), f.wid, spaceId, name, JSON.stringify({ html: `<p>${name}</p>` }), f.anna.id,
    );
  await template(f.secret, "Hidden template");
  await template(f.team, "Team template");
  const names = async (who: Identity) => (await listPageTemplates(who, f.wid)).map((t) => t.name).filter((n) => n.endsWith("template"));
  assert.deepEqual(await names(f.olga), ["Team template"]);
  assert.deepEqual(await names(f.ben), ["Hidden template", "Team template"]);
  assert.deepEqual(await names(f.anna), ["Hidden template", "Team template"]);
  const text = JSON.stringify([...(await readZip((await exportArchive(f.olga, f.wid)) as Buffer))].map(([name, data]) => [name, Buffer.from(data as Uint8Array).toString()]));
  assert.ok(text.includes("Team template"));
  assert.ok(!text.includes("Hidden template"));
});
