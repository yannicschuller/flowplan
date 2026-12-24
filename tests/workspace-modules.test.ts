// Building blocks switched off for a workspace (#836, lib/workspace-modules.ts)
// and the five blocks #836 added (PDF annotation, calendar sync, time
// tracking, publishing, marketplace) at the instance's level:
//   - schema 159: workspaces.modules_off and modules_off_by, in SQLite and
//     in the generated PostgreSQL schema;
//   - workspace.modules: owners only, strict input, stored with what needs a
//     block (views → calendar), audited, in every member's bootstrap with who
//     changed it; other workspaces untouched;
//   - refusals (403 with "… in diesem Arbeitsbereich ausgeschaltet") per
//     block: new pages of a kind, copies, new views and properties, comments,
//     meetings, calendar feeds, public links, block extensions, AI – also with
//     an API token and through MCP; what exists stays readable and editable;
//   - the shared check requireModuleIn for every block at both levels, and
//     the instance's refusals of the new blocks (commands, public links,
//     block extensions), with the English of every message;
//   - features.counts (the warning "Du hast 3 Stapel …"): me, workspace
//     (owners), instance (admins, no API token);
//   - the settings file round trip with the new ids; the account merge moves
//     modules_off_by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import type { FeatureModule } from "../lib/feature-modules";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-modules-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_AI = "on";
delete process.env.OIDC_ISSUER;
const { id, one, all, run, SCHEMA_VERSION } = await import("../lib/db");
const { command, bootstrap, database } = await import("../lib/api");
const { identityFromToken, HttpError } = await import("../lib/auth");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings, instanceSettings } = await import("../lib/instance-settings");
const { FEATURE_MODULES } = await import("../lib/feature-modules");
const { MODULE_OFF_TEXT, commandModule } = await import("../lib/instance-modules");
const ws = await import("../lib/workspace-modules");
const { resolveAi } = await import("../lib/ai/resolve");
const { registerPlugin } = await import("../lib/plugins");
const { handleMcpMessage } = await import("../lib/mcp");
const { localizedMessage } = await import("../lib/i18n-errors");
const { exportSettingsFile, importSettingsFile } = await import("../lib/settings-file");
const { USER_REFERENCES } = await import("../lib/account-merge");

async function account(name: string, admin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const identity = (await identityFromToken(token))!;
  return { ...identity, isAdmin: admin } as Identity;
}
const status = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    if ((error as Error).name === "ZodError") return 400;
    throw error;
  }
};
const message = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return "";
  } catch (error) {
    return (error as Error).message;
  }
};

