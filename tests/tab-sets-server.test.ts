// Tab sets on the server (#1961, lib/tab-sets-server.ts): one person's, in
// one workspace, never a page they cannot read, with limits, and gone with
// the membership, the account and the workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import type { TabSet } from "../lib/tab-sets";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tab-sets-"));
const { all, id, one, run, transaction } = await import("../lib/db");
const { bootstrap, changesOwnSettings, command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { removeFromWorkspace, purgeWorkspace } = await import("../lib/workspace-lifecycle");
const { exportArchive, importArchive } = await import("../lib/archive");
const { MAX_TAB_SET_LENGTH, MAX_TAB_SETS } = await import("../lib/tab-sets");
const { localizedMessage } = await import("../lib/i18n-errors");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await account("anna"),
  ben = await account("ben"),
  stranger = await account("fremd");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const sid = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);
const page = async (title: string, spaceId = sid) => (await act(anna, { action: "page.create", workspaceId: wid, spaceId, title, kind: "document" })).id as string;
const layout = (...places: string[]) => ({ v: 1, focused: 0, frames: [{ active: 0, tabs: places.map((place) => ({ stack: [place], index: 0 })) }] });
const sets = async (who: Identity, workspace = wid) => ((await bootstrap(who, workspace)) as unknown as { tabSets: TabSet[] }).tabSets;
const places = (set: TabSet) => set.layout.frames.flatMap((f) => f.tabs.map((t) => t.stack[0]));
const refused = (status: number) => (error: unknown) => (error as { status?: number }).status === status;
const create = (who: Identity, name: string, value: unknown, workspaceId = wid) => act(who, { action: "tabSet.create", workspaceId, name, layout: value });

const plan = await page("Plan"),
  notes = await page("Notes");

test("save, rename, update and delete; every device of the person gets them, nobody else", async () => {
  const { id: made } = await create(anna, "  Design \n work ", layout("home", `page=${plan}`));
  let [set] = await sets(anna);
  assert.deepEqual([set.id, set.name, places(set)], [made, "Design work", ["home", `page=${plan}`]]);
  assert.deepEqual(await sets(ben), []);
  await act(anna, { action: "tabSet.update", id: made, name: "Development" });
  [set] = await sets(anna);
  assert.deepEqual([set.name, places(set)], ["Development", ["home", `page=${plan}`]]);
  await act(anna, { action: "tabSet.update", id: made, layout: layout(`page=${notes}`) });
  [set] = await sets(anna);
  assert.deepEqual([set.name, places(set)], ["Development", [`page=${notes}`]]);
  for (const who of [ben, stranger]) {
    await assert.rejects(act(who, { action: "tabSet.update", id: made, name: "Mine" }), refused(404));
    await assert.rejects(act(who, { action: "tabSet.delete", id: made }), refused(404));
  }
  await assert.rejects(create(stranger, "In", layout("home")), refused(403));
  await act(anna, { action: "tabSet.delete", id: made });
  assert.deepEqual(await sets(anna), []);
  for (const action of ["tabSet.create", "tabSet.update", "tabSet.delete"]) assert.ok(changesOwnSettings(action), action);
});

test("a page one cannot read is neither stored nor named, and back with the right to read it", async () => {
  const priv = (await act(anna, { action: "space.create", workspaceId: wid, name: "Private", private: true })).id as string;
  const secret = await page("Secret plan", priv);
  const title = "Secret plan";
  // Ben makes up a set with it: left out, as an id that is no page.
  const { id: made } = await create(ben, "Guess", layout("home", `page=${secret}`, `page=${id()}`));
  assert.ok(!(await one<{ layout: string }>("SELECT layout FROM tab_sets WHERE id=?", made))!.layout.includes(secret));
  await assert.rejects(create(ben, "Only that", layout(`page=${secret}`)), refused(400));
  await assert.rejects(create(ben, "Only nothing", layout(`page=${id()}`)), refused(400));
  // Shared with him, saved, and taken away again.
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','viewer','page',?)", secret, ben.id, wid);
  await act(ben, { action: "tabSet.update", id: made, layout: layout("home", `page=${secret}`, `page=${plan}`) });
  assert.deepEqual(places((await sets(ben))[0]), ["home", `page=${secret}`, `page=${plan}`]);
  await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", secret, ben.id);
  const answer = JSON.stringify(await sets(ben));
  assert.ok(!answer.includes(secret) && !answer.includes(title));
  assert.deepEqual(places((await sets(ben))[0]), ["home", `page=${plan}`]);
  // Renaming meanwhile does not lose it.
  await act(ben, { action: "tabSet.update", id: made, name: "Later" });
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','viewer','page',?)", secret, ben.id, wid);
  assert.equal(places((await sets(ben))[0]).length, 3);
  // A set of only that page stays in the list, empty, once it is gone.
  await act(ben, { action: "tabSet.update", id: made, layout: layout(`page=${secret}`) });
  await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", secret, ben.id);
  assert.deepEqual((await sets(ben))[0].layout.frames, []);
  await act(ben, { action: "tabSet.delete", id: made });
});

