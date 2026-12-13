import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { tcpAddress } from "./helpers/tcp-address";

// The check for a newer release (modules/admin/update-check.ts) against a local mock
// of GitHub's Releases API – never the network.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-update-check-"));
const { run, id } = await import("../modules/platform/db");
const { compareVersions, knownUpdate, releaseFrom, resetUpdateCheck, securityLines, updateFor, updateHintFor, updateStatus, DAY_MS, RELEASES_URL } = await import("../modules/admin/update-check");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { command, bootstrap } = await import("../modules/api/api");
const { adminSummaryFor } = await import("../modules/admin/admin-summary");

// The mock: answers with `reply` and notes every request (path and headers).
let reply = { status: 404, body: "{}" };
const requests: { url: string; headers: IncomingHttpHeaders }[] = [];
const server = createServer((req, res) => {
  requests.push({ url: req.url || "", headers: req.headers });
  res.writeHead(reply.status, { "Content-Type": "application/json" });
  res.end(reply.body);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const MOCK = `http://127.0.0.1:${tcpAddress(server.address()).port}/repos/yannicschuller/flowplan/releases/latest`;
after(() => server.close());

const NOTES = [
  "### Security",
  "",
  "- Shared links no longer reveal the [workspace name](https://github.com/yannicschuller/flowplan/issues/900) ([#900](https://github.com/yannicschuller/flowplan/issues/900)).",
  "- Sign-in throttling also covers **passkeys**.",
  "",
  "### New",
  "",
  "- A new block.",
  "",
  "<details>",
  "<summary>All commits</summary>",
  "",
  "- Something (abc1234)",
  "</details>",
].join("\n");
const release = (tag: string, extra: { name?: string; body?: string } = {}) => ({
  status: 200,
  body: JSON.stringify({ tag_name: tag, name: tag, html_url: `https://github.com/yannicschuller/flowplan/releases/tag/${tag}`, published_at: "2026-11-28T10:00:00Z", body: "### New\n\n- A new block.", ...extra }),
});

async function account(name: string, isAdmin: boolean): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: isAdmin ? ["flowplan-admins"] : [], isAdmin, disabled: 0, created_at: "" };
}
const admin = await account("update-admin", true);
const other = await account("update-admin-2", true);
const person = await account("update-person", false);

beforeEach(async () => {
  await resetUpdateCheck();
  await saveInstanceSettings({ updateCheck: true });
  process.env.FLOWPLAN_VERSION = "0.12.3";
  process.env.FLOWPLAN_UPDATE_URL = MOCK;
  delete process.env.FLOWPLAN_UPDATE_CHECK;
  delete process.env.FLOWPLAN_CHANNEL;
  reply = { status: 404, body: "{}" };
  requests.length = 0;
});

test("versions compare by semantic versioning", () => {
  assert.ok(compareVersions("0.3.10", "0.3.9") > 0);
  assert.ok(compareVersions("v1.0.0", "0.99.99") > 0);
  assert.equal(compareVersions("1.2.3", "v1.2.3"), 0);
  assert.ok(compareVersions("1.2.0-beta.1", "1.2.0") < 0);
  assert.ok(compareVersions("1.2.0-beta.2", "1.2.0-beta.10") < 0);
  assert.ok(compareVersions("1.2.0-alpha", "1.2.0-beta") < 0);
  assert.ok(compareVersions("1.2.0-beta", "1.2.0-beta.1") < 0);
  assert.ok(compareVersions("0.12.10", "0.12.9") > 0);
  assert.equal(compareVersions("dev", "1.0.0"), 0);
});

test("stable and beta builds: what counts as newer", () => {
  // Stable: only a higher version.
  assert.deepEqual(updateFor("0.12.3", "release", { version: "0.12.4" }), { beta: false });
  assert.deepEqual(updateFor("0.12.3", "", { version: "v0.13.0" }), { beta: false });
  assert.equal(updateFor("0.12.3", "", { version: "0.12.3" }), null);
  assert.equal(updateFor("0.12.3", "", { version: "0.12.2" }), null);
  // A pre-release is never "latest".
  assert.equal(updateFor("0.12.3", "", { version: "0.13.0-beta.1" }), null);
  // A beta built from main after v0.12.3 carries 0.12.3: ahead of 0.12.3,
  // never offered an older or equal stable version …
  assert.equal(updateFor("0.12.3", "beta", { version: "0.12.3" }), null);
  assert.equal(updateFor("0.12.3", "beta", { version: "0.12.2" }), null);
  // … but told when a stable version newer than its base is out.
  assert.deepEqual(updateFor("0.12.3", "beta", { version: "0.12.4" }), { beta: true });
  // Builds without a release version (development) never.
  assert.equal(updateFor("", "", { version: "9.0.0" }), null);
});

