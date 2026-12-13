import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { rejectionStatus } from "./helpers/rejection";
import { tcpAddress } from "./helpers/tcp-address";

// "Jetzt prüfen" (modules/admin/update-check.ts checkUpdateNow, the command
// admin.updateCheck) against a local mock of GitHub's Releases API – never
// the network.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-update-check-now-"));
const { run, id, one } = await import("../modules/platform/db");
const { checkUpdateNow, knownUpdate, lastUpdateCheck, resetUpdateCheck, updateStatus, CHECK_NOW_MS, DAY_MS } = await import("../modules/admin/update-check");
const { updateHowTo, DOCKER_UPDATE_COMMAND, HELM_UPDATE_COMMAND } = await import("../modules/admin/update-howto");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { command } = await import("../modules/api/api");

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

const release = (tag: string) => ({
  status: 200,
  body: JSON.stringify({ tag_name: tag, name: tag, html_url: `https://github.com/yannicschuller/flowplan/releases/tag/${tag}`, published_at: "2026-12-01T10:00:00Z", body: "### New\n\n- A new block." }),
});

async function account(name: string, isAdmin: boolean): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: isAdmin ? ["flowplan-admins"] : [], isAdmin, disabled: 0, created_at: "" };
}
const admin = await account("check-now-admin", true);
const person = await account("check-now-person", false);

const T0 = Date.parse("2026-12-05T08:00:00Z");

beforeEach(async () => {
  await resetUpdateCheck();
  await saveInstanceSettings({ updateCheck: true });
  process.env.FLOWPLAN_VERSION = "0.13.2";
  process.env.FLOWPLAN_UPDATE_URL = MOCK;
  delete process.env.FLOWPLAN_UPDATE_CHECK;
  delete process.env.FLOWPLAN_CHANNEL;
  reply = { status: 404, body: "{}" };
  requests.length = 0;
});

test("asks GitHub right away, and the daily check goes on with the new answer", async () => {
  // This morning's daily check: up to date.
  reply = release("v0.13.2");
  assert.equal(await updateStatus(fetch, T0), null);
  assert.equal(requests.length, 1);
  // A release an hour later: the daily check would still say "up to date".
  reply = release("v0.13.3");
  assert.equal(await updateStatus(fetch, T0 + 3_600_000), null);
  assert.equal(requests.length, 1);
  // "Jetzt prüfen" asks now.
  const checked = await checkUpdateNow(fetch, T0 + 3_600_000);
  assert.equal(checked.reached, true);
  assert.equal(checked.checkedAt, T0 + 3_600_000);
  assert.equal(checked.update?.latest, "0.13.3");
  assert.equal(checked.update?.current, "0.13.2");
  assert.equal(requests.length, 2);
  // The stored answer is the new one: the daily check, the overview and
  // "Zuletzt geprüft" read it without asking again …
  assert.equal((await updateStatus(fetch, T0 + 3_700_000))?.latest, "0.13.3");
  assert.equal((await knownUpdate())?.latest, "0.13.3");
  assert.equal(await lastUpdateCheck(), T0 + 3_600_000);
  assert.equal(requests.length, 2);
  // … and the next daily question comes a day after the forced one.
  reply = release("v0.13.4");
  assert.equal((await updateStatus(fetch, T0 + 3_600_000 + DAY_MS - 1))?.latest, "0.13.3");
  assert.equal(requests.length, 2);
  assert.equal((await updateStatus(fetch, T0 + 3_600_000 + DAY_MS + 1))?.latest, "0.13.4");
  assert.equal(requests.length, 3);
});

test("at most once a minute per instance – also right after the daily check", async () => {
  reply = release("v0.13.3");
  await checkUpdateNow(fetch, T0);
  await assert.rejects(checkUpdateNow(fetch, T0 + 30_000), (e: { status: number; message: string }) => e.status === 429 && /30 s/.test(e.message));
  await assert.rejects(checkUpdateNow(fetch, T0 + CHECK_NOW_MS - 1), { status: 429 });
  assert.equal(requests.length, 1);
  assert.equal((await checkUpdateNow(fetch, T0 + CHECK_NOW_MS)).reached, true);
  assert.equal(requests.length, 2);
  // The daily check of another replica claims the minute too.
  await resetUpdateCheck();
  await updateStatus(fetch, T0 + DAY_MS);
  await assert.rejects(checkUpdateNow(fetch, T0 + DAY_MS + 10_000), { status: 429 });
  assert.equal(requests.length, 3);
});

