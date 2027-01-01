// A record's title outside the app's views (lib/record-title.ts): people by
// name, dates and numbers in their format – never what the cell stores.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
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
  const create = async (title: string, more = {}) => (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind: "database", ...more })).id;
  const define = async (pageId: string, fields: Record<string, unknown>[]) => {
    const d = await database(pageId);
    await act({ action: "database.update", pageId, version: d.version, fields, views: [{ ...d.views[0], filters: [], sorts: [] }] });
  };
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
