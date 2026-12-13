// Comments as a feature (#794, modules/instance/feature-modules.ts "comments"): switched
// off for the instance the server takes no new comments, answers, edits,
// reactions or guest comments (403 with a clear message), offers no "Lesen
// und kommentieren" link and treats existing such links as read-only;
// hidden by a person only their interface changes – others comment as
// before – and they are told nothing about comments. What exists stays
// stored and shows again once comments are on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
import { mcpResult, toolResult } from "./helpers/mcp-response";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-comments-module-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.OIDC_ISSUER;
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { FEATURE_MODULES, isFeatureModule } = await import("../modules/instance/feature-modules");
const { hiddenModulesSchema } = await import("../modules/instance/feature-modules-schema");
const modules = await import("../modules/feature-modules/instance-modules");
const { hidesModule } = await import("../modules/feature-modules/user-feature-modules");
const { sharedContent, mutateSharedContent } = await import("../modules/publishing/shared-content");
const { searchWorkspace } = await import("../modules/search/search-index");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { handleMcpMessage } = await import("../modules/mcp/mcp");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const failure = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return { status: 200, message: "" };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, message: error.message };
    throw error;
  }
};
const OFF = "Kommentare sind auf dieser Instanz ausgeschaltet.";

const anna = await user("Anna Alt"),
  bert = await user("Bert Brink"),
  carla = await user("Carla Cross");
