// GET /api/workspace-icon/<id> (modules/workspaces/workspace-icon-file.ts): a workspace's
// uploaded symbol for the desktop app's instance rail – to its members
// only, and only when it is an image.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-icon-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { workspaceIconOf } = await import("../modules/workspaces/workspace-icon-file");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: "", disabled: 0, created_at: "", groups: [], isAdmin: false } satisfies Identity;
}

test("members get the image; others, other symbols and bad ids get the same 404", async () => {
  const ana = await person("Ana"),
    stranger = await person("Fremd");
  const wid = await createWorkspace(ana.id, "Team");
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7]);
  await run("UPDATE workspaces SET icon=? WHERE id=?", `data:image/png;base64,${bytes.toString("base64")}`, wid);
  const file = await workspaceIconOf(ana, wid);
  assert.equal(file.mime, "image/png");
  assert.deepEqual(Buffer.from(file.data), bytes);
  const notFound = { status: 404 };
  await assert.rejects(workspaceIconOf(stranger, wid), notFound);
  await assert.rejects(workspaceIconOf(ana, "not-an-id"), notFound);
  await assert.rejects(workspaceIconOf(ana, id()), notFound);
  await run("UPDATE workspaces SET icon=? WHERE id=?", "🚀", wid);
  await assert.rejects(workspaceIconOf(ana, wid), notFound);
});
