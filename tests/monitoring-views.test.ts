// Administration → Überwachung in tabs (modules/settings/ui/admin/monitoring.tsx):
// each tab asks /api/admin/monitoring?view=<tab> for only what it shows
// (modules/admin-console/admin-monitoring.ts monitoringViewFor), the old addresses of single
// cards open their tab (monitoring-tabs.ts), and the whole answer without
// `view` stays for flowplan-admin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-monitoring-views-"));
delete process.env.FLOWPLAN_METRICS;
const { run, id } = await import("../modules/platform/db");
const { recordOpsEvent, flushOpsEvents } = await import("../modules/platform/ops-events");
const { monitoringViewFor, monitoringOverview, MONITORING_VIEWS } = await import("../modules/admin-console/admin-monitoring");
const { MONITORING_TABS, TAB_ANCHORS, tabOfAnchor, cardOfAnchor } = await import("../modules/settings/ui/admin/monitoring-tabs");
const { SETTINGS_SECTIONS } = await import("../modules/settings-kit/settings-sections");

async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const admin = await account("views-admin", true),
  member = await account("views-member");

test("every tab view: administrators in the browser only", async () => {
  for (const view of MONITORING_VIEWS) {
    await assert.rejects(async () => await monitoringViewFor(member, view), /Administrator/, view);
    await assert.rejects(async () => await monitoringViewFor({ ...admin, apiScope: "read" }, view), /API-Token/, view);
  }
});

test("each tab gets only its parts, with the field names of the whole answer", async () => {
  const keys = async (view: (typeof MONITORING_VIEWS)[number]) => Object.keys((await monitoringViewFor(admin, view, Date.now(), "1h"))!).sort();
  assert.deepEqual(await keys("overview"), ["active", "advice", "ai", "alertsConfigured", "at", "collecting", "deliveries", "errorsDay", "events", "health", "kpis", "storage", "system", "warnings"]);
  assert.deepEqual(await keys("usage"), ["active", "ai", "aiEnabled", "at", "collecting", "kpis", "requests", "signins", "storage"]);
  assert.deepEqual(await keys("security"), ["at", "collecting", "errorsDay", "events", "refused"]);
  assert.deepEqual(await keys("operations"), ["at", "collecting", "deliveries", "keep", "queues", "server", "system", "warnings"]);

  // The overview stays light: 24 hours of people for the key figure, the
  // newest six events, no request chart, server or refusals.
  const overview = (await monitoringViewFor(admin, "overview"))!;
  assert.ok("active" in overview && overview.active.length === 24);
  assert.ok("events" in overview && overview.events.length <= 6 && overview.events.some((e) => e.kind === "started"));
  assert.equal(overview.alertsConfigured, false);
  assert.equal(overview.health.database.ok, true);
  const whole = await monitoringOverview(Date.now(), "24h");
  assert.ok(JSON.stringify(overview).length < JSON.stringify(whole).length / 2, "the overview is far smaller than the whole answer");

  const usage = (await monitoringViewFor(admin, "usage", Date.now(), "1h"))!;
  assert.ok("requests" in usage && usage.requests.range === "1h" && usage.requests.points.length === 60);
  assert.ok("active" in usage && usage.active.length === 168);
  assert.ok("signins" in usage && usage.signins.length === 14);

  recordOpsEvent("login_failure");
  await flushOpsEvents();
  const security = (await monitoringViewFor(admin, "security"))!;
  assert.ok("refused" in security && security.refused.days.length === 14 && security.refused.totals.login_failure.day >= 1);

  const operations = (await monitoringViewFor(admin, "operations", Date.now(), "7d"))!;
  assert.ok("server" in operations && operations.server.series.range === "7d");
  assert.deepEqual(Object.keys(operations.queues).sort(), ["aiFields", "aiIndex", "mail", "push", "s3", "search", "webhooksGivenUp", "webhooksRetrying"]);
});

test("the tab views carry numbers and states – no e-mail addresses, sessions or addresses", async () => {
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", "views-session-token", admin.id, "[]", Date.now() + 60_000);
  for (const view of MONITORING_VIEWS) {
    const text = JSON.stringify(await monitoringViewFor(admin, view));
    assert.doesNotMatch(text, /@example\.test/, view);
    assert.doesNotMatch(text, /views-session-token/, view);
    assert.doesNotMatch(text, /"(email|ip|token|session)"\s*:/i, view);
  }
});

test("the route: ?view= picks a tab, without it the whole dashboard", () => {
  const route = readFileSync(join(import.meta.dirname, "../app/api/admin/monitoring/handler.ts"), "utf8");
  assert.match(route, /const tab = MONITORING_VIEWS\.find\(\(name\) => name === view\)/);
  assert.match(route, /monitoringViewFor\(user, tab/);
  assert.match(route, /monitoringOverview\(Date\.now\(\), range, update\)/);
});

test("tabs and anchors: every card of the section opens its tab", () => {
  assert.equal(tabOfAnchor(null), "overview");
  assert.equal(tabOfAnchor("usage"), "usage");
  assert.equal(tabOfAnchor("errors"), "security");
  assert.equal(tabOfAnchor("server"), "operations");
  assert.equal(tabOfAnchor("chat-calls"), "comms");
  assert.equal(tabOfAnchor("queues"), "operations");
  assert.equal(tabOfAnchor("unknown"), "overview");
  assert.equal(cardOfAnchor("operations"), null);
  assert.equal(cardOfAnchor("errors"), "errors");
  // No card in two tabs, no card named like a tab.
  const all = MONITORING_TABS.flatMap((tab) => TAB_ANCHORS[tab]);
  assert.equal(new Set(all).size, all.length);
  for (const tab of MONITORING_TABS) assert.ok(!all.includes(tab));
  // Every search entry of the section (modules/settings-kit/settings-sections.ts) lands on
  // a card of some tab.
  const monitoring = SETTINGS_SECTIONS.find((s) => s.id === "monitoring" && s.area === "admin")!;
  for (const entry of monitoring.entries || []) assert.ok(all.includes(entry.anchor!), entry.anchor);
});