test("input is checked, stored in its clean form and limited", async () => {
  for (const name of ["", "   ", "x".repeat(61), 5, null]) await assert.rejects(create(anna, name as string, layout("home")));
  for (const bad of [null, undefined, "x", { v: 1 }, layout("javascript:alert(1)")]) await assert.rejects(create(anna, "Bad", bad), refused(400));
  const { id: made } = await create(anna, "Clean", { ...layout("home"), extra: "SPAM", frames: [{ active: 9, title: "SPAM", tabs: [{ stack: ["inbox", "home"], index: 1, title: "SPAM" }] }] });
  const stored = (await one<{ layout: string }>("SELECT layout FROM tab_sets WHERE id=?", made))!.layout;
  assert.deepEqual(JSON.parse(stored), layout("home"));
  // Four full views of records fit.
  const record = () => `page=${plan}&row=${id()}&full=1`;
  const full = { v: 1, focused: 0, frames: Array.from({ length: 4 }, () => ({ active: 0, tabs: Array.from({ length: 40 }, () => ({ stack: [record()], index: 0, pinned: true })) })) };
  await act(anna, { action: "tabSet.update", id: made, layout: full });
  const length = (await one<{ layout: string }>("SELECT layout FROM tab_sets WHERE id=?", made))!.layout.length;
  assert.ok(length > 10_000 && length <= MAX_TAB_SET_LENGTH, String(length));
  assert.equal(places((await sets(anna))[0]).length, 120);
  for (let i = 1; i < MAX_TAB_SETS; i++) await create(anna, `Set ${i}`, layout("home"));
  let message = "";
  await assert.rejects(create(anna, "One more", layout("home")), (error: Error) => refused(409)(error) && !!(message = error.message));
  assert.equal(localizedMessage(message, "en"), `At most ${MAX_TAB_SETS} tab sets per person and workspace.`);
  await run("DELETE FROM tab_sets WHERE user_id=?", anna.id);
});

test("they go with the membership, the workspace and the account", async () => {
  const other = await createWorkspace(ben.id, "Ben's");
  await create(ben, "Here", layout("home"));
  await create(ben, "There", layout("home"), other);
  assert.deepEqual((await sets(ben, other)).map((s) => s.name), ["There"]);
  await transaction(() => removeFromWorkspace(ben.id, wid));
  assert.deepEqual((await all<{ name: string }>("SELECT name FROM tab_sets WHERE user_id=?", ben.id)).map((s) => s.name), ["There"]);
  await transaction(() => purgeWorkspace(other));
  assert.deepEqual(await all("SELECT id FROM tab_sets WHERE user_id=?", ben.id), []);
  const gone = await account("gone");
  await run("INSERT INTO members VALUES(?,?,?)", wid, gone.id, "editor");
  await create(gone, "Mine", layout("home"));
  await run("DELETE FROM members WHERE user_id=?", gone.id);
  await run("DELETE FROM users WHERE id=?", gone.id);
  assert.deepEqual(await all("SELECT id FROM tab_sets WHERE user_id=?", gone.id), []);
});

test("a workspace's archive brings the exporter's sets along, with the new pages", async () => {
  await create(anna, "Moved", layout("home", `page=${plan}`, `chat/${id()}`));
  const wid2 = await createWorkspace(anna.id, "Copy");
  await importArchive(anna, wid2, await exportArchive(anna, wid));
  const [set, ...more] = await sets(anna, wid2);
  assert.equal(more.length, 0);
  assert.equal(set.name, "Moved");
  const copy = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Plan'", wid2))!.id;
  assert.notEqual(copy, plan);
  assert.deepEqual(places(set), ["home", `page=${copy}`]);
});
