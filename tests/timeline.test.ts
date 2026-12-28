import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  dateDay,
  dayKey,
  schedulePatch,
  timelinePeriod,
  clipRange,
  rowRange,
} from "../modules/database-model/database-timeline";
import { htmlState, escaped } from "../modules/document-model/document-server";
import type { Identity, Field, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-timeline-"),
);
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, rows, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
async function user(): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    "Timeline",
    `${uid}@test.invalid`,
  );
  return {
    id: uid,
    name: "Timeline",
    email: `${uid}@test.invalid`,
    disabled: 0,
    created_at: "",
    isAdmin: false,
    groups: [],
  };
}
const owner = await user(),
  editor = await user(),
  viewer = await user(),
  wid = await createWorkspace(owner.id, "Timeline tests"),
  sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "start", name: "Beginn", type: "date" },
  { id: "end", name: "Ende", type: "date" },
];
const view: View = {
  id: "timeline",
  name: "Timeline",
  type: "timeline",
  filters: [],
  sorts: [],
  dateField: "start",
  endDateField: "end",
  timeline: { scale: "quarter", showWeekends: false },
};
const act = async <Input extends { action: string }>(input: Input, actor = owner): Promise<any> =>
  await command(actor, input);
async function create(kind = "database") {
  return createdResult(await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: sid,
    title: "Timeline fixture",
    kind,
  })).id;
}
async function fixture() {
  const pid = await create();
  await act({
    action: "database.update",
    pageId: pid,
    version: 1,
    fields,
    views: [view, { ...view, id: "calendar", type: "calendar" }],
  });
  const rid = createdResult(await act({
    action: "row.create",
    pageId: pid,
    cells: {
      title: "A",
      start: "2026-03-28T09:30:00+01:00",
      end: "2026-03-30T17:15:00+02:00",
    },
  })).id;
  return { pid, rid };
}
const movedRows = z.object({ moved: z.number() });
async function schedule(
  pid: string,
  rid: string,
  change: { operation: string; days: number } | { operation: "set"; start: string; end: string },
  extra = {},
  actor = owner,
) {
  return await act(
    {
      action: "row.schedule",
      pageId: pid,
      viewId: "timeline",
      version: (await database(pid)).version,
      rowId: rid,
      rowVersion: (await rows(pid)).find((r) => r.id === rid)?.version ?? 1,
      change,
      ...extra,
    },
    actor,
  );
}

