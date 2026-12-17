// A page shared in a call ("Seite freigeben", modules/calls/page-share.ts)
// in the bootstrap's page list (modules/workspaces/bootstrap-pages.ts): the
// list is kept across requests, a call's share is not. A signed-in person
// sees the page while in the call, an API token of theirs never, whichever
// asks first, and the page goes when the presence goes stale without any
// write.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-bootstrap-call-shares-"));

const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { sidebarPages } = await import("../modules/workspaces/bootstrap-pages");
const store = await import("../modules/calls/store");
const pageShare = await import("../modules/calls/page-share");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const mara = await user("Mara"),
  vera = await user("Vera"),
  ida = await user("Ida"),
  wid = await createWorkspace(mara.id, "Calls");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, ida.id, "viewer");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
const team = (await bootstrap(mara, wid)).spaces[0].id;
const secret = createdResult(await command(mara, { action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const newPage = async (title: string, spaceId: string) => createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId, title, kind: "document" })).id;
const room = await newPage("Besprechung", team);
const plan = await newPage("Strategie", secret);
const token = (who: Identity): Identity => ({ ...who, apiScope: "read" });
const ids = async (who: Identity) => (await bootstrap(who, wid)).pages.map((p) => p.id);

const mc = id();
const { call } = await store.joinCall(mara, { kind: "page", id: room }, mc);
await pageShare.startPageShare(mara, call.id, mc, { page: plan, role: "viewer" });

test("session first, then an API token of the same person: the token never gets the call's page", async () => {
  await store.joinCall(vera, { kind: "page", id: room }, id());
  assert.ok((await ids(vera)).includes(plan), "in the call: shown");
  assert.ok(!(await ids(token(vera))).includes(plan), "the token: not shown");
  assert.ok((await ids(vera)).includes(plan), "the session again: shown");
});

test("API token first, then the session: the session still gets the call's page", async () => {
  await store.joinCall(ida, { kind: "page", id: room }, id());
  assert.ok(!(await ids(token(ida))).includes(plan));
  assert.ok((await ids(ida)).includes(plan));
  // Shown in the workspace's order, between the pages around it.
  const all = (await sidebarPages(mara, wid, false)).pages.map((p) => p.id);
  const mine = await ids(ida);
  assert.deepEqual(mine, all.filter((p) => mine.includes(p)));
});

test("the share's page names itself in the kept part's tag, so the ETag changes when it ends", async () => {
  const session = (await sidebarPages(vera, wid, false)).tag!;
  const viaToken = (await sidebarPages(token(vera), wid, false)).tag!;
  assert.equal(session.key, viaToken.key);
  assert.notEqual(session.version, viaToken.version);
});

test("a page below a record gone from a database shared in a call: never kept, never for the token", async () => {
  const db = createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: secret, title: "Budget", kind: "database" })).id;
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by,access) VALUES(?,?,?,?,?)", rid, db, JSON.stringify({ title: "Q1" }), mara.id, "inherit");
  const below = createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: secret, title: "Q1 notes", kind: "document", parentId: db, parentRowId: rid })).id;
  // Replaced by an old version of the database: the record is gone, not in the trash.
  await run("DELETE FROM rows WHERE id=?", rid);
  const room2 = await newPage("Budgetrunde", team);
  const host = id();
  const { call: second } = await store.joinCall(mara, { kind: "page", id: room2 }, host);
  await pageShare.startPageShare(mara, second.id, host, { page: db, role: "viewer" });
  const guest = await user("Gast");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await store.joinCall(guest, { kind: "page", id: room2 }, id());
  const seen = await ids(guest);
  assert.ok(seen.includes(db), "the shared database: shown");
  assert.ok(!seen.includes(below), "its record's page: not through the call");
  assert.ok(!(await ids(token(guest))).includes(below), "the token: not shown");
  assert.ok(!(await ids(token(guest))).includes(db));
});

test("the presence goes stale without a write: the page is gone", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  assert.ok((await ids(vera)).includes(plan));
  t.mock.timers.tick(store.STALE_MS + 1000);
  assert.ok(!(await ids(vera)).includes(plan), "no longer in the call");
  assert.ok(!(await ids(ida)).includes(plan));
});
