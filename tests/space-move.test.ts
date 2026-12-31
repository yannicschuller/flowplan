// Moving a space into another one or to the top level (space.move, #2014)
// and what "space.moveCheck" says beforehand: only places the move accepts,
// and exactly the people whose access really changes. What someone may not
// see (who has access to a space, a space above) is not named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page, Space } from "../lib/types";
import type { SpaceMoveCheck } from "../lib/space-move";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-space-move-"));
const { id, run, one } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { pageRole } = await import("../lib/permissions");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}-${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (who: Identity, input: Record<string, unknown>): Promise<any> => await command(who, input);
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;
async function rejects(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (e: { status?: number }) => e.status === status);
}

// Olga owns the workspace; Emil, Ada and Ben edit, Vera reads, Gus is a guest.
// Team: everyone. Board: private, Olga, Emil (edits) and Vera (reads).
// Shelf: a team space of Emil's with a page; Gus may read it by a grant.
async function fixture() {
  const [olga, emil, ada, ben, vera, gus] = await Promise.all(["Olga", "Emil", "Ada", "Ben", "Vera", "Gus"].map(user));
  const wid = await createWorkspace(olga.id, "Acme", false, false);
  for (const [who, role] of [[emil, "editor"], [ada, "editor"], [ben, "editor"], [vera, "viewer"], [gus, "viewer"]] as const) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
  const newSpace = async (who: Identity, name: string, more: Record<string, unknown> = {}) => (await act(who, { action: "space.create", workspaceId: wid, name, ...more })).id as string;
  const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const board = await newSpace(olga, "Board", { private: true });
  await act(olga, { action: "grant.set", resourceId: board, userId: emil.id, role: "editor" });
  await act(olga, { action: "grant.set", resourceId: board, userId: vera.id, role: "viewer" });
  const shelf = await newSpace(emil, "Shelf");
  await act(olga, { action: "grant.set", resourceId: shelf, userId: gus.id, role: "viewer" });
  const book = (await act(emil, { action: "page.create", workspaceId: wid, spaceId: shelf, title: "Book" })).id as string;
  const everyone = { Ada: ada, Ben: ben, Emil: emil, Gus: gus, Olga: olga, Vera: vera };
  // Each person's role in the book, through the real check.
  const roles = async () => {
    const page = (await one<Page>("SELECT * FROM pages WHERE id=?", book))!;
    return Object.fromEntries(await Promise.all(Object.entries(everyone).map(async ([name, who]) => [name, await pageRole(who, page)])));
  };
  const move = (who: Identity, spaceId: string, parentId: string | null) => act(who, { action: "space.move", workspaceId: wid, spaceId, parentId });
  const check = async (who: Identity, spaceId: string, parentId?: string | null, more = {}) =>
    (await act(who, { action: "space.moveCheck", spaceId, ...(parentId === undefined ? {} : { parentId }), ...more })) as SpaceMoveCheck;
  return { olga, emil, ada, ben, vera, gus, wid, team, board, shelf, book, newSpace, roles, move, check };
}
const none = { total: 0, names: [] };
const named = (...names: string[]) => ({ total: names.length, names });

test("a team space under a restricted one: the check names who loses it, and moving back restores it", async () => {
  const f = await fixture();
  const before = await f.roles();
  assert.deepEqual(before, { Ada: "editor", Ben: "editor", Emil: "editor", Gus: "viewer", Olga: "owner", Vera: "viewer" });
  const stored = await space(f.shelf);
  const said = await f.check(f.olga, f.shelf, f.board);
  assert.deepEqual(said.move, { access: "parent", change: { gains: none, loses: named("Ada", "Ben", "Gus"), writes: none, reads: none }, back: true });
  assert.deepEqual(await space(f.shelf), stored);
  await f.move(f.olga, f.shelf, f.board);
  assert.deepEqual(await f.roles(), { Ada: null, Ben: null, Emil: "editor", Gus: null, Olga: "owner", Vera: "viewer" });
  // Out again: the whole team sees it, and the guest's grant counts again.
  const out = await f.check(f.olga, f.shelf, null);
  assert.deepEqual(out.move, { access: "team", change: { gains: named("Ada", "Ben", "Gus"), loses: none, writes: none, reads: none }, back: true });
  await f.move(f.olga, f.shelf, null);
  assert.deepEqual(await f.roles(), before);
  assert.deepEqual({ ...(await space(f.shelf)), version: 0 }, { ...stored, version: 0 });
});