const admin = await account("Admin", true);
const anna = await account("Anna");
const bob = await account("Bob");
const wid = await createWorkspace(anna.id, "Schule");
const other = await createWorkspace(anna.id, "Privat");
// Chat and calls are off until switched on (#951, #952, tests/chat.test.ts,
// tests/calls.test.ts): on here, so every block starts on.
await run("UPDATE workspaces SET modules_on=? WHERE id IN (?,?)", JSON.stringify(["chat", "calls", "scheduling", "guestlinks", "appointments"]), wid, other);
await run("INSERT INTO members VALUES(?,?,?)", wid, bob.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const otherSpace = (await bootstrap(anna, other)).spaces[0].id;
const act = async (body: Record<string, unknown>): Promise<any> => await command(anna, body);
// The whole list; a block that is off until switched on (chat, calls)
// comes back only with turnOn (lib/workspace-modules.ts).
const setWorkspace = async (off: string[]) => {
  const saved = await act({ action: "workspace.modules", workspaceId: wid, off });
  const gone = (await import("../lib/feature-blocks")).withDependents(off as FeatureModule[]) as string[];
  const back = ["chat", "calls", "scheduling", "guestlinks", "appointments"].filter((m) => !gone.includes(m));
  return back.length ? await act({ action: "workspace.modules", workspaceId: wid, turnOn: back }) : saved;
};
const W = ws.WORKSPACE_OFF_TEXT;

test("schema 159: the workspace's list and who set it, also in the PostgreSQL schema", async () => {
  assert.ok(SCHEMA_VERSION >= 159);
  const row = await one<{ modules_off: unknown; modules_off_by: unknown }>("SELECT modules_off,modules_off_by FROM workspaces WHERE id=?", wid);
  assert.deepEqual(row, { modules_off: null, modules_off_by: null });
  const pg = readFileSync("lib/db-driver/postgres-schema.json", "utf8");
  assert.match(pg, /modules_off TEXT/);
  assert.match(pg, /modules_off_by TEXT REFERENCES users\(id\) ON DELETE SET NULL/);
});

test("workspace.modules: owners only, strict, with what needs a block, audited, in every member's bootstrap", async () => {
  assert.equal(await status(() => command(bob, { action: "workspace.modules", workspaceId: wid, off: ["ai"] })), 403);
  assert.equal(await status(() => setWorkspace(["nonsense"])), 400);
  assert.equal(await status(() => setWorkspace(["ai", "ai"])), 400);
  const saved = await setWorkspace(["views", "flashcards"]);
  // Views off takes calendar sync along.
  assert.deepEqual(saved, { workspaceOff: ["flashcards", "views", "calendar"], workspaceOffBy: "Anna" });
  const boot = (await bootstrap(bob, wid)).modules!;
  assert.deepEqual(boot.workspaceOff, ["flashcards", "views", "calendar"]);
  assert.equal(boot.workspaceOffBy, "Anna");
  // The person's own list stays theirs.
  assert.deepEqual(boot.hidden, boot.standard);
  // Another workspace: nothing off.
  assert.equal((await bootstrap(anna, other)).modules!.workspaceOff, undefined);
  const entries = await all<{ detail: string }>("SELECT detail FROM audit WHERE action='workspace.modulesOff' AND actor_id=?", anna.id);
  assert.deepEqual(entries.map((e) => e.detail), ["off: flashcards, views, calendar"]);
  // Read leniently: an id of a later version is left out.
  await run("UPDATE workspaces SET modules_off=? WHERE id=?", JSON.stringify(["ai", "later"]), wid);
  assert.deepEqual(await ws.workspaceModulesOff(wid), ["ai"]);
  await setWorkspace([]);
  assert.deepEqual(await ws.workspaceModulesOff(wid), []);
});

test("the shared check for every block: instance, workspace, neither", async () => {
  for (const m of FEATURE_MODULES) {
    await setWorkspace([m]);
    assert.equal(await ws.moduleOffWhere(m, wid), "workspace", m);
    assert.equal(await message(() => ws.requireModuleIn(m, wid)), W[m], m);
    assert.equal(await ws.moduleOffWhere(m, other), null, m);
    await setWorkspace([]);
    await saveInstanceSettings({ modulesOff: [m] });
    assert.equal(await ws.moduleOffWhere(m, wid), "instance", m);
    assert.equal(await message(() => ws.requireModuleIn(m, other)), MODULE_OFF_TEXT[m], m);
    await saveInstanceSettings({ modulesOff: [] });
    assert.equal(await status(() => ws.requireModuleIn(m, wid)), 200, m);
    // The English of both refusals.
    assert.notEqual(localizedMessage(W[m], "en"), W[m], m);
    assert.notEqual(localizedMessage(MODULE_OFF_TEXT[m], "en"), MODULE_OFF_TEXT[m], m);
  }
});

test("nothing new of a block switched off in the workspace; what exists stays readable and editable", async () => {
  const board = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "whiteboard", title: "Tafel" })).id as string;
  await setWorkspace(["whiteboards", "notebooks", "journal", "dashboards", "workflows"]);
  for (const kind of ["whiteboard", "notebook", "journal", "dashboard", "workflow"]) {
    assert.equal(await status(() => act({ action: "page.create", workspaceId: wid, spaceId: space, kind, title: kind })), 403, kind);
    // In another workspace of the same person: allowed.
    assert.equal(await status(() => act({ action: "page.create", workspaceId: other, spaceId: otherSpace, kind, title: kind })), 200, kind);
  }
  assert.equal(await message(() => act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "whiteboard", title: "x" })), W.whiteboards);
  // No copy, but the existing board is listed, renamed, edited as before.
  assert.equal(await status(() => act({ action: "page.duplicate", pageId: board })), 403);
  assert.ok((await bootstrap(bob, wid)).pages.some((p) => p.id === board));
  await act({ action: "page.update", pageId: board, patch: { title: "Tafel 2" } });
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", board))!.title, "Tafel 2");
  // Flashcards: no new deck (a database of that kind).
  await setWorkspace(["flashcards"]);
  assert.equal(await status(() => act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", databaseKind: "flashcards", title: "Stapel" })), 403);
  assert.equal(await status(() => act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Liste" })), 200);
  await setWorkspace([]);
});

test("database views and properties: no new one of a block switched off, the existing ones stay", async () => {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Projekte" })).id as string;
  const d = await database(pageId);
  const gallery = { ...d.views[0], id: id(), name: "Galerie", type: "gallery" };
  const time = { id: id(), name: "Zeit", type: "time" };
  await act({ action: "database.update", pageId, version: d.version, fields: [...d.fields, time], views: [...d.views, gallery] });
  await setWorkspace(["views", "timetracking"]);
  const now = await database(pageId);
  const second = { ...now.views[0], id: id(), name: "Zweite", type: "board" };
  assert.equal(await message(() => act({ action: "database.update", pageId, version: now.version, fields: now.fields, views: [...now.views, second] })), W.views);
  const time2 = { id: id(), name: "Zeit 2", type: "time" };
  assert.equal(await message(() => act({ action: "database.update", pageId, version: now.version, fields: [...now.fields, time2], views: now.views })), W.timetracking);
  // Renaming keeps the gallery and the time property.
  await act({ action: "database.update", pageId, version: now.version, fields: now.fields.map((f) => ({ ...f, name: `${f.name}!` })), views: now.views });
  const after = await database(pageId);
  assert.ok(after.views.some((v) => v.type === "gallery") && after.fields.some((f) => f.type === "time"));
  // Calendar sync goes with the views: no new feed.
  assert.equal(await message(() => act({ action: "calendar.feed", pageId, viewId: now.views[0].id })), W.calendar);
  await setWorkspace([]);
});

test("comments, meetings, publishing, block extensions and AI in a workspace that switched them off", async () => {
  const doc = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "document", title: "Text" })).id as string;
  await setWorkspace(["comments", "meetings", "publishing", "marketplace", "ai"]);
  assert.equal(await message(() => act({ action: "comment.create", pageId: doc, body: "Hallo" })), W.comments);
  assert.equal(await status(() => act({ action: "meeting.note", pageId: doc })), 403);
  assert.equal(await message(() => act({ action: "share.create", pageId: doc, name: "Link", role: "viewer" })), W.publishing);
  assert.equal(await message(() => act({ action: "page.publish", pageId: doc, enabled: true })), W.publishing);
  // Refused before the manifest is fetched (no network).
  assert.equal(await message(() => registerPlugin(anna, { workspaceId: wid, url: "https://plugins.example.test/manifest.json" })), W.marketplace);
  const ai = await resolveAi(anna, "ask", { workspaceId: wid });
  assert.ok(!ai.ok && ai.reason === "workspace-off");
  // In the other workspace: comments as always.
  const otherDoc = (await act({ action: "page.create", workspaceId: other, spaceId: otherSpace, kind: "document", title: "Text" })).id as string;
  assert.equal(await status(() => act({ action: "comment.create", pageId: otherDoc, body: "Hallo" })), 200);
  await setWorkspace([]);
  assert.equal(await status(() => act({ action: "comment.create", pageId: doc, body: "Hallo" })), 200);
});