test("two clicks at once (or two replicas) ask once", async () => {
  reply = release("v0.13.3");
  const results = await Promise.allSettled([checkUpdateNow(fetch, T0), checkUpdateNow(fetch, T0)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const refused = results.find((r) => r.status === "rejected");
  assert.equal(rejectionStatus(refused?.reason), 429);
  assert.equal(requests.length, 1);
});

test("GitHub unreachable: the last good answer stays, the minute is used up", async () => {
  reply = release("v0.13.3");
  await updateStatus(fetch, T0);
  reply = { status: 500, body: "" };
  const checked = await checkUpdateNow(fetch, T0 + 2 * CHECK_NOW_MS);
  assert.equal(checked.reached, false);
  assert.equal(checked.update?.latest, "0.13.3");
  assert.equal(await lastUpdateCheck(), T0 + 2 * CHECK_NOW_MS);
  await assert.rejects(checkUpdateNow(fetch, T0 + 2 * CHECK_NOW_MS + 1000), { status: 429 });
  assert.equal(requests.length, 2);
});

test("refused while the check is off or the build has no release version – nothing is asked", async () => {
  reply = release("v0.13.3");
  process.env.FLOWPLAN_UPDATE_CHECK = "off";
  await assert.rejects(checkUpdateNow(fetch, T0), (e: { status: number; message: string }) => e.status === 409 && /FLOWPLAN_UPDATE_CHECK=off/.test(e.message));
  // The environment wins over the setting.
  await saveInstanceSettings({ updateCheck: true });
  await assert.rejects(checkUpdateNow(fetch, T0), { status: 409 });
  delete process.env.FLOWPLAN_UPDATE_CHECK;
  await saveInstanceSettings({ updateCheck: false });
  await assert.rejects(checkUpdateNow(fetch, T0), { status: 409 });
  assert.equal(await lastUpdateCheck(), null);
  await saveInstanceSettings({ updateCheck: true });
  process.env.FLOWPLAN_VERSION = "";
  await assert.rejects(checkUpdateNow(fetch, T0), { status: 409 });
  assert.equal(requests.length, 0);
});

test("the request carries nothing about the instance", async () => {
  process.env.APP_URL = "https://flowplan.example.test";
  reply = release("v0.13.3");
  await checkUpdateNow(fetch, T0);
  assert.equal(requests.length, 1);
  const [{ url, headers }] = requests;
  assert.equal(url, "/repos/yannicschuller/flowplan/releases/latest");
  assert.equal(headers["user-agent"], "Flowplan");
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers.referer, undefined);
  const all = JSON.stringify(headers) + url;
  for (const secret of ["0.13.2", "flowplan.example.test", admin.id]) assert.ok(!all.includes(secret), `${secret} in ${all}`);
});

test("admin.updateCheck: administrators only, with their own Später", async () => {
  reply = release("v0.13.3");
  await assert.rejects(command(person, { action: "admin.updateCheck" }), { status: 403 });
  assert.equal(requests.length, 0);
  const check = z.object({
    update: z.object({ latest: z.string(), later: z.boolean() }),
    checkedAt: z.number(),
    reached: z.boolean(),
  });
  const result = check.parse(await command(admin, { action: "admin.updateCheck" }));
  assert.equal(result.reached, true);
  assert.equal(result.update?.latest, "0.13.3");
  assert.equal(result.update?.later, false);
  assert.equal(Number.isFinite(result.checkedAt), true);
  assert.equal(requests.length, 1);
  // Right again: the minute is not over.
  await command(admin, { action: "admin.updateLater", version: "0.13.3" });
  await assert.rejects(command(admin, { action: "admin.updateCheck" }), { status: 429 });
  assert.equal(requests.length, 1);
  // Later, "Später" still holds for this version.
  // Portable (SQLite and PostgreSQL): the JSON is changed here, not in SQL.
  const stored = await one<{ value: string }>("SELECT value FROM instance_state WHERE key='updateCheck'");
  await run("UPDATE instance_state SET value=? WHERE key='updateCheck'", JSON.stringify({ ...JSON.parse(stored!.value), checkedAt: Date.now() - CHECK_NOW_MS - 1 }));
  assert.equal(check.parse(await command(admin, { action: "admin.updateCheck" })).update.later, true);
  assert.equal(requests.length, 2);
});

test("the update hint names the command of the install method", () => {
  for (const method of ["docker", "docker-compose", "Docker Compose", "compose"]) {
    const howTo = updateHowTo(method);
    assert.equal(howTo.kind, "docker", method);
    assert.equal(howTo.command, DOCKER_UPDATE_COMMAND);
    assert.equal(howTo.page, "updates");
  }
  assert.equal(DOCKER_UPDATE_COMMAND, "docker compose pull && docker compose up -d");
  for (const method of ["kubernetes", "helm", "k3s"]) {
    const howTo = updateHowTo(method);
    assert.equal(howTo.kind, "helm", method);
    assert.equal(howTo.command, HELM_UPDATE_COMMAND);
    assert.equal(howTo.page, "kubernetes");
  }
  assert.deepEqual([updateHowTo("coolify").kind, updateHowTo("coolify").command], ["coolify", ""]);
  // Others: the docs page alone.
  for (const method of ["casaos", "portainer", "nix", "yunohost", "binary", "podman", "no container", "", null, undefined]) {
    const howTo = updateHowTo(method);
    assert.equal(howTo.kind, "other", String(method));
    assert.equal(howTo.command, "", String(method));
    assert.equal(howTo.page, "updates");
  }
});
