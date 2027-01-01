// SLA tracking for tickets on the server (#1264, lib/sla-server.ts): the
// settings and who may change them, the clock of each record (first
// response by status or comment, pauses, resolution), the round that
// announces thresholds once, the rule trigger, the workflow trigger and
// the API. The working hours are around the clock in UTC, so the tests do
// not depend on the hour they run at; the calendar maths have their own
// tests (tests/sla-time.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sla-"));
const { id, run, one, all } = await import("../lib/db");
const { database: databaseDriver } = await import("../lib/db-driver");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { processSla, rowSla, slaInfo } = await import("../lib/sla-server");
const { databaseSettings } = await import("../lib/database-settings");
const { triggerMatches } = await import("../lib/workflows/nodes/triggers");
const { automationToGraph, graphToAutomation } = await import("../lib/workflows/legacy");
const { matchesFilterGroup, operatorsFor } = await import("../lib/database-filters");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  agent = await user("agent"),
  reader = await user("reader");
const wid = await createWorkspace(owner.id, "Support"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, agent.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "In progress", "Waiting", "Done"] },
  { id: "prio", name: "Priority", type: "select", options: ["High", "Low"] },
  { id: "assignee", name: "Assignee", type: "person" },
  { id: "escalated", name: "Escalated", type: "checkbox" },
];
const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Helpdesk" })).id as string;
await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields, views: (await database(pageId)).views });
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const update = async (rid: string, patch: Record<string, unknown>, who = owner) => await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: patch }, who);
const clock = async (rid: string) => await one<Record<string, number | string | null>>("SELECT * FROM row_sla WHERE row_id=?", rid);
// Moves a record's clock back: as if it had started `minutes` earlier.
const age = async (rid: string, minutes: number) => await run("UPDATE row_sla SET started_at=started_at-? WHERE row_id=?", minutes * 60_000, rid);
const notes = async (rid: string) => await all<{ user_id: string; subtype: string; body: string }>("SELECT user_id,subtype,body FROM notifications WHERE kind='sla' AND row_id=? ORDER BY subtype,user_id", rid);
const MIN = 60_000;

const sla = {
  enabled: true,
  hours: { days: [1, 2, 3, 4, 5, 6, 7], from: "00:00", to: "24:00", timeZone: "UTC" },
  pause: ["Waiting"],
  field: "prio",
  rules: [{ value: "High", response: 60, resolution: 240 }],
  response: 120,
  resolution: 480,
  warn: { unit: "percent", value: 25 },
};
const before = (await act({ action: "row.create", pageId, cells: { title: "Old", status: "Open" } })).id as string;
await run("UPDATE rows SET created_at='2026-01-05 10:00:00' WHERE id=?", before);

test("only who may change the database's settings sets up SLA", async () => {
  await assert.rejects(async () => await act({ action: "database.settings", pageId, settings: { sla } }, reader), (e: { status?: number }) => e.status === 403);
  await assert.rejects(async () => await act({ action: "database.settings", pageId, settings: { sla: { ...sla, field: "title" } } }), /unbekannte Eigenschaft/);
  await assert.rejects(async () => await act({ action: "database.settings", pageId, settings: { sla: { ...sla, hours: { ...sla.hours, timeZone: "Mars/Olympus" } } } }), /Zeitzone/);
  await act({ action: "database.settings", pageId, settings: { sla } });
  const stored = await databaseSettings(pageId);
  assert.ok(stored.sla?.since, "the server stamps since when it runs");
  // The property that shows the state, once.
  const slaFields = (await database(pageId)).fields.filter((f: Field) => f.type === "sla");
  assert.equal(slaFields.length, 1);
  const since = stored.sla!.since;
  await act({ action: "database.settings", pageId, settings: { sla: { ...sla, response: 150 } } });
  assert.equal((await databaseSettings(pageId)).sla?.since, since, "saving again keeps since");
  assert.equal((await database(pageId)).fields.filter((f: Field) => f.type === "sla").length, 1);
  await act({ action: "database.settings", pageId, settings: { sla } });
});

test("records from before SLA was switched on have no clock", async () => {
  await update(before, { status: "In progress" });
  assert.equal(await clock(before), undefined);
  assert.equal((await cells(before)).sla, undefined);
});