test("a newer release is announced with its notes, security lines and link", async () => {
  reply = release("v0.12.4", { body: NOTES, name: "v0.12.4" });
  assert.deepEqual(await updateStatus(), {
    current: "0.12.3",
    latest: "0.12.4",
    url: "https://github.com/yannicschuller/flowplan/releases/tag/v0.12.4",
    name: "v0.12.4",
    publishedAt: "2026-11-28T10:00:00.000Z",
    security: ["Shared links no longer reveal the workspace name (#900).", "Sign-in throttling also covers passkeys."],
    beta: false,
  });
});

test("the request carries nothing about the instance", async () => {
  process.env.APP_URL = "https://flowplan.example.test";
  reply = release("v0.12.4");
  await updateStatus();
  assert.equal(requests.length, 1);
  const [{ url, headers }] = requests;
  assert.equal(url, "/repos/yannicschuller/flowplan/releases/latest");
  assert.equal(headers["user-agent"], "Flowplan");
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers.referer, undefined);
  assert.equal(headers.origin, undefined);
  const all = JSON.stringify(headers) + url;
  for (const secret of ["0.12.3", "flowplan.example.test", admin.id, "0.12"]) assert.ok(!all.includes(secret), `${secret} in ${all}`);
  assert.equal(RELEASES_URL, "https://api.github.com/repos/yannicschuller/flowplan/releases/latest");
});

test("GitHub is asked at most once a day, also across restarts", async () => {
  const now = Date.parse("2026-11-30T08:00:00Z");
  reply = release("v0.12.4");
  assert.equal((await updateStatus(fetch, now))?.latest, "0.12.4");
  // Concurrent calls (several sections loading at once) share one request.
  await Promise.all([updateStatus(fetch, now + 1000), updateStatus(fetch, now + 1000), knownUpdate()]);
  assert.equal(requests.length, 1);
  // The answer is kept in the database: a new process (no memory) reads it.
  reply = release("v0.13.0");
  assert.equal((await updateStatus(fetch, now + DAY_MS - 1))?.latest, "0.12.4");
  assert.equal(requests.length, 1);
  // A day later: asked again.
  assert.equal((await updateStatus(fetch, now + DAY_MS + 1))?.latest, "0.13.0");
  assert.equal(requests.length, 2);
  assert.equal((await knownUpdate())?.latest, "0.13.0");
});

test("unreachable, rate-limited, nonsense or slow: silent, the last good answer stays", async () => {
  const now = Date.parse("2026-11-30T08:00:00Z");
  // Nothing known yet and GitHub refuses (403 rate limit): no hint, nothing thrown.
  reply = { status: 403, body: JSON.stringify({ message: "API rate limit exceeded" }) };
  assert.equal(await updateStatus(fetch, now), null);
  // … and it is not asked again that day.
  assert.equal(await updateStatus(fetch, now + 60_000), null);
  assert.equal(requests.length, 1);
  // The next day an answer, the days after failures: the answer stays.
  reply = release("v0.12.4");
  assert.equal((await updateStatus(fetch, now + DAY_MS))?.latest, "0.12.4");
  reply = { status: 200, body: "<html>not json" };
  assert.equal((await updateStatus(fetch, now + 2 * DAY_MS))?.latest, "0.12.4");
  reply = { status: 500, body: "" };
  assert.equal((await updateStatus(fetch, now + 3 * DAY_MS))?.latest, "0.12.4");
  const offline = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal((await updateStatus(offline, now + 4 * DAY_MS))?.latest, "0.12.4");
  const slow = async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  };
  assert.equal((await updateStatus(slow, now + 5 * DAY_MS))?.latest, "0.12.4");
  // A draft, a pre-release or no version tag replace nothing either.
  reply = { status: 200, body: JSON.stringify({ tag_name: "latest" }) };
  assert.equal((await updateStatus(fetch, now + 6 * DAY_MS))?.latest, "0.12.4");
  assert.equal(requests.length, 5);
});