test("calendar-day scheduling preserves times, leap dates and duration across daylight-saving boundaries", () => {
  for (const value of [
    "2026-02-29",
    "2024-02-30",
    "2026-13-01",
    "0000-01-01",
    "x",
    "2026-01-01T99:00",
  ]) {
    assert.equal(dateDay(value), null);
  }
  for (const value of [
    "0001-01-01",
    "0099-02-28",
    "1969-12-31",
    "2024-02-29",
    "9999-12-31",
  ]) {
    assert.equal(dayKey(dateDay(value)!), value);
  }
  const row = {
    cells: {
      title: "Keep",
      start: "2026-03-28T09:30:00+01:00",
      end: "2026-03-30T17:15:00+02:00",
    },
  };
  assert.deepEqual(
    schedulePatch(row, fields, view, { operation: "move", days: 2 }),
    { start: "2026-03-30T09:30:00+01:00", end: "2026-04-01T17:15:00+02:00" },
  );
  assert.deepEqual(
    schedulePatch(
      { cells: { start: "2024-02-28", end: "2024-02-29" } },
      fields,
      view,
      { operation: "move", days: 1 },
    ),
    { start: "2024-02-29", end: "2024-03-01" },
  );
  assert.throws(
    () =>
      schedulePatch(row, fields, view, { operation: "resize-end", days: -3 }),
    /Ende/,
  );
  assert.deepEqual(
    schedulePatch({ cells: { start: "2026-01-02", end: "" } }, fields, view, {
      operation: "resize-start",
      days: -1,
    }),
    { start: "2026-01-01", end: "2026-01-02" },
  );
  assert.deepEqual(
    schedulePatch({ cells: { start: "2026-01-02", end: "" } }, fields, view, {
      operation: "move",
      days: 2,
    }),
    { start: "2026-01-04", end: "" },
  );
  assert.throws(
    () =>
      schedulePatch(
        { cells: { start: "9999-12-31" } },
        fields,
        { ...view, endDateField: undefined },
        { operation: "move", days: 1 },
      ),
    /Bereich/,
  );
  assert.equal(
    rowRange(
      { cells: { start: "2026-01-03", end: "2026-01-01" } },
      fields[1],
      fields[2],
    ),
    null,
  );
});
test("timeline periods and clipping use exact day boundaries at all scales", () => {
  const week = timelinePeriod("2026-09-23", "week");
  assert.equal(dayKey(week.start), "2026-09-21");
  assert.equal(week.days, 7);
  assert.equal(timelinePeriod("2024-02-05", "month").days, 29);
  assert.equal(timelinePeriod("2024-02-05", "quarter").days, 91);
  assert.equal(timelinePeriod("2024-02-05", "year").days, 366);
  assert.equal(timelinePeriod("2025-02-05", "year").days, 365);
  assert.equal(
    dayKey(timelinePeriod("0001-01-01", "week").start),
    "0001-01-01",
  );
  assert.equal(
    dayKey(timelinePeriod("9999-12-31", "year").end - 1),
    "9999-12-31",
  );
  assert.deepEqual(clipRange(week.start - 5, week.start + 1, week), {
    left: 0,
    width: 160,
    clippedStart: true,
    clippedEnd: false,
  });
  assert.equal(clipRange(week.end, week.end + 1, week), null);
});
test("scheduling changes both dates atomically and enforces row, view, membership and lock constraints", async () => {
  const { pid, rid } = await fixture();
  const move = { operation: "move", days: 3 },
    before = (await rows(pid))[0];
  for (const actor of [viewer, await user()])
    await assert.rejects(async () => await schedule(pid, rid, move, {}, actor), /Berechtigung/);
  await assert.rejects(async () => await schedule(pid, rid, move, { version: 1 }), /Ansicht/);
  await assert.rejects(async () => await schedule(pid, rid, move, { rowVersion: 0 }), /Datensatz/);
  await assert.rejects(
    async () => await schedule(pid, rid, move, { viewId: "missing" }),
    /Ansicht/,
  );
  await assert.rejects(
    async () =>
      await schedule(pid, rid, {
        operation: "set",
        start: "2026-02-01",
        end: "2026-01-01",
      }),
    /Ende/,
  );
  assert.deepEqual((await rows(pid))[0], before);
  await run("UPDATE pages SET locked=1 WHERE id=?", pid);
  await assert.rejects(async () => await schedule(pid, rid, move), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", pid);
  await schedule(pid, rid, move, {}, editor);
  const next = (await rows(pid))[0];
  assert.equal(next.cells.start, "2026-03-31T09:30:00+01:00");
  assert.equal(next.cells.end, "2026-04-02T17:15:00+02:00");
  assert.equal(next.version, before.version + 1);
  assert.equal(next.updated_by, editor.id);
  assert.equal(next.cells.title, "A");
  await schedule(pid, rid, { operation: "resize-end", days: 2 });
  assert.equal((await rows(pid))[0].cells.end, "2026-04-04T17:15:00+02:00");
  await schedule(pid, rid, { operation: "move", days: -2 }, { viewId: "calendar" });
  assert.equal((await rows(pid))[0].cells.start, "2026-03-29T09:30:00+01:00");
  assert.equal((await rows(pid))[0].cells.end, "2026-04-02T17:15:00+02:00");
  const foreign = await fixture();
  await assert.rejects(
    async () => await schedule(pid, foreign.rid, move, { rowVersion: 1 }),
    /Datensatz/,
  );
});
test("missing, identical and non-date fields cannot be changed; empty ranges can be scheduled explicitly", async () => {
  const { pid, rid } = await fixture(),
    initial = (await rows(pid))[0];
  for (const patch of [
    { dateField: "title" },
    { dateField: "missing" },
    { endDateField: "start" },
    { endDateField: "missing" },
  ]) {
    const d = await database(pid);
    await act({
      action: "database.update",
      pageId: pid,
      version: d.version,
      fields,
      views: [{ ...view, ...patch }],
    });
    await assert.rejects(
      async () => await schedule(pid, rid, { operation: "move", days: 1 }),
      /Datumsfelder/,
    );
    assert.deepEqual((await rows(pid))[0], initial);
  }
  let d = await database(pid);
  await act({
    action: "database.update",
    pageId: pid,
    version: d.version,
    fields,
    views: [{ ...view, dateField: undefined, endDateField: undefined }],
  });
  await assert.rejects(
    async () => await schedule(pid, rid, { operation: "resize-end", days: 1 }),
    /Enddatumsfeld/,
  );
  await assert.rejects(
    async () =>
      await schedule(pid, rid, {
        operation: "set",
        start: "2026-01-01",
        end: "2026-01-03",
      }),
    /Enddatumsfeld/,
  );
  await act({
    action: "row.update",
    pageId: pid,
    rowId: rid,
    version: initial.version,
    cells: { start: "", end: "" },
  });
  await assert.rejects(
    async () => await schedule(pid, rid, { operation: "move", days: 1 }),
    /gültigen Zeitraum/,
  );
  await schedule(pid, rid, { operation: "set", start: "2026-01-02", end: "" });
  assert.equal((await rows(pid))[0].cells.start, "2026-01-02");
});
test("linked timelines use their own field mapping and reject stale source, host and row state", async () => {
  const { pid, rid } = await fixture(),
    host = await create("document"),
    blockId = id(),
    linkedView = { ...view, dateField: "end", endDateField: undefined };
  const html = `<div data-linked-database="${blockId}" data-linked-source="${pid}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify([linkedView]))}">Linked</div>`;
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    html,
    htmlState(html),
    host,
  );
  const mutation = async () => ({
    action: "row.schedule",
    viewId: view.id,
    version: 1,
    rowId: rid,
    rowVersion: (await rows(pid))[0].version,
    change: { operation: "move", days: 1 },
  });
  const linked = async (extra = {}, actor = owner) =>
    await act(
      {
        action: "linked.command",
        pageId: host,
        blockId,
        generation: "1",
        sourceVersion: (await database(pid)).version,
        mutation: await mutation(),
        ...extra,
      },
      actor,
    );
  const before = (await rows(pid))[0];
  await assert.rejects(async () => await linked({ sourceVersion: 0 }), /Datenquelle/);
  await assert.rejects(
    async () => await linked({ mutation: { ...(await mutation()), version: 2 } }),
    /Einbettung/,
  );
  await assert.rejects(async () => await linked({ generation: "wrong" }), /Dokumentversion/);
  await assert.rejects(async () => await linked({}, viewer), /Berechtigung/);
  assert.deepEqual((await rows(pid))[0], before);
  await run("UPDATE pages SET locked=1 WHERE id=?", host);
  await linked();
  await run("UPDATE pages SET locked=0 WHERE id=?", host);
  assert.equal((await rows(pid))[0].cells.start, before.cells.start);
  assert.equal((await rows(pid))[0].cells.end, "2026-03-31T17:15:00+02:00");
  await run("UPDATE pages SET locked=1 WHERE id=?", pid);
  await assert.rejects(async () => await linked(), /schreibgeschützt/);
});
test("timeline configuration survives page and space copies, templates, snapshots and ZIP restoration", async () => {
  const { pid } = await fixture(),
    expected = (await database(pid)).views[0].timeline;
  const check = async (p: string) =>
    assert.deepEqual((await database(p)).views[0].timeline, expected);
  await check((await act({ action: "page.duplicate", pageId: pid })).id);
  const template = (await act({
    action: "template.save",
    pageId: pid,
    name: "Timeline template",
  })).id;
  await check(
    (await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: sid,
      title: "From template",
      templateId: template,
    })).id,
  );
  await act({ action: "page.snapshot", pageId: pid });
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=? ORDER BY seq DESC",
    pid,
  ))!.id;
  const d = await database(pid);
  await act({
    action: "database.update",
    pageId: pid,
    version: d.version,
    fields,
    views: [{ ...view, timeline: { scale: "year", showWeekends: true } }],
  });
  await act({ action: "snapshot.restore", pageId: pid, snapshotId: snapshot });
  await check(pid);
  const destination = await createWorkspace(owner.id, "Timeline restore"),
    result = await importArchive(
      owner,
      destination,
      await exportArchive(owner, wid),
    );
  await check(result.pageIds[pid]);
  const area = (await act({
    action: "space.create",
    workspaceId: wid,
    name: "Timeline area",
    private: true,
  })).id;
  await run("UPDATE pages SET space_id=? WHERE id=?", area, pid);
  const clone = await act({
    action: "space.duplicate",
    spaceId: area,
    version: 1,
    name: "Timeline area copy",
    visibility: "private",
  });
  await check(
    (await one<{ id: string }>("SELECT id FROM pages WHERE space_id=?", clone.id))!.id,
  );
  const current = await database(pid);
  await assert.rejects(async () =>
    await act({
      action: "database.update",
      pageId: pid,
      version: current.version,
      fields,
      views: [{ ...view, timeline: { scale: "invalid", showWeekends: true } }],
    }),
  );
});

