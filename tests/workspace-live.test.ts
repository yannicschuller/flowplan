// The workspace's live signal (#383, modules/workspaces/workspace-live.ts): what changed
// reaches the open tabs of the workspace – the tree (versions moved), the
// person's own notifications (wherever they are inserted), pages they may
// read – and nothing names a page someone cannot see. Signals from other
// instances (the cluster bus) are delivered here as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import type { onBus } from "../modules/platform/cluster/bus";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-live-"));
const { id, run } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { tick, pagesChanged } = await import("../modules/workspaces/workspace-live");
const { watchWorkspace } = await import("../modules/app-shell/watch-workspace");
const { documentChanged } = await import("../modules/document-model/document-live");
const { database } = await import("../modules/platform/db-driver");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  member = await user("member"),
  wid = await createWorkspace(owner.id, "Live"),
  other = await createWorkspace(owner.id, "Other"),
  team = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, member.id, "editor");
const privateSpace = id();
await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)", privateSpace, wid, "Privat", "private", owner.id);
const create = async (extra: { title: string; kind?: "database"; spaceId?: string }) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, ...extra })).id;
const tasks = await create({ title: "Tasks", kind: "database" });
const secret = await create({ title: "Geheim", kind: "database", spaceId: privateSpace });

type BusHandler = Parameters<typeof onBus>[1];
const cluster: typeof globalThis & { flowplanBus?: { handlers: Map<string, Set<BusHandler>> } } = globalThis;
function workspaceHandlers() {
  const handlers = cluster.flowplanBus?.handlers.get("workspace");
  assert.ok(handlers && handlers.size, "listening on the bus");
  return handlers;
}
type Signal = { type: string; parts?: string[]; pages?: string[] };
// A tab: what it was sent.
function tab(person: Identity, workspaceId = wid) {
  const got: Signal[] = [];
  const stop = watchWorkspace(person, workspaceId, (event) => got.push(JSON.parse(event.replace(/^data: /, "").trim())));
  return {
    got,
    stop,
    take() {
      const out = got.filter((s) => s.type === "changed");
      got.length = 0;
      return out;
    },
  };
}
// At least one round of the signal (it also runs on its own every 250 ms),
// then more until what the test waits for has arrived – at most 10 s. A
// change may be seen only a round later (on PostgreSQL its cache version
// can move after the round that ran first), and stopping at the first round
// left it for the next assertion, or the next test.
const settle = async (arrived: () => boolean = () => true) => {
  const deadline = Date.now() + 10_000;
  let ran = false;
  while (Date.now() < deadline) {
    if (await tick()) ran = true;
    if (ran && arrived()) return;
    await setImmediate();
  }
  assert.fail("Workspace signal did not arrive within 10 seconds");
};
// Whether a tab got a signal with this part (and naming this page).
const heard =
  (t: { got: Signal[] }, part: string, page?: string) =>
  () =>
    t.got.some((s) => s.type === "changed" && !!s.parts?.includes(part) && (!page || !!s.pages?.includes(page)));
const each =
  (...checks: (() => boolean)[]) =>
  () =>
    checks.every((check) => check());

const ownerTab = tab(owner),
  memberTab = tab(member),
  otherTab = tab(member, other);
// Everything so far delivered and forgotten: rounds until two in a row
// bring nothing (at most 40).
const drain = async () => {
  for (let quiet = 0, round = 0; quiet < 2 && round < 40; round++) {
    await settle();
    let changed = false;
    for (const t of [ownerTab, memberTab, otherTab]) if (t.take().length) changed = true;
    quiet = changed ? 0 : quiet + 1;
  }
};
await drain();
// The parts of what a tab got, and the pages named.
const parts = (got: Signal[]) => [...new Set(got.flatMap((s) => s.parts ?? []))].sort();
const named = (got: Signal[]) => [...new Set(got.flatMap((s) => s.pages ?? []))].sort();

test("a tab starts with ready", () => {
  const t = tab(member);
  assert.deepEqual(t.got, [{ type: "ready" }]);
  t.stop();
});

