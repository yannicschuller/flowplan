import { test } from "node:test";
import { sqliteOnly } from "./helpers/backend";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatementSync } from "node:sqlite";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-drain-"));
const { all, one, run, id, db: sqlite, refreshPlannerStatistics } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database } = await import("../lib/api");
const { searchWorkspace, refreshSearchIndex, drainSearchIndex, processSearchIndex } = await import("../lib/search-index");
const { dbContext } = await import("../lib/db-driver/context");

// A large backlog (an import) is indexed in batches between other work;
// a search refreshes only part of it itself (lib/search-index.ts).

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Drain", "drain@example.test");
const owner = { id: uid, name: "Drain", email: "drain@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Index");
const space = (await bootstrap(owner, wid)).spaces[0];
const db = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Import", kind: "database" })) as { id: string }).id;
await command(owner, {
  action: "database.update",
  pageId: db,
  version: (await database(db)).version,
  fields: [
    { id: "title", name: "Name", type: "text" },
    { id: "note", name: "Notiz", type: "text" },
  ],
  views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
});
const backlog = async () => Number((await one<{ n: number }>("SELECT count(*) n FROM search_dirty"))?.n);
const entries = async (rowId: string) => Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE row_id=?", rowId))?.n);

// SQLite's FTS5 content table; Postgres keeps the index as a plain table.
test("the index finds its entries by page and key through the content table", { skip: sqliteOnly }, async () => {
  assert.ok(await one("SELECT 1 FROM sqlite_master WHERE type='index' AND name='search_index_key'"));
  const plan = (await all<{ detail: string }>(
    "EXPLAIN QUERY PLAN SELECT id FROM search_index_content WHERE c0=? AND c1=?",
    "a",
    "b",
  )).map((p) => p.detail);
  assert.ok(plan.some((d) => d.includes("search_index_key")), plan.join("; "));
});

test("a search refreshes a large backlog in part and the drain finishes it", async () => {
  await refreshSearchIndex();
  await drainSearchIndex();
  assert.equal(await backlog(), 0);
  await command(owner, {
    action: "rows.import",
    pageId: db,
    rows: Array.from({ length: 1500 }, (_, i) => ({ title: `Lieferung ${i}`, note: i === 1499 ? "Zollpapiere" : "" })),
  });
  assert.equal(await backlog(), 1500);
  // At least 50 and up to 200 entries right away (#383), as many as fit in
  // its time, with a turn of the event loop between the batches; the rest
  // follows in the background.
  let turns = 0;
  const turn = () => void (turns++, (next = setImmediate(turn)));
  let next = setImmediate(turn);
  await searchWorkspace(owner, wid, "Lieferung");
  clearImmediate(next);
  const left = await backlog();
  assert.ok(left <= 1450 && left >= 1300, `${left} left`);
  assert.ok(turns > 0, "others get their turn");
  await drainSearchIndex();
  assert.equal(await backlog(), 0);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE page_id=? AND row_id<>''", db))?.n), 1500);
  assert.equal((await searchWorkspace(owner, wid, "Zollpapiere"))[0]?.title, "Lieferung 1499");
});