test("timeline dependencies compute finish-to-start shifts, cycles and survive page copies", async () => {
  const { timelineDependencies, dependencyFields } =
    await import("../modules/database-model/database-timeline");
  const { view: viewSchema } = await import("../modules/databases/database-schema");
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Nach", type: "relation", relationPage: "self" },
    { id: "other", name: "Extern", type: "relation", relationPage: "else" },
  ];
  assert.deepEqual(
    dependencyFields(fields, "self").map((f) => f.id),
    ["after"],
  );
  const r = (id: string, start: string, end: string, after: (string | number)[] = []) => ({
    id,
    cells: { start, end, after },
  });
  const rowsIn = [
    r("a", "2026-01-01", "2026-01-03"),
    // Starts on the predecessor's last day: one day overlap.
    r("b", "2026-01-03", "2026-01-04", ["a", "a", "b", "missing", 7]),
    // Starts right after: no conflict.
    r("c", "2026-01-05", "", ["b"]),
    // No valid range: link without shift.
    r("d", "", "", ["c"]),
  ];
  const { links, cyclic } = timelineDependencies(
    rowsIn,
    fields[3],
    fields[1],
    fields[2],
  );
  assert.deepEqual(links, [
    { from: "a", to: "b", shift: 1 },
    { from: "b", to: "c", shift: 0 },
    { from: "c", to: "d", shift: 0 },
  ]);
  assert.equal(cyclic.size, 0);
  const loop = timelineDependencies(
    [
      r("x", "2026-01-01", "", ["z"]),
      r("y", "2026-01-02", "", ["x"]),
      r("z", "2026-01-03", "", ["y"]),
      r("w", "2026-01-09", "", ["x"]),
    ],
    fields[3],
    fields[1],
  );
  assert.deepEqual([...loop.cyclic].sort(), ["x", "y", "z"]);
  assert.equal(timelineDependencies(rowsIn, undefined).links.length, 0);
  // Long chains do not overflow the stack.
  const chain = Array.from({ length: 20000 }, (_, i) =>
    r(`n${i}`, "2026-01-01", "", i ? [`n${i - 1}`] : []),
  );
  assert.equal(
    timelineDependencies(chain, fields[3], fields[1]).links.length,
    19999,
  );

  const base: View = {
    id: "t",
    name: "Timeline",
    type: "timeline",
    filters: [],
    sorts: [],
  };
  assert.equal(
    viewSchema.safeParse({
      ...base,
      timeline: { scale: "month", showWeekends: true, dependencyField: "x" },
    }).success,
    true,
  );

  // A copied database points its self-relation and dependency at the copy.
  const owner = await user();
  const wid = await createWorkspace(owner.id, "Dependencies");
  const space = (await bootstrap(owner, wid)).spaces[0];
  const act = async <Input extends { action: string }>(input: Input) =>
    createdResult(await command(owner, input));
  const pid = (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: space.id,
    title: "Plan",
    kind: "database",
  })).id;
  await command(owner, {
    action: "database.update",
    pageId: pid,
    version: (await database(pid)).version,
    fields: fields
      .slice(0, 4)
      .map((f) => (f.id === "after" ? { ...f, relationPage: pid } : f)),
    views: [
      {
        ...base,
        dateField: "start",
        endDateField: "end",
        timeline: {
          scale: "month",
          showWeekends: true,
          dependencyField: "after",
        },
      },
    ],
  });
  const first = (await act({
    action: "row.create",
    pageId: pid,
    cells: { title: "A", start: "2026-02-01", end: "2026-02-05" },
  })).id;
  await act({
    action: "row.create",
    pageId: pid,
    cells: {
      title: "B",
      start: "2026-02-03",
      end: "2026-02-04",
      after: [first],
    },
  });
  const copy = (await act({ action: "page.duplicate", pageId: pid })).id;
  const copied = await database(copy);
  const view = copied.views[0];
  const relation = dependencyFields(copied.fields, copy).find(
    (f) => f.id === view.timeline?.dependencyField,
  );
  assert.ok(relation, "dependency field resolves in the copy");
  const copiedRows = await rows(copy);
  const deps = timelineDependencies(
    copiedRows,
    relation,
    copied.fields.find((f) => f.id === "start"),
    copied.fields.find((f) => f.id === "end"),
  );
  assert.equal(deps.links.length, 1);
  assert.equal(deps.links[0].shift, 3);
  assert.ok(copiedRows.some((row) => row.id === deps.links[0].from));
  assert.ok(!copiedRows.some((row) => row.id === first));
});