test("a changed record names its database – only to those who may read it", async () => {
  await drain();
  const row = createdResult(await command(owner, { action: "row.create", pageId: tasks, cells: { title: "A" } })).id;
  await settle(each(heard(memberTab, "pages", tasks), heard(ownerTab, "pages", tasks)));
  assert.deepEqual(named(memberTab.take()), [tasks]);
  assert.deepEqual(named(ownerTab.take()), [tasks]);
  assert.deepEqual(named(otherTab.take()), [], "another workspace hears no page");
  await command(owner, { action: "row.update", pageId: tasks, rowId: row, version: 1, cells: { title: "B" } });
  await settle(heard(memberTab, "pages", tasks));
  assert.deepEqual(named(memberTab.take()), [tasks]);
  await drain();
  // The private database: its id goes to the owner only.
  await command(owner, { action: "row.create", pageId: secret, cells: { title: "S" } });
  await settle(heard(ownerTab, "pages", secret));
  assert.deepEqual(named(ownerTab.take()), [secret]);
  assert.deepEqual(named(memberTab.take()), [], "nothing about a page the member cannot see");
});

test("the tree: a new page, a rename, a permission", async () => {
  await drain();
  const page = await create({ title: "Neu" });
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "new page");
  await drain();
  await command(owner, { action: "page.update", pageId: page, patch: { title: "Umbenannt" } });
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "rename");
  assert.deepEqual(otherTab.take(), [], "a rename: not another workspace's tabs");
  ownerTab.take();
  // Permissions anywhere: every workspace looks again (no ids in it).
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", secret, member.id, "", "viewer", "page", wid);
  await settle(each(heard(memberTab, "tree"), heard(otherTab, "tree")));
  assert.deepEqual(memberTab.take(), [{ type: "changed", parts: ["tree"] }]);
  assert.deepEqual(otherTab.take(), [{ type: "changed", parts: ["tree"] }]);
  ownerTab.take();
  await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", secret, member.id);
  await settle(each(heard(memberTab, "tree"), heard(otherTab, "tree")));
  for (const t of [ownerTab, memberTab, otherTab]) t.take();
});

test("the tree: a space moved, renamed or given another icon (schema 118)", async () => {
  await drain();
  await run("UPDATE spaces SET position=? WHERE id=?", 7, team);
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "moved");
  assert.deepEqual(otherTab.take(), [], "not another workspace's tabs");
  await drain();
  await run("UPDATE spaces SET name=? WHERE id=?", "Team neu", team);
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "renamed");
  await drain();
  await run("UPDATE spaces SET icon=? WHERE id=?", "star", team);
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "icon");
  await drain();
});

// PostgreSQL: a statement outside a transaction counts as a write when it
// is sent, but the other connections see it only once it is done. A round
// that looked at the versions in between (the timer runs every 250 ms) saw
// the old ones under the new write generation – and did not look again
// until some other write: the change came with the next test's signal, or
// a later round reported a permission change to every workspace (CI).
test("the tree: a write still running while a round looks is heard once it is done", { skip: database().backend !== "postgres" && "PostgreSQL only: SQLite statements run synchronously" }, async () => {
  await drain();
  const write = run("UPDATE spaces SET position=? WHERE id=? AND (SELECT 1 FROM pg_sleep(0.4))=1", 9, team);
  // Rounds while the statement runs: the old versions.
  for (const until = Date.now() + 200; Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 10));
    await tick();
  }
  await write;
  await settle(heard(memberTab, "tree"));
  assert.ok(parts(memberTab.take()).includes("tree"), "heard after it was done");
  assert.deepEqual(otherTab.take(), [], "not another workspace's tabs");
  await drain();
});

test("notifications: to the recipient's tabs only, from wherever they are inserted", async () => {
  await drain();
  await run("INSERT INTO notifications(id,user_id,body,kind) VALUES(?,?,?,'mention')", id(), member.id, "Hallo");
  await settle(each(heard(memberTab, "notifications"), heard(otherTab, "notifications")));
  const got = memberTab.take();
  assert.deepEqual(got, [{ type: "changed", parts: ["notifications"] }]);
  assert.deepEqual(otherTab.take(), [{ type: "changed", parts: ["notifications"] }], "the person's tab in another workspace too");
  assert.deepEqual(ownerTab.take(), [], "not someone else's");
  // Marking read through a command.
  await command(member, { action: "notification.read" });
  await settle(heard(memberTab, "notifications"));
  assert.ok(memberTab.take().some((s) => s.parts?.includes("notifications")));
  otherTab.take();
  ownerTab.take();
});

