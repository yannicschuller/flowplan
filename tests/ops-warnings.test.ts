// Proactive warnings to administrators (#1558, lib/ops-warnings-server.ts):
// stored once per step, sent as notifications and by webhook, never twice,
// never on missing samples; the settings are the administrators' only.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod";
import type { Check } from "../lib/cluster/health";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-warnings-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
const { run, one, all, id } = await import("../lib/db");
const { hash } = await import("../lib/auth");
const w = await import("../lib/ops-warnings-server");
const { WARNING_DEFAULTS } = await import("../lib/ops-warnings");
const { activeAlerts, alertSettingsForAdmin, checkHealthAlerts, saveAlertSettings } = await import("../lib/admin-ops");
const kinds = await import("../lib/notification-kinds");
const { notificationLine, notificationActionLabel } = await import("../lib/notification-display");
const { notificationBody } = await import("../lib/notification-body");
const { notificationMessage } = await import("../lib/messengers");

const MIN = 60_000,
  HOUR = 60 * MIN,
  GB = 1024 ** 3;
// A minute's start, so samples and rounds line up.
const T0 = Math.floor(Date.now() / MIN) * MIN;

async function account(name: string, groups: string[] = []): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `sub-${uid}`, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,created_at) VALUES(?,?,?,?,?)", hash(`session-${uid}`), uid, JSON.stringify(groups), Date.now() + 30 * 24 * HOUR, Date.now());
  return { id: uid, name, email: `${name}@example.test`, groups, isAdmin: groups.length > 0, disabled: 0, created_at: "" };
}
const ada = await account("ada", ["flowplan-admins"]);
const ben = await account("ben", ["flowplan-admins"]);
const member = await account("mia");