test("cascading shifts push whole dependency chains after their predecessors", async () => {
  const { cascadeShifts } = await import("../modules/database-model/database-timeline");
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Nach", type: "relation", relationPage: "self" },
  ];
  const r = (id: string, start: string, end: string, after: string[] = []) => ({
    id,
    cells: { start, end, after },
  });
  const rowsIn = [
    r("a", "2026-01-01", "2026-01-05"),
    r("b", "2026-01-03", "2026-01-04", ["a"]),
    r("c", "2026-01-05", "2026-01-06", ["b"]),
    r("d", "2026-01-20", "2026-01-21", ["b"]),
    r("e", "2026-01-02", "2026-01-02", ["a", "c"]),
  ];
  const shifts = cascadeShifts(rowsIn, fields[3], fields[1], fields[2])!;
  // b: 3 days to start on the 6th (ends 7th); c then starts on the 8th;
  // d is already late enough; e waits for c (ends 9th) → 10th.
  assert.deepEqual(Object.fromEntries(shifts), { b: 3, c: 3, e: 8 });
  assert.equal(
    cascadeShifts(
      [
        r("x", "2026-01-01", "2026-01-02", ["y"]),
        r("y", "2026-01-01", "2026-01-02", ["x"]),
      ],
      fields[3],
      fields[1],
      fields[2],
    ),
    null,
  );

  const owner = await user();
  const wid = await createWorkspace(owner.id, "Kaskade");
  const act = async <Input extends { action: string }>(input: Input) =>
    createdResult(await command(owner, input));
  const pid = (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: (await bootstrap(owner, wid)).spaces[0].id,
    title: "Plan",
    kind: "database",
  })).id;
  await command(owner, {
    action: "database.update",
    pageId: pid,
    version: (await database(pid)).version,
    fields: fields.map((f) =>
      f.id === "after" ? { ...f, relationPage: pid } : f,
    ),
    views: [
      {
        id: "t",
        name: "Timeline",
        type: "timeline",
        filters: [],
        sorts: [],
        dateField: "start",
        endDateField: "end",
        timeline: {
          scale: "month",
          showWeekends: true,
          dependencyField: "after",
        },
      },
    ],
  });
  const a = (await act({
    action: "row.create",
    pageId: pid,
    cells: { title: "A", start: "2026-03-01", end: "2026-03-04" },
  })).id;
  const b = (await act({
    action: "row.create",
    pageId: pid,
    cells: {
      title: "B",
      start: "2026-03-02T09:00",
      end: "2026-03-03T17:00",
      after: [a],
    },
  })).id;
  // Shifted records change like any edit: automations see them.
  await command(owner, {
    action: "database.settings",
    pageId: pid,
    settings: {
      automations: [
        { id: "moved", name: "Moved", trigger: { type: "changed", field: "start" }, actions: [{ type: "notify", to: "@actor", message: "Verschoben" }] },
      ],
    },
  });
  await command(owner, {
    action: "timeline.cascade",
    pageId: pid,
    viewId: "t",
    version: (await database(pid)).version,
  });
  const moved = (await rows(pid)).find((x) => x.id === b)!;
  // Times of day are kept.
  assert.deepEqual(
    [moved.cells.start, moved.cells.end],
    ["2026-03-05T09:00", "2026-03-06T17:00"],
  );
  assert.deepEqual(
    (await all<{ row_id: string }>("SELECT row_id FROM notifications WHERE user_id=? AND kind='automation'", owner.id)).map((n) => n.row_id),
    [b],
  );
  await assert.rejects(
    async () =>
      await command(owner, {
        action: "timeline.cascade",
        pageId: pid,
        viewId: "t",
        version: 0,
      }),
    /geändert/,
  );
});

