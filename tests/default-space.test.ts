// "Bereich für neue Seiten" (#1889, lib/default-space.ts): a person's own
// space for new pages, per workspace, only while they may write in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-default-space-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("owner"),
  editor = await account("editor");
const wid = await createWorkspace(owner.id, "One"),
  other = await createWorkspace(owner.id, "Two");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = async (workspaceId: string, name: string, visibility: string) => String(((await command(owner, { action: "space.create", workspaceId, name, private: visibility === "private" })) as { id: string }).id);
const team = await space(wid, "Notes", "team"),
  hidden = await space(wid, "Hidden", "private"),
  elsewhere = await space(other, "Elsewhere", "team");
const choose = (user: Identity, workspaceId: string, spaceId: string | null) => command(user, { action: "profile.defaultSpace", workspaceId, spaceId });
const shown = async (user: Identity, workspaceId: string) => (await bootstrap(user, workspaceId)).defaultSpace;

test("per person and workspace, and back to automatic", async () => {
  assert.equal(await shown(owner, wid), null);
  assert.deepEqual(await choose(owner, wid, team), { defaultSpace: team });
  await choose(owner, other, elsewhere);
  assert.deepEqual([await shown(owner, wid), await shown(owner, other), await shown(editor, wid)], [team, elsewhere, null]);
  await choose(owner, wid, hidden);
  assert.equal(await shown(owner, wid), hidden);
  await choose(owner, wid, null);
  assert.deepEqual([await shown(owner, wid), await shown(owner, other)], [null, elsewhere]);
});

test("only a space of this workspace one may write in", async () => {
  await assert.rejects(choose(editor, wid, hidden), /Bereich nicht gefunden/);
  await assert.rejects(choose(owner, wid, elsewhere), /Bereich nicht gefunden/);
  await assert.rejects(choose(owner, wid, id()), /Bereich nicht gefunden/);
  await assert.rejects(choose(editor, other, null));
});

test("without the right to write, or in the trash, it does not count; gone for good, it is forgotten", async () => {
  await choose(editor, wid, team);
  await run("UPDATE members SET role='viewer' WHERE user_id=?", editor.id);
  assert.equal(await shown(editor, wid), null);
  await run("UPDATE members SET role='editor' WHERE user_id=?", editor.id);
  assert.equal(await shown(editor, wid), team);
  const version = async () => (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", team))!.version;
  await command(owner, { action: "space.delete", spaceId: team, confirmName: "Notes", version: await version() });
  assert.equal(await shown(editor, wid), null);
  await command(owner, { action: "space.restore", spaceId: team, version: await version() });
  assert.equal(await shown(editor, wid), team);
  await run("DELETE FROM spaces WHERE id=?", team);
  assert.equal(await one("SELECT 1 FROM default_spaces WHERE user_id=?", editor.id), undefined);
});
