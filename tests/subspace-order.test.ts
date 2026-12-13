// The order of sub-spaces (#909, modules/workspaces/space-order.ts): "space.reorderChildren"
// by who may write in the parent space, only among the parent's visible
// sub-spaces, hidden and unknown ids alike answered 404, and the order the
// sidebar and the overview get (childSpaces over the bootstrap's spaces).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bootstrap, Identity, Space } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-subspace-order-"));
const { id, run, all, one, nowText } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { reorderPositions } = await import("../modules/workspaces/space-order");
const { childSpaces } = await import("../modules/workspaces/subspace-tree");
const { dropSpace, moveSpaceBy } = await import("../modules/workspaces/space-moves");
const { commandOverlay } = await import("../modules/app-shell/optimistic-commands");
const { subspaceFoldChanges } = await import("../modules/ui/sidebar-folds");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(who: Identity, input: Input): Promise<any> => await command(who, input);
const reorder = (who: Identity, parentId: string, order: string[]) => act(who, { action: "space.reorderChildren", parentId, order });
async function rejects(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (e: { status?: number }) => e.status === status);
}
const boot = async (who: Identity, wid: string) => await bootstrap(who, wid);
// The sub-spaces of `parentId` as the sidebar and the overview list them.
const shown = async (who: Identity, wid: string, parentId: string) => childSpaces((await boot(who, wid)).spaces, parentId).map((s) => s.name);
const topLevel = async (wid: string) =>
  (await all<{ name: string }>("SELECT name FROM spaces WHERE workspace_id=? AND parent_id IS NULL ORDER BY position,seq", wid)).map((s) => s.name);

async function fixture() {
  const owner = await user("Owner"),
    editor = await user("Editor"),
    viewer = await user("Viewer");
  const wid = await createWorkspace(owner.id, "Order of sub-spaces", false, false);
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const firma = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const create = async (who: Identity, name: string, parentId?: string, priv = false) =>
    createdResult(await act(who, { action: "space.create", workspaceId: wid, name, ...(!!parentId && { parentId }), private: priv })).id;
  const other = await create(owner, "Other");
  // A, B, C inherit Firma's access; Personal has its own (only the owner).
  const a = await create(editor, "A", firma),
    b = await create(editor, "B", firma),
    c = await create(owner, "C", firma),
    personal = await create(owner, "Personal", firma, true);
  return { owner, editor, viewer, wid, firma, other, a, b, c, personal, create };
}

test("an editor of the parent reorders its sub-spaces; everyone sees the new order", async () => {
  const f = await fixture();
  const top = await topLevel(f.wid);
  assert.deepEqual(await shown(f.owner, f.wid, f.firma), ["A", "B", "C", "Personal"]);
  // The editor does not see Personal and sends the three they see.
  assert.deepEqual(await shown(f.editor, f.wid, f.firma), ["A", "B", "C"]);
  const answer = await reorder(f.editor, f.firma, [f.c, f.a, f.b]);
  assert.deepEqual(answer, { ok: true, order: [f.c, f.a, f.b] });
  assert.deepEqual(await shown(f.editor, f.wid, f.firma), ["C", "A", "B"]);
  // The hidden one keeps its place; the owner and a viewer get the same order.
  assert.deepEqual(await shown(f.owner, f.wid, f.firma), ["C", "A", "B", "Personal"]);
  assert.deepEqual(await shown(f.viewer, f.wid, f.firma), ["C", "A", "B"]);
  // Nothing moved into another space, the top-level order stayed.
  for (const sid of [f.a, f.b, f.c, f.personal]) assert.equal((await one<Space>("SELECT parent_id FROM spaces WHERE id=?", sid))!.parent_id, f.firma);
  assert.deepEqual(await topLevel(f.wid), top);
  // The owner moves the hidden one to the front; the editor's view follows.
  await reorder(f.owner, f.firma, [f.personal, f.c, f.a, f.b]);
  assert.deepEqual(await shown(f.owner, f.wid, f.firma), ["Personal", "C", "A", "B"]);
  assert.deepEqual(await shown(f.editor, f.wid, f.firma), ["C", "A", "B"]);
  // Sending the same order again changes nothing; one left out keeps its place.
  const before = await all<{ id: string; position: number }>("SELECT id,position FROM spaces WHERE parent_id=? ORDER BY id", f.firma);
  await reorder(f.editor, f.firma, [f.c, f.a, f.b]);
  assert.deepEqual(await all("SELECT id,position FROM spaces WHERE parent_id=? ORDER BY id", f.firma), before);
  await reorder(f.editor, f.firma, [f.b, f.c]);
  const names = await shown(f.editor, f.wid, f.firma);
  assert.ok(names.indexOf("B") < names.indexOf("C"));
  assert.equal(names.length, 3);
  // New sub-spaces go to the end of their siblings.
  await f.create(f.editor, "D", f.firma);
  assert.equal((await shown(f.editor, f.wid, f.firma)).at(-1), "D");
});

