// The feature tools of the MCP server (#839, lib/feature-assistant/
// mcp-tools.ts) and the setup link's settings file:
//   - tools/list: list_features and propose_instance_features for every
//     token (read ones too), set_my_features only for write tokens;
//     switching blocks off for the instance hides none of them;
//   - list_features: every block with group, label, on/off and where it is
//     off (instance, workspace with workspaceId, person: own or the
//     instance's default), mayChange, requires/neededBy; a workspace the
//     person is not in is refused;
//   - set_my_features: only the caller's users.modules changes (nobody
//     else's, no instance or workspace setting); hide takes what needs a
//     block along, show brings what it needs; blocks off for the instance
//     or the workspace can't be shown (refused, nothing stored) and keep the
//     person's value when hidden; fixed blocks, unknown ids, the same block
//     in hide and show and showing what needs a block hidden at once are
//     refused; warnings name what the person has of a newly hidden block;
//     useDefault goes back to the instance's default; nothing to do stores
//     nothing; read tokens are refused; English messages;
//   - propose_instance_features: a link that decodes to the proposal (source
//     "mcp", the instance's address), a summary, the settings file; unknown
//     ids left out and listed; secrets and out-of-range values refused – and
//     the database is byte for byte the same afterwards (instance settings,
//     users, workspaces, audit), for a write token, a read token and an
//     administrator's token alike; API tokens still never send admin.*;
//   - the settings file of a proposal imports (check, then apply) into
//     exactly the proposed instance settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-feature-mcp-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.OIDC_ISSUER;
const { id, one, all, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { identityFromToken } = await import("../lib/auth");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings, instanceSettings } = await import("../lib/instance-settings");
const { FEATURE_BLOCKS } = await import("../lib/feature-blocks");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
const { importSettingsFile } = await import("../lib/settings-file");
const { decodeSetupConfig, setupCodeOf } = await import("../lib/feature-assistant/setup-link");
const { withContentLocale } = await import("../lib/content-locale");

