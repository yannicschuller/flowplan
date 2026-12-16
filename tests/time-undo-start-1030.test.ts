// #1030: "Timer gestartet · Rückgängig" – time.undoStart takes back a timer
// started by mistake and lets the one it stopped run on.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-time-undo-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { UNDO_START_MS } = await import("../modules/timetracking/time-tracking");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Olivia"),
  editor = await user("Eddie");
const wid = await createWorkspace(owner.id, "Time"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);
const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Work" })).id;
await act({
  action: "database.update",
  pageId,
  version: (await database(pageId)).version,
  fields: [
    { id: "title", name: "Title", type: "text" },
    { id: "spent", name: "Time", type: "time" },
  ],
  views: (await database(pageId)).views,
});
const a = createdResult(await act({ action: "row.create", pageId, cells: { title: "A" } })).id;
const b = createdResult(await act({ action: "row.create", pageId, cells: { title: "B" } })).id;
const spent = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells).spent ?? 0;
const running = async (uid: string) =>
  await all<{ id: string; row_id: string; start: number }>(`SELECT id,row_id,start FROM time_entries WHERE user_id=? AND "end" IS NULL`, uid);
const count = async (where = "1=1", ...args: string[]) => (await one<{ n: number }>(`SELECT count(*) n FROM time_entries WHERE ${where}`, ...args))!.n;
const reset = async () => {
  await run("DELETE FROM time_entries");
  // Read, change and write the cells in JS: json_set is SQLite-only.
  for (const r of [a, b]) {
    const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", r))!.cells);
    await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, spent: 0 }), r);
  }
};
const start = async (rowId: string, who = owner) => await act({ action: "time.start", pageId, rowId, fieldId: "spent" }, who);
const undo = async (entryId: string, who = owner) => await act({ action: "time.undoStart", pageId, entryId }, who);
// A timer of `who` on `rowId` that has run since `ago` ms.
const runningSince = async (rowId: string, ago: number, who = owner) => {
  const entryId = id();
  await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start) VALUES(?,?,?,?,?,?)", entryId, pageId, rowId, "spent", who.id, Date.now() - ago);
  return entryId;
};

test("time.start answers the entry it created", async () => {
  await reset();
  const started = await start(a);
  assert.match(started.entryId, /^[0-9a-f-]{36}$/);
  assert.equal((await running(owner.id))[0].id, started.entryId);
});

test("undo without another timer: the entry goes, nothing runs", async () => {
  await reset();
  const started = await start(a);
  const result = await undo(started.entryId);
  assert.equal(result.running, null);
  assert.equal(result.resumed, null);
  assert.equal(result.entries.length, 0);
  assert.equal((await running(owner.id)).length, 0);
  assert.equal(await count(), 0);
});

test("undo resumes the timer that starting stopped, as it was", async () => {
  await reset();
  const prev = await runningSince(a, 10 * 60_000);
  const earlier = (await one<{ start: number }>("SELECT start FROM time_entries WHERE id=?", prev))!.start;
  const started = await start(b);
  // Starting B stopped A exactly when B started; A's total counts it.
  const stopped = (await one<{ end: number }>(`SELECT "end" FROM time_entries WHERE id=?`, prev))!.end;
  assert.equal(stopped, (await one<{ start: number }>("SELECT start FROM time_entries WHERE id=?", started.entryId))!.start);
  assert.ok((await spent(a)) >= 600);
  const result = await undo(started.entryId);
  assert.deepEqual(result.resumed, { pageId, rowId: a, fieldId: "spent", start: earlier });
  // A runs again from its original start (no time lost), B's entry is gone.
  const now = await running(owner.id);
  assert.equal(now.length, 1);
  assert.equal(now[0].id, prev);
  assert.equal(now[0].start, earlier);
  assert.equal(await count("row_id=?", b), 0);
  // Totals hold finished entries only: nothing finished any more.
  assert.equal(await spent(a), 0);
  assert.equal(await spent(b), 0);
});

test("only the person who started it", async () => {
  await reset();
  const started = await start(a);
  await assert.rejects(undo(started.entryId, editor), /nicht gefunden/);
  assert.equal((await running(owner.id))[0].id, started.entryId);
});

test("only an entry of this database that is a started timer", async () => {
  await reset();
  await assert.rejects(undo(id()), /nicht gefunden/);
  await assert.rejects(act({ action: "time.undoStart", pageId, entryId: "nope" }));
  // An entry added by hand is not a running timer.
  const added = await act({ action: "time.add", pageId, rowId: a, fieldId: "spent", minutes: 30, date: new Date().toISOString().slice(0, 10) });
  await assert.rejects(undo(added.entries[0].id), /läuft nicht mehr/);
  assert.equal(await count(), 1);
});

test("refused once the timer was stopped", async () => {
  await reset();
  const started = await start(a);
  await act({ action: "time.stop", pageId, rowId: a, fieldId: "spent" });
  await assert.rejects(undo(started.entryId), /läuft nicht mehr/);
  assert.equal(await count("id=?", started.entryId), 1);
});

test("refused after the short window", async () => {
  await reset();
  const started = await start(a);
  await run("UPDATE time_entries SET start=? WHERE id=?", Date.now() - UNDO_START_MS - 1000, started.entryId);
  await assert.rejects(undo(started.entryId), /zu lange/);
  assert.equal((await running(owner.id))[0].id, started.entryId);
});

test("refused for people who may no longer change the record", async () => {
  await reset();
  const started = await start(a, editor);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  try {
    await assert.rejects(undo(started.entryId, editor));
    assert.equal((await running(editor.id))[0].id, started.entryId);
  } finally {
    await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  }
});

test("a stopped timer marked billed meanwhile stays stopped, its time kept", async () => {
  await reset();
  const prev = await runningSince(a, 60_000);
  const started = await start(b);
  await run("UPDATE time_entries SET billing='billed' WHERE id=?", prev);
  const result = await undo(started.entryId);
  assert.equal(result.resumed, null);
  assert.equal((await running(owner.id)).length, 0);
  assert.notEqual((await one<{ end: number | null }>(`SELECT "end" FROM time_entries WHERE id=?`, prev))!.end, null);
  assert.ok((await spent(a)) >= 60);
});

test("another person's timer is never touched", async () => {
  await reset();
  const theirs = await start(a, editor);
  const mine = await start(b);
  await undo(mine.entryId);
  assert.equal((await running(editor.id))[0].id, theirs.entryId);
});

// #1107: the start page's focus widget ("Worauf buchen?") starts the timer
// through POST /api/home/action timer.start (also the mobile widgets'
// action): it answers the entry's id too, so "Rückgängig" works there.
test("timer.start of the start page answers the entry; undo resumes the one before", async () => {
  await reset();
  const { homeAction } = await import("../modules/home/home-widgets");
  const prev = await runningSince(a, 30_000);
  const since = (await one<{ start: number }>("SELECT start FROM time_entries WHERE id=?", prev))!.start;
  const started = z.looseObject({ entryId: z.string(), timer: z.looseObject({ rowId: z.string() }) }).parse(await homeAction(owner, { action: "timer.start", pageId, rowId: b, fieldId: "spent" }));
  assert.match(started.entryId, /^[0-9a-f-]{36}$/);
  assert.equal(started.timer.rowId, b);
  assert.equal((await running(owner.id))[0].id, started.entryId);
  const result = await undo(started.entryId);
  assert.equal(result.resumed.rowId, a);
  assert.equal(result.resumed.start, since);
  assert.deepEqual(
    (await running(owner.id)).map((e) => e.id),
    [prev],
  );
  assert.equal(await count("row_id=?", b), 0);
});