type Hook = { event: string; detail: string; trigger: string; state: string; level: string; host?: string; service?: string; instance: string };
const received: Hook[] = [];
let server: Server;
before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  await saveAlertSettings(ada.id, { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/hook`, events: ["server_warning"] });
});
after(() => new Promise<void>((done) => server.close(() => done())));
beforeEach(async () => {
  for (const table of ["ops_warnings", "ops_alerts", "notifications", "metrics_server", "metrics_minute", "mail_queue", "webhook_deliveries"]) await run(`DELETE FROM ${table}`);
  await run("DELETE FROM instance_settings WHERE key='warnings'");
  w.resetWarningsForTests();
  received.length = 0;
});

type Sample = { share?: number; free?: number; cpu?: number; host?: string; instance?: string; process?: number; rss?: number; split?: boolean; up?: number };
async function sample(at: number, s: Sample = {}) {
  const { share = 0.4, free = 60, cpu = 0.1 } = s;
  await run(
    "INSERT INTO metrics_server(at,instance,host,process_index,wall_ms,cpu_us,cpu_limit,rss,mem_limit,mem_limited,cgroup_mem,cgroup_anon,cgroup_file,disk_total,disk_free,uptime_s) VALUES(?,?,?,?,60000,?,1000,?,?,1,?,?,?,?,?,?)",
    at, s.instance ?? "", s.host ?? "", s.process ?? 0, Math.round(cpu * 60_000_000), Math.round(s.rss ?? share * GB), GB,
    // The file cache on top is not counted.
    s.split === false ? null : Math.round((share + 0.05) * GB), s.split === false ? null : Math.round(share * GB), s.split === false ? null : Math.round(0.05 * GB),
    100 * GB, Math.round(free * GB), s.up ?? 100_000,
  );
}
// Samples for every minute of [from, to) minutes after T0.
async function fill(from: number, to: number, s: Sample = {}) {
  for (let m = from; m < to; m++) await sample(T0 + m * MIN, s);
}
const at = (minute: number) => T0 + minute * MIN;
type Note = { user_id: string; kind: string; body: string; link: string; subtype: string; severity: string | null; params: string };
const notes = () => all<Note>("SELECT user_id,kind,body,link,subtype,severity,params FROM notifications WHERE subtype='server_warning' ORDER BY seq");

test("the kinds: administrators only, e-mail only for critical ones", async () => {
  for (const kind of ["ops_warning", "ops_critical"] as const) {
    assert.ok(kinds.adminOnlyKinds.includes(kind));
    assert.ok(!kinds.kindsFor(false).includes(kind));
  }
  assert.deepEqual(kinds.notificationDefaults.ops_warning, { inbox: true, push: true, email: false, messenger: true });
  assert.deepEqual(kinds.notificationDefaults.ops_critical, { inbox: true, push: true, email: true, messenger: true });
  assert.deepEqual({ ...(await one("SELECT inbox,push,email,messenger FROM notification_defaults WHERE kind='ops_warning'")) }, { inbox: 1, push: 1, email: 0, messenger: 1 });
});

test("a course: start, critical, reminder, all-clear – each once, for every administrator and the webhook", async () => {
  await fill(-40, 0);
  assert.deepEqual(await w.checkWarnings(at(0)), []);
  await fill(0, 5, { share: 0.92 });
  assert.deepEqual(await w.checkWarnings(at(5)), [{ trigger: "memory", subject: "", state: "start", level: "warning" }]);
  let list = await notes();
  assert.deepEqual(list.map((n) => n.user_id).sort(), [ada.id, ben.id].sort());
  assert.ok(list.every((n) => n.kind === "ops_warning" && n.severity === "warn" && n.link === "#settings/instance/monitoring/server"));
  assert.match(list[0].body, /^Arbeitsspeicher wird knapp: 92 % belegt/);
  assert.equal(received.length, 1);
  assert.deepEqual([received[0].event, received[0].trigger, received[0].state, received[0].level], ["ops.server_warning", "memory", "start", "warning"]);
  // Nothing personal, no host name with a single instance.
  // Without the random ids: one of them can spell "ada".
  const said = JSON.stringify([list[0], received[0]]);
  for (const person of [ada, ben]) assert.ok(!JSON.stringify(received[0]).includes(person.id));
  assert.doesNotMatch(said.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, ""), /ada|ben|@|"host"/i);
  assert.deepEqual(await w.checkWarnings(at(5)), []);

  await fill(5, 10, { share: 0.97 });
  assert.deepEqual((await w.checkWarnings(at(10))).map((s) => [s.state, s.level]), [["critical", "critical"]]);
  list = await notes();
  assert.equal(list.length, 4);
  assert.deepEqual([list[3].kind, list[3].severity], ["ops_critical", "critical"]);
  // Back to a warning: silent. A process that starts anew reads the state.
  await fill(10, 16, { share: 0.92 });
  w.resetWarningsForTests();
  assert.deepEqual(await w.checkWarnings(at(16)), []);
  assert.equal((await activeAlerts(at(16))).filter((a) => a.event === "server_warning").length, 1);
  assert.equal((await checkHealthAlerts(at(16))).length, 0);

  // A day after the last message it still holds.
  await fill(24 * 60, 24 * 60 + 11, { share: 0.92 });
  assert.deepEqual((await w.checkWarnings(at(24 * 60 + 9))).map((s) => s.state), []);
  assert.deepEqual((await w.checkWarnings(at(24 * 60 + 11))).map((s) => [s.state, s.level]), [["reminder", "critical"]]);
  assert.match((await notes()).at(-1)!.body, /Besteht seit 24 Stunden\./);

  await fill(24 * 60 + 11, 24 * 60 + 21, { share: 0.5 });
  assert.deepEqual((await w.checkWarnings(at(24 * 60 + 21))).map((s) => s.state), ["end"]);
  list = await notes();
  // Everyone who got the critical message by e-mail gets this one too.
  assert.deepEqual([list.at(-1)!.kind, list.at(-1)!.severity], ["ops_critical", null]);
  assert.match(list.at(-1)!.body, /^Entwarnung: /);
  assert.deepEqual(received.map((r) => r.state), ["start", "critical", "reminder", "end"]);
  assert.deepEqual(await w.activeWarnings(), []);
  assert.equal((await alertSettingsForAdmin()).sent.filter((s) => s.event === "server_warning" && s.status === 204).length, 4);
});

test("two processes at once send a step only once", async () => {
  await fill(-40, 0);
  await fill(0, 5, { share: 0.92 });
  const both = (await Promise.all([w.checkWarnings(at(5)), w.checkWarnings(at(5)), w.checkWarnings(at(5))])).flat();
  assert.equal(both.length, 1);
  assert.equal((await notes()).length, 2);
  assert.equal(received.length, 1);
  await fill(5, 15, { share: 0.3 });
  assert.equal((await Promise.all([w.checkWarnings(at(15)), w.checkWarnings(at(15))])).flat().length, 1);
  assert.equal(received.length, 2);
});

test("missing samples neither start nor end anything; after an hour the warning is dropped silently", async () => {
  await fill(-40, 0);
  await fill(0, 5, { share: 0.92 });
  await w.checkWarnings(at(5));
  assert.deepEqual(await w.checkWarnings(at(40)), []);
  assert.equal((await w.activeWarnings()).length, 1);
  assert.deepEqual(await w.checkWarnings(at(66)), []);
  assert.equal((await w.activeWarnings()).length, 0);
  assert.equal(received.length, 1);
});

test("memory without a split: the sum of the processes, only from complete minutes", async () => {
  const two = (minute: number, rss: number) => [0, 1].map((process) => sample(at(minute), { split: false, rss: rss * GB, process, host: "box:77", instance: process ? "x-p2" : "x" }));
  for (let m = -40; m < 0; m++) await Promise.all(two(m, 0.48));
  // The second process is late with its row: half the memory is no all-clear.
  await sample(at(0), { split: false, rss: 0.1 * GB, host: "box:77", instance: "x" });
  assert.deepEqual((await w.checkWarnings(at(1))).map((s) => [s.trigger, s.subject, s.level]), [["memory", "", "critical"]]);
});

test("cluster: each instance for itself, named; one that is gone is dropped", async () => {
  process.env.FLOWPLAN_CLUSTER = "1";
  try {
    for (const instance of ["web-1", "web-2"]) await fill(-40, 0, { instance, host: `${instance}:12`, share: instance === "web-2" ? 0.93 : 0.4 });
    assert.deepEqual((await w.checkWarnings(at(0))).map((s) => s.subject), ["web-2"]);
    assert.match((await notes())[0].body, /^Arbeitsspeicher wird knapp \(web-2\): /);
    assert.equal(received[0].host, "web-2");
    // web-2 is replaced by another instance: no all-clear, the row goes.
    await fill(0, 70, { instance: "web-1", host: "web-1:12" });
    assert.deepEqual(await w.checkWarnings(at(70)), []);
    assert.deepEqual(await w.activeWarnings(), []);
  } finally {
    delete process.env.FLOWPLAN_CLUSTER;
  }
});

test("a whole host without a limit: what is available counts, not the cache", () => {
  const row = { at: T0, host: "", instance: "", process_index: 0, wall_ms: 60_000, cpu_us: 0, cpu_limit: 4000, rss: GB, mem_limit: 8 * GB, mem_limited: 0, cgroup_mem: 7 * GB, cgroup_anon: GB, cgroup_file: 6 * GB, host_available: 6 * GB, uptime_s: 9999 };
  assert.equal(w.hostSamples([row], T0 + MIN).memory[0].used, 2 * GB);
  // A container with a limit of its own: its memory without the file cache.
  assert.equal(w.hostSamples([{ ...row, mem_limited: 1 }], T0 + MIN).memory[0].used, GB);
  // The running minute is not looked at.
  assert.equal(w.hostSamples([row], T0 + MIN - 1).memory.length, 0);
});

test("server errors need the statistics; disk and CPU come from the samples", async () => {
  const { saveMetricsSetting } = await import("../lib/metrics");
  await fill(-200, 0, { cpu: 0.96, free: 4 });
  for (let m = -12; m < 0; m++) await run("INSERT INTO metrics_minute(at,requests,errors) VALUES(?,?,?)", at(m), 40, 4);
  await saveMetricsSetting(true);
  const sent = await w.checkWarnings(at(0));
  assert.deepEqual(sent.map((s) => `${s.trigger} ${s.level}`).sort(), ["cpu warning", "disk critical", "errors warning"]);
  assert.match((await notes()).find((n) => n.link.endsWith("/errors"))!.body, /40 Fehler bei 400 Anfragen in 10 Minuten \(10 %\)/);
  await run("DELETE FROM ops_warnings");
  await saveMetricsSetting(false);
  assert.ok(!(await w.checkWarnings(at(0))).some((s) => s.trigger === "errors"));
  await saveMetricsSetting(true);
});

test("queues: one broken receiver is its own problem, two and nothing delivered are ours", async () => {
  const space = id();
  await run("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)", space, "W", ada.id);
  const hooks = [id(), id()];
  for (const h of hooks) await run("INSERT INTO webhooks(id,workspace_id,created_by,url,secret,events,created_at) VALUES(?,?,?,?,?,?,?)", h, space, ada.id, "https://x.example.test", "s", "[]", at(-60));
  const waiting = (hook: string, created: number, next: number, attempts: number) =>
    run("INSERT INTO webhook_deliveries(id,webhook_id,body,attempts,next_at,created_at) VALUES(?,?,?,?,?,?)", id(), hook, "{}", attempts, next, created);
  await waiting(hooks[0], at(-40), at(5), 5);
  assert.deepEqual(await w.checkWarnings(at(0)), []);
  await waiting(hooks[1], at(-35), at(5), 6);
  assert.deepEqual(await w.checkWarnings(at(0)), [{ trigger: "queues", subject: "webhooks", state: "start", level: "warning" }]);
  assert.match(received[0].detail, /40 Minuten/);
  // One gets through: the queue moves again.
  await run("UPDATE webhook_deliveries SET delivered_at=? WHERE webhook_id=?", at(1), hooks[1]);
  assert.deepEqual((await w.checkWarnings(at(2))).map((s) => s.state), ["end"]);
  // Nobody tried it in time: the worker stands still.
  await run("DELETE FROM webhook_deliveries");
  await waiting(hooks[0], at(-31), at(-31), 0);
  assert.deepEqual((await w.checkWarnings(at(2))).map((s) => s.state), ["start"]);
});

test("mail waits for the queue's own time, and only with SMTP set up", async () => {
  const { queueMail } = await import("../lib/mail");
  const env = { SMTP_HOST: "smtp.example.test", SMTP_FROM: "flowplan@example.test" };
  await run("INSERT INTO mail_queue(id,recipient,subject,text,html,next_at,queued_at) VALUES(?,?,?,?,?,?,?)", id(), "a@example.test", "s", "", "", at(0), at(-45));
  assert.deepEqual(await w.checkWarnings(at(0)), []);
  Object.assign(process.env, env);
  try {
    assert.deepEqual((await w.checkWarnings(at(0))).map((s) => s.subject), ["mail"]);
    await queueMail("b@example.test", "s", "", "");
    assert.ok(Number((await one<{ queued_at: number }>("SELECT queued_at FROM mail_queue WHERE recipient='b@example.test'"))!.queued_at) > 0);
  } finally {
    for (const key of Object.keys(env)) delete process.env[key];
  }
});

test("S3 not reachable: critical after three minutes, all-clear with how long it lasted", async () => {
  let ok = false;
  const bucket = async () => ({ ok, ms: 1 });
  for (const minute of [0, 1, 2]) assert.deepEqual(await w.checkWarnings(at(minute), { bucket }), []);
  assert.deepEqual(await w.checkWarnings(at(3), { bucket }), [{ trigger: "services", subject: "s3", state: "start", level: "critical" }]);
  assert.equal((await notes())[0].kind, "ops_critical");
  ok = true;
  for (const minute of [20, 21, 22]) assert.deepEqual(await w.checkWarnings(at(minute), { bucket }), []);
  assert.equal((await w.checkWarnings(at(23), { bucket }))[0].state, "end");
  assert.match(received.at(-1)!.detail, /etwa 20 Minuten/);
});

test("S3 not reachable: the warning names the reason, the log the error, also of a short disruption", async (t) => {
  const warned = t.mock.method(console, "warn", () => {}),
    logged = t.mock.method(console, "error", () => {});
  const lines = (m: typeof warned) => m.mock.calls.map((c) => String(c.arguments[0])).filter((l) => l.startsWith("S3"));
  let check: Check = { ok: false, ms: 1, error: "HTTP 503 SlowDown", cause: "http", status: 503 };
  const bucket = async () => check;
  await w.checkWarnings(at(0), { bucket });
  assert.deepEqual([lines(warned), lines(logged)], [["S3 storage check failed: HTTP 503 SlowDown"], []]);
  for (const minute of [1, 2, 3]) await w.checkWarnings(at(minute), { bucket });
  assert.deepEqual([lines(warned).length, lines(logged)], [1, ["S3 storage not reachable for 3 min: HTTP 503 SlowDown"]]);
  assert.match(received.at(-1)!.detail, /Der Speicher hat mit HTTP 503 geantwortet\./);
  check = { ok: true, ms: 1 };
  for (const minute of [4, 5, 6, 7]) await w.checkWarnings(at(minute), { bucket });
  assert.equal(lines(warned).at(-1), "S3 storage reachable again.");
  assert.doesNotMatch(received.at(-1)!.detail, /HTTP/);
});

test("the database away: webhook from memory, nothing stored; afterwards one notification", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  const up = async () => ({ ok: true, ms: 1 }),
    down = async () => ({ ok: false, ms: 3000, error: "no answer within 3000 ms" });
  await w.watchDatabase(at(0), up);
  for (const minute of [1, 2, 3]) assert.equal(await w.watchDatabase(at(minute), down), null);
  assert.equal(await w.watchDatabase(at(4), down), "start");
  assert.equal(await w.watchDatabase(at(5), down), null);
  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual([received.length, received[0].service, received[0].state], [1, "database", "start"]);
  assert.equal((await notes()).length, 0);
  for (const minute of [6, 7, 8]) assert.equal(await w.watchDatabase(at(minute), up), null);
  assert.equal(await w.watchDatabase(at(9), up), "end");
  assert.equal(received.length, 2);
  const list = await notes();
  assert.equal(list.length, 2);
  assert.match(list[0].body, /^Entwarnung: Datenbank wieder erreichbar\. Die Störung dauerte etwa 5 Minuten\.$/);
  // A process that never saw the database has no address to call.
  w.resetWarningsForTests();
  for (const minute of [30, 31, 32, 33]) await w.watchDatabase(at(minute), down);
  assert.equal(received.length, 2);
});

test("settings: administrators in the browser only, bounded, audited; what is off is gone at once", async () => {
  await assert.rejects(w.saveWarningSettings(member, { action: "warnings.save", off: [] }), (e: { status: number }) => e.status === 403);
  await assert.rejects(w.saveWarningSettings({ ...ada, apiScope: "write" } as Identity, { action: "warnings.save", off: [] }), (e: { status: number }) => e.status === 403);
  for (const thresholds of [{ memoryWarnShare: 1.2 }, { cpuMinutes: 0 }, { cpuMinutes: 7.5 }, { nonsense: 1 }, { queueMinutes: "30" }])
    await assert.rejects(w.saveWarningSettings(ada, { action: "warnings.save", thresholds }), ZodError);
  await assert.rejects(w.saveWarningSettings(ada, { action: "warnings.save", thresholds: { memoryWarnShare: 0.97 } }), (e: { status: number }) => e.status === 400);
  assert.deepEqual((await w.warningSettings()).thresholds, WARNING_DEFAULTS);

  await fill(-40, 0, { share: 0.92 });
  assert.equal((await w.checkWarnings(at(0))).length, 1);
  await w.saveWarningSettings(ada, { action: "warnings.save", off: ["memory"], thresholds: { cpuShare: 0.8 } });
  assert.deepEqual((await w.warningsForAdmin()).active, []);
  assert.deepEqual(await w.checkWarnings(at(0)), []);
  const entry = await one<{ user_id: string; detail: string }>("SELECT * FROM audit WHERE action='admin.warnings'");
  assert.match(entry!.detail, /off: memory; cpuShare: 0\.9 → 0\.8/);
  // A changed threshold applies.
  await w.saveWarningSettings(ada, { action: "warnings.save", off: [], thresholds: { memoryWarnShare: 0.94 } });
  assert.deepEqual(await w.checkWarnings(at(0)), []);
});

test("who switched the kind off gets nothing; the text is in the reader's language", async () => {
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,'ops_warning',0,0,0)", ben.id);
  await fill(-40, 0, { share: 0.92 });
  await w.checkWarnings(at(0));
  const list = await notes();
  assert.deepEqual(list.map((n) => n.user_id), [ada.id]);
  await run("DELETE FROM notification_prefs WHERE user_id=?", ben.id);
  assert.match(notificationBody(list[0], "en", null), /^Memory is running low: 92 % in use/);
  const line = notificationLine({ ...list[0], id: "n" } as never, (_, en) => en);
  assert.deepEqual([line.title, line.severity, line.category], ["Memory is running low", "warn", "system"]);
  assert.equal(notificationActionLabel(line, (_, en) => en), "Open monitoring");
  const chat = await notificationMessage({ ...list[0], kind: "ops_critical", page_id: null }, "en", { preview: true, encrypted: false });
  assert.equal(chat.urgent, true);
  assert.match(chat.title, /Critical warning$/);
});
