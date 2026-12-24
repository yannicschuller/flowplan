// #1579: a command about a person, account or comment that does not exist
// answers 404 instead of "ok". #1578: the one-hour limits say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-unknown-targets-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { register } = await import("../modules/auth/local-auth");

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: true, disabled: 0, created_at: "" };
};
const anna = await person("Anna");
const ben = await person("Ben");
const stranger = await person("Eva");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const page = await createPage(wid, space, anna.id, "Plan");
const status = async (body: Record<string, unknown>) =>
  await command(anna, { workspaceId: wid, ...body }).then(
    () => 200,
    (e: { status?: number }) => e.status,
  );

test("a role for somebody who is no member: 404, and nobody becomes one", async () => {
  assert.equal(await status({ action: "member.role", userId: id(), role: "editor" }), 404);
  assert.equal(await status({ action: "member.role", userId: stranger.id, role: "editor" }), 404);
  assert.equal(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", wid, stranger.id), undefined);
  assert.equal(await status({ action: "member.role", userId: ben.id, role: "editor" }), 200);
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id))!.role, "editor");
});

test("unknown accounts and comments: 404", async () => {
  assert.equal(await status({ action: "admin.user", userId: id(), disabled: true }), 404);
  assert.equal(await status({ action: "admin.revoke", userId: id() }), 404);
  assert.equal(await status({ action: "admin.revoke", userId: ben.id }), 200);
  assert.equal(await status({ action: "comment.resolve", pageId: page, commentId: id(), resolved: true }), 404);
  await command(anna, { action: "comment.create", workspaceId: wid, pageId: page, body: "Hallo" });
  const comment = (await one<{ id: string }>("SELECT id FROM comments WHERE page_id=?", page))!.id;
  assert.equal(await status({ action: "comment.resolve", pageId: page, commentId: comment, resolved: true }), 200);
});

test("too many registrations from one address: the message names the hour", async () => {
  let message = "";
  for (let i = 0; i < 11; i++) message = await register({}, "en", "192.0.2.15").then(() => "", (e: Error) => e.message);
  assert.equal(message, "Too many attempts. Please try again in an hour.");
});
