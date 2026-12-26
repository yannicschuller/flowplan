import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-time-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { timeReport } = await import("../modules/timetracking/time-tracking");
const { parseMinutes, formatDuration } = await import("../modules/shared/durations");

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
    { id: "est", name: "Estimate", type: "number" },
    { id: "spent", name: "Time", type: "time", estimateField: "est" },
  ],
  views: (await database(pageId)).views,
});
const a = (await act({ action: "row.create", pageId, cells: { title: "A", est: 2 } })).id;
const b = (await act({ action: "row.create", pageId, cells: { title: "B" } })).id;
const spent = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells).spent;
const today = new Date().toISOString().slice(0, 10);

test("timers: one per person, totals in the property", async () => {
  await act({ action: "time.start", pageId, rowId: a, fieldId: "spent" });
  // Starting on another record stops the first timer.
  const second = await act({ action: "time.start", pageId, rowId: b, fieldId: "spent" });
  assert.ok(second.running);
  assert.equal((await one<{ n: number }>(`SELECT count(*) n FROM time_entries WHERE "end" IS NULL`))!.n, 1);
  await act({ action: "time.stop", pageId, rowId: b, fieldId: "spent" });
  const added = await act({ action: "time.add", pageId, rowId: a, fieldId: "spent", minutes: 90, date: today, note: "Review" }, editor);
  assert.ok(added.total >= 5400);
  assert.ok((await spent(a)) >= 5400);
  // The property is not edited by hand.
  await assert.rejects(async () => await act({ action: "row.update", pageId, rowId: a, version: 1, cells: { spent: 1 } }));
  // Only own entries can be deleted (owners may correct).
  const entry = added.entries.find((e: { note: string }) => e.note === "Review");
  await act({ action: "time.delete", pageId, entryId: entry.id });
  assert.ok((await spent(a)) < 5400);
});

test("weekly report per person with estimates", async () => {
  await act({ action: "time.add", pageId, rowId: a, fieldId: "spent", minutes: 150, date: today }, editor);
  const report = await timeReport(owner, pageId, 4);
  assert.equal(report.weeks.length, 4);
  const eddie = report.people.find((p) => p.name === "Eddie")!;
  assert.equal(eddie.total, 9000);
  const record = report.records.find((r) => r.title === "A")!;
  assert.equal(record.estimate, 7200);
});

test("durations", () => {
  assert.equal(parseMinutes("1:30"), 90);
  assert.equal(parseMinutes("1,5h"), 90);
  assert.equal(parseMinutes("45"), 45);
  assert.equal(formatDuration(5400), "1h 30m");
  assert.equal(formatDuration(1800), "30m");
  assert.equal(formatDuration(10800), "3h");
  assert.equal(parseMinutes("45m"), 45);
  assert.equal(parseMinutes("45 min"), 45);
  assert.equal(parseMinutes("1h 30m"), 90);
});

test("#1774: owners add time for another member, nobody else does", async () => {
  const rowId = (await act({ action: "row.create", pageId, cells: { title: "C" } })).id;
  const add = (who: Identity, userId?: string) =>
    act({ action: "time.add", pageId, rowId, fieldId: "spent", minutes: 60, date: today, note: "", userId }, who);
  const shown = await add(owner, editor.id);
  assert.deepEqual(shown.people.map((p: { id: string }) => p.id), [editor.id]);
  const entry = shown.entries[0];
  assert.deepEqual([entry.name, entry.mine, entry.addedBy, entry.deletable], ["Eddie", false, "Olivia", true]);
  assert.equal(await spent(rowId), 3600);
  // It is the other person's time, not the owner's.
  const stored = await one<{ user_id: string; added_by: string }>("SELECT user_id,added_by FROM time_entries WHERE id=?", entry.id);
  assert.deepEqual([stored!.user_id, stored!.added_by], [editor.id, owner.id]);
  // One's own time has no "added by"; an editor adds only that.
  const own = await add(editor, editor.id);
  assert.equal(own.entries.filter((e: { addedBy: string | null }) => e.addedBy === null).length, 1);
  assert.deepEqual(own.people, []);
  await assert.rejects(add(editor, owner.id), /Verantwortliche/);
  // Not for people outside the workspace.
  const stranger = await user("Sam");
  await assert.rejects(add(owner, stranger.id), /Person nicht gefunden/);
  assert.equal(await spent(rowId), 7200);
});
