// "Nach Updates suchen" and "Täglich nachsehen" for Flowlets of the
// Marketplace (lib/flowlet-updates.ts), against a mock of its public list:
// who may ask, what is sent, how often, and what the owners hear.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlet-updates-"));
delete process.env.FLOWPLAN_MARKETPLACE_URL;
process.env.FLOWPLAN_VERSION = "0.18.0";
const { all, id, one, run } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { checkFlowletUpdates, flowletUpdates, flowletUpdatesAction, setFlowletUpdatesDaily, runDailyFlowletUpdates, CHECK_AGAIN_MS } = await import("../lib/flowlet-updates");
const kinds = await import("../lib/notification-kinds");

const T0 = Date.parse("2026-12-31T08:00:00Z");
const DAY = 86_400_000;

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("fu-owner"),
  second = await person("fu-second"),
  editor = await person("fu-editor"),
  stranger = await person("fu-stranger");
async function workspace(name: string) {
  const wid = await createWorkspace(owner.id, name);
  await run("INSERT INTO members VALUES(?,?,?)", wid, second.id, "owner");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  return wid;
}
async function install(wid: string, slug: string, version: number, name = slug, blocked = 0) {
  const pid = id();
  await run(
    "INSERT INTO plugins(id,workspace_id,url,origin,manifest,enabled,created_by,created_at,updated_at,kind,blocked,marketplace) VALUES(?,?,?,?,?,1,?,?,?,'bundle',?,?)",
    pid, wid, `flowlet:${pid}`, "", JSON.stringify({ name }), owner.id, T0, T0, blocked, JSON.stringify({ slug, version, publisher: "mara" }),
  );
  return pid;
}

// The Marketplace's public list.
let list: { slug: string; version: unknown; minVersion?: string }[] | null = [];
const asked: { url: string; init: RequestInit }[] = [];
const market = (async (url: string, init: RequestInit) => {
  asked.push({ url: String(url), init });
  if (!list) return new Response("down", { status: 503 });
  const p = new URL(String(url)).searchParams;
  const offset = Number(p.get("offset")),
    limit = Number(p.get("limit"));
  return Response.json({ templates: list.slice(offset, offset + limit), total: list.length });
}) as unknown as typeof fetch;
const refused = (fn: () => Promise<unknown>, status: number) => assert.rejects(fn, (e: { status?: number }) => e.status === status);

beforeEach(async () => {
  await run("DELETE FROM instance_state WHERE key='flowletCatalog' OR key LIKE 'flowletUpdates:%'");
  await run("DELETE FROM notifications");
  await run("DELETE FROM plugins");
  await saveInstanceSettings({ flowlets: true });
  list = [];
  asked.length = 0;
});

test("finds newer versions, and tells the Marketplace nothing about what is installed", async () => {
  const wid = await workspace("Find");
  const old = await install(wid, "habit-tracker", 1);
  await install(wid, "current", 3);
  await install(wid, "withdrawn", 1);
  await install(wid, "blocked", 1, "Blocked", 1);
  list = [{ slug: "habit-tracker", version: 2, minVersion: "0.16.0" }, { slug: "current", version: 3 }, { slug: "blocked", version: 9 }, { slug: "elsewhere", version: 4 }];
  const found = await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0);
  assert.deepEqual(found, { may: true, daily: false, checkedAt: T0, updates: { [old]: { version: 2, needs: null } }, reached: true });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, "https://marketplace.flowplan.org/api/templates?kind=flowlet&sort=title&limit=100&offset=0");
  assert.deepEqual(asked[0].init.headers, { Accept: "application/json", "User-Agent": "Flowplan" });
  assert.equal(asked[0].init.credentials, "omit");
  // Opening the settings asks nobody.
  assert.deepEqual((await flowletUpdates(editor, wid))?.updates, found.updates);
  assert.equal(asked.length, 1);
});

test("reads every page of the list", async () => {
  const wid = await workspace("Pages");
  const last = await install(wid, "f-149", 1);
  list = Array.from({ length: 150 }, (_, i) => ({ slug: `f-${i}`, version: 2 }));
  assert.deepEqual(Object.keys((await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0)).updates), [last]);
  assert.equal(asked.length, 2);
});

test("a version for a newer Flowplan says which one it needs", async () => {
  const wid = await workspace("Needs");
  const pid = await install(wid, "later", 1);
  list = [{ slug: "later", version: 2, minVersion: "0.19.0" }];
  assert.deepEqual((await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0)).updates, { [pid]: { version: 2, needs: "0.19.0" } });
});

