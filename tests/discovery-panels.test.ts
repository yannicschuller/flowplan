// The panels below pages and records (#1015, modules/shared/discovery-panels.ts): three
// switches, per account (on every device), else the workspace's default set
// by its owners, else on. Both come with the bootstrap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statusOrZod } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-discovery-"));
const { run, id, one, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const panels = await import("../modules/shared/discovery-panels");

const on = { related: true, backlinks: true, mentions: true };
async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const rejects = async <Result>(fn: () => Promise<Result>, status: number) =>
  await assert.rejects(fn, statusOrZod(status));

test("resolution per panel: the account's choice, else the workspace's default, else on", () => {
  const { resolveDiscoveryPanels: resolve } = panels;
  assert.deepEqual(resolve(null, null), on);
  assert.deepEqual(resolve(null, { related: false }), { ...on, related: false });
  assert.deepEqual(resolve({ related: true, mentions: false }, { related: false, backlinks: false }), { related: true, backlinks: false, mentions: false });
  assert.deepEqual(resolve({ related: true, backlinks: true, mentions: true }, { related: false, backlinks: false, mentions: false }), on);
});

test("stored values are read leniently: only booleans of known panels count", () => {
  const { panelChoiceOf } = panels;
  assert.equal(panelChoiceOf(null), null);
  assert.equal(panelChoiceOf("{broken"), null);
  assert.equal(panelChoiceOf("[]"), null);
  assert.equal(panelChoiceOf({ related: 0, other: false }), null);
  assert.deepEqual(panelChoiceOf('{"related":false,"mentions":"no","x":1}'), { related: false });
  const boot = panels.discoveryPanelsBootOf('{"backlinks":false}', '{"related":false,"backlinks":true}');
  assert.deepEqual(boot, { shown: { related: false, backlinks: false, mentions: true }, own: { backlinks: false }, workspace: { related: false, backlinks: true, mentions: true } });
});

test("the commands are documented for the API and the SDKs; schema 193", () => {
  assert.ok(commandActionNames.includes("profile.discoveryPanels"));
  assert.ok(commandActionNames.includes("workspace.discoveryPanels"));
  assert.ok(SCHEMA_VERSION >= 193);
});

test("each person's choice comes with the bootstrap on every device; owners set the workspace's default", async () => {
  const anna = await account("discovery-anna"),
    ben = await account("discovery-ben");
  const wid = await createWorkspace(anna.id, "Rückverweise");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.deepEqual((await bootstrap(anna, wid)).discoveryPanels, { shown: on, own: null, workspace: on }, "never chosen: all on");

  // The owner's default applies to everyone without a choice.
  const ws = { related: false, backlinks: true, mentions: false };
  assert.deepEqual(await command(anna, { action: "workspace.discoveryPanels", workspaceId: wid, discoveryPanels: ws }), { discoveryPanels: ws });
  assert.deepEqual((await bootstrap(ben, wid)).discoveryPanels, { shown: ws, own: null, workspace: ws });
  assert.ok(await one("SELECT 1 FROM audit WHERE action='workspace.discoveryPanels' AND resource_id=?", wid), "in the activity log");
  // Members cannot change it.
  await rejects(() => command(ben, { action: "workspace.discoveryPanels", workspaceId: wid, discoveryPanels: on }), 403);

  // Ben's own choice overrides the default, only for him.
  const own = { related: true, backlinks: false, mentions: false };
  assert.deepEqual(await command(ben, { action: "profile.discoveryPanels", discoveryPanels: own }), { discoveryPanels: own });
  assert.deepEqual((await bootstrap(ben, wid)).discoveryPanels, { shown: own, own, workspace: ws });
  assert.deepEqual((await bootstrap(anna, wid)).discoveryPanels?.shown, ws);
  // In another workspace his choice applies as well.
  const other = await createWorkspace(ben.id, "Eigener");
  assert.deepEqual((await bootstrap(ben, other)).discoveryPanels, { shown: own, own, workspace: on });

  for (const bad of ["off", false, { related: false }, { related: false, backlinks: true, mentions: "no" }, { ...own, extra: true }])
    await rejects(() => command(ben, { action: "profile.discoveryPanels", discoveryPanels: bad }), 400);
  assert.deepEqual((await bootstrap(ben, wid)).discoveryPanels?.own, own, "a rejected value changes nothing");

  // null: back to the workspace's default.
  assert.deepEqual(await command(ben, { action: "profile.discoveryPanels", discoveryPanels: null }), { discoveryPanels: null });
  assert.deepEqual((await bootstrap(ben, wid)).discoveryPanels, { shown: ws, own: null, workspace: ws });

  // All on again is stored as nothing.
  await command(anna, { action: "workspace.discoveryPanels", workspaceId: wid, discoveryPanels: on });
  assert.equal((await one<{ discovery_panels: string | null }>("SELECT discovery_panels FROM workspaces WHERE id=?", wid))?.discovery_panels, null);
});
