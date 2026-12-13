import { z } from "zod";
// Records created through a filtered view take its filter values (#828):
// a new CalDAV event stays in the synced calendar, "+ Neu" in the app
// (row.create filterCells); values the person may not set are left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-filter-cells-"));
process.env.APP_URL = "https://flowplan.test";
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { handleCalDav } = await import("../modules/calendar/caldav");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const O = await account("owner"),
  anna = await account("anna"),
  outsider = await account("outsider");
const wid = await createWorkspace(O.id, "Filters");
const sid = (await bootstrap(O, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "editor");
const act = async <Input extends { action: string }>(body: Input, who: Identity = O): Promise<any> => await command(who, body);

async function makeDatabase(title: string, fields: Field[], views?: View[]) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  await act({ action: "database.update", pageId, version: current.version, fields, views: views || current.views });
  return pageId;
}
async function record(pageId: string, title: string, access = "inherit") {
  const rid = randomUUID();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,access) VALUES(?,?,?,?,?,?,?)", rid, pageId, JSON.stringify({ title }), Date.now(), O.id, O.id, access);
  return rid;
}
const cellsOf = async (rid: string) =>
  z.record(z.string(), z.unknown()).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells));

const projects = await makeDatabase("Projekte", [{ id: "title", name: "Name", type: "text" }]);
const apollo = await record(projects, "Apollo");
// Only its creator (the owner) reads it.
const hidden = await record(projects, "Geheim", "private");

const calendar = (viewId: string, filterGroup: View["filterGroup"]): View =>
  ({ id: viewId, name: viewId, type: "calendar", dateField: "start", endDateField: "end", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], filterGroup, sorts: [] });
const tasks = await makeDatabase(
  "Aufgaben",
  [
    { id: "title", name: "Title", type: "text" },
    { id: "start", name: "Start", type: "date" },
    { id: "end", name: "End", type: "date" },
    { id: "who", name: "Assignee", type: "person" },
    { id: "status", name: "Status", type: "select", options: ["Todo", "Doing"] },
    { id: "proj", name: "Project", type: "relation", relationPage: projects },
    { id: "lock", name: "Approved", type: "select", options: ["yes", "no"], access: { write: "owners" } },
  ],
  [
    calendar("mine", {
      kind: "group",
      join: "and",
      rules: [
        { kind: "condition", field: "who", op: "eq", value: anna.id },
        { kind: "condition", field: "status", op: "eq", value: "Doing" },
        { kind: "condition", field: "start", op: "on_or_after", value: "2026-01-01" },
        { kind: "group", join: "and", rules: [{ kind: "condition", field: "proj", op: "any_of", value: "", values: [apollo] }] },
        { kind: "group", join: "or", rules: [{ kind: "condition", field: "status", op: "eq", value: "Todo" }, { kind: "condition", field: "status", op: "eq", value: "Doing" }] },
      ],
    }),
    // Values anna may not set: an owners-only property, a record she cannot
    // read, someone who is no member.
    calendar("locked", {
      kind: "group",
      join: "and",
      rules: [
        { kind: "condition", field: "lock", op: "eq", value: "yes" },
        { kind: "condition", field: "proj", op: "eq", value: hidden },
        { kind: "condition", field: "who", op: "eq", value: outsider.id },
        { kind: "condition", field: "status", op: "eq", value: "Todo" },
      ],
    }),
  ],
);

async function davOf(viewId: string, who: Identity) {
  const access = await act({ action: "calendar.caldav", pageId: tasks, viewId }, who);
  const path = new URL(access.calendar).pathname;
  const authorization = `Basic ${Buffer.from(`${access.username}:${access.password}`).toString("base64")}`;
  const dav = (method: string, target: string, body = "", headers: Record<string, string> = {}) =>
    handleCalDav(new Request(`https://flowplan.test${target}`, { method, body: body || undefined, headers: { authorization, ...headers } }));
  return { path, dav };
}
const event = (uid: string, title: string) =>
  `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART;TZID=Europe/Berlin:20261103T100000\r\nDTEND;TZID=Europe/Berlin:20261103T110000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("CalDAV: a new event in a view filtered by person gets that person and stays in the calendar", async () => {
  const { path, dav } = await davOf("mine", anna);
  const uid = randomUUID();
  const created = await dav("PUT", `${path}${uid}.ics`, event(uid, "Kickoff"), { "if-none-match": "*" });
  assert.equal(created.status, 201);
  const cells = await cellsOf(uid);
  assert.deepEqual(
    [cells.title, cells.start, cells.end, cells.who, cells.status, cells.proj],
    ["Kickoff", "2026-11-03T09:00Z", "2026-11-03T10:00Z", anna.id, "Doing", [apollo]],
  );
  // The next sync of the calendar app still lists and returns it.
  const report = await (await dav("REPORT", path, `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop></c:calendar-query>`)).text();
  assert.ok(report.includes(`${uid}.ics`));
  assert.match(report, /SUMMARY:Kickoff/);
  const get = await dav("GET", `${path}${uid}.ics`);
  assert.equal(get.status, 200);
  assert.match(await get.text(), /SUMMARY:Kickoff/);
  // Moving it later changes only its dates, not the filter values.
  await act({ action: "row.update", pageId: tasks, rowId: uid, version: (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", uid))!.version, cells: { status: "Todo" } });
  assert.equal((await dav("GET", `${path}${uid}.ics`)).status, 404, "no longer in the view");
});

test("CalDAV: values the person may not set are left out, the event is still created", async () => {
  const { path, dav } = await davOf("locked", anna);
  const uid = randomUUID();
  assert.equal((await dav("PUT", `${path}${uid}.ics`, event(uid, "Review"), { "if-none-match": "*" })).status, 201);
  const cells = await cellsOf(uid);
  assert.equal(cells.status, "Todo");
  assert.equal(cells.title, "Review");
  for (const key of ["lock", "proj", "who"]) assert.equal(cells[key], undefined, key);
  // The owner may set all of them, except someone who is no member.
  const mine = await davOf("locked", O);
  const own = randomUUID();
  assert.equal((await mine.dav("PUT", `${mine.path}${own}.ics`, event(own, "Audit"), { "if-none-match": "*" })).status, 201);
  const ownCells = await cellsOf(own);
  assert.deepEqual([ownCells.lock, ownCells.proj, ownCells.who, ownCells.status], ["yes", [hidden], undefined, "Todo"]);
});

test("+ Neu: filterCells are checked one by one and the given cells win", async () => {
  const rid = randomUUID();
  await act(
    {
      action: "row.create",
      pageId: tasks,
      rowId: rid,
      cells: { title: "Neu", status: "Todo" },
      filterCells: { who: anna.id, status: "Doing", lock: "yes", proj: [hidden] },
    },
    anna,
  );
  const cells = await cellsOf(rid);
  assert.deepEqual([cells.title, cells.status, cells.who, cells.lock, cells.proj], ["Neu", "Todo", anna.id, undefined, undefined]);
  // Without filterCells nothing changes.
  const plain = (await act({ action: "row.create", pageId: tasks, cells: { title: "Plain" } }, anna)).id;
  assert.deepEqual(await cellsOf(plain), { title: "Plain" });
});
