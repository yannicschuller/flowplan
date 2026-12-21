// "App installieren" in the sidebar (#1374, modules/shared/install-hint.ts,
// modules/mobile/user-install-hint.ts): only in a browser, closed for a visit with ×,
// gone after three closes or once switched off; per person on the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-install-hint-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const hint = await import("../modules/shared/install-hint");
const { commandActions } = await import("../modules/api/openapi");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}

test("when the card shows", () => {
  const facts = { count: 0, inApp: false, guest: false, demo: false, closed: false };
  assert.equal(hint.showInstallHint(facts), true);
  assert.equal(hint.showInstallHint({ ...facts, inApp: true }), false, "not inside the desktop or phone apps");
  assert.equal(hint.showInstallHint({ ...facts, guest: true }), false);
  assert.equal(hint.showInstallHint({ ...facts, demo: true }), false);
  assert.equal(hint.showInstallHint({ ...facts, closed: true }), false, "closed for this visit");
  assert.equal(hint.showInstallHint({ ...facts, count: 2 }), true, "comes back after two closes");
  assert.equal(hint.showInstallHint({ ...facts, count: 3 }), false, "never after three");
  assert.equal(hint.showInstallHint({ ...facts, count: undefined }), true);
});

test("the count: closes add up to the limit; off and on again", () => {
  assert.equal(hint.INSTALL_HINT_LIMIT, 3);
  for (const value of [null, undefined, "2", -4, Number.NaN]) assert.equal(hint.installHintCount(value), 0, String(value));
  assert.equal(hint.installHintCount(9), 3);
  assert.equal(hint.nextInstallHintCount(0, "dismiss"), 1);
  assert.equal(hint.nextInstallHintCount(3, "dismiss"), 3);
  assert.equal(hint.nextInstallHintCount(1, "never"), 3);
  assert.equal(hint.nextInstallHintCount(3, "show"), 0);
  assert.equal(hint.installHintOn(2), true);
  assert.equal(hint.installHintOn(3), false);
});

test("saved per person: three closes or the switch end it; on again resets", async () => {
  const anna = await account("hint-anna"),
    ben = await account("hint-ben");
  const wid = await createWorkspace(anna.id, "Apps");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).installHint, 0);
  assert.deepEqual(await command(anna, { action: "profile.installHint", installHint: "dismiss" }), { installHint: 1 });
  await command(anna, { action: "profile.installHint", installHint: "dismiss" });
  assert.deepEqual(await command(anna, { action: "profile.installHint", installHint: "dismiss" }), { installHint: 3 });
  assert.equal((await bootstrap(anna, wid)).installHint, 3);
  assert.equal((await bootstrap(ben, wid)).installHint, 0, "only for that person");
  assert.deepEqual(await command(anna, { action: "profile.installHint", installHint: "show" }), { installHint: 0 });
  assert.deepEqual(await command(ben, { action: "profile.installHint", installHint: "never" }), { installHint: 3 });
  for (const bad of ["close", "", null, 2, undefined])
    await assert.rejects(() => command(anna, { action: "profile.installHint", installHint: bad }));
});

test("the command is documented in the API", () => {
  const doc = commandActions.find((a) => a.action === "profile.installHint");
  assert.ok(doc);
  assert.equal(doc!.input.safeParse({ action: "profile.installHint", installHint: "never" }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.installHint", installHint: "later" }).success, false);
});
