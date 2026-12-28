// #970: a scheduled record loses its period – a timeline bar dragged back
// into the title column, a calendar entry into the list without a date,
// or "Termin entfernen" – and "Rückgängig" brings back exactly what was
// there (times, an empty end), through row.schedule "clear" and
// timeline.restore (modules/databases/row-schedule.ts, modules/app-shell/undo.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { schedulePatch } from "../modules/database-model/database-timeline";
import { undoFor, type UndoState } from "../modules/app-shell/undo";
import type { Bootstrap, Field, Identity, Page, Row, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-unschedule-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, rows, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

async function user(): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Unschedule", `${uid}@test.invalid`);
  return { id: uid, name: "Unschedule", email: `${uid}@test.invalid`, disabled: 0, created_at: "", isAdmin: false, groups: [] };
}
const owner = await user(),
  editor = await user(),
  viewer = await user(),
  wid = await createWorkspace(owner.id, "Unschedule tests"),
  sid = (await bootstrap(owner, wid)).spaces[0].id;
const workspace: Bootstrap["workspace"] = { id: wid, name: "Unschedule tests", icon: "", role: "owner" };
const boot: Bootstrap = { user: owner, workspace, workspaces: [workspace], pages: [], spaces: [], favorites: [], members: [], notifications: [] };
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "start", name: "Beginn", type: "date" },
  { id: "end", name: "Ende", type: "date" },
];
const timeline: View = { id: "t", name: "Plan", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end" };
const calendar: View = { id: "c", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end" };
// Only a start property: a single date.
const single: View = { id: "s", name: "Tage", type: "timeline", filters: [], sorts: [], dateField: "start" };

test("clearing empties both properties of a range, or the single date, and nothing else", () => {
  const cells = { title: "A", start: "2026-03-28T09:30:00+01:00", end: "2026-03-30", other: "x" };
  assert.deepEqual(schedulePatch({ cells }, fields, timeline, { operation: "clear" }), { start: "", end: "" });
  assert.deepEqual(schedulePatch({ cells }, fields, calendar, { operation: "clear" }), { start: "", end: "" });
  assert.deepEqual(schedulePatch({ cells }, fields, single, { operation: "clear" }), { start: "" });
  // Separate start and end properties chosen the other way round.
  assert.deepEqual(schedulePatch({ cells }, fields, { ...timeline, dateField: "end", endDateField: "start" }, { operation: "clear" }), { end: "", start: "" });
  // Without a valid pair of properties there is nothing to clear.
  assert.throws(() => schedulePatch({ cells }, fields, { ...timeline, endDateField: "start" }, { operation: "clear" }), /Datumsfelder/);
});

async function fixture(extraFields: Field[] = fields) {
  const pid = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Unschedule", kind: "database" })).id;
  await command(owner, { action: "database.update", pageId: pid, version: 1, fields: extraFields, views: [timeline, calendar, single] });
  const add = async (cells: Row["cells"]) => createdResult(await command(owner, { action: "row.create", pageId: pid, cells })).id;
  const current = async (rid: string) => (await rows(pid)).find((r) => r.id === rid)!;
  const clear = async (rid: string, viewId = "t", actor = owner) =>
    await command(actor, {
      action: "row.schedule",
      pageId: pid,
      viewId,
      version: (await database(pid)).version,
      rowId: rid,
      rowVersion: (await current(rid)).version,
      change: { operation: "clear" },
    });
  // What the workspace keeps for "Rückgängig": the page as it was shown.
  const state = async (): Promise<UndoState> => {
    const data = await pageData(owner, pid);
    assert.ok("database" in data && data.database && data.rows);
    assert.deepEqual(data.comments, []);
    return { boot, data: { ...data, comments: data.comments } };
  };
  return { pid, add, current, clear, state };
}

test("row.schedule clear empties start and end in timelines and calendars, with rights", async () => {
  const f = await fixture();
  const a = await f.add({ title: "A", start: "2026-03-28T09:30:00+01:00", end: "2026-03-30T17:15:00+02:00" }),
    b = await f.add({ title: "B", start: "2026-04-02", end: "" }),
    c = await f.add({ title: "C", start: "2026-04-05", end: "2026-04-07" });
  // Readers cannot, and the record stays as it was.
  const before = await f.current(a);
  await assert.rejects(async () => await f.clear(a, "t", viewer), /Berechtigung/);
  assert.deepEqual(await f.current(a), before);
  // A date range in the timeline: both properties go, times included.
  await f.clear(a, "t", editor);
  const cleared = await f.current(a);
  assert.equal(cleared.cells.start, "");
  assert.equal(cleared.cells.end, "");
  assert.equal(cleared.cells.title, "A");
  assert.equal(cleared.version, before.version + 1);
  // A single day (empty end) in the calendar.
  await f.clear(b, "c");
  assert.deepEqual([(await f.current(b)).cells.start, (await f.current(b)).cells.end], ["", ""]);
  // A view with only a start property leaves the other property alone.
  await f.clear(c, "s");
  assert.deepEqual([(await f.current(c)).cells.start, (await f.current(c)).cells.end], ["", "2026-04-07"]);
  // A locked page refuses it.
  await run("UPDATE pages SET locked=1 WHERE id=?", f.pid);
  await assert.rejects(async () => await f.clear(c, "t"), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", f.pid);
});

test("a date property only owners may change cannot be cleared by editors", async () => {
  const f = await fixture([fields[0], fields[1], { ...fields[2], access: { write: "owners" } }]);
  const a = await f.add({ title: "A", start: "2026-05-04", end: "2026-05-06" });
  await assert.rejects(async () => await f.clear(a, "t", editor));
  assert.deepEqual([(await f.current(a)).cells.start, (await f.current(a)).cells.end], ["2026-05-04", "2026-05-06"]);
  await f.clear(a, "t", owner);
  assert.deepEqual([(await f.current(a)).cells.start, (await f.current(a)).cells.end], ["", ""]);
});

test("Rückgängig restores the exact previous values, and only while nobody changed them", async () => {
  const f = await fixture();
  const values = { start: "2026-03-28T09:30:00+01:00", end: "2026-03-30T17:15:00+02:00" };
  const a = await f.add({ title: "Abnahme", ...values }),
    b = await f.add({ title: "Bau", start: "2026-04-02", end: "" });
  for (const [rid, viewId, was] of [
    [a, "t", values],
    [b, "c", { start: "2026-04-02", end: "" }],
  ] as const) {
    const before = await f.state();
    const sent = { action: "row.schedule", pageId: f.pid, viewId, rowId: rid, change: { operation: "clear" } };
    const result = await f.clear(rid, viewId);
    const plan = undoFor(sent, before, null, result)!;
    assert.ok(plan, "an undo is offered");
    assert.equal(plan.message, rid === a ? "Termin von „Abnahme“ entfernt" : "Termin von „Bau“ entfernt");
    const commands = plan.commands(await f.state());
    assert.equal(commands.length, 1);
    assert.equal(commands[0].action, "timeline.restore");
    for (const c of commands) await command(owner, c);
    const back = await f.current(rid);
    assert.deepEqual({ start: back.cells.start, end: back.cells.end }, was);
  }
  // Changed by someone else after clearing: the undo is refused, the
  // later value stays.
  const before = await f.state();
  const result = await f.clear(a);
  const plan = undoFor({ action: "row.schedule", pageId: f.pid, viewId: "t", rowId: a, change: { operation: "clear" } }, before, null, result)!;
  const later = await f.current(a);
  await command(editor, { action: "row.update", pageId: f.pid, rowId: a, version: later.version, cells: { start: "2027-01-01" } });
  const stale = plan.commands({ ...before, data: (await f.state()).data });
  await assert.rejects(async () => await command(owner, stale[0]), /geändert/);
  assert.equal((await f.current(a)).cells.start, "2027-01-01");
  // Readers cannot restore either.
  const now = await f.current(a);
  await assert.rejects(
    async () => await command(viewer, { action: "timeline.restore", pageId: f.pid, viewId: "c", rows: [{ rowId: a, rowVersion: now.version, start: values.start, end: values.end }] }),
  );
});

test("no undo when nothing was scheduled or the view has no dates", () => {
  const page: Page = {
    id: "db", workspace_id: wid, space_id: sid, parent_id: null, title: "", icon: "", cover: "",
    kind: "database", position: 0, deleted_at: null, created_by: owner.id, updated_at: "",
    locked: 0, public_token: null, full_width: 0, font: "",
  };
  const row = (cells: Row["cells"]): Row => ({
    id: "r", page_id: page.id, cells, version: 3, position: 0,
    created_at: "", updated_at: "", created_by: owner.id, updated_by: owner.id,
  });
  const state = (cells: Row["cells"], views: View[] = [timeline]): UndoState => ({
    boot,
    data: { page, database: { page_id: "db", version: 2, fields, views }, rows: [row(cells)] },
  });
  const sent = { action: "row.schedule", pageId: "db", viewId: "t", rowId: "r", change: { operation: "clear" } };
  assert.equal(undoFor(sent, state({ title: "X", start: "", end: "" }), null, { ok: true }), null);
  assert.equal(undoFor(sent, state({ title: "X", start: "2026-01-01" }, []), null, { ok: true }), null);
  // Untitled; the version to restore on is the one after the clear.
  const plan = undoFor(sent, state({ start: "2026-01-01" }), null, { ok: true })!;
  assert.equal(plan.message, "Termin von „Ohne Titel“ entfernt");
  assert.deepEqual(plan.commands({ boot, data: null }), [
    { action: "timeline.restore", pageId: "db", viewId: "t", rows: [{ rowId: "r", rowVersion: 4, start: "2026-01-01", end: null }] },
  ]);
});
