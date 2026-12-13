// Which saved templates a workspace archive carries: kinds an archive can
// hold (documents, databases, notebooks), the workspace's shared ones and
// the exporter's own; a guest exports only their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-archive-templates-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, readZip } = await import("../modules/import-export/archive");
const { enterContentLocale } = await import("../modules/platform/content-locale");
enterContentLocale("de");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  guest = await user("Guest");
const wid = await createWorkspace(owner.id, "Templates");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
const template = (name: string, kind: string, by: Identity, visibility: string) =>
  run("INSERT INTO templates(id,workspace_id,name,kind,payload,created_by,visibility) VALUES(?,?,?,?,?,?,?)", id(), wid, name, kind, JSON.stringify({ html: "<p></p>" }), by.id, visibility);
await template("Shared doc", "document", owner, "workspace");
await template("Owner private", "document", owner, "private");
await template("Editor private", "database", editor, "private");
await template("Shared board", "whiteboard", owner, "workspace");
await template("Guest own", "notebook", guest, "private");

const names = async (who: Identity) => {
  const entries = await readZip(await exportArchive(who, wid));
  const manifest: { templates: { name: string }[] } = JSON.parse(entries.get("flowplan.json")!.toString());
  return manifest.templates.map((t) => t.name).sort();
};

test("a member exports shared templates and their own, of the kinds an archive carries", async () => {
  assert.deepEqual(await names(editor), ["Editor private", "Shared doc"]);
  assert.deepEqual(await names(owner), ["Owner private", "Shared doc"]);
});

test("a guest exports only their own templates", async () => {
  assert.deepEqual(await names(guest), ["Guest own"]);
});
