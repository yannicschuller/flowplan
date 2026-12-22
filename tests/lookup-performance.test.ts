// Faster lookups when opening pages, databases and widgets:
//   - the indexes of migrateLookupIndexes (modules/platform/db.ts) are used,
//   - adminUserIds() (modules/auth/auth.ts) reads once per GET request,
//   - the calendar and list widgets (modules/mobile/mobile-widgets.ts loadView) read a
//     view's records through modules/databases/database-query.ts: none missing above
//     5,000 records, in the view's order, a calendar only the records near
//     its days (and the repeating ones),
//   - related records (modules/database-model/related-data.ts relatedForView) carry their own
//     columns only where a property shows them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-lookups-"));
const { id, run, all } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { adminUserIds } = await import("../modules/auth/auth");
const { withRequestContext } = await import("../modules/platform/request-context");
const W = await import("../modules/mobile/mobile-widgets");
const widgetData = await import("../modules/mobile/widget-data");
const { relatedForView } = await import("../modules/database-model/related-data");
const { computedCells } = await import("../modules/database-model/database");
const { onPostgres } = await import("./helpers/backend");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const wid = await createWorkspace(ana.id, "Lookups");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const database = async (title: string, fields: Field[], views: Partial<View>[] = []) => {
  const pid = ((await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })) as { id: string }).id;
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views.map((v) => ({ filters: [], sorts: [], ...v }))), pid);
  return pid;
};

test("opening a page looks its comments, versions, followers and share links up by index", { skip: onPostgres && "SQLite query plans" }, async () => {
  const plans: [string, string][] = [
    ["SELECT id FROM comments WHERE page_id=?", "comments_page_row"],
    ["SELECT id FROM comments WHERE page_id=? AND row_id=?", "comments_page_row"],
    ["SELECT id FROM shared_comments WHERE page_id=?", "shared_comments_page"],
    ["SELECT id,title,created_at,kind FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 50", "snapshots_page"],
    ["SELECT user_id FROM page_follows WHERE page_id=?", "page_follows_page"],
    ["SELECT token FROM share_link_pages WHERE page_id=?", "share_link_pages_page"],
    ["SELECT id FROM row_trash WHERE page_id=?", "row_trash_page"],
    ["SELECT user_id FROM favorites WHERE page_id=?", "favorites_page"],
    ["SELECT groups_json FROM sessions WHERE user_id=?", "sessions_user"],
  ];
  for (const [q, index] of plans) {
    const plan = (await all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, ...q.split("?").slice(1).map(() => "x"))).map((p) => p.detail).join(" | ");
    assert.match(plan, new RegExp(`INDEX ${index}\\b`), `${q}: ${plan}`);
  }
});

test("the administrators are read once per GET request, anew in other requests", async () => {
  const context = (method: string) => ({ id: id(), method, route: "GET /api/admin" });
  const get = context("GET");
  const first = await withRequestContext(get, () => adminUserIds());
  // Made an administrator in the middle of the request: the same GET
  // request keeps its answer, a new one and a POST read anew.
  await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,created_at) VALUES(?,?,?,1,?)", uid, "ana@example.test", "", Date.now());
  assert.deepEqual(await withRequestContext(get, () => adminUserIds()), first);
  assert.ok((await withRequestContext(context("GET"), () => adminUserIds())).includes(uid));
  assert.ok((await withRequestContext(context("POST"), () => adminUserIds())).includes(uid));
  assert.ok((await adminUserIds()).includes(uid));
  // A caller changing its list does not change the next one.
  const list = await withRequestContext(get, () => adminUserIds());
  list.push("someone");
  assert.ok(!(await withRequestContext(get, () => adminUserIds())).includes("someone"));
});