const wid = await createWorkspace(anna.id, "Kommentare");
await run("INSERT INTO members VALUES(?,?,?)", wid, bert.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, carla.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async <Input extends { action: string }>(as: Identity, input: Input) => createdResult(await command(as, input));
const docPage = (await create(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Plan" })).id;
const commentsOn = async (as: Identity) => (await pageData(as, docPage)).comments.map((c) => c.body);
const setOff = async (off: string[]) => await saveInstanceSettings({ modulesOff: off });

test("comments are a feature module like the others", () => {
  assert.ok(FEATURE_MODULES.includes("comments"));
  assert.ok(isFeatureModule("comments"));
  assert.deepEqual(hiddenModulesSchema.parse(["comments"]), ["comments"]);
  assert.equal(modules.MODULE_OFF_TEXT.comments, OFF);
  assert.equal(englishMessage(OFF), "Comments are switched off on this instance.");
  for (const action of ["comment.create", "comment.edit", "comment.react", "comment.resolve", "thread.create", "thread.reply", "thread.edit", "thread.react", "thread.color", "thread.resolve"])
    assert.equal(modules.commandModule(action), "comments", action);
  // Deleting and a passage's new anchor after a block moved stay.
  for (const action of ["comment.delete", "thread.deleteMessage", "thread.reanchor"]) assert.equal(modules.commandModule(action), undefined, action);
});

test("off for the instance: no new comments (403), existing ones kept and back when on again", async () => {
  const kept = (await create(bert, { action: "comment.create", pageId: docPage, body: "Vorher geschrieben" })).id;
  await setOff(["comments"]);
  try {
    for (const body of [
      { action: "comment.create", pageId: docPage, body: "Neu" },
      { action: "comment.edit", pageId: docPage, commentId: kept, version: 1, body: "Geändert" },
      { action: "comment.react", pageId: docPage, commentId: kept, emoji: "👍" },
      { action: "comment.resolve", pageId: docPage, commentId: kept, resolved: true },
      { action: "thread.create", pageId: docPage },
      { action: "thread.reply", pageId: docPage },
    ])
      assert.deepEqual(await failure(() => command(bert, body)), { status: 403, message: OFF }, body.action);
    // For everyone – an API token and the owner alike.
    assert.equal((await failure(() => command({ ...anna, apiScope: "write" }, { action: "comment.create", pageId: docPage, body: "Token" }))).status, 403);
    // Nothing was lost or changed.
    assert.deepEqual(await commentsOn(anna), ["Vorher geschrieben"]);
    assert.deepEqual((await bootstrap(anna, wid)).modules?.off, ["comments"]);
  } finally {
    await setOff([]);
  }
  assert.deepEqual(await commentsOn(anna), ["Vorher geschrieben"]);
  await create(bert, { action: "comment.create", pageId: docPage, body: "Wieder an" });
  assert.deepEqual(await commentsOn(anna), ["Vorher geschrieben", "Wieder an"]);
});

test("off for the instance: no hits in comments, also for MCP", async () => {
  await create(bert, { action: "comment.create", pageId: docPage, body: "Quittungsnummer zwölf" });
  const find = async () => (await searchWorkspace(anna, wid, "Quittungsnummer", { kind: "all" })).filter((r) => r.kind === "comment").length;
  const mcp = async () => {
    const reply = await handleMcpMessage({ ...anna, apiScope: "read" }, {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "search", arguments: { workspaceId: wid, query: "Quittungsnummer", kind: "comment" } },
    });
    const result = mcpResult(reply, 1, toolResult);
    assert.notEqual(result.isError, true);
    return result.content.map((c) => c.text).join("\n");
  };
  assert.equal(await find(), 1);
  assert.match(await mcp(), /Quittungsnummer/);
  await setOff(["comments"]);
  try {
    assert.equal(await find(), 0);
    assert.doesNotMatch(await mcp(), /Quittungsnummer/);
  } finally {
    await setOff([]);
  }
  assert.equal(await find(), 1);
});

test("share links: no new “Lesen und kommentieren”; existing ones read only while off, guest comments kept", async () => {
  const token = tokenResult(await command(anna, { action: "share.create", pageId: docPage, role: "commenter", name: "Kunde" })).token;
  await mutateSharedContent(token, { action: "comment", pageId: docPage, name: "Gast", body: "Sieht gut aus" });
  assert.equal((await sharedContent(token)).role, "commenter");
  await setOff(["comments"]);
  try {
    assert.deepEqual(await failure(() => command(anna, { action: "share.create", pageId: docPage, role: "commenter", name: "Neu" })), { status: 403, message: OFF });
    // Reading and editing links are still made.
    assert.equal((await failure(() => command(anna, { action: "share.create", pageId: docPage, role: "editor", name: "Team" }))).status, 200);
    const shared = await sharedContent(token);
    assert.equal(shared.role, "viewer");
    assert.deepEqual(shared.comments, []);
    assert.equal("commentsOff" in shared && shared.commentsOff, true);
    assert.deepEqual(await failure(() => mutateSharedContent(token, { action: "comment", pageId: docPage, name: "Gast", body: "Noch was" })), { status: 403, message: OFF });
  } finally {
    await setOff([]);
  }
  const back = await sharedContent(token);
  assert.equal(back.role, "commenter");
  assert.deepEqual(back.comments.map((c) => c.body), ["Sieht gut aus"]);
  assert.equal("commentsOff" in back ? back.commentsOff : undefined, undefined);
});

test("hidden by a person: others comment as before; that person hears nothing about comments", async () => {
  const page = (await create(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notizen" })).id;
  await command(anna, { action: "profile.modules", hidden: ["comments"] });
  assert.ok((await bootstrap(anna, wid)).modules?.hidden.includes("comments"));
  assert.ok(!(await bootstrap(bert, wid)).modules?.hidden.includes("comments"));
  assert.equal(await hidesModule(anna.id, "comments"), true);
  assert.equal(await hidesModule(bert.id, "comments"), false);
  // Carla takes part first; Bert's comment then concerns Anna (the page's
  // owner, who follows it) and Carla (an earlier commenter).
  await create(carla, { action: "comment.create", pageId: page, body: "Erste Frage" });
  await run("DELETE FROM notifications");
  await create(bert, { action: "comment.create", pageId: page, body: "Antwort an @Anna Alt" });
  const told = await all<{ user_id: string }>("SELECT user_id FROM notifications");
  assert.deepEqual(told.map((n) => n.user_id), [carla.id]);
  // Hidden is not forbidden: the server still takes Anna's own comments.
  assert.equal((await failure(() => command(anna, { action: "comment.create", pageId: page, body: "Trotzdem" }))).status, 200);
  // On again: told as before, and every comment is there.
  await command(anna, { action: "profile.modules", hidden: [] });
  await run("DELETE FROM notifications");
  await create(bert, { action: "comment.create", pageId: page, body: "Nachtrag" });
  assert.deepEqual((await all<{ user_id: string }>("SELECT user_id FROM notifications ORDER BY user_id")).map((n) => n.user_id).sort(), [anna.id, carla.id].sort());
  assert.deepEqual((await pageData(anna, page)).comments.map((c) => c.body), ["Erste Frage", "Antwort an @Anna Alt", "Trotzdem", "Nachtrag"]);
});

test("the instance's default hides comments for accounts without a choice of their own", async () => {
  const dora = await user("Dora Default");
  await saveInstanceSettings({ modulesDefault: ["comments"] });
  try {
    assert.equal(await hidesModule(dora.id, "comments"), true);
    await command(dora, { action: "profile.modules", hidden: [] });
    assert.equal(await hidesModule(dora.id, "comments"), false);
  } finally {
    await saveInstanceSettings({ modulesDefault: [] });
  }
  // Switched off for the instance: hidden for everyone.
  await setOff(["comments"]);
  try {
    assert.equal(await hidesModule(dora.id, "comments"), true);
  } finally {
    await setOff([]);
  }
});