test("the top-level spaces keep their order when sub-spaces move", async () => {
  const f = await fixture();
  const before = await topLevel(f.wid);
  await reorder(f.editor, f.firma, [f.c, f.b, f.a]);
  assert.deepEqual(await topLevel(f.wid), before);
  assert.deepEqual((await boot(f.owner, f.wid)).spaces.filter((s) => !s.parent_id).map((s) => s.name), before);
});

test("viewers, read tokens and people without access are refused; hidden and unknown ids answer alike", async () => {
  const f = await fixture();
  await rejects(reorder(f.viewer, f.firma, [f.c, f.a, f.b]), 403);
  await rejects(act({ ...f.editor, apiScope: "read" }, { action: "space.reorderChildren", parentId: f.firma, order: [f.c, f.a, f.b] }), 403);
  // Ids that are not visible sub-spaces of the parent: hidden, unknown,
  // the parent itself, another space, a grandchild, one in the trash.
  const grandchild = await f.create(f.editor, "A1", f.a);
  const foreignOwner = await user("Foreign");
  const foreignWid = await createWorkspace(foreignOwner.id, "Foreign", false, false);
  const foreignTop = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", foreignWid))!.id;
  const foreign = createdResult(await act(foreignOwner, { action: "space.create", workspaceId: foreignWid, name: "Foreign sub", parentId: foreignTop })).id;
  const trashed = await f.create(f.editor, "Trashed", f.firma);
  await run("UPDATE spaces SET deleted_at=? WHERE id=?", nowText(), trashed);
  const answers: string[] = [];
  for (const odd of [f.personal, id(), f.firma, f.other, grandchild, foreign, trashed]) {
    const error = await reorder(f.editor, f.firma, [odd, f.a]).then(
      () => null,
      (e: { status?: number; message?: string }) => e,
    );
    assert.equal(error?.status, 404, `refused with 404`);
    answers.push(error!.message!);
  }
  assert.equal(new Set(answers).size, 1);
  // A parent the caller cannot see answers like an unknown one.
  const secret = await f.create(f.owner, "Secret", undefined, true);
  const inside = await f.create(f.owner, "Inside", secret);
  const hidden = await reorder(f.editor, secret, [inside]).catch((e) => e);
  const unknown = await reorder(f.editor, id(), [inside]).catch((e) => e);
  assert.equal(hidden.status, 404);
  assert.equal(unknown.status, 404);
  assert.equal(hidden.message, unknown.message);
  // Another workspace's space is unknown too.
  await rejects(reorder(f.editor, foreignTop, [foreign]), 404);
  // Malformed requests.
  await rejects(reorder(f.editor, f.firma, [f.a, f.a]), 400);
  await assert.rejects(reorder(f.editor, f.firma, []));
  await assert.rejects(reorder(f.editor, f.firma, ["not-a-uuid"]));
  // Nothing changed through any of them.
  assert.deepEqual(await shown(f.owner, f.wid, f.firma), ["A", "B", "C", "Personal"]);
});

test("a sub-space with its own access: its editors reorder inside it, its viewers do not", async () => {
  const f = await fixture();
  const x = await f.create(f.owner, "X", f.personal),
    y = await f.create(f.owner, "Y", f.personal);
  // The editor may write in Firma but not in Personal (a viewer there).
  await rejects(reorder(f.editor, f.personal, [y, x]), 404);
  await act(f.owner, { action: "grant.set", resourceId: f.personal, userId: f.editor.id, role: "viewer" });
  await rejects(reorder(f.editor, f.personal, [y, x]), 403);
  await act(f.owner, { action: "grant.set", resourceId: f.personal, userId: f.editor.id, role: "editor" });
  await reorder(f.editor, f.personal, [y, x]);
  assert.deepEqual(await shown(f.editor, f.wid, f.personal), ["Y", "X"]);
});