test("an edited record keeps one entry with the new text", async () => {
  const row = (await one<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? ORDER BY number LIMIT 1", db))!;
  await command(owner, { action: "row.update", pageId: db, rowId: row.id, version: row.version, cells: { note: "Frachtbrief" } });
  assert.equal((await searchWorkspace(owner, wid, "Frachtbrief"))[0]?.rowId, row.id);
  assert.equal(await entries(row.id), 1);
  await command(owner, { action: "row.delete", pageId: db, rowId: row.id });
  await refreshSearchIndex();
  assert.equal(await entries(row.id), 0);
  assert.deepEqual(await searchWorkspace(owner, wid, "Frachtbrief"), []);
});

// Damaged JSON of a faulty restore: the batch with it failed again and again,
// and with it every search of the instance.
test("a record that cannot be indexed is left out and named once, the others go on", async () => {
  const add = async (title: string) => ((await command(owner, { action: "row.create", pageId: db, cells: { title } })) as { id: string }).id;
  const broken = await add("Kaputtmacher");
  await refreshSearchIndex();
  assert.equal(await entries(broken), 1);
  const before = await add("Vorläufer"),
    page = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Nachzügler", kind: "document" })) as { id: string }).id;
  await run("UPDATE rows SET cells='{broken' WHERE id=?", broken);
  const errors: string[] = [];
  const log = console.error;
  console.error = (...args: unknown[]) => void errors.push(String(args[0]));
  try {
    assert.equal((await searchWorkspace(owner, wid, "Vorläufer"))[0]?.rowId, before);
    assert.equal((await searchWorkspace(owner, wid, "Nachzügler"))[0]?.id, page);
    assert.deepEqual(await searchWorkspace(owner, wid, "Kaputtmacher"), [], "what it said before does not stay");
    await drainSearchIndex();
  } finally {
    console.error = log;
  }
  assert.equal(errors.filter((e) => e.includes(broken)).length, 1, errors.join("\n"));
  assert.equal(await backlog(), 0);
  // Repaired, it is found again.
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Repariert" }), broken);
  assert.equal((await searchWorkspace(owner, wid, "Repariert"))[0]?.rowId, broken);
});

test("when the index cannot be written the search answers from what it has and keeps the marks", async () => {
  const row = ((await command(owner, { action: "row.create", pageId: db, cells: { title: "Wartender" } })) as { id: string }).id;
  // As a full disk or a lost connection would: every entry fails.
  await run("ALTER TABLE ai_embed_dirty RENAME TO ai_embed_dirty_away");
  await run("INSERT INTO search_dirty VALUES(?,'') ON CONFLICT DO NOTHING", db);
  const log = console.error;
  console.error = () => {};
  try {
    assert.ok((await searchWorkspace(owner, wid, "Zollpapiere")).length);
    assert.ok(await one("SELECT 1 FROM search_dirty WHERE page_id=? AND row_id=''", db), "still marked");
  } finally {
    console.error = log;
    await run("ALTER TABLE ai_embed_dirty_away RENAME TO ai_embed_dirty");
  }
  assert.equal((await searchWorkspace(owner, wid, "Wartender"))[0]?.rowId, row);
  await drainSearchIndex();
  assert.equal(await backlog(), 0);
});

test("a database that gives no connection for a moment takes no entry out of the index", async () => {
  const row = ((await command(owner, { action: "row.create", pageId: db, cells: { title: "Beständiger" } })) as { id: string }).id;
  await refreshSearchIndex();
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Beständiger", note: "Nachtrag" }), row);
  // The batch and the entry by itself find none, what follows does.
  const { beforeCommit } = dbContext.hooks;
  let refused = 0;
  dbContext.hooks.beforeCommit = async (...args) => {
    if (refused++ < 2) throw new Error("timeout exceeded when trying to connect");
    await beforeCommit?.(...args);
  };
  const log = console.error;
  console.error = () => {};
  try {
    assert.equal((await searchWorkspace(owner, wid, "Beständiger"))[0]?.rowId, row);
  } finally {
    console.error = log;
    dbContext.hooks.beforeCommit = beforeCommit;
  }
  assert.ok(refused >= 2);
  assert.equal((await searchWorkspace(owner, wid, "Nachtrag"))[0]?.rowId, row);
});

test("two who index the same entries at the same time leave one of each", async () => {
  await drainSearchIndex();
  await command(owner, { action: "rows.import", pageId: db, rows: Array.from({ length: 20 }, (_, i) => ({ title: `Doppelgänger ${i}` })) });
  await Promise.all([processSearchIndex(), processSearchIndex(), processSearchIndex()]);
  assert.equal(await backlog(), 0);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE title LIKE 'Doppelgänger %'"))?.n), 20);
});

test("drains running at the same time share one pass", async () => {
  await command(owner, { action: "rows.import", pageId: db, rows: Array.from({ length: 300 }, (_, i) => ({ title: `Nachschub ${i}` })) });
  const first = drainSearchIndex(),
    second = drainSearchIndex();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(await backlog(), 0);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE title LIKE 'Nachschub %'"))?.n), 300);
});

// An import into a new instance (6,000 pages): each new entry cost a DELETE
// on the index, and the planner knew FTS5's own table as empty and read all
// of it each time – the server was busy for minutes.
test("new entries are added without a DELETE on the index", { skip: sqliteOnly }, async () => {
  await command(owner, { action: "rows.import", pageId: db, rows: Array.from({ length: 50 }, (_, i) => ({ title: `Neuzugang ${i}` })) });
  // On the prototype: statements are kept prepared (lib/db.ts).
  const statements: string[] = [];
  const execute = StatementSync.prototype.run;
  StatementSync.prototype.run = function (this: StatementSync, ...args: Parameters<typeof execute>) {
    statements.push(this.sourceSQL);
    return execute.apply(this, args);
  } as typeof execute;
  try {
    await drainSearchIndex();
  } finally {
    StatementSync.prototype.run = execute;
  }
  assert.equal(await backlog(), 0);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE title LIKE 'Neuzugang %'"))?.n), 50);
  assert.ok(statements.some((s) => s.startsWith("INSERT INTO search_index(")), "the statements are seen");
  assert.deepEqual(statements.filter((s) => /^DELETE FROM search_index\b/.test(s)), []);
});

test("FTS5's own tables are read by key, whatever the statistics said", { skip: sqliteOnly }, async () => {
  // As an instance opened for the first time has them.
  sqlite().exec("UPDATE sqlite_stat1 SET stat='2' WHERE tbl IN ('search_index_data','cell_search_data'); ANALYZE sqlite_schema");
  const plan = async (table: string) =>
    (await all<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE id>=? AND id<=?`, 1, 2)).map((p) => p.detail).join("; ");
  assert.match(await plan("search_index_data"), /^SCAN/, "the case this guards against");
  await refreshPlannerStatistics();
  for (const table of ["search_index_data", "cell_search_data"]) assert.match(await plan(table), /^SEARCH .*INTEGER PRIMARY KEY/, table);
});

// Two processes on PostgreSQL set up the index of a new or restored instance
// at the same moment: the second one's search failed on the marker and
// answered from an empty index.
test("several who set up the index at once leave it to one, and each finds everything", async () => {
  await drainSearchIndex();
  const before = await one("SELECT count(*) n FROM search_index");
  await run("DELETE FROM search_meta");
  await run("DELETE FROM search_state");
  const errors: unknown[][] = [];
  const error = console.error;
  console.error = (...args) => void errors.push(args);
  try {
    await Promise.all(Array.from({ length: 4 }, () => processSearchIndex()));
    await drainSearchIndex();
  } finally {
    console.error = error;
  }
  assert.deepEqual(errors, []);
  assert.equal(await backlog(), 0);
  assert.deepEqual(await one("SELECT count(*) n FROM search_index"), before);
});
