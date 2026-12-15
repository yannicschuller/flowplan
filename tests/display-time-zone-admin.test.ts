import type { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "knote-zone-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { instanceSettings } = await import("../modules/instance/instance-settings");

async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  const email = uid + "@example.test";
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, email);
  return { id: uid, name, email, disabled: 0, created_at: "", groups: isAdmin ? ["flowplan-admins"] : [], isAdmin };
}

test("only instance admins can set the display time zone, visible across workspaces and resettable", async () => {
  const admin = await account("Admin", true);
  const owner = await account("Workspace owner");
  const first = await createWorkspace(admin.id, "One");
  const second = await createWorkspace(owner.id, "Two");
  const setZone = (user: Identity, displayTimeZone: z.JSONType) => command(user, { action: "admin.settings", settings: { displayTimeZone } });
  const readZone = async () => (await bootstrap(owner, second)).instance?.displayTimeZone;
  assert.equal(await readZone(), null);
  await assert.rejects(setZone(owner, "Europe/Paris"));
  assert.equal(await readZone(), null);
  await setZone(admin, "Asia/Tokyo");
  assert.equal((await bootstrap(admin, first)).instance?.displayTimeZone, "Asia/Tokyo");
  assert.equal(await readZone(), "Asia/Tokyo");
  assert.equal((await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='displayTimeZone'"))?.value, '"Asia/Tokyo"');
  for (const invalid of ["+09:00", "Asia/Nowhere", "", 9, false]) await assert.rejects(setZone(admin, invalid));
  await command(admin, { action: "admin.settings", settings: { name: "Example" } });
  assert.equal((await instanceSettings()).displayTimeZone, "Asia/Tokyo");
  await setZone(admin, "UTC");
  assert.equal(await readZone(), "UTC");
  await setZone(admin, null);
  assert.equal(await readZone(), null);
  await run("UPDATE instance_settings SET value=? WHERE key='displayTimeZone'", '"Unknown/Zone"');
  assert.equal((await instanceSettings()).name, "Example");
  assert.equal(await readZone(), null);
});