test("the bootstrap lists the spaces the person may write in, as the server decides", async () => {
  const f = await fixture();
  const writable = async (who: Identity) => new Set((await boot(who, f.wid)).writableSpaces);
  const owner = await writable(f.owner);
  for (const sid of [f.firma, f.other, f.a, f.b, f.c, f.personal]) assert.ok(owner.has(sid));
  // An editor: the team spaces and their sub-spaces, not Personal.
  const editor = await writable(f.editor);
  for (const sid of [f.firma, f.other, f.a, f.b, f.c]) assert.ok(editor.has(sid));
  assert.equal(editor.has(f.personal), false);
  // A viewer writes nowhere – no menu entries, no dragging (the browser spec).
  assert.deepEqual([...(await writable(f.viewer))], []);
  // A viewer's grant on Personal: the editor sees it but may not write;
  // an editor's grant: they may.
  await act(f.owner, { action: "grant.set", resourceId: f.personal, userId: f.editor.id, role: "viewer" });
  assert.equal((await writable(f.editor)).has(f.personal), false);
  assert.ok((await boot(f.editor, f.wid)).spaces.some((s) => s.id === f.personal));
  await act(f.owner, { action: "grant.set", resourceId: f.personal, userId: f.editor.id, role: "editor" });
  assert.ok((await writable(f.editor)).has(f.personal));
  // Every id listed is one the server lets them reorder in.
  for (const sid of await writable(f.editor)) {
    const children = childSpaces((await boot(f.editor, f.wid)).spaces, sid).map((s) => s.id);
    if (children.length) await reorder(f.editor, sid, children);
  }
  await assert.rejects(reorder(f.viewer, f.firma, [f.a, f.b, f.c]));
  // Spaces in the trash are not listed.
  await run("UPDATE spaces SET deleted_at=? WHERE id=?", nowText(), f.c);
  assert.equal((await writable(f.owner)).has(f.c), false);
});

test("ties and missing positions are spread out first", async () => {
  const f = await fixture();
  await run("UPDATE spaces SET position=NULL WHERE parent_id=?", f.firma);
  assert.deepEqual((await reorder(f.owner, f.firma, [f.personal, f.c, f.b, f.a])).order, [f.personal, f.c, f.b, f.a]);
  assert.deepEqual(await shown(f.owner, f.wid, f.firma), ["Personal", "C", "B", "A"]);
});

test("the pure helpers: moves among siblings, the optimistic order, the positions", () => {
  const spaces = [
    { id: "top", parent_id: null },
    { id: "a", parent_id: "top" },
    { id: "other", parent_id: null },
    { id: "b", parent_id: "top" },
    { id: "a1", parent_id: "a" },
    { id: "c", parent_id: "top" },
    { id: "gone", parent_id: "top", deleted_at: "2026-01-01" },
  ];
  const order = childSpaces(spaces, "top").map((s) => s.id);
  assert.deepEqual(order, ["a", "b", "c"]);
  assert.deepEqual(moveSpaceBy(order, "c", -1), ["a", "c", "b"]);
  assert.equal(moveSpaceBy(order, "a", -1), null);
  assert.deepEqual(dropSpace(order, "a", "c", "after"), ["b", "c", "a"]);
  assert.equal(dropSpace(order, "a", "b", "before"), null);
  // The sidebar right away: only the siblings swap places.
  const overlay = commandOverlay({ action: "space.reorderChildren", parentId: "top", order: ["c", "a", "b"] }, { userId: "u", userName: "U" })!;
  const actor: Identity = { id: "u", name: "U", email: "u@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const workspace: Bootstrap["workspace"] = { id: "w", name: "W", icon: "", role: "owner" };
  const next = overlay.boot!({
    user: actor, workspace, workspaces: [workspace], pages: [], favorites: [], members: [], notifications: [],
    spaces: spaces.map<Space>((space) => ({
      ...space, workspace_id: workspace.id, name: space.id, icon: "", visibility: "team", owner_id: actor.id,
    })),
  });
  assert.deepEqual(next.spaces.map((s) => s.id), ["top", "c", "other", "a", "a1", "b", "gone"]);
  assert.deepEqual(childSpaces(next.spaces, "top").map((s) => s.id), ["c", "a", "b"]);
  // Positions among siblings: the longest run in order stays.
  const changes = reorderPositions(
    [
      { id: "a", position: 2 },
      { id: "b", position: 5 },
      { id: "c", position: 9 },
    ],
    ["c", "a", "b"],
  )!;
  assert.deepEqual([...changes.keys()], ["c"]);
  assert.ok(changes.get("c")! < 2);
});

test("“Alle aufklappen” / “Alle zuklappen” of a sub-space: its pages and the sub-spaces below", () => {
  const spaces = [
    { id: "top", parent_id: null },
    { id: "sub", parent_id: "top" },
    { id: "deep", parent_id: "sub" },
    { id: "sibling", parent_id: "top" },
  ];
  const pages = [
    { id: "p1", parent_id: null, space_id: "sub" },
    { id: "p2", parent_id: "p1", space_id: "sub" },
    { id: "d1", parent_id: null, space_id: "deep" },
    { id: "d2", parent_id: "d1", space_id: "deep" },
    { id: "s1", parent_id: null, space_id: "sibling" },
    { id: "s2", parent_id: "s1", space_id: "sibling" },
  ];
  assert.deepEqual(subspaceFoldChanges(pages, spaces, "sub", true), { "so:sub": true, "so:deep": true, "p:p1": true, "p:d1": true });
  assert.deepEqual(subspaceFoldChanges(pages, spaces, "sub", false), { "so:deep": false, "p:p1": false, "p:d1": false });
});