async function account(name: string, admin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const identity = (await identityFromToken(token))!;
  return { ...identity, isAdmin: admin } as Identity;
}
const admin = await account("Admin", true);
const anna = await account("Anna");
const bob = await account("Bob");
const wid = await createWorkspace(anna.id, "Schule");
const bobsOwn = await createWorkspace(bob.id, "Bob privat");
await run("INSERT INTO members VALUES(?,?,?)", wid, bob.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const write = (user: Identity) => ({ ...user, apiScope: "write" }) as Identity;
const read = (user: Identity) => ({ ...user, apiScope: "read" }) as Identity;

type Result = { isError?: boolean; content: { text: string }[] };
// A tool call in English (the MCP client's language).
async function call(user: Identity, name: string, args: Record<string, unknown> = {}) {
  const answer = (await withContentLocale("en", () => handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }))) as unknown as { result: Result };
  return answer.result;
}
async function ok(user: Identity, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const result = await call(user, name, args);
  assert.notEqual(result.isError, true, result.content[0]?.text);
  return JSON.parse(result.content[0].text);
}
async function error(user: Identity, name: string, args: Record<string, unknown> = {}) {
  const result = await call(user, name, args);
  assert.equal(result.isError, true, result.content[0]?.text);
  return result.content[0].text;
}
const stored = async (user: Identity) => (await one<{ modules: string | null }>("SELECT modules FROM users WHERE id=?", user.id))!.modules;
const listed = async (user: Identity) =>
  ((await withContentLocale("en", () => handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/list" }))) as unknown as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools;
// Everything a tool might change, for "changes nothing".
async function snapshot() {
  return JSON.stringify({
    settings: await all("SELECT key,value FROM instance_settings ORDER BY key"),
    users: await all("SELECT id,modules FROM users ORDER BY id"),
    workspaces: await all("SELECT id,modules_off,modules_off_by FROM workspaces ORDER BY id"),
    audit: await all("SELECT COUNT(*) n FROM audit"),
  });
}

test("tools/list: the three tools, set_my_features only for write tokens; none of them goes with a block", async () => {
  for (const user of [write(anna), read(anna)]) {
    const names = mcpToolNames(user);
    assert.ok(names.includes("list_features") && names.includes("propose_instance_features"), String(user.apiScope));
    assert.equal(names.includes("set_my_features"), user.apiScope === "write");
  }
  const tools = await listed(write(anna));
  assert.equal(tools.find((t) => t.name === "list_features")?.annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === "propose_instance_features")?.annotations.readOnlyHint, true, "a proposal changes nothing");
  assert.equal(tools.find((t) => t.name === "set_my_features")?.annotations.readOnlyHint, false);
  // Every block off for the instance: the tools stay (they report it).
  await saveInstanceSettings({ modulesOff: FEATURE_BLOCKS.filter((b) => !b.fixed).map((b) => b.id) as never });
  const names = (await listed(write(anna))).map((t) => t.name);
  for (const name of ["list_features", "set_my_features", "propose_instance_features"]) assert.ok(names.includes(name), name);
  await saveInstanceSettings({ modulesOff: [] });
});

test("list_features: every block, on/off, where it is off and whether the person may change it", async () => {
  await run("UPDATE users SET modules=NULL WHERE id=?", anna.id);
  await saveInstanceSettings({ modulesOff: ["journal"], modulesDefault: ["flashcards"] });
  await command(anna, { action: "workspace.modules", workspaceId: wid, off: ["views"] });
  const state = await ok(read(anna), "list_features", { workspaceId: wid });
  assert.equal(state.blocks.length, FEATURE_BLOCKS.length);
  assert.deepEqual(state.blocks.map((b: { id: string }) => b.id), FEATURE_BLOCKS.map((b) => b.id), "the catalogue's order");
  const block = (id: string) => state.blocks.find((b: { id: string }) => b.id === id);
  assert.deepEqual(
    { on: block("documents").on, alwaysOn: block("documents").alwaysOn, mayChange: block("documents").mayChange, offAt: block("documents").offAt },
    { on: true, alwaysOn: true, mayChange: false, offAt: null },
  );
  assert.equal(block("documents").group, "writing");
  assert.equal(block("flashcards").label, "Flashcards", "labels in the client's language");
  assert.deepEqual([block("journal").on, block("journal").offAt, block("journal").mayChange], [false, "instance", false]);
  assert.match(block("journal").why, /administrator/);
  assert.deepEqual([block("views").offAt, block("calendar").offAt, block("calendar").mayChange], ["workspace", "workspace", false], "calendar sync needs views");
  assert.deepEqual([block("flashcards").on, block("flashcards").offAt, block("flashcards").mayChange], [false, "person", true]);
  assert.match(block("flashcards").why, /default/, "the instance's default: no choice of her own");
  assert.equal(state.ownChoice, false);
  assert.deepEqual(block("calendar").requires, ["views"]);
  assert.deepEqual(block("views").neededBy, ["calendar"]);
  assert.deepEqual([block("ai").on, block("ai").mayChange], [true, true]);
  assert.match(state.summary, /^16 of 20 features are on for you in this workspace\.$/);
  // Without the workspace: only the instance's and the person's switches.
  const anywhere = await ok(read(anna), "list_features");
  assert.equal(anywhere.blocks.find((b: { id: string }) => b.id === "views").on, true);
  assert.ok(anywhere.note);
  // A workspace the person is not in.
  await error(read(anna), "list_features", { workspaceId: bobsOwn });
  await command(anna, { action: "workspace.modules", workspaceId: wid, off: [] });
  await saveInstanceSettings({ modulesOff: [], modulesDefault: [] });
});

test("set_my_features: own list only, dependencies both ways, warnings for content, the new state", async () => {
  await run("UPDATE users SET modules=? WHERE id=?", "[]", anna.id);
  await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", databaseKind: "flashcards", title: "Vokabeln" });
  const before = { bob: await stored(bob), settings: await instanceSettings(), workspace: await one("SELECT modules_off FROM workspaces WHERE id=?", wid) };
  const hidden = await ok(write(anna), "set_my_features", { hide: ["flashcards", "views"] });
  assert.equal(hidden.changed, true);
  assert.deepEqual(hidden.hidden, ["flashcards", "views", "calendar"]);
  assert.deepEqual(hidden.alsoHidden, ["calendar"], "calendar sync needs views");
  assert.deepEqual(hidden.warnings, ["You have 1 deck: they stay and open as before; only the ways to create new ones are hidden."]);
  assert.equal(hidden.state.ownChoice, true);
  assert.equal(hidden.state.blocks.find((b: { id: string }) => b.id === "flashcards").offAt, "person");
  assert.deepEqual(JSON.parse((await stored(anna))!), ["flashcards", "views", "calendar"]);
  // The bootstrap (the browser) follows.
  assert.deepEqual((await bootstrap(anna, wid)).modules!.hidden, ["flashcards", "views", "calendar"]);
  // Showing calendar sync brings views back.
  const shown = await ok(write(anna), "set_my_features", { show: ["calendar"] });
  assert.deepEqual(shown.shown, ["views", "calendar"]);
  assert.deepEqual(shown.alsoShown, ["views"]);
  assert.deepEqual(JSON.parse((await stored(anna))!), ["flashcards"]);
  // Nothing to do: nothing stored, changed false.
  await run("UPDATE users SET modules=? WHERE id=?", JSON.stringify(["flashcards"]), anna.id);
  const same = await ok(write(anna), "set_my_features", { hide: ["flashcards"] });
  assert.equal(same.changed, false);
  // Nobody else and no other level changed.
  assert.equal(await stored(bob), before.bob);
  assert.deepEqual(await instanceSettings(), before.settings);
  assert.deepEqual(await one("SELECT modules_off FROM workspaces WHERE id=?", wid), before.workspace);
  // Back to the instance's default.
  await saveInstanceSettings({ modulesDefault: ["whiteboards"] });
  const standard = await ok(write(anna), "set_my_features", { useDefault: true });
  assert.equal(await stored(anna), null);
  assert.deepEqual(standard.hidden, ["whiteboards"]);
  assert.deepEqual(standard.shown, ["flashcards"]);
  assert.equal(standard.state.ownChoice, false);
  await saveInstanceSettings({ modulesDefault: [] });
  await run("UPDATE users SET modules=? WHERE id=?", "[]", anna.id);
});

test("set_my_features: what the instance or the workspace switched off can't be shown, and keeps the person's value", async () => {
  await run("UPDATE users SET modules=? WHERE id=?", JSON.stringify(["ai"]), anna.id);
  await saveInstanceSettings({ modulesOff: ["ai", "journal"] });
  const refusedInstance = await error(write(anna), "set_my_features", { show: ["ai"] });
  assert.equal(refusedInstance, "“ai” is switched off for the whole instance – only an administrator can switch it on.");
  assert.deepEqual(JSON.parse((await stored(anna))!), ["ai"], "nothing stored");
  // Hiding a block that is off for the instance: unchanged, said so.
  const hide = await ok(write(anna), "set_my_features", { hide: ["journal", "pdf"] });
  assert.deepEqual(hide.hidden, ["pdf"]);
  assert.deepEqual(hide.unchanged, [{ id: "journal", why: "already switched off for the instance" }]);
  assert.deepEqual(JSON.parse((await stored(anna))!), ["ai", "pdf"], "journal keeps the person's value (shown), ai stays hidden");
  await saveInstanceSettings({ modulesOff: [] });
  // The workspace's switch counts with its id.
  await command(anna, { action: "workspace.modules", workspaceId: wid, off: ["views"] });
  await run("UPDATE users SET modules=? WHERE id=?", JSON.stringify(["calendar"]), bob.id);
  assert.equal(
    await error(write(bob), "set_my_features", { show: ["calendar"], workspaceId: wid }),
    "“views” is switched off in this workspace – only its owners can switch it on.",
    "calendar sync needs views, which the workspace switched off",
  );
  // Without the workspace the person's own list may change (other workspaces).
  assert.deepEqual((await ok(write(bob), "set_my_features", { show: ["calendar"] })).shown, ["calendar"]);
  await command(anna, { action: "workspace.modules", workspaceId: wid, off: [] });
  // A workspace one is not in.
  await error(write(anna), "set_my_features", { hide: ["ai"], workspaceId: bobsOwn });
  await run("UPDATE users SET modules=? WHERE id IN (?,?)", "[]", anna.id, bob.id);
});

test("set_my_features: clear refusals, read tokens refused, nothing stored", async () => {
  const before = await stored(anna);
  assert.equal(await error(write(anna), "set_my_features", { hide: ["documents"] }), "“documents” is always on and cannot be hidden.");
  assert.match(await error(write(anna), "set_my_features", { hide: ["hologram"] }), /^Invalid arguments: hide\.0/);
  assert.equal(await error(write(anna), "set_my_features", { hide: ["ai"], show: ["ai"] }), "“ai” is in both hide and show.");
  assert.equal(await error(write(anna), "set_my_features", { hide: ["views"], show: ["calendar"] }), "“calendar” needs “views”: “views” cannot be hidden at the same time.");
  assert.equal(await error(write(anna), "set_my_features", {}), "Give hide, show or useDefault.");
  assert.equal(await error(write(anna), "set_my_features", { useDefault: true, hide: ["ai"] }), "useDefault works only without hide and show.");
  assert.match(await error(read(anna), "set_my_features", { hide: ["ai"] }), /may only read/);
  assert.equal(await stored(anna), before);
});

test("propose_instance_features: a link an administrator confirms – and nothing changes, for any token", async () => {
  await saveInstanceSettings({ modulesOff: [], modulesDefault: ["journal"], allowSignup: true });
  for (const user of [write(anna), read(bob), write(admin), read(admin)]) {
    const before = await snapshot();
    const proposal = await ok(user, "propose_instance_features", {
      level: "instance-off",
      off: ["views", "hologram-notes", "documents"],
      protective: { allowSignup: false, publicDailyLimit: 10 },
      answers: { purpose: ["work"], mood: ["happy"] },
    });
    assert.equal(await snapshot(), before, `nothing changed (${user.name}, ${user.apiScope})`);
    assert.ok(proposal.link.startsWith("https://flowplan.example.test/#setup?config=v1."), proposal.link);
    const back = decodeSetupConfig(setupCodeOf(new URL(proposal.link).hash)!);
    assert.ok(back.ok);
    assert.deepEqual(back.config, { level: "instance-off", off: ["views"], settings: { allowSignup: false, publicDailyLimit: 10 }, answers: { purpose: ["work"] }, source: "mcp" });
    assert.deepEqual(proposal.off, ["views", "calendar"]);
    assert.deepEqual(proposal.leftOut, [
      { kind: "unknownBlock", id: "hologram-notes" },
      { kind: "fixedBlock", id: "documents" },
      { kind: "unknownQuestion", id: "mood" },
    ]);
    assert.match(proposal.summary, /Switch off for everyone \(also API and MCP\): More views, Calendar sync – 18 of 20 features stay on\./);
    assert.match(proposal.summary, /Going along because they need a feature that goes: Calendar sync\./);
    assert.match(proposal.summary, /sign-up by invitation only; at most 10 public links per day and account/);
    assert.match(proposal.summary, /Nothing has changed/);
    assert.deepEqual(proposal.settingsFile.instance, { modulesOff: ["views", "calendar"], allowSignup: false, publicDailyLimit: 10 });
  }
  // The default level hides for new accounts.
  const hide = await ok(read(anna), "propose_instance_features", { off: ["flashcards"] });
  assert.equal(hide.level, "default-hidden");
  assert.deepEqual(hide.settingsFile.instance, { modulesDefault: ["flashcards"] });
  assert.match(hide.summary, /Hide for new accounts/);
  // Refused: out of range, unknown protective keys (strict), secrets.
  const before = await snapshot();
  assert.match(await error(read(anna), "propose_instance_features", { protective: { publicDailyLimit: 10_001 } }), /^Invalid arguments: protective\.publicDailyLimit/);
  assert.match(await error(read(anna), "propose_instance_features", { protective: { apiKey: "x" } }), /^Invalid arguments: protective/);
  assert.equal(await error(read(anna), "propose_instance_features", { answers: { token: ["x"] } }), "A proposal never carries secrets (field “answers.token”).");
  assert.match(await error(read(anna), "propose_instance_features", { level: "everything" }), /^Invalid arguments: level/);
  assert.equal(await snapshot(), before);
  // Tokens still never administer the instance – also an administrator's.
  for (const user of [write(admin), write(anna)])
    await assert.rejects(() => command(user, { action: "admin.settings", settings: { modulesOff: ["views"] } }), /API-Token/);
  assert.deepEqual((await instanceSettings()).modulesOff, []);
  await saveInstanceSettings({ modulesDefault: [], allowSignup: false });
});

test("the proposal's settings file imports into exactly the proposed settings", async () => {
  await saveInstanceSettings({ modulesOff: [], modulesDefault: ["journal"], allowSignup: true, publicDailyLimit: 0, publicMinAgeDays: 0 });
  const { settingsFile } = await ok(read(anna), "propose_instance_features", { level: "default-hidden", off: ["views", "flashcards"], protective: { allowSignup: false, publicMinAgeDays: 7 } });
  const checked = await importSettingsFile(admin, { file: JSON.stringify(settingsFile), dryRun: true });
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.changes.map((c) => ("path" in c ? c.path : c.section)).sort(), ["instance.allowSignup", "instance.modulesDefault", "instance.publicMinAgeDays"]);
  assert.deepEqual((await instanceSettings()).modulesDefault, ["journal"], "checking changes nothing");
  const applied = await importSettingsFile(admin, { file: JSON.stringify(settingsFile), dryRun: false });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  const settings = await instanceSettings();
  assert.deepEqual([settings.modulesDefault, settings.modulesOff, settings.allowSignup, settings.publicMinAgeDays, settings.publicDailyLimit], [["flashcards", "views", "calendar"], [], false, 7, 0]);
  await saveInstanceSettings({ modulesDefault: [], publicMinAgeDays: 0 });
});
