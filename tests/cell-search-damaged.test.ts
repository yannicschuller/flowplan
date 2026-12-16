// Damaged entries in a database's cell index (modules/databases/cell-search.ts):
// a state that no longer parses still lets the cleanup remove the entries
// when the page stops being an indexed database, and a damaged entry hands
// the search to the scan over the records instead of skipping that record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Page } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-cell-search-damaged-"));
const { id, run, one } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { searchCells, syncCellSearch } = await import("../modules/databases/cell-search");
const { createdResult } = await import("./helpers/created-result");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(ana.id, "Suche");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const fields = [{ id: "title", name: "Name", type: "text" }] satisfies Field[];
async function database(title: string, names: string[]) {
  const pid = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  for (const [i, name] of names.entries()) await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: name }), i, ana.id);
  return pid;
}
const entries = async (pid: string) => Number((await one<{ n: number }>("SELECT count(*) AS n FROM cell_search WHERE page_id=?", pid))?.n ?? 0);

test("a page that stops being a database loses its entries, also with a damaged state", async () => {
  const pid = await database("Kunden", ["Zebra AG", "Ökowerk"]);
  assert.ok(await syncCellSearch(pid));
  assert.equal(await entries(pid), 3);
  await run("UPDATE cell_search SET text=? WHERE page_id=? AND row_id=''", JSON.stringify({ seq: 1, fields: { title: 2 } }), pid);
  await run("UPDATE pages SET kind='page' WHERE id=?", pid);
  assert.equal(await syncCellSearch(pid), null);
  assert.equal(await entries(pid), 0);
});

test("a damaged entry hands the search to the records", async () => {
  const pid = await database("Aufträge", ["Zebra AG", "Ökowerk"]);
  assert.ok(await syncCellSearch(pid));
  await run("UPDATE cell_search SET fields=? WHERE page_id=? AND row_id<>''", JSON.stringify(["title", 2]), pid);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
  assert.equal(await searchCells(page, fields, new Set(), "zebra"), null);
});

test("an entry with fewer names than texts hands the search to the records", async () => {
  const pid = await database("Projekte", ["Zebra AG"]);
  assert.ok(await syncCellSearch(pid));
  await run("UPDATE cell_search SET fields=? WHERE page_id=? AND row_id<>''", "[]", pid);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
  assert.equal(await searchCells(page, fields, new Set(), "zebra"), null);
});