test("dependency types link start or end of predecessor and successor", async () => {
  const { cascadeShifts, requiredShift, timelineDependencies } =
    await import("../modules/database-model/database-timeline");
  const pred = { start: 10, end: 14 },
    succ = { start: 11, end: 12 };
  assert.equal(requiredShift("fs", pred, succ), 4);
  assert.equal(requiredShift("ss", pred, succ), 0);
  assert.equal(requiredShift("ss", pred, { start: 8, end: 9 }), 2);
  assert.equal(requiredShift("ff", pred, succ), 2);
  assert.equal(requiredShift("sf", pred, succ), 0);
  assert.equal(requiredShift("sf", pred, { start: 5, end: 7 }), 3);
  const fields: Field[] = [
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Nach", type: "relation", relationPage: "self" },
  ];
  const r = (id: string, start: string, end: string, after: string[] = []) => ({
    id,
    cells: { start, end, after },
  });
  const rowsIn = [
    r("a", "2026-01-05", "2026-01-10"),
    r("b", "2026-01-01", "2026-01-03", ["a"]),
    r("c", "2026-01-02", "2026-01-12", ["b"]),
  ];
  const run = (type: "fs" | "ss" | "ff" | "sf") =>
    Object.fromEntries(
      cascadeShifts(rowsIn, fields[2], fields[0], fields[1], type)!,
    );
  // Start-start: b starts with a (5th, +4); c then starts with b (5th, +3).
  assert.deepEqual(run("ss"), { b: 4, c: 3 });
  // End-end: b ends with a (10th, +7); c already ends later.
  assert.deepEqual(run("ff"), { b: 7 });
  // Start-end: b ends no earlier than a starts (5th, +2).
  assert.deepEqual(run("sf"), { b: 2 });
  assert.deepEqual(run("fs"), { b: 10, c: 12 });
  const { links } = timelineDependencies(
    rowsIn,
    fields[2],
    fields[0],
    fields[1],
    "ss",
  );
  assert.deepEqual(
    links.map((l) => [l.from, l.to, l.shift]),
    [
      ["a", "b", 4],
      ["b", "c", 0],
    ],
  );
});

