// "Rückgängig" for many records and pages in one command (lib/undo-batch.ts):
// each step with the rights and version checks of its own command, what is
// refused left out and counted, all in one transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bootstrap, Identity, Row } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-undo-batch-"));
const { all, id, one, run, transaction } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { undoFor } = await import("../lib/undo");
const { undoBatch } = await import("../lib/undo-batch");
const { commandOverlay } = await import("../lib/optimistic-commands");
const { UNDO_STEPS_MAX } = await import("../lib/bulk-limits");
const { tick, watchChanges } = await import("../lib/workspace-live");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna"),
  ben = await person("Ben"),
  vera = await person("Vera");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, vera.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (title: string, kind = "document", parentId?: string) =>
  ((await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind, ...(parentId ? { parentId } : {}) })) as { id: string }).id;
async function database(count: number) {
  const db = await page("Aufgaben", "database");
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  await command(anna, {
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "tags", name: "Art", type: "multiselect", options: ["A", "B"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const ids: string[] = [];
  for (let i = 0; i < count; i++)
    ids.push(((await command(anna, { action: "row.create", pageId: db, cells: { title: `Zeile ${i}`, ...(i % 2 ? { state: "Offen" } : {}) } })) as { id: string }).id);
  return { db, ids };
}
const rowsOf = async (db: string) => (await all<{ id: string; version: number; cells: string }>("SELECT id,version,cells FROM rows WHERE page_id=? ORDER BY position,id", db)).map((r) => ({ ...r, version: Number(r.version), cells: JSON.parse(r.cells) as Record<string, unknown> }));
const picked = async (db: string) => (await rowsOf(db)).map((r) => ({ id: r.id, version: r.version }));
type Answer = { done: number; skipped: number; reason?: string };
const undo = async (who: Identity, steps: unknown[]) => (await command(who, { action: "undo.batch", steps })) as Answer;

test("a bulk change comes back with its old values, also where there were none and for records not loaded", async () => {
  const { db, ids } = await database(4);
  const b = { action: "rows.bulk", pageId: db, operation: "update", rows: await picked(db), cells: { state: "Fertig", done: true, tags: ["B"] } };
  const before = await rowsOf(db);
  const result = await command(ben, b);
  assert.ok((await rowsOf(db)).every((r) => r.cells.state === "Fertig" && r.cells.done === true));
  // This browser has only the first record.
  const loaded = { boot: {} as Bootstrap, data: { page: { id: db }, rows: before.slice(0, 1) as unknown as Row[] } as never };
  const plan = undoFor(b, loaded, null, result)!;
  assert.match(plan.message, /^4 Einträge geändert/);
  // Changed by somebody else since: stays as it is now.
  const third = (await rowsOf(db)).find((r) => r.id === ids[2])!;
  await command(anna, { action: "row.update", pageId: db, rowId: third.id, version: third.version, cells: { state: "" } });
  // Another property of a record not loaded: no conflict.
  const fourth = (await rowsOf(db)).find((r) => r.id === ids[3])!;
  await command(anna, { action: "row.update", pageId: db, rowId: fourth.id, version: fourth.version, cells: { title: "Neuer Name" } });
  const steps = plan.commands({ boot: {} as Bootstrap, data: null });
  assert.equal(steps.length, 4);
  const answer = await undo(ben, steps);
  assert.equal(answer.done, 3);
  assert.equal(answer.skipped, 1);
  assert.match(answer.reason!, /wurde geändert/);
  for (const r of await rowsOf(db)) {
    const old = before.find((o) => o.id === r.id)!;
    assert.equal(r.cells.title, r.id === fourth.id ? "Neuer Name" : old.cells.title);
    if (r.id === third.id) assert.deepEqual([r.cells.state, r.cells.done], ["", true]);
    else assert.deepEqual([r.cells.state || "", r.cells.done ?? false, r.cells.tags ?? []], [old.cells.state || "", false, []]);
  }
});

test("deleted records come back together; one restored before does not hold up the others", async () => {
  const { db, ids } = await database(5);
  await command(ben, { action: "rows.bulk", pageId: db, operation: "delete", rows: await picked(db) });
  await command(ben, { action: "row.trash.restore", trashId: ids[1] });
  const told = new Set<string>();
  const stop = watchChanges(({ pages }) => pages.forEach((p) => told.add(p)));
  await tick();
  told.clear();
  const answer = await undo(ben, ids.map((trashId) => ({ action: "row.trash.restore", trashId })));
  assert.deepEqual([answer.done, answer.skipped], [4, 1]);
  assert.deepEqual(new Set((await rowsOf(db)).map((r) => r.id)), new Set(ids));
  assert.equal(((await pageData(ben, db)) as unknown as { rows: Row[] }).rows.length, 5);
  // Whoever has the database open hears of it.
  for (let i = 0; i < 200 && !told.has(db); i++) {
    await new Promise((r) => setTimeout(r, 10));
    await tick();
  }
  stop();
  assert.ok(told.has(db));
});

test("whoever has the database open hears of it once all of it is stored", async () => {
  const { db } = await database(2);
  const told = new Set<string>();
  const stop = watchChanges(({ pages }) => pages.forEach((p) => told.add(p)));
  const later: (() => unknown)[] = [];
  const steps = (await rowsOf(db)).map((r) => ({ action: "row.update", pageId: db, rowId: r.id, version: r.version, cells: { state: "Fertig" } }));
  await transaction(async () => await undoBatch(ben, { steps }, later));
  // What the steps said on their way may be from before the commit.
  await new Promise((r) => setTimeout(r, 50));
  await tick();
  told.clear();
  for (const run of later) await run();
  for (let i = 0; i < 200 && !told.has(db); i++) {
    await new Promise((r) => setTimeout(r, 10));
    await tick();
  }
  stop();
  assert.ok(told.has(db));
});

test("no step does more than the person may; refused throughout, the refusal is the answer", async () => {
  const { db, ids } = await database(2);
  const doc = await page("Eigenes");
  await command(anna, { action: "rows.bulk", pageId: db, operation: "delete", rows: await picked(db) });
  await command(anna, { action: "page.delete", pageId: doc });
  for (const steps of [ids.map((trashId) => ({ action: "row.trash.restore", trashId })), [{ action: "page.restore", pageId: doc }]])
    await assert.rejects(undo(vera, steps), (e: { status?: number }) => e.status === 403 || e.status === 404);
  assert.equal((await rowsOf(db)).length, 0);
  // Mixed: what the person may not do stays undone, the rest is undone.
  const mine = (await database(1)).db;
  const [row] = await rowsOf(mine);
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  const answer = await undo(ben, [{ action: "row.trash.restore", trashId: ids[0] }, { action: "row.update", pageId: mine, rowId: row.id, version: row.version, cells: { state: "Fertig" } }]);
  assert.deepEqual([answer.done, answer.skipped], [1, 1]);
  assert.equal((await rowsOf(db)).length, 0);
  // Only what takes something back, and not without end.
  await assert.rejects(undo(anna, [{ action: "page.delete", pageId: mine }]));
  await assert.rejects(undo(anna, [{ action: "undo.batch", steps: [] }]));
  await assert.rejects(undo(anna, Array.from({ length: UNDO_STEPS_MAX + 1 }, () => ({ action: "page.restore", pageId: doc }))));
});

test("pages moved or deleted together go back together", async () => {
  const [a, b, c, target] = [await page("A"), await page("B"), await page("C"), await page("Ziel")];
  const state = async () => ({ boot: await bootstrap(anna, wid), data: null }) as never;
  const order = async () => (await bootstrap(anna, wid)).pages.filter((p) => !p.deleted_at && p.parent_id === null && [a, b, c, target].includes(p.id)).sort((x, y) => x.position - y.position).map((p) => p.id);
  const was = await order();
  const before = await state();
  const move = { action: "pages.bulk", workspaceId: wid, operation: "move", pageIds: [a, b], parentId: target };
  const plan = undoFor(move, before, null, await command(anna, move))!;
  assert.deepEqual(await order(), was.filter((p) => p !== a && p !== b));
  assert.deepEqual([(await undo(anna, plan.commands(before))).done, await order()], [2, was]);
  const gone = { action: "pages.bulk", workspaceId: wid, operation: "delete", pageIds: [a, c] };
  const back = undoFor(gone, before, null, await command(anna, gone))!;
  assert.equal((await undo(anna, back.commands(before))).skipped, 0);
  assert.deepEqual(await order(), was);
});

test("the values are on screen at once", () => {
  const rows = ["a", "b", "c"].map((rid) => ({ id: rid, cells: { state: "Fertig", title: rid }, version: 2 }));
  const overlay = commandOverlay({ action: "undo.batch", steps: [{ action: "row.update", pageId: "db", rowId: "a", cells: { state: "Offen" } }, { action: "row.update", pageId: "db", rowId: "c", cells: { state: "" } }] }, { userId: "u", userName: "U", data: null })!;
  const shown = overlay.page!({ page: { id: "db" }, rows } as never) as unknown as { rows: typeof rows };
  assert.deepEqual(shown.rows.map((r) => r.cells.state), ["Offen", "Fertig", ""]);
});
