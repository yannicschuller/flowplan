// Who sees which own whiteboard templates and rack devices, in which order:
// guests only their own, members their own and the workspace's (whiteboard
// templates: not someone else's private ones; rack devices: all), sorted by
// name without regard to case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-whiteboard-own-templates-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const boardTemplates = await import("../modules/whiteboards/whiteboard-user-templates");
const racks = await import("../modules/whiteboards/whiteboard-rack-server");

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
};
const sticky = (text: string) => [{ id: "s", type: "sticky", x: 0, y: 0, w: 100, h: 100, text }];
const forbidden = (e: { status?: number }) => e.status === 403;

async function setup() {
  const owner = await person("owner"),
    editor = await person("editor"),
    guest = await person("guest");
  const wid = await createWorkspace(owner.id, "Eigene Vorlagen");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const board = String(createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Board", kind: "whiteboard" })).id);
  // Saved while a member, a guest afterwards (guests cannot save).
  const makeGuest = async () => {
    await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
    await command(owner, { action: "grant.set", resourceId: board, userId: guest.id, role: "editor" });
  };
  return { owner, editor, guest, board, makeGuest };
}

test("whiteboard templates: guests see their own, members their own and the workspace's, by name", async () => {
  const { owner, editor, guest, board, makeGuest } = await setup();
  await boardTemplates.saveBoardTemplate(editor, board, { name: "gamma", items: sticky("g") });
  await boardTemplates.saveBoardTemplate(owner, board, { name: "Beta", items: sticky("b") });
  await boardTemplates.saveBoardTemplate(owner, board, { name: "Geheim", items: sticky("x"), private: true });
  await boardTemplates.saveBoardTemplate(guest, board, { name: "alpha", items: sticky("a") });
  await boardTemplates.saveBoardTemplate(guest, board, { name: "Delta", items: sticky("d"), private: true });
  await makeGuest();
  const names = async (who: Identity) => (await boardTemplates.listBoardTemplates(who, board)).map((t) => t.name);
  assert.deepEqual(await names(guest), ["alpha", "Delta"]);
  assert.deepEqual(await names(editor), ["alpha", "Beta", "gamma"]);
  assert.deepEqual(await names(owner), ["alpha", "Beta", "gamma", "Geheim"]);
});

test("rack devices: guests see their own, members all, by name; only the creator or an owner deletes", async () => {
  const { owner, editor, guest, board, makeGuest } = await setup();
  const save = async (who: Identity, name: string) =>
    (await racks.saveRackTemplate(who, board, { name, device: { kind: "server", height: 2 } })).id;
  await save(editor, "switch");
  const owners = await save(owner, "Router");
  await save(guest, "ap");
  await save(guest, "Firewall");
  await makeGuest();
  const names = async (who: Identity) => (await racks.listRackTemplates(who, board)).map((t) => t.name);
  assert.deepEqual(await names(guest), ["ap", "Firewall"]);
  assert.deepEqual(await names(editor), ["ap", "Firewall", "Router", "switch"]);
  await assert.rejects(async () => await racks.deleteRackTemplate(editor, board, owners), forbidden);
  assert.deepEqual(await racks.deleteRackTemplate(owner, board, owners), { ok: true });
  assert.deepEqual(await names(owner), ["ap", "Firewall", "switch"]);
});
