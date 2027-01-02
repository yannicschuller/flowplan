// A record's title outside the app's views (lib/record-title.ts): people by
// name, dates and numbers in their format – never what the cell stores.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-title-"));
const { one, run, id, all } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database } = await import("../lib/api");
const { buildNotice, dueItems } = await import("../lib/notification-events");
const { processPageReminders } = await import("../lib/page-reminders");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(uid, "Agentur");
const spaceId = (await bootstrap(anna, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>) => (await command(anna, input)) as { id: string; reminder: { title: string } };

for (const [type, value, shown, more] of [
  ["person", uid, "Anna", {}],
  ["date", "2026-12-01", "1. Dez. 2026", {}],
  ["number", 1234.5, "1.234,50\u00a0€", { format: "eur" }],
  ["text", "Angebot", "Angebot", {}],
] as const)
  test(`a ${type} as the title: notices, due items and reminders`, async () => {
    const db = (await act({ action: "page.create", workspaceId: wid, spaceId, title: `DB ${type}`, kind: "database" })).id;
    const d = await database(db);
    await act({ action: "database.update", pageId: db, version: d.version, fields: [{ id: "title", name: "Wer", type, ...more }, { id: "due", name: "Fällig", type: "date" }], views: [{ ...d.views[0], filters: [], sorts: [] }] });
    const row = (await act({ action: "row.create", pageId: db, cells: { title: value, due: "2026-12-02" } })).id;
    assert.equal((await buildNotice("row.created", { pageId: db, rowId: row }, "Anna", anna, "de")).title, shown);
    assert.deepEqual((await dueItems(wid, db, "2026-12-28", 10, anna)).map((item) => item.title), [shown]);
    assert.equal((await act({ action: "pageReminder.set", pageId: db, rowId: row, at: Date.now() + 60_000 })).reminder.title, shown);
    await processPageReminders(Date.now() + 200_000);
    const [{ body }] = await all<{ body: string }>("SELECT body FROM notifications WHERE row_id=?", row);
    assert.ok(body.includes(shown) && (type === "text" || !body.includes(String(value))), body);
    assert.ok(await one("SELECT 1 FROM rows WHERE id=?", row));
  });

const create = async (title: string, more = {}) => (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind: "database", ...more })).id;
const define = async (pageId: string, fields: Record<string, unknown>[]) => {
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields, views: [{ ...d.views[0], filters: [], sorts: [] }] });
};