test("changes outside commands (documentChanged) and from other instances (bus)", async () => {
  await drain();
  documentChanged(tasks, null);
  await settle(heard(memberTab, "pages", tasks));
  assert.deepEqual(memberTab.take(), [{ type: "changed", parts: ["pages"], pages: [tasks] }]);
  ownerTab.take();
  // What another instance saw arrives on the bus.
  for (const handler of workspaceHandlers()) handler({ trees: [], people: [member.id], pages: [tasks, secret] }, "other-instance");
  await settle(each(heard(memberTab, "notifications"), heard(memberTab, "pages", tasks), heard(ownerTab, "pages", secret)));
  const memberGot = memberTab.take();
  assert.deepEqual([parts(memberGot), named(memberGot)], [["notifications", "pages"], [tasks]], "the private page is left out here too");
  assert.deepEqual(named(ownerTab.take()), [tasks, secret].sort());
  otherTab.take();
});

test("the instance's notices: a maintenance or a move reaches every tab, also from other instances (#515)", async () => {
  const { saveMaintenance } = await import("../modules/admin/admin-ops");
  const { authorizeMove, freezeSource, prepareMove, unfreezeSource } = await import("../modules/admin/instance-move");
  await drain();
  const now = Date.now();
  await saveMaintenance(owner.id, { message: "Update", start: now + 60_000, end: now + 3_600_000 });
  await settle(each(...[ownerTab, memberTab, otherTab].map((t) => heard(t, "maintenance"))));
  for (const t of [ownerTab, memberTab, otherTab]) assert.deepEqual(t.take(), [{ type: "changed", parts: ["maintenance"] }], "every workspace, every person");
  await saveMaintenance(owner.id, null);
  await settle(heard(memberTab, "maintenance"));
  assert.deepEqual(parts(memberTab.take()), ["maintenance"], "called off");
  // A move: read-only, then unfrozen.
  const prepared = await prepareMove(owner);
  await drain();
  const request = new Request(prepared.url, { headers: { authorization: `Bearer ${prepared.token}` } });
  const { state } = await authorizeMove(request, "freeze");
  await freezeSource(state);
  await settle(heard(otherTab, "maintenance"));
  assert.deepEqual(parts(otherTab.take()), ["maintenance"]);
  await unfreezeSource(owner);
  await settle(heard(ownerTab, "maintenance"));
  assert.deepEqual(parts(ownerTab.take()), ["maintenance"]);
  // From another instance, over the bus.
  await drain();
  for (const handler of workspaceHandlers()) handler({ trees: [], people: [], pages: [], notices: true }, "other-instance");
  await settle(each(...[ownerTab, memberTab, otherTab].map((t) => heard(t, "maintenance"))));
  for (const t of [ownerTab, memberTab, otherTab]) assert.deepEqual(parts(t.take()), ["maintenance"]);
  // Nothing about notices: no part.
  documentChanged(tasks, null);
  await settle(heard(memberTab, "pages", tasks));
  assert.ok(memberTab.take().every((s) => !s.parts?.includes("maintenance")));
  await drain();
});

test("a stopped tab hears nothing; a deleted page is not named", async () => {
  await drain();
  const t = tab(member);
  t.stop();
  pagesChanged([tasks]);
  // The open tab of the same person hears it: the round has run.
  await settle(heard(memberTab, "pages", tasks));
  assert.deepEqual(t.take(), []);
  memberTab.take();
  ownerTab.take();
  const gone = await create({ title: "Weg" });
  await settle(heard(memberTab, "tree"));
  for (const x of [ownerTab, memberTab, otherTab]) x.take();
  await run("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", gone);
  pagesChanged([gone]);
  await settle(heard(memberTab, "tree"));
  const got = memberTab.take();
  assert.ok(got.every((s) => !s.pages?.includes(gone)), "a page in the trash is not named");
  assert.ok(got.some((s) => s.parts?.includes("tree")), "the tree changed");
  ownerTab.stop();
  memberTab.stop();
  otherTab.stop();
});