test("a new record starts its clock; a status change is the first response", async () => {
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Printer", status: "Open", prio: "Low" } })).id as string;
  const c = await clock(rid);
  assert.ok(c);
  assert.equal(c.first_status, "Open");
  assert.equal((await cells(rid)).sla, "ok");
  // Another property is no response.
  await update(rid, { prio: "Low", title: "Printer jams" });
  assert.equal((await clock(rid))!.responded_at, null);
  await update(rid, { status: "In progress" });
  assert.ok((await clock(rid))!.responded_at);
  const state = await rowSla(reader, pageId, rid);
  assert.equal(state.enabled, true);
  assert.ok("active" in state && state.active === "resolution");
});

test("a comment by a member other than the creator is the first response", async () => {
  const rid = (await act({ action: "row.create", pageId, cells: { title: "VPN", status: "Open", prio: "Low" } }, agent)).id as string;
  // The creator's own comment: no answer.
  await act({ action: "comment.create", pageId, rowId: rid, body: "Any news?" }, agent);
  assert.equal((await clock(rid))!.responded_at, null);
  await act({ action: "comment.create", pageId, rowId: rid, body: "Looking into it." }, owner);
  assert.ok((await clock(rid))!.responded_at);
});

test("waiting pauses the clock and moves the deadline; done resolves it", async () => {
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Laptop", status: "Open", prio: "Low" } })).id as string;
  await update(rid, { status: "Waiting" });
  const paused = await clock(rid);
  assert.ok(paused!.paused_since, "paused");
  assert.ok(paused!.responded_at, "leaving the first status is a response");
  assert.equal((await cells(rid)).sla, "paused");
  // Waiting for half an hour, then on again: the half hour is kept.
  await run("UPDATE row_sla SET paused_since=paused_since-? WHERE row_id=?", 30 * MIN, rid);
  await update(rid, { status: "In progress" });
  const resumed = await clock(rid);
  assert.equal(resumed!.paused_since, null);
  assert.ok(Math.abs(Number(resumed!.paused_ms) - 30 * MIN) < 5000);
  assert.equal((await cells(rid)).sla, "ok");
  await update(rid, { status: "Done" });
  const done = await clock(rid);
  assert.ok(done!.resolved_at);
  assert.equal((await cells(rid)).sla, "met");
  // Open again: the clock runs on.
  await update(rid, { status: "In progress" });
  assert.equal((await clock(rid))!.resolved_at, null);
  assert.equal((await cells(rid)).sla, "ok");
});

test("the round announces at risk and missed once, to the people and the owners", async () => {
  await act({
    action: "database.settings",
    pageId,
    settings: { automations: [{ id: "esc", name: "Escalate", trigger: { type: "sla", level: "missed", target: "response" }, actions: [{ type: "set", field: "escalated", value: true }] }] },
  });
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Outage", status: "Open", prio: "High", assignee: agent.id } })).id as string;
  assert.equal(await processSla(), 0);
  // 50 of 60 minutes gone: at risk (the last 25 %).
  await age(rid, 50);
  assert.equal(await processSla(), 1);
  assert.equal((await cells(rid)).sla, "risk");
  const risk = await notes(rid);
  assert.deepEqual(new Set(risk.map((n) => n.user_id)), new Set([owner.id, agent.id]));
  assert.ok(risk.every((n) => n.subtype === "sla_risk" && n.body === "SLA gefährdet: „Outage“ – Erste Antwort"));
  // Twice at the same time (two processes): announced once.
  await Promise.all([processSla(), processSla()]);
  assert.equal((await notes(rid)).length, 2);
  assert.notEqual((await cells(rid)).escalated, true);
  // Past the deadline: missed, the rule escalates.
  await age(rid, 15);
  assert.equal(await processSla(), 1);
  assert.equal((await cells(rid)).sla, "missed");
  assert.equal((await cells(rid)).escalated, true);
  assert.equal((await notes(rid)).filter((n) => n.subtype === "sla_missed").length, 2);
  assert.equal(await processSla(), 0);
  // The reader who is no one's assignee gets nothing.
  assert.equal((await all("SELECT 1 FROM notifications WHERE kind='sla' AND user_id=?", reader.id)).length, 0);
});

test("a record missed straight away is not first announced as at risk", async () => {
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Fire", status: "Open", prio: "High" } })).id as string;
  await age(rid, 90);
  await processSla();
  assert.deepEqual((await notes(rid)).map((n) => n.subtype), ["sla_missed"]);
});