test("asks at most once a minute, and a failure keeps what was known", async () => {
  const wid = await workspace("Often");
  const pid = await install(wid, "habit-tracker", 1);
  list = [{ slug: "habit-tracker", version: 2 }];
  await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0);
  assert.equal((await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0 + 1000)).reached, true);
  assert.equal(asked.length, 1);
  list = null;
  const later = T0 + CHECK_AGAIN_MS;
  for (const now of [later, later + 1000]) {
    const failed = await checkFlowletUpdates(owner, { workspaceId: wid }, market, now);
    assert.equal(failed.reached, false);
    assert.equal(failed.checkedAt, T0);
    assert.deepEqual(Object.keys(failed.updates), [pid]);
  }
  assert.equal(asked.length, 2);
});

test("nonsense from the other side is no update", async () => {
  const wid = await workspace("Nonsense");
  await install(wid, "habit-tracker", 1);
  list = [{ slug: "habit-tracker", version: "9" }, { slug: "__proto__", version: 9 }, { slug: "../x", version: 9 }];
  const found = await checkFlowletUpdates(owner, { workspaceId: wid }, market, T0);
  assert.deepEqual([found.reached, found.updates], [true, {}]);
});

test("who may ask and who may switch it on", async () => {
  const wid = await workspace("Rights");
  await refused(() => flowletUpdates(stranger, wid), 403);
  await refused(() => checkFlowletUpdates(stranger, { workspaceId: wid }, market, T0), 403);
  await refused(() => checkFlowletUpdates(editor, { workspaceId: wid }, market, T0), 403);
  await refused(() => setFlowletUpdatesDaily(editor, { workspaceId: wid, daily: true }), 403);
  await refused(() => flowletUpdatesAction(editor, { workspaceId: wid, daily: true }), 403);
  await refused(() => flowletUpdatesAction({ ...owner, demo: true } as Identity, { workspaceId: wid, daily: true }), 403);
  await refused(() => checkFlowletUpdates({ ...owner, apiScope: "read" } as Identity, { workspaceId: wid }, market, T0), 403);
  await saveInstanceSettings({ flowlets: false });
  await refused(() => checkFlowletUpdates(owner, { workspaceId: wid }, market, T0), 403);
  assert.equal(await flowletUpdates(owner, wid), null);
  assert.equal(asked.length, 0);
});

test("every day: only where it is on, once per version, to the owners", async () => {
  const wid = await workspace("Daily"),
    quiet = await workspace("Quiet");
  await install(wid, "habit-tracker", 1, "Habit tracker");
  await install(quiet, "habit-tracker", 1, "Habit tracker");
  list = [{ slug: "habit-tracker", version: 2 }];
  // Off everywhere: nobody is asked.
  assert.equal((await runDailyFlowletUpdates(market, T0)).told, 0);
  assert.equal(asked.length, 0);
  assert.equal((await flowletUpdatesAction(owner, { workspaceId: wid, daily: true }))?.daily, true);
  assert.equal((await runDailyFlowletUpdates(market, T0)).told, 2);
  const rows = await all<{ user_id: string; body: string; kind: string; link: string }>("SELECT user_id,body,kind,link FROM notifications");
  assert.deepEqual(new Set(rows.map((r) => r.user_id)), new Set([owner.id, second.id]));
  assert.deepEqual([rows[0].body, rows[0].kind, rows[0].link], ["Neue Version im Marketplace: Habit tracker", "flowlet_update", "#settings/extensions"]);
  // An hour later nobody is asked, a day later nothing is repeated.
  await runDailyFlowletUpdates(market, T0 + 3_600_000);
  assert.equal(asked.length, 1);
  assert.equal((await runDailyFlowletUpdates(market, T0 + DAY)).told, 0);
  assert.equal(asked.length, 2);
  list = [{ slug: "habit-tracker", version: 3 }];
  assert.equal((await runDailyFlowletUpdates(market, T0 + 2 * DAY)).told, 2);
  await setFlowletUpdatesDaily(owner, { workspaceId: wid, daily: false });
  list = [{ slug: "habit-tracker", version: 4 }];
  assert.equal((await runDailyFlowletUpdates(market, T0 + 3 * DAY)).told, 0);
  assert.equal(asked.length, 3);
});

test("a deleted workspace leaves no switch behind", async () => {
  const gone = id();
  await run("INSERT INTO instance_state(key,value) VALUES(?,?)", `flowletUpdates:${gone}`, JSON.stringify({ told: {} }));
  await runDailyFlowletUpdates(market, T0);
  assert.equal(await one("SELECT 1 FROM instance_state WHERE key=?", `flowletUpdates:${gone}`), undefined);
  assert.equal(asked.length, 0);
});

test("the notice has no row of its own in the notification settings", () => {
  assert.ok(!kinds.kindsFor(true).includes("flowlet_update"));
  assert.deepEqual(kinds.notificationDefaults.flowlet_update, { inbox: true, push: false, email: false, messenger: false });
});