test("successors, circles and the critical path follow the dependency field", async () => {
  const { successorsOf, successorShifts, createsCycle, criticalPath } = await import("../modules/database-model/database-timeline");
  const fields: Field[] = [
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Nach", type: "relation", relationPage: "self" },
  ];
  const r = (id: string, start: string, end: string, after: string[] = []) => ({ id, cells: { start, end, after } });
  // a → b → c, a → d, e unrelated; f without a period waits for b.
  const rowsIn = [
    r("a", "2026-01-01", "2026-01-05"),
    r("b", "2026-01-06", "2026-01-08", ["a"]),
    r("c", "2026-01-09", "2026-01-12", ["b", "b", "missing", "c"]),
    r("d", "2026-01-07", "2026-01-08", ["a"]),
    r("e", "2026-01-01", "2026-01-20"),
    { id: "f", cells: { after: ["b"] } },
  ];
  assert.deepEqual(successorsOf(rowsIn, fields[2], "a"), { ids: ["b", "d", "c", "f"], cyclic: false });
  assert.deepEqual(successorsOf(rowsIn, fields[2], "c"), { ids: [], cyclic: false });
  assert.deepEqual(successorsOf(rowsIn, undefined, "a"), { ids: [], cyclic: false });
  // Moving a by three days moves everything waiting for it (with a period).
  assert.deepEqual(Object.fromEntries(successorShifts(rowsIn, fields[2], fields[0], fields[1], "a", 3)!), { b: 3, d: 3, c: 3 });
  assert.equal(successorShifts(rowsIn, fields[2], fields[0], fields[1], "a", 0)!.size, 0);
  // New links must not close a circle.
  assert.equal(createsCycle(rowsIn, fields[2], "c", "a"), true);
  assert.equal(createsCycle(rowsIn, fields[2], "b", "b"), true);
  assert.equal(createsCycle(rowsIn, fields[2], "d", "c"), false);
  const circle = [r("x", "2026-01-01", "2026-01-02", ["z"]), r("y", "2026-01-03", "2026-01-04", ["x"]), r("z", "2026-01-05", "2026-01-06", ["y"])];
  assert.equal(successorsOf(circle, fields[2], "x").cyclic, true);
  assert.equal(successorShifts(circle, fields[2], fields[0], fields[1], "x", 2), null);
  assert.equal(criticalPath(circle, fields[2], fields[0], fields[1]).size, 0);
  // a → b → c ends last among linked records without any gap: critical;
  // d has slack. e is not part of any dependency.
  const chain = rowsIn.filter((row) => row.id !== "e");
  assert.deepEqual([...criticalPath(chain, fields[2], fields[0], fields[1])].sort(), ["a", "b", "c"]);
  // A gap before c gives b slack only when c is not the end of the plan.
  const gap = chain.map((row) => (row.id === "c" ? r("c", "2026-01-10", "2026-01-12", ["b"]) : row));
  assert.deepEqual([...criticalPath(gap, fields[2], fields[0], fields[1])].sort(), ["c"]);
  // Long chains do not exhaust the stack.
  const long = Array.from({ length: 6000 }, (_, i) => r(`n${i}`, "2026-01-01", "2026-01-01", i ? [`n${i - 1}`] : []));
  assert.equal(successorsOf(long, fields[2], "n0").ids.length, 5999);
  assert.ok(criticalPath(long, fields[2], fields[0], fields[1]) instanceof Set);
});