test("the round opens a transaction only for records where something changes, and lets requests in between", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push((await act({ action: "row.create", pageId, cells: { title: `Quiet ${i}`, status: "Open", prio: "High" } })).id as string);
  await processSla();
  const driver = databaseDriver();
  const plain = driver.tx;
  let opened = 0;
  driver.tx = (async (...args: Parameters<typeof plain>) => {
    if (!driver.inTransaction()) opened++;
    return await plain.apply(driver, args);
  }) as typeof plain;
  const versions = async () => (await all<{ version: number }>("SELECT version FROM rows WHERE page_id=? ORDER BY id", pageId)).map((r) => r.version);
  try {
    const before = await versions();
    assert.equal(await processSla(), 0);
    assert.equal(opened, 0, "every record stands as it stood");
    assert.deepEqual(await versions(), before);
    await age(ids[3], 50);
    await age(ids[7], 90);
    assert.equal(await processSla(), 2);
    assert.equal(opened, 2);
    assert.equal((await cells(ids[3])).sla, "risk");
    assert.equal((await cells(ids[7])).sla, "missed");
    // The value was changed by hand: brought back.
    await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...(await cells(ids[0])), sla: "missed" }), ids[0]);
    opened = 0;
    assert.equal(await processSla(), 0);
    assert.equal(opened, 1);
    assert.equal((await cells(ids[0])).sla, "ok");
  } finally {
    driver.tx = plain;
  }
});

test("the state is a filterable value of the SLA property", async () => {
  const slaId = (await database(pageId)).fields.find((f: Field) => f.type === "sla")!.id;
  const field = (await database(pageId)).fields.find((f: Field) => f.type === "sla");
  assert.deepEqual(operatorsFor(field), ["eq", "neq", "any_of", "none_of", "empty", "notempty"]);
  const rows = await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId);
  const missed = rows.filter((r) => matchesFilterGroup(JSON.parse(r.cells), { kind: "group", join: "and", rules: [{ kind: "condition", field: slaId, op: "eq", value: "missed" }] }));
  assert.ok(missed.length >= 2);
  // Records carry their status for the traffic light.
  const info = await slaInfo(pageId, await databaseSettings(pageId), rows.map((r) => ({ id: r.id, cells: JSON.parse(r.cells) })));
  assert.ok([...info.values()].some((s) => s.state === "missed" && s.left! < 0));
  assert.ok(!info.has(before));
});

test("the API answers for readers, not for strangers", async () => {
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Mouse", status: "Open", prio: "Low" } })).id as string;
  const state = await rowSla(reader, pageId, rid);
  assert.ok(state.enabled && "tracked" in state && state.tracked);
  assert.ok("state" in state && state.state === "ok");
  assert.ok("left" in state && typeof state.left === "number" && state.left > 0);
  const stranger = await user("stranger");
  await assert.rejects(async () => await rowSla(stranger, pageId, rid), (e: { status?: number }) => e.status === 403 || e.status === 404);
});

test("rules and workflows: the SLA trigger", async () => {
  const graph = automationToGraph({ id: "r", name: "", enabled: true, trigger: { type: "sla", level: "risk", target: "resolution" }, conditions: [], actions: [{ type: "notify", to: "@creator", message: "" }] }, pageId);
  assert.equal(graph.nodes[0].type, "trigger.record.sla");
  assert.deepEqual(graphToAutomation(graph, { id: "r", name: "", enabled: true })?.trigger, { type: "sla", level: "risk", target: "resolution" });
  const event = { id: "", workspace_id: wid, kind: "record.sla", scope_id: pageId, page_id: pageId, row_id: null, payload: "", actor_id: null, origin_run_id: null, depth: 0 };
  assert.ok(await triggerMatches("trigger.record.sla", { database: pageId, level: "missed", target: "any" }, event, { level: "missed", target: "response" }, null));
  assert.ok(!(await triggerMatches("trigger.record.sla", { database: pageId, level: "missed", target: "resolution" }, event, { level: "missed", target: "response" }, null)));
  assert.ok(!(await triggerMatches("trigger.record.sla", { database: pageId, level: "risk", target: "any" }, event, { level: "missed", target: "response" }, null)));
});

test("switched off: nothing runs, the values stay", async () => {
  await act({ action: "database.settings", pageId, settings: { sla: { ...sla, enabled: false } } });
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Off", status: "Open" } })).id as string;
  assert.equal(await clock(rid), undefined);
  assert.equal(await processSla(), 0);
  const state = await rowSla(owner, pageId, rid);
  assert.equal(state.enabled, false);
});