test("API tokens and MCP: refused the same way", async () => {
  const deck = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", databaseKind: "flashcards", title: "Vokabeln" })).id as string;
  await setWorkspace(["whiteboards", "flashcards"]);
  const token = { ...anna, apiScope: "write" } as Identity;
  assert.equal(await message(() => command(token, { action: "page.create", workspaceId: wid, spaceId: space, kind: "whiteboard", title: "API" })), W.whiteboards);
  type Call = { result: { isError?: boolean; content: { text: string }[] } };
  const call = async (name: string, args: Record<string, unknown>) => ((await handleMcpMessage(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as unknown as Call).result;
  const created = await call("create_page", { workspaceId: wid, spaceId: space, title: "MCP", kind: "whiteboard" });
  assert.equal(created.isError, true);
  assert.match(created.content[0].text, /Arbeitsbereich|workspace/);
  const params = await call("set_flashcard_parameters", { pageId: deck, weights: null });
  assert.equal(params.isError, true);
  assert.match(params.content[0].text, /Lernkarten|Flashcards/);
  // Documents through MCP stay.
  assert.notEqual((await call("create_page", { workspaceId: wid, spaceId: space, title: "Doc" })).isError, true);
  await setWorkspace([]);
});

test("the new blocks at the instance's level: commands, public links and extensions refused", async () => {
  assert.equal(commandModule("calendar.feed"), "calendar");
  assert.equal(commandModule("time.add"), "timetracking");
  assert.equal(commandModule("plugin.update"), "marketplace");
  const doc = (await act({ action: "page.create", workspaceId: other, spaceId: otherSpace, kind: "document", title: "Öffentlich" })).id as string;
  await saveInstanceSettings({ modulesOff: ["publishing", "timetracking", "marketplace"] });
  assert.equal(await message(() => act({ action: "share.create", pageId: doc, name: "Link", role: "viewer" })), MODULE_OFF_TEXT.publishing);
  assert.equal(await message(() => act({ action: "time.add", pageId: doc })), MODULE_OFF_TEXT.timetracking);
  assert.equal(await message(() => registerPlugin(anna, { workspaceId: other, url: "https://plugins.example.test/manifest.json" })), MODULE_OFF_TEXT.marketplace);
  // In the bootstrap: off for everyone, no marketplace.
  const boot = await bootstrap(anna, other);
  assert.deepEqual(boot.modules!.off, ["timetracking", "publishing", "marketplace"]);
  assert.equal(boot.instance.marketplace ?? null, null);
  await saveInstanceSettings({ modulesOff: ["views"] });
  // Views off takes calendar sync along for the instance too.
  assert.deepEqual((await bootstrap(anna, other)).modules!.off, ["views", "calendar"]);
  await saveInstanceSettings({ modulesOff: [] });
});

test("features.counts: what exists, for the warning before switching off", async () => {
  await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", databaseKind: "flashcards", title: "Noch ein Stapel" });
  const mine = (await act({ action: "features.counts", scope: "me" })).counts;
  assert.ok(mine.flashcards >= 2, JSON.stringify(mine));
  assert.ok(mine.whiteboards >= 1);
  const inWorkspace = (await act({ action: "features.counts", scope: "workspace", workspaceId: wid })).counts;
  assert.ok(inWorkspace.flashcards >= 2);
  assert.equal(await status(() => command(bob, { action: "features.counts", scope: "workspace", workspaceId: wid })), 403);
  assert.equal(await status(() => act({ action: "features.counts", scope: "instance" })), 403);
  assert.ok((await command(admin, { action: "features.counts", scope: "instance" }) as { counts: Record<string, number> }).counts.whiteboards >= 2);
  assert.equal(await status(() => command({ ...admin, apiScope: "read" } as Identity, { action: "features.counts", scope: "instance" })), 403);
});

test("settings file: the new ids go out and come back", async () => {
  await saveInstanceSettings({ modulesOff: ["pdf", "calendar"], modulesDefault: ["marketplace", "timetracking"] });
  const file = await exportSettingsFile(admin);
  await saveInstanceSettings({ modulesOff: [], modulesDefault: [] });
  const result = await importSettingsFile(admin, { file, dryRun: false });
  assert.equal(result.ok, true, JSON.stringify(result));
  const settings = await instanceSettings();
  assert.deepEqual(settings.modulesOff, ["pdf", "calendar"]);
  assert.deepEqual(settings.modulesDefault, ["timetracking", "marketplace"]);
  await saveInstanceSettings({ modulesOff: [], modulesDefault: [] });
});

test("account merge: who switched a workspace's blocks moves with the account", async () => {
  assert.equal(USER_REFERENCES["workspaces.modules_off_by"], "move");
});
