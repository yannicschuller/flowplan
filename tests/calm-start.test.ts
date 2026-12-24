import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calm-start-"));

// The calm start for new accounts (CALM_START_HIDDEN, modules/instance/feature-modules.ts):
// they see the everyday building blocks and switch the others on themselves;
// everyone from before keeps exactly what they see (modules/api/data-steps.ts).
const { CALM_START_HIDDEN, FEATURE_MODULES } = await import("../modules/instance/feature-modules");
const { BLOCK_CORE } = await import("../modules/feature-modules/feature-block-graph");
const { GOAL_MODULES } = await import("../modules/onboarding/onboarding-goals");
const { id, one, run, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { requirePage } = await import("../modules/workspaces/permissions");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { instanceSettings, saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { runDataSteps, CALM_START_STEP } = await import("../modules/api/data-steps");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const stored = async (uid: string) => (await one<{ modules: string | null }>("SELECT modules FROM users WHERE id=?", uid))!.modules;
const again = async () => {
  await run("DELETE FROM data_migrations WHERE name=?", CALM_START_STEP);
  await runDataSteps([CALM_START_STEP]);
};

test("the everyday blocks stay visible, the special ones are hidden; the purpose only adds from those", () => {
  assert.deepEqual([...CALM_START_HIDDEN].sort(), ["calendar", "dashboards", "drawio", "flashcards", "forms", "marketplace", "meetings", "notebooks", "pdf", "timetracking", "workflows"]);
  const hidden = new Set<string>(CALM_START_HIDDEN);
  for (const shown of ["whiteboards", "journal", "folders", "comments", "publishing", "ai", "views"]) assert.ok(FEATURE_MODULES.some((m) => m === shown) && !hidden.has(shown), shown);
  // Nothing visible needs something hidden.
  for (const b of BLOCK_CORE) if (!hidden.has(b.id)) for (const need of b.requires) assert.ok(!hidden.has(need), `${b.id} needs ${need}`);
  for (const [goal, modules] of Object.entries(GOAL_MODULES)) for (const m of modules) assert.ok(hidden.has(m), `${goal}: ${m}`);
});

test("a new instance starts calm: a new account and a guest follow the default without a choice of their own", async () => {
  assert.deepEqual([...(await instanceSettings()).modulesDefault].sort(), [...CALM_START_HIDDEN].sort());
  const anna = await account("Anna");
  const wid = await createWorkspace(anna.id, "Neu");
  const boot = await bootstrap(anna, wid);
  assert.equal(await stored(anna.id), null);
  assert.equal(boot.modules?.own, false);
  assert.deepEqual([...boot.modules!.hidden].sort(), [...CALM_START_HIDDEN].sort());
  const guest = await account("Gast");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
  assert.deepEqual([...(await bootstrap(guest, wid)).modules!.hidden].sort(), [...CALM_START_HIDDEN].sort());
});

test("an update keeps what every existing account sees; only accounts made afterwards start calm", async () => {
  // As before the update: nothing hidden by default, stored or not.
  for (const before of ["[]", null]) {
    if (before === null) await run("DELETE FROM instance_settings WHERE key='modulesDefault'");
    else await saveInstanceSettings({ modulesDefault: [] });
    const never = await account(`Nie${before === null ? "2" : ""}`),
      chose = await account(`Selbst${before === null ? "2" : ""}`),
      all_ = await account(`Alles${before === null ? "2" : ""}`);
    await run("UPDATE users SET modules=? WHERE id=?", '["whiteboards"]', chose.id);
    await run("UPDATE users SET modules='[]' WHERE id=?", all_.id);
    const wid = await createWorkspace(never.id, "Alt");
    await again();
    assert.deepEqual((await bootstrap(never, wid)).modules!.hidden, [], "somebody who never chose still sees everything");
    assert.equal(await stored(chose.id), '["whiteboards"]');
    assert.equal(await stored(all_.id), "[]");
    assert.equal((await all("SELECT 1 FROM users WHERE modules IS NULL")).length, 0);
    const fresh = await account(`Frisch${before === null ? "2" : ""}`);
    const own = await createWorkspace(fresh.id, "Frisch");
    assert.deepEqual([...(await bootstrap(fresh, own)).modules!.hidden].sort(), [...CALM_START_HIDDEN].sort());
    // Once: the next start changes nothing for the accounts made since.
    await runDataSteps([CALM_START_STEP]);
    assert.equal(await stored(fresh.id), null);
  }
});

test("an administrator's own default stays, and with it the accounts that follow it", async () => {
  await saveInstanceSettings({ modulesDefault: ["ai"] });
  const follows = await account("Folgt");
  const wid = await createWorkspace(follows.id, "Vorgabe");
  await again();
  assert.deepEqual((await instanceSettings()).modulesDefault, ["ai"]);
  assert.equal(await stored(follows.id), null);
  assert.deepEqual((await bootstrap(follows, wid)).modules!.hidden, ["ai"]);
  // An administrator may also choose "everything" for new accounts afterwards.
  await saveInstanceSettings({ modulesDefault: [] });
  await runDataSteps([CALM_START_STEP]);
  assert.deepEqual((await instanceSettings()).modulesDefault, []);
  await saveInstanceSettings({ modulesDefault: [...CALM_START_HIDDEN] });
});

test("a new member of a team opens and edits what others share of a hidden block", async () => {
  const lead = await account("Lead");
  await run("UPDATE users SET modules='[]' WHERE id=?", lead.id);
  const wid = await createWorkspace(lead.id, "Team");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const made: Record<string, string> = {};
  for (const kind of ["notebook", "dashboard", "workflow"]) made[kind] = createdResult(await command(lead, { action: "page.create", workspaceId: wid, spaceId: space, title: kind, kind })).id;
  const nele = await account("Nele");
  await run("INSERT INTO members VALUES(?,?,?)", wid, nele.id, "editor");
  const boot = await bootstrap(nele, wid);
  assert.ok(boot.modules!.hidden.includes("notebooks"));
  for (const kind of Object.keys(made)) assert.ok(boot.pages.some((p) => p.id === made[kind]), `${kind} is in the tree`);
  for (const kind of Object.keys(made)) assert.ok(await requirePage(nele, made[kind], true), `${kind}: may edit`);
});

test("sample content: nobody's work and nothing overdue, so My tasks starts empty", async () => {
  const uid = (await account("Muster")).id;
  const wid = await createWorkspace(uid, "Beispiele", true);
  const rows = await all<{ cells: string }>("SELECT r.cells FROM rows r JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=?", wid);
  assert.ok(rows.length >= 6);
  const today = new Date().toISOString().slice(0, 10);
  for (const row of rows) {
    const cells: { assignee?: string; date?: string } = JSON.parse(row.cells);
    assert.equal(cells.assignee, undefined);
    assert.ok(cells.date! > today, cells.date);
  }
  assert.equal((await all("SELECT 1 FROM doc_tasks WHERE workspace_id=?", wid)).length, 0);
});