test("dragging a bar onto another links them; successors can move along", async () => {
  const owner = await user();
  const wid = await createWorkspace(owner.id, "Gantt");
  const act = async <Input extends { action: string }>(input: Input) => createdResult(await command(owner, input));
  const pid = (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: (await bootstrap(owner, wid)).spaces[0].id,
    title: "Plan",
    kind: "database",
  })).id;
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Wartet auf", type: "relation", relationPage: pid },
  ];
  const timeline = async (extra: Partial<NonNullable<View["timeline"]>> = {}) =>
    await command(owner, {
      action: "database.update",
      pageId: pid,
      version: (await database(pid)).version,
      fields,
      views: [
        {
          id: "t",
          name: "Timeline",
          type: "timeline",
          filters: [],
          sorts: [],
          dateField: "start",
          endDateField: "end",
          timeline: { scale: "month", showWeekends: true, dependencyField: "after", ...extra },
        },
      ],
    });
  await timeline();
  const row = async (title: string, start: string, end: string) =>
    (await act({ action: "row.create", pageId: pid, cells: { title, start, end } })).id;
  const a = await row("A", "2026-03-01", "2026-03-04"),
    b = await row("B", "2026-03-05", "2026-03-06"),
    c = await row("C", "2026-03-07", "2026-03-09"),
    other = await row("Andere", "2026-03-01", "2026-03-02");
  const link = async (from: string, to: string, version?: number) =>
    z.object({ added: z.boolean() }).parse(await command(owner, { action: "timeline.link", pageId: pid, viewId: "t", version: version ?? (await database(pid)).version, from, to }));
  assert.equal((await link(a, b)).added, true);
  assert.equal((await link(a, b)).added, false);
  assert.equal((await link(b, c)).added, true);
  assert.deepEqual((await rows(pid)).find((x) => x.id === c)!.cells.after, [b]);
  // A link back would close a circle.
  await assert.rejects(async () => await link(c, a), /Kreis/);
  await assert.rejects(async () => await link(a, a), /Kreis/);
  await assert.rejects(async () => await link(a, b, 0), /geändert/);
  // A reader may not add links.
  const reader = await user();
  await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
  await assert.rejects(async () => await command(reader, { action: "timeline.link", pageId: pid, viewId: "t", version: (await database(pid)).version, from: a, to: other }));

  const schedule = async (rid: string, days: number) =>
    movedRows.parse(await command(owner, {
      action: "row.schedule",
      pageId: pid,
      viewId: "t",
      version: (await database(pid)).version,
      rowId: rid,
      rowVersion: (await rows(pid)).find((x) => x.id === rid)!.version,
      change: { operation: "move", days },
    }));
  const period = async (rid: string) => {
    const cells = (await rows(pid)).find((x) => x.id === rid)!.cells;
    return [cells.start, cells.end];
  };
  // Without the setting only the dragged record moves.
  assert.equal((await schedule(a, 2)).moved, 0);
  assert.deepEqual(await period(b), ["2026-03-05", "2026-03-06"]);
  // With "Nachfolger mitverschieben" the whole chain follows, both ways.
  await timeline({ moveSuccessors: true });
  assert.equal((await schedule(a, 3)).moved, 2);
  assert.deepEqual([await period(a), await period(b), await period(c), await period(other)], [
    ["2026-03-06", "2026-03-09"],
    ["2026-03-08", "2026-03-09"],
    ["2026-03-10", "2026-03-12"],
    ["2026-03-01", "2026-03-02"],
  ]);
  assert.equal((await schedule(b, -1)).moved, 1);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-07", "2026-03-08"], ["2026-03-09", "2026-03-11"]]);
  // Links on the end (fs): the end pushes successors, the start alone does not.
  const resize = async (rid: string, operation: "resize-start" | "resize-end", days: number) =>
    movedRows.parse(await command(owner, {
      action: "row.schedule",
      pageId: pid,
      viewId: "t",
      version: (await database(pid)).version,
      rowId: rid,
      rowVersion: (await rows(pid)).find((x) => x.id === rid)!.version,
      change: { operation, days },
    }));
  assert.equal((await resize(b, "resize-start", -1)).moved, 0);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-06", "2026-03-08"], ["2026-03-09", "2026-03-11"]]);
  assert.equal((await resize(b, "resize-end", 1)).moved, 1);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-06", "2026-03-09"], ["2026-03-10", "2026-03-12"]]);
  // Links on the start (ss, sf): the start moves successors, the end does not.
  await timeline({ moveSuccessors: true, dependencyType: "ss" });
  assert.equal((await resize(b, "resize-end", 1)).moved, 0);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-06", "2026-03-10"], ["2026-03-10", "2026-03-12"]]);
  assert.equal((await resize(b, "resize-start", 2)).moved, 1);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-08", "2026-03-10"], ["2026-03-12", "2026-03-14"]]);
  await timeline({ moveSuccessors: true, dependencyType: "sf" });
  assert.equal((await resize(b, "resize-start", -1)).moved, 1);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-07", "2026-03-10"], ["2026-03-11", "2026-03-13"]]);
  // Links on the end again (ff): whole moves shift either way.
  await timeline({ moveSuccessors: true, dependencyType: "ff" });
  assert.equal((await resize(b, "resize-start", 1)).moved, 0);
  assert.equal((await schedule(b, 1)).moved, 1);
  assert.deepEqual([await period(b), await period(c)], [["2026-03-09", "2026-03-11"], ["2026-03-12", "2026-03-14"]]);
  await timeline({ moveSuccessors: true });
  // Circular data (written elsewhere) is refused instead of moved forever.
  const cyclic = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", a))!.cells);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cyclic, after: [c] }), a);
  await assert.rejects(async () => await schedule(a, 1), /Zyklische/);
});