test("own access stays own access, and a change of access counts with the move", async () => {
  const f = await fixture();
  // Emil's private space under the team's: nobody else sees it.
  const own = await f.newSpace(f.emil, "Emil's", { private: true });
  const said = await f.check(f.emil, own, f.team);
  assert.deepEqual(said.move, { access: "own", change: { gains: none, loses: none, writes: none, reads: none }, back: true });
  await f.move(f.emil, own, f.team);
  assert.equal((await space(own)).visibility, "private");
  await rejects(act(f.ada, { action: "page.create", workspaceId: f.wid, spaceId: own, title: "X" }), 403);
  // About to be saved as private: then its own list decides, not the parent.
  const both = await f.check(f.olga, f.shelf, f.team, { private: true });
  assert.equal(both.move!.access, "own");
  assert.deepEqual(both.move!.change!.loses, named("Ada", "Ben", "Olga", "Vera"));
});

test("who reads in the parent but edited before is named, and the other way round", async () => {
  const f = await fixture();
  await act(f.olga, { action: "grant.set", resourceId: f.board, userId: f.ada.id, role: "viewer" });
  assert.deepEqual((await f.check(f.olga, f.shelf, f.board)).move!.change!.reads, named("Ada"));
  await f.move(f.olga, f.shelf, f.board);
  assert.equal((await f.roles()).Ada, "viewer");
  const change = (await f.check(f.olga, f.shelf, null)).move!.change!;
  assert.deepEqual([change.writes, change.gains], [named("Ada"), named("Ben", "Gus")]);
});

test("the lists of who has access stay closed to those who may not open them", async () => {
  const f = await fixture();
  // Emil writes on the board without managing it, and moves his own shelf there.
  const said = await f.check(f.emil, f.shelf, f.board);
  assert.equal(said.move!.access, "parent");
  assert.equal(said.move!.change, null);
  // Back out of a private space is for its managers.
  assert.equal(said.move!.back, false);
  await f.move(f.emil, f.shelf, f.board);
  await rejects(f.move(f.emil, f.shelf, null), 403);
  // It has no other place left for him, not even the top level.
  const now = await f.check(f.emil, f.shelf);
  assert.equal(now.top, false);
  assert.deepEqual(now.spaces.map((s) => s.name), ["Board"]);
  assert.equal(now.move, null);
});

test("only places the move accepts are offered, and only spaces one sees are named", async () => {
  const f = await fixture();
  const a = await f.newSpace(f.olga, "A", { parentId: f.team }),
    b = await f.newSpace(f.olga, "B", { parentId: a }),
    c = await f.newSpace(f.olga, "C", { parentId: b });
  const below = await f.newSpace(f.olga, "Below", { parentId: f.shelf });
  const secret = await f.newSpace(f.olga, "Secret", { private: true });
  const locked = await f.newSpace(f.olga, "Locked");
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", locked);
  const trashed = await f.newSpace(f.olga, "Trashed");
  await run("UPDATE spaces SET deleted_at='2026-01-01' WHERE id=?", trashed);
  for (const who of [f.olga, f.emil]) {
    const { spaces, top } = await f.check(who, f.shelf);
    assert.equal(top, true);
    const offered = new Set(spaces.map((s) => s.id));
    // The offer is what the move does, place by place.
    for (const target of [f.team, a, b, c, f.board, f.shelf, secret, locked, trashed]) {
      const ok = await f.move(who, f.shelf, target).then(
        () => true,
        () => false,
      );
      assert.equal(offered.has(target), ok, `${who.name}: ${(await space(target)).name}`);
      await run("UPDATE spaces SET parent_id=NULL WHERE id=?", f.shelf);
    }
  }
  const forEmil = (await f.check(f.emil, f.shelf)).spaces;
  assert.deepEqual(forEmil.find((s) => s.id === a)!.path, [(await space(f.team)).name]);
  // A space above that he may not see is left out of the path.
  const inner = await f.newSpace(f.olga, "Inner", { parentId: secret, private: true });
  await act(f.olga, { action: "grant.set", resourceId: inner, userId: f.emil.id, role: "editor" });
  assert.deepEqual((await f.check(f.emil, f.shelf)).spaces.find((s) => s.id === inner)!.path, []);
  // Its whole branch counts: with two levels below, A fits into Shelf, not below it.
  const forA = new Set((await f.check(f.olga, a)).spaces.map((s) => s.id));
  assert.deepEqual([forA.has(f.shelf), forA.has(below), forA.has(b), forA.has(a)], [true, false, false, false]);
});

test("the check is for those who may move the space", async () => {
  const f = await fixture();
  for (const who of [f.ada, f.vera, f.gus]) {
    await rejects(f.check(who, f.shelf), 403);
    await rejects(f.move(who, f.shelf, f.team), 403);
  }
  // Managing the workspace is not enough without seeing the space.
  const own = await f.newSpace(f.emil, "Emil's", { private: true });
  await rejects(f.check(f.olga, own), 403);
  // A target one may not write in is refused, not described.
  const secret = await f.newSpace(f.olga, "Secret", { private: true });
  await rejects(f.check(f.emil, f.shelf, secret), 403);
});