test("unsafe links are dropped; drafts and pre-releases are no release", () => {
  assert.equal(releaseFrom({ tag_name: "v1.0.0", html_url: "javascript:alert(1)" })?.url, "");
  assert.equal(releaseFrom({ tag_name: "v1.0.0", draft: true }), null);
  assert.equal(releaseFrom({ tag_name: "v1.0.0", prerelease: true }), null);
  assert.equal(releaseFrom({ tag_name: "v1.1.0-beta.1" }), null);
  assert.equal(releaseFrom("nonsense"), null);
  assert.equal(releaseFrom({ tag_name: "1.0.0" })?.version, "1.0.0");
  assert.deepEqual(securityLines("### New\n\n- Only new things."), []);
  assert.deepEqual(securityLines(null), []);
  assert.deepEqual(securityLines("## Sicherheit\r\n* <b>Fixed</b> `XSS`\r\n## Neu\r\n- x"), ["Fixed XSS"]);
});

test("FLOWPLAN_UPDATE_CHECK=off and the setting turn it off – nothing is asked", async () => {
  reply = release("v0.12.4");
  for (const value of ["off", "false", "0", "no", "OFF"]) {
    process.env.FLOWPLAN_UPDATE_CHECK = value;
    assert.equal(await updateStatus(), null, value);
  }
  // The environment wins over the setting.
  await saveInstanceSettings({ updateCheck: true });
  assert.equal(await updateStatus(), null);
  delete process.env.FLOWPLAN_UPDATE_CHECK;
  await saveInstanceSettings({ updateCheck: false });
  assert.equal(await updateStatus(), null);
  assert.equal(requests.length, 0);
  // Switched off after a check: the known answer is not shown either.
  await saveInstanceSettings({ updateCheck: true });
  assert.equal((await updateStatus())?.latest, "0.12.4");
  await saveInstanceSettings({ updateCheck: false });
  assert.equal(await knownUpdate(), null);
  assert.equal(await updateStatus(), null);
});

test("builds without a release version do not ask", async () => {
  process.env.FLOWPLAN_VERSION = "";
  reply = release("v9.0.0");
  assert.equal(await updateStatus(), null);
  assert.equal(requests.length, 0);
});

test("a beta hears only of a stable version newer than its base", async () => {
  process.env.FLOWPLAN_CHANNEL = "beta";
  reply = release("v0.12.3");
  assert.equal(await updateStatus(), null);
  await resetUpdateCheck();
  reply = release("v0.12.4");
  const hint = await updateStatus();
  assert.equal(hint?.beta, true);
  assert.equal(hint?.current, "0.12.3");
  assert.equal(hint?.latest, "0.12.4");
});

test("only instance administrators get the hint; Später is per administrator and version", async () => {
  reply = release("v0.12.4", { body: NOTES });
  const update = await updateStatus();
  assert.ok(update);
  // The overview of an administrator carries it, a person without the admin group gets none.
  assert.equal((await adminSummaryFor(admin, Date.now(), update)).general.updateHint?.latest, "0.12.4");
  await assert.rejects(adminSummaryFor(person, Date.now(), update), { status: 403 });
  await assert.rejects(command(person, { action: "admin.updateLater", version: "0.12.4" }), { status: 403 });
  // Settings → Über Flowplan: only administrators see the known update.
  const ws = (await import("../modules/workspaces/seed")).createWorkspace;
  await ws(person.id, "Update-Person");
  await ws(admin.id, "Update-Admin");
  assert.equal((await bootstrap(person)).instance.about?.update, undefined);
  assert.equal((await bootstrap(admin)).instance.about?.update?.latest, "0.12.4");
  // "Später" hides this version for this administrator only …
  assert.deepEqual(await command(admin, { action: "admin.updateLater", version: "0.12.4" }), { ok: true });
  assert.equal((await updateHintFor(admin.id, update))?.later, true);
  assert.equal((await updateHintFor(other.id, update))?.later, false);
  assert.equal((await adminSummaryFor(admin, Date.now(), update)).general.updateHint?.later, true);
  // … a newer version shows again.
  assert.equal((await updateHintFor(admin.id, { ...update, latest: "0.12.5" }))?.later, false);
  assert.deepEqual(await command(admin, { action: "admin.updateLater" }), { ok: false });
});
