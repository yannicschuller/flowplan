// "Worauf buchen?" of the start page's focus widget (#966): the suggestions
// (scheduled now, next today, tracked recently) and the search offer only
// records the person may track time on.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-time-targets-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { homeAction, homeData, homeOptions } = await import("../modules/home/home-widgets");
const { rankTimeSuggestions, searchTimeTargets, timeSuggestions } = await import("../modules/home/time-targets");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("tt-owner"),
  editor = await account("tt-editor"),
  viewer = await account("tt-viewer");
const wid = await createWorkspace(owner.id, "Zeit");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, viewer.id, "viewer");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const act = async <Input extends { action: string }>(user: Identity, body: Input): Promise<any> => await command(user, body);

async function makeDatabase(title: string, fields: Field[], views?: View[]) {
  const pageId = createdResult(await act(owner, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  await act(owner, { action: "database.update", pageId, version: current.version, fields, views: views ?? current.views });
  return pageId;
}
const addRow = async (pageId: string, cells: { title: string; when?: string; until?: string; status?: string }) => createdResult(await act(owner, { action: "row.create", pageId, cells })).id;

const TODAY = new Date().toISOString().slice(0, 10);
const NOON = Date.parse(`${TODAY}T12:00:00Z`);
const at = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const options = { today: TODAY, zone: "UTC", now: NOON };

const plan = await makeDatabase(
  "Plan",
  [
    { id: "title", name: "Title", type: "text" },
    { id: "when", name: "When", type: "date" },
    { id: "until", name: "Until", type: "date" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    { id: "spent", name: "Time", type: "time" },
  ],
  [
    { id: "table", name: "Table", type: "table", filters: [], sorts: [] },
    { id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "when", endDateField: "until" },
  ],
);
const standup = await addRow(plan, { title: "Standup", when: at(NOON - 10 * 60_000), until: at(NOON + 20 * 60_000), status: "Offen" });
const review = await addRow(plan, { title: "Review", when: at(NOON + 2 * 3_600_000), until: at(NOON + 3 * 3_600_000), status: "Offen" });
const later = await addRow(plan, { title: "Write report", when: TODAY, status: "Offen" });
await addRow(plan, { title: "Done already", when: at(NOON - 5 * 60_000), until: at(NOON + 30 * 60_000), status: "Erledigt" });
await addRow(plan, { title: "Next month", when: new Date(NOON + 40 * 86_400_000).toISOString().slice(0, 10), status: "Offen" });
// A private record of the owner: not the editor's to track on.
const secret = await addRow(plan, { title: "Private call", when: at(NOON - 15 * 60_000), until: at(NOON + 15 * 60_000), status: "Offen" });
await act(owner, { action: "row.access", pageId: plan, rowId: secret, access: "private", grants: [] });

// Time tracking only the owners may write: nobody else tracks here.
const restricted = await makeDatabase("Owners only", [
  { id: "title", name: "Title", type: "text" },
  { id: "when", name: "When", type: "date" },
  { id: "spent", name: "Time", type: "time", access: { write: "owners" } },
]);
await addRow(restricted, { title: "Budget talk", when: at(NOON - 20 * 60_000) });
// No time property at all.
const plain = await makeDatabase("Plain", [
  { id: "title", name: "Title", type: "text" },
  { id: "when", name: "When", type: "date" },
]);
await addRow(plain, { title: "Lunch", when: at(NOON - 5 * 60_000) });

test("#966: ranking – now first, then next today, then recent; each record once, never the running one", () => {
  const base = { pageId: "p", fieldId: "f", database: "D", url: "/" };
  const ev = (rowId: string, startMs: number | null, endMs: number | null, timed = true) => ({ ...base, rowId, title: rowId, startMs, endMs, timed });
  const ranked = rankTimeSuggestions({
    now: 1000,
    events: [ev("all-day", null, null, false), ev("later", 5000, 6000), ev("soon", 2000, 3000), ev("now", 500, 1500), ev("due", 900, null)],
    recent: [{ ...base, rowId: "old", title: "old" }],
    max: 10,
  });
  assert.deepEqual(
    ranked.map((r) => [r.rowId, r.reason]),
    [["due", "now"], ["now", "now"], ["soon", "next"], ["later", "next"], ["all-day", "next"], ["old", "recent"]],
  );
  // At most three, the running one left out, duplicates once.
  const three = rankTimeSuggestions({ now: 1000, events: [ev("now", 500, 1500), ev("now", 500, 1500), ev("soon", 2000, 3000)], recent: [{ ...base, rowId: "a", title: "a" }, { ...base, rowId: "b", title: "b" }], running: { rowId: "soon" } });
  assert.deepEqual(three.map((r) => r.rowId), ["now", "a", "b"]);
  // An entry that ended is not "now"; a point in time counts for 30 minutes.
  assert.deepEqual(rankTimeSuggestions({ now: 10_000_000, events: [ev("over", 0, 5_000_000), ev("point", 10_000_000 - 29 * 60_000, null)], recent: [] }).map((r) => r.rowId), ["point"]);
});

test("#966: suggestions only of records the person may track on", async () => {
  const mine = await timeSuggestions(owner, wid, options);
  assert.deepEqual(mine.map((s) => [s.title, s.reason]), [["Standup", "now"], ["Private call", "now"], ["Review", "next"]]);
  assert.ok(mine.every((s) => s.pageId === plan && s.fieldId === "spent"));
  // The editor: not the private record, not the owners-only time property.
  const theirs = await timeSuggestions(editor, wid, options);
  assert.deepEqual(theirs.map((s) => s.title), ["Standup", "Review", "Write report"]);
  assert.equal(theirs[2].rowId, later);
  // A viewer may track on nothing.
  assert.deepEqual(await timeSuggestions(viewer, wid, options), []);
  // The running timer is not offered again.
  const running = await timeSuggestions(editor, wid, { ...options, running: { rowId: standup } });
  assert.deepEqual(running.map((s) => s.title), ["Review", "Write report"]);
});

test("#966: recently tracked records follow, while they are still trackable", async () => {
  const empty = await makeDatabase("Work", [
    { id: "title", name: "Title", type: "text" },
    { id: "spent", name: "Time", type: "time" },
  ]);
  const offer = await addRow(empty, { title: "Write offer" });
  await run(`INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,"end") VALUES(?,?,?,?,?,?,?)`, id(), empty, offer, "spent", editor.id, NOON - 86_400_000, NOON - 86_000_000);
  // Tracked once on the owners-only property: no longer offered.
  await run(`INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,"end") VALUES(?,?,?,?,?,?,?)`, id(), restricted, id(), "spent", editor.id, NOON - 90_000_000, NOON - 89_000_000);
  const list = await timeSuggestions(editor, wid, { ...options, running: { rowId: review } });
  assert.deepEqual(list.map((s) => [s.title, s.reason]), [["Standup", "now"], ["Write report", "next"], ["Write offer", "recent"]]);
});

test("#966: the search finds trackable records only; the widget starts the timer", async () => {
  const found = await searchTimeTargets(owner, wid, "Budget");
  assert.deepEqual(found.map((f) => f.title), ["Budget talk"]);
  assert.deepEqual(await searchTimeTargets(editor, wid, "Budget"), [], "owners-only time property");
  assert.deepEqual(await searchTimeTargets(editor, wid, "Private"), [], "a private record");
  assert.deepEqual(await searchTimeTargets(owner, wid, "Lunch"), [], "no time property");
  assert.deepEqual(await searchTimeTargets(viewer, wid, "Standup"), [], "viewers track nothing");
  assert.deepEqual(await searchTimeTargets(editor, wid, "   "), []);
  const options = z.object({ targets: z.array(z.object({ rowId: z.string() })) }).parse(await homeOptions(editor, { workspaceId: wid, kind: "time", q: "Standup" }));
  assert.deepEqual(options.targets.map((t) => t.rowId), [standup]);

  // timer.start through the start page; the widget then offers the rest.
  await homeAction(editor, { action: "timer.start", pageId: plan, rowId: standup, fieldId: "spent" });
  const result = await homeData(editor, { workspaceId: wid, today: TODAY, zone: "UTC", widgets: [{ id: "f", kind: "focus", config: {} }] });
  const target = z.object({ rowId: z.string() });
  const data = z.object({ timer: target, suggestions: z.array(target) }).parse(result.widgets[0].data);
  assert.equal(data.timer.rowId, standup);
  assert.ok(!data.suggestions.some((s: { rowId: string }) => s.rowId === standup));
  // Switching stops the one before (one running timer per person).
  await homeAction(editor, { action: "timer.start", pageId: plan, rowId: review, fieldId: "spent" });
  const open = await (await import("../modules/platform/db")).all<{ row_id: string }>(`SELECT row_id FROM time_entries WHERE user_id=? AND "end" IS NULL`, editor.id);
  assert.deepEqual(open.map((o) => o.row_id), [review]);
  await assert.rejects(homeAction(viewer, { action: "timer.start", pageId: plan, rowId: standup, fieldId: "spent" }), (e: { status: number }) => e.status === 403);
});