test("a person as the title: lists, links, exports, their import and public pages never show the id (#2081)", async () => {
  const { crossRecords } = await import("../lib/cross-records");
  const { recordParents } = await import("../lib/record-pages");
  const { labelsFor } = await import("../lib/link-labels-server");
  const { searchWorkspace, recentlyVisited } = await import("../lib/search-index");
  const { exportMarkdown } = await import("../lib/markdown-export");
  const { importMarkdownRecords } = await import("../lib/markdown-records");
  const { collectExportContent } = await import("../lib/export-content");
  const { publicTitles } = await import("../lib/shared-content");
  const { readExportZip } = await import("./helpers/read-export-zip");
  const team = await create("Team");
  await define(team, [
    { id: "title", name: "Wer", type: "person" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    { id: "due", name: "Fällig", type: "date" },
  ]);
  const row = (await act({ action: "row.create", pageId: team, cells: { title: uid, status: "Offen", due: "2026-12-02" } })).id;
  const visits = await create("Termine");
  await define(visits, [{ id: "title", name: "Name", type: "text" }, { id: "who", name: "Mit", type: "relation", relationPage: team }]);
  await act({ action: "row.create", pageId: visits, cells: { title: "Übergabe", who: [row] } });

  // The sidebar's favourites and the way to a page below the record.
  await act({ action: "favorite.row", pageId: team, rowId: row, value: true });
  const boot = (await bootstrap(anna, wid)) as unknown as { favoriteRows: { rowId: string; title: string }[] };
  assert.equal(boot.favoriteRows.find((f) => f.rowId === row)?.title, "Anna");
  const below = (await act({ action: "page.create", workspaceId: wid, spaceId, title: "Notiz", kind: "document", parentId: team, parentRowId: row })).id;
  const pages = (await all("SELECT * FROM pages WHERE id IN (?,?)", team, below)) as never[];
  assert.deepEqual((await recordParents(anna, pages)).map((p) => p.title), ["Anna"]);
  // My tasks, search, the label of a link to the record.
  const tasks = (await crossRecords(anna, wid, { databases: [team], mine: false, open: false })) as unknown as { records: { title: string }[] };
  assert.deepEqual(tasks.records.map((r) => r.title), ["Anna"]);
  const hits = await searchWorkspace(anna, wid, "Offen");
  assert.equal(hits.find((h) => h.rowId === row)?.title, "Anna");
  await run("INSERT INTO search_visits(user_id,page_id,row_id,visits,last_at) VALUES(?,?,?,'[]',?)", uid, team, row, Date.now());
  assert.equal((await recentlyVisited(anna, wid)).find((visit) => visit.rowId === row)?.title, "Anna");
  const html = await labelsFor(anna, `<p><a href="/#page=${team}&amp;row=${row}">Eintrag</a></p>`);
  assert.doesNotMatch(html, new RegExp(`>[^<]*${uid}`));

  // Files: the record's own, its name, the relation to it – and back again.
  const entries = await readExportZip((await exportMarkdown(anna, { pageId: team, format: "zip", includeSubpages: false })).bytes);
  const file = [...entries.keys()].find((name) => name.startsWith(`records/`) && name.endsWith(`${row}.md`))!;
  assert.match(file, /\/Anna-/);
  const text = entries.get(file)!.toString("utf8");
  assert.match(text, /^title: "?Anna"?$/m);
  assert.doesNotMatch(text, new RegExp(uid));
  const linked = await readExportZip((await exportMarkdown(anna, { pageId: visits, format: "zip", includeSubpages: false })).bytes);
  for (const [name, bytes] of linked) if (name.endsWith(".md")) assert.doesNotMatch(bytes.toString("utf8"), new RegExp(uid), name);
  const content = JSON.stringify((await collectExportContent(anna, { pageId: visits, format: "pdf" } as never)) as unknown);
  assert.doesNotMatch(content.replaceAll(`"created_by":"${uid}"`, "").replaceAll(`"updated_by":"${uid}"`, ""), new RegExp(`"(title|text)":"[^"]*${uid}`));
  const copy = await create("Team, Kopie");
  await define(copy, [{ id: "title", name: "Wer", type: "person" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] }]);
  assert.equal((await importMarkdownRecords(anna, copy, new Map([["records/anna.md", Buffer.from(text)]]))).created, 1);
  assert.equal(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", copy))!.cells).title, uid);

  // On a published page people are no names: the record goes untitled there.
  const fields = (await database(team)).fields;
  assert.equal(publicTitles(fields, { t: (de) => de })({ title: uid }), "");
  assert.equal(publicTitles([{ id: "title", name: "Name", type: "text" }], { t: (de) => de })({ title: "Angebot" }), "Angebot");
});

test("a person or a linked record as the title: what is written, captured and handed on never holds the id (#2081)", async () => {
  const { formatFor } = await import("../lib/record-template-apply");
  const { captureRecordsOf } = await import("../lib/capture-fields");
  const { captureEntry } = await import("../lib/capture-entries");
  const { widgetTaskDetails } = await import("../lib/widget-task-context");
  const { widgetsData } = await import("../lib/mobile-widgets");
  const { searchTimeTargets } = await import("../lib/time-targets");
  const { itemOf } = await import("../lib/inbox-sort");
  const { remindOfNewTask } = await import("../lib/personal-tasks");
  const { boardPicture } = await import("../lib/whiteboard-picture");
  const status = { id: "status", name: "Status", type: "select", options: ["Wartet", "Erledigt"] };
  const time = { id: "spent", name: "Zeit", type: "time" };
  // People; orders, one of them private; visits titled by an order; tasks
  // linked to a person and to a visit.
  const people = await create("Leute");
  await define(people, [{ id: "title", name: "Wer", type: "person" }, status, time]);
  const orders = await create("Aufträge");
  await define(orders, [{ id: "title", name: "Name", type: "text" }]);
  const visits = await create("Besuche");
  await define(visits, [{ id: "title", name: "Auftrag", type: "relation", relationPage: orders }, status, time]);
  const tasks = await create("Aufgaben");
  await define(tasks, [{ id: "title", name: "Name", type: "text" }, { id: "who", name: "Mit", type: "relation", relationPage: people }, { id: "visit", name: "Besuch", type: "relation", relationPage: visits }]);
  const add = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id;
  const person = await add(people, { title: uid, status: "Wartet" });
  const order = await add(orders, { title: "Umbau" }),
    secret = await add(orders, { title: "Übernahme" });
  await run("UPDATE rows SET access='private' WHERE id=?", secret);
  const visit = await add(visits, { title: [order], status: "Wartet" }),
    hushed = await add(visits, { title: [secret] });
  const page = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const fields = async (pageId: string) => (await database(pageId)).fields as Field[];

  // {{properties}} of a template, written with the rights of who applies it.
  const text = formatFor(anna, "UTC");
  assert.deepEqual(await text.relation!({ relationPage: people } as Field, [person]), ["Anna"]);
  assert.deepEqual(await text.relation!({ relationPage: visits } as Field, [visit]), ["Umbau"]);

  // Quick capture: the records of a relation, found by name, and the target.
  const offered = async (field: string, q = "") => (await captureRecordsOf(anna, await page(tasks), { field, q })).records.map((r) => r.title).sort();
  assert.deepEqual(await offered("who", "ann"), ["Anna"]);
  assert.deepEqual(await offered("who", uid.slice(0, 8)), []);
  assert.deepEqual(await offered("visit"), ["Umbau", "Übernahme"].sort());
  assert.equal((await captureEntry(anna, people, person)).title, "Anna");

  // Time tracking's search and the inbox to sort; the AI gets no linked record.
  assert.deepEqual((await searchTimeTargets(anna, wid, "Wartet")).map((t) => t.title).sort(), ["Anna", "Umbau"]);
  const stored = async (rowId: string) => (await one<Parameters<typeof itemOf>[3]>("SELECT id,cells,version,created_at,content FROM rows WHERE id=?", rowId))!;
  assert.equal((await itemOf(anna, await page(people), await fields(people), await stored(person))).title, "Anna");
  assert.equal((await itemOf(anna, await page(visits), await fields(visits), await stored(visit))).title, "Umbau");
  assert.equal((await itemOf(null, await page(visits), await fields(visits), await stored(visit))).title, "");

  // The widgets of the apps: the line under a task and the inbox. They name
  // no private record a title links to.
  const context = async (cells: Record<string, unknown>) => (await widgetTaskDetails(anna, [{ source: "row", pageId: tasks, rowId: await add(tasks, { title: "Anrufen", ...cells }) }]))[0].context?.title;
  assert.equal(await context({ who: [person] }), "Anna");
  assert.equal(await context({ visit: [visit] }), "Umbau");
  assert.equal(await context({ visit: [hushed] }), "Nicht verfügbar");
  for (const [pageId, rowId] of [[people, person], [visits, hushed]])
    await run("INSERT INTO notifications(id,user_id,body,page_id,row_id,kind) VALUES(?,?,?,?,?,'comment')", id(), uid, "Neuer Kommentar", pageId, rowId);
  const [inbox] = (await widgetsData(anna, { today: "2026-12-10", zone: "UTC", widgets: [{ kind: "inbox", config: { max: 10 } }] })).widgets as unknown as { data: { items: { title: string; link: string }[] } }[];
  const heading = (rowId: string) => inbox.data.items.find((i) => i.link.includes(rowId))?.title;
  assert.deepEqual([heading(person), heading(hushed)], ["Anna", "Nicht verfügbar"]);

  // A note of a meeting and the reminder of a new task.
  const journal = await create("Journal", { kind: "document" }),
    day = id();
  await run("UPDATE pages SET kind='journal' WHERE id=?", journal);
  await run("INSERT INTO pages(id,workspace_id,space_id,parent_id,title,journal_date,created_by) VALUES(?,?,?,?,?,?,?)", day, wid, spaceId, journal, "2026-12-10", "2026-12-10", uid);
  const note = (await act({ action: "meeting.note", pageId: day, event: { start: "2026-12-10", pageId: people, rowId: person } })).id;
  assert.match((await page(note)).title, /^Anna – /);
  await remindOfNewTask(anna, { pageId: people, rowId: person, target: "database" }, new Date(Date.now() + 86_400_000).toISOString().slice(0, 16), "UTC");
  assert.equal((await one<{ note: string }>("SELECT note FROM page_reminders WHERE row_id=?", person))!.note, "Anna");

  // A whiteboard as a picture: the card reads like one of a record with that
  // text, and a private linked record is not named.
  const twin = await create("Leute"),
    other = await create("Besuche");
  const drawn = async (pageId: string, rowId: string) => (await boardPicture(anna, [{ id: "card", type: "card", x: 0, y: 0, w: 260, h: 110, z: 1, pageId, rowId } as never], { width: 400 }))!.bytes;
  assert.ok((await drawn(people, person)).equals(await drawn(twin, await add(twin, { title: "Anna" }))), "the person's name");
  assert.ok((await drawn(visits, visit)).equals(await drawn(other, await add(other, { title: "Umbau" }))), "the linked record's title");
  assert.ok((await drawn(visits, hushed)).equals(await drawn(other, await add(other, { title: "Nicht verfügbar" }))), "nothing of a private one");
});