test("a calendar widget finds every entry of its days, also beyond 5,000 records", async () => {
  const fields = [
    { id: "title", name: "Titel", type: "text" },
    { id: "date", name: "Datum", type: "date" },
    { id: "end", name: "Ende", type: "date" },
  ] as Field[];
  const pid = await database("Termine", fields, [{ id: "cal", name: "Kalender", type: "calendar", dateField: "date", endDateField: "end" }]);
  await run("BEGIN");
  // 6,000 old entries first (lower positions), then those of the week.
  for (let i = 0; i < 6000; i++) await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: `Alt ${i}`, date: "2025-01-0" + (1 + (i % 9)) }), i, uid);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: "Workshop", date: "2026-05-05" }), 7000, uid);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: "Termin am Abend", date: "2026-05-06T21:30:00Z" }), 7001, uid);
  // Began before the week, lasts into it.
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: "Messe", date: "2026-04-28", end: "2026-05-04" }), 7002, uid);
  // Weekly since last year.
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,recurrence) VALUES(?,?,?,?,?,?)", id(), pid, JSON.stringify({ title: "Jour fixe", date: "2025-01-06" }), 7003, uid, JSON.stringify({ freq: "weekly", interval: 1 }));
  await run("COMMIT");
  const days = ["2026-05-04", "2026-05-05", "2026-05-06", "2026-05-07", "2026-05-08", "2026-05-09", "2026-05-10"];
  const events = await W.sourceEvents(ana, { pageId: pid, viewId: "cal" }, days, "Europe/Berlin");
  const titles = new Set(events.map((e) => e.title));
  for (const t of ["Workshop", "Termin am Abend", "Messe"]) assert.ok(titles.has(t), `${t} missing: ${[...titles].join(", ")}`);
  assert.ok(![...titles].some((t) => t.startsWith("Alt ")));
  // Late in the evening in UTC, the next day in Berlin.
  assert.equal(events.find((e) => e.title === "Termin am Abend")!.day, "2026-05-06");
  // The window lets through the week's records and the repeating one only.
  const window = widgetData.calendarWindow(fields, { id: "cal", type: "calendar", dateField: "date", endDateField: "end" } as View, { first: days[0], last: days[6] })!;
  const n = await all<{ n: number }>(`SELECT count(*) n FROM rows WHERE page_id=? AND (${window.sql})`, pid, ...window.params);
  assert.equal(Number(n[0].n), 4);
  // A formula's date is computed: no window.
  assert.equal(widgetData.calendarWindow([{ id: "when", name: "Wann", type: "formula", formula: "now()" } as Field], { id: "v", type: "calendar", dateField: "when" } as View, { first: days[0], last: days[6] }), undefined);
});

test("related records carry Created time and the ticket id only where a property reads them", async () => {
  const people = await database("Personen", [
    { id: "title", name: "Name", type: "text" },
    { id: "joined", name: "Seit", type: "created_at" },
  ] as Field[]);
  const person = id();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,created_at,number) VALUES(?,?,?,?,?,?,?)", person, people, JSON.stringify({ title: "Ada" }), 1, uid, "2026-03-01 08:00:00", 7);
  const plain = await database("Aufgaben", [
    { id: "title", name: "Aufgabe", type: "text" },
    { id: "who", name: "Wer", type: "relation", relationPage: people },
  ] as Field[]);
  const slim = (await relatedForView(ana, { id: plain, workspace_id: wid, kind: "database" } as never)).related[people][0] as unknown as Record<string, unknown>;
  assert.deepEqual(slim.cells, { title: "Ada" });
  for (const gone of ["created_at", "updated_at", "created_by", "number", "recurrence", "cover"]) assert.ok(!(gone in slim), gone);
  for (const kept of ["id", "page_id", "icon", "access", "role"]) assert.ok(kept in slim, kept);
  const fields = [
    { id: "title", name: "Aufgabe", type: "text" },
    { id: "who", name: "Wer", type: "relation", relationPage: people },
    { id: "since", name: "Seit", type: "rollup", relationField: "who", rollupField: "joined", aggregate: "earliest_date" },
  ] as Field[];
  const rolled = await database("Aufgaben mit Rollup", fields);
  const view = await relatedForView(ana, { id: rolled, workspace_id: wid, kind: "database" } as never);
  const full = view.related[people][0] as unknown as Record<string, unknown>;
  assert.equal(full.created_at, "2026-03-01 08:00:00");
  assert.ok(!("number" in full));
  const cells = computedCells({ id: "t", page_id: rolled, cells: { who: [person] } } as never, fields, view.related, view.relatedSchemas);
  assert.match(String(cells.since), /^2026-03-01T08:00:00/);
});
