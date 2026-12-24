import { test } from "node:test";
import { sqliteOnly } from "./helpers/backend";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatementSync } from "node:sqlite";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-drain-"));
const { all, one, run, id, db: sqlite, refreshPlannerStatistics } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { searchWorkspace, refreshSearchIndex, drainSearchIndex } = await import("../modules/search/search-index");

// A large backlog (an import) is indexed in batches between other work;
// a search refreshes only part of it itself (modules/search/search-index.ts).

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Drain", "drain@example.test");
const owner: Identity = { id: uid, name: "Drain", email: "drain@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Index");
const space = (await bootstrap(owner, wid)).spaces[0];
const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Import", kind: "database" })).id;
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
  // Up to 200 entries right away (#383); the rest follows in the background.
  await searchWorkspace(owner, wid, "Lieferung");
  assert.equal(await backlog(), 1300);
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
  // On the prototype: statements are kept prepared (modules/platform/db.ts).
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
