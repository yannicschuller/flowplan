// #1055: GET /api/mobile/admin-summary (modules/mobile/mobile-admin.ts) answers fast –
// the same shape as before, the workspaces' storage (a pass over every
// file) measured once a minute and refreshed in the background, and the
// update check answered from its stored result, never waiting on GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-admin-summary-1055-"));
delete process.env.SMTP_HOST;
const { id, run } = await import("../modules/platform/db");
const { workspaceUsage, setWorkspaceQuota } = await import("../modules/admin/instance-ops");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { mobileAdminSummary, resetMobileAdminCache, storageRefresh, storageSizes, widgetUpdate, STORAGE_MAX_AGE_MS } = await import("../modules/mobile/mobile-admin");
const { adminSummary } = await import("../modules/admin/admin-summary");
const { saveMetricsSetting } = await import("../modules/platform/metrics");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");

async function workspaceWithFile(bytes: number) {
  const w = id(),
    p = id();
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", w, "W");
  await run("INSERT INTO pages(id,workspace_id,title) VALUES(?,?,?)", p, w, "P");
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", id(), p, "f", "image/png", bytes);
  return { w, p };
}
const addFile = (page: string, bytes: number) => run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,?,?,?,?)", id(), page, "f", "image/png", bytes);

test("the workspaces' usage in grouped queries counts what workspaceBytes counts", async () => {
  const a = await workspaceWithFile(3000);
  const b = await workspaceWithFile(5000);
  await addFile(a.p, 1000);
  const t = id();
  await run("INSERT INTO templates(id,workspace_id,name,kind,payload) VALUES(?,?,?,?,?)", t, b.w, "T", "page", "{}");
  await run("INSERT INTO template_files(id,template_id,original_id,name,mime,data) VALUES(?,?,?,?,?,?)", id(), t, id(), "f", "image/png", Buffer.alloc(700));
  const empty = id();
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", empty, "E");
  const usage = await workspaceUsage();
  for (const w of [a.w, b.w, empty]) assert.equal(usage.find((u) => u.id === w)?.bytes, await workspaceBytes(w));
  assert.equal(usage.find((u) => u.id === a.w)?.bytes, 4000);
  assert.equal(usage.find((u) => u.id === b.w)?.bytes, 5700);
  assert.equal(usage.find((u) => u.id === empty)?.bytes, 0);
});

test("the shape the app reads is unchanged and agrees with the administration", async () => {
  resetMobileAdminCache();
  await saveMetricsSetting(true);
  const { w } = await workspaceWithFile(950_000);
  await setWorkspaceQuota(w, 1);
  const s = await mobileAdminSummary();
  assert.deepEqual(Object.keys(s).sort(), ["at", "backup", "health", "live", "storage", "update", "uptimeSeconds", "version"]);
  assert.deepEqual(Object.keys(s.health).sort(), ["failingWorkers", "nearlyFull", "notices", "problems", "state"]);
  assert.deepEqual(Object.keys(s.backup).sort(), ["enabled", "failed", "lastAt"]);
  assert.ok(s.live);
  assert.deepEqual(Object.keys(s.live).sort(), ["activeNow", "errorRate", "errorsHour", "requests24h", "requestsPerMinute", "signinsToday"]);
  assert.equal(s.live.requests24h.length, 24);
  // measuredAt is new (when the storage figures were measured); the rest as before.
  assert.deepEqual(Object.keys(s.storage).sort(), ["bytes", "disk", "fullestQuota", "measuredAt", "nearlyFull", "workspaces"]);
  const full = await adminSummary();
  assert.equal(s.storage.bytes, full.storage.bytes);
  assert.equal(s.storage.workspaces, full.workspaces.total);
  assert.equal(s.storage.nearlyFull, full.workspaces.nearlyFull);
  assert.equal(s.storage.fullestQuota, full.workspaces.fullest?.share ?? null);
  assert.ok(s.storage.nearlyFull >= 1);
  assert.ok(s.health.notices.includes("quota"));
  assert.ok(s.health.notices.includes("mailOff"));
  assert.equal(s.version, full.general.version);
  // No names or addresses anywhere.
  assert.doesNotMatch(JSON.stringify(s), /example\.test/);
});

test("the storage figures are measured once a minute, then refreshed in the background", async () => {
  resetMobileAdminCache();
  const { p } = await workspaceWithFile(1000);
  const now = Date.now();
  const first = await mobileAdminSummary(now);
  const before = await storageSizes(now);
  await addFile(p, 123_456);
  // Within the minute: the same measurement, nothing counted again.
  const second = await mobileAdminSummary(now + 1000);
  assert.equal(second.storage.measuredAt, first.storage.measuredAt);
  assert.equal(second.storage.bytes, first.storage.bytes);
  assert.equal(storageRefresh(), null);
  // Past the minute: the last figures at once, a new measurement behind them.
  const later = now + STORAGE_MAX_AGE_MS + 1000;
  const third = await mobileAdminSummary(later);
  assert.equal(third.storage.bytes, first.storage.bytes);
  // The new measurement runs behind the answer; on a slower database it
  // can already be done when the answer arrives. Either way the next call
  // must show it (checked below).
  const refresh = storageRefresh();
  if (refresh) await refresh;
  const fourth = await mobileAdminSummary(later + 1000);
  assert.equal(fourth.storage.measuredAt, later);
  // The files exactly; the database's own file may grow in between (SQLite
  // writes its log into it whenever that is full).
  const after = await storageSizes(later + 1000);
  assert.equal(after.uploads, before.uploads + 123_456);
  assert.equal(fourth.storage.bytes, after.database + after.uploads);
});

test("a hanging update check is never waited for", async () => {
  process.env.FLOWPLAN_VERSION = "0.12.3";
  process.env.FLOWPLAN_UPDATE_URL = "http://127.0.0.1:9/releases/latest";
  delete process.env.FLOWPLAN_UPDATE_CHECK;
  await saveInstanceSettings({ updateCheck: true });
  // The last answer is two days old: the check wants to ask again.
  const release = { version: "0.12.9", url: "https://github.com/yannicschuller/flowplan/releases/tag/v0.12.9", name: "v0.12.9", publishedAt: "2026-11-28T10:00:00.000Z", security: [] };
  await run(
    "INSERT INTO instance_state(key,value) VALUES('updateCheck',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    JSON.stringify({ checkedAt: Date.now() - 2 * 86_400_000, release }),
  );
  let asked = 0;
  const hanging: typeof fetch = (_url, init) => {
    asked++;
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  const start = performance.now();
  const update = await widgetUpdate(hanging);
  const summary = await mobileAdminSummary(Date.now(), update);
  assert.ok(performance.now() - start < 1000, "answered without waiting for the check");
  assert.equal(summary.update, "0.12.9");
  // The check itself did start (in the background).
  await new Promise<void>((resolve, reject) => {
    setTimeout(() => {
      try {
        assert.equal(asked, 1);
        resolve();
      } catch (error) {
        reject(error);
      }
    }, 50);
  });
});

test("the route takes the stored update result, not a live check", () => {
  const route = readFileSync(join(import.meta.dirname, "../app/api/mobile/[action]/handler.ts"), "utf8");
  assert.match(route, /mobileAdminSummary\(Date\.now\(\), await widgetUpdate\(\)\)/);
  assert.doesNotMatch(route, /updateStatus\(/);
});