test("shift modes, weekends, removing links and restoring moved records (#395)", async () => {
  const owner = await user();
  const wid = await createWorkspace(owner.id, "Shifts");
  const act = async <Input extends { action: string }>(input: Input) => createdResult(await command(owner, input));
  const pid = (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: (await bootstrap(owner, wid)).spaces[0].id,
    title: "Plan",
    kind: "database",
  })).id;
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
    { id: "after", name: "Wartet auf", type: "relation", relationPage: pid },
  ];
  const timeline = async (extra: Partial<NonNullable<View["timeline"]>> = {}) =>
    await command(owner, {
      action: "database.update",
      pageId: pid,
      version: (await database(pid)).version,
      fields,
      views: [
        {
          id: "t",
          name: "Timeline",
          type: "timeline",
          filters: [],
          sorts: [],
          dateField: "start",
          endDateField: "end",
          timeline: { scale: "month", showWeekends: true, dependencyField: "after", ...extra },
        },
      ],
    });
  await timeline({ shiftMode: "overlap" });
  const row = async (title: string, start: string, end: string, after: string[] = []) =>
    (await act({ action: "row.create", pageId: pid, cells: { title, start, end, after } })).id;
  // 2026-11-02 is a Monday. a → b (two days of slack) → c.
  const a = await row("A", "2026-11-02", "2026-11-04"),
    b = await row("B", "2026-11-09", "2026-11-10", [a]),
    c = await row("C", "2026-11-11", "2026-11-13", [b]);
  const current = async (rid: string) => (await rows(pid)).find((x) => x.id === rid)!;
  const period = async (rid: string) => {
    const cells = (await current(rid)).cells;
    return `${String(cells.start)}..${String(cells.end)}`;
  };
  const schedule = async (rid: string, days: number) =>
    movedRows.parse(await command(owner, {
      action: "row.schedule",
      pageId: pid,
      viewId: "t",
      version: (await database(pid)).version,
      rowId: rid,
      rowVersion: (await current(rid)).version,
      change: { operation: "move", days },
    }));
  // "Nur bei Überschneidung": two days later uses up the slack, nothing moves.
  assert.equal((await schedule(a, 2)).moved, 0);
  assert.equal(await period(b), "2026-11-09..2026-11-10");
  // Two more: a ends on Sunday, b still starts on Monday – no move needed.
  assert.equal((await schedule(a, 2)).moved, 0);
  // One more: b moves just far enough (the day after a's end), c follows.
  assert.equal((await schedule(a, 1)).moved, 2);
  assert.deepEqual([await period(a), await period(b), await period(c)], ["2026-11-07..2026-11-09", "2026-11-10..2026-11-11", "2026-11-12..2026-11-14"]);
  // Earlier: nothing moves back.
  assert.equal((await schedule(a, -4)).moved, 0);
  assert.equal(await period(b), "2026-11-10..2026-11-11");
  // Off weekends: a ends on Friday the 13th, b would start on Saturday and
  // goes to Monday with its two working days; c (Thu-Sat: two working
  // days) follows on Wednesday.
  await timeline({ shiftMode: "overlap", avoidWeekends: true });
  assert.equal((await schedule(a, 8)).moved, 2);
  assert.deepEqual([await period(a), await period(b), await period(c)], ["2026-11-11..2026-11-13", "2026-11-16..2026-11-17", "2026-11-18..2026-11-19"]);
  // "Aus": nothing follows; "Abstände halten" moves all by the same days.
  await timeline({ shiftMode: "off" });
  assert.equal((await schedule(a, 1)).moved, 0);
  await timeline({ shiftMode: "keep" });
  assert.equal((await schedule(a, -1)).moved, 2);
  assert.deepEqual([await period(a), await period(b), await period(c)], ["2026-11-11..2026-11-13", "2026-11-15..2026-11-16", "2026-11-17..2026-11-18"]);

  // Restoring: every record back in one step, refused once one changed.
  const before = await Promise.all([a, b, c].map(current));
  await command(owner, {
    action: "timeline.restore",
    pageId: pid,
    viewId: "t",
    rows: before.map((r) => ({ rowId: r.id, rowVersion: r.version, start: "2026-11-02", end: r.id === c ? "" : "2026-11-03" })),
  });
  assert.deepEqual([await period(a), await period(b), await period(c)], ["2026-11-02..2026-11-03", "2026-11-02..2026-11-03", "2026-11-02.."]);
  await assert.rejects(
    async () => await command(owner, { action: "timeline.restore", pageId: pid, viewId: "t", rows: [{ rowId: a, rowVersion: before[0].version, start: "2026-11-02", end: null }] }),
    /geändert/,
  );
  await assert.rejects(
    async () => await command(owner, { action: "timeline.restore", pageId: pid, viewId: "t", rows: [{ rowId: a, rowVersion: (await current(a)).version, start: "morgen", end: null }] }),
    /Ungültiges Datum/,
  );

  // Resolve all, off weekends.
  await timeline({ shiftMode: "off", avoidWeekends: true });
  const set = async (rid: string, start: string, end: string) =>
    await command(owner, { action: "row.update", pageId: pid, rowId: rid, version: (await current(rid)).version, cells: { start, end } });
  await set(a, "2026-11-02", "2026-11-06");
  await set(b, "2026-11-03", "2026-11-04");
  await set(c, "2026-11-20", "2026-11-23");
  assert.equal((movedRows.parse(await command(owner, { action: "timeline.cascade", pageId: pid, viewId: "t", version: (await database(pid)).version }))).moved, 1);
  assert.equal(await period(b), "2026-11-09..2026-11-10");

  // The × at an arrow: the link goes, a missing one is no error.
  const unlink = async (from: string, to: string) =>
    z.object({ removed: z.boolean() }).parse(await command(owner, { action: "timeline.unlink", pageId: pid, viewId: "t", version: (await database(pid)).version, from, to }));
  assert.equal((await unlink(a, b)).removed, true);
  assert.deepEqual((await current(b)).cells.after, []);
  assert.equal((await unlink(a, b)).removed, false);
  const reader = await user();
  await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
  await assert.rejects(async () => await command(reader, { action: "timeline.unlink", pageId: pid, viewId: "t", version: (await database(pid)).version, from: b, to: c }));
  await assert.rejects(async () => await command(reader, { action: "timeline.restore", pageId: pid, viewId: "t", rows: [{ rowId: c, rowVersion: (await current(c)).version, start: "2026-11-02", end: null }] }));
  assert.deepEqual((await current(c)).cells.after, [b]);
});
