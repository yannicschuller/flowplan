// A study view's filter on a property hidden from the person (a field read
// rule, e.g. owners only) treats that property as empty – as the regular
// database query does – so the flashcards tell nothing about its values.
// And database.update leaves out new conditions on hidden properties
// while keeping the ones a view already had.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Filter, Identity, Page, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-study-hidden-filter-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { visibleFields } = await import("../modules/database-model/visible-fields");
const { queryDatabaseRows } = await import("../modules/databases/database-query");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const zone = "Europe/Berlin";
const cards = z.object({ cards: z.array(z.object({ rowId: z.string() })) });
const rowIds = (r: Awaited<ReturnType<typeof command>>) => [...new Set(cards.parse(r).cards.map((c) => c.rowId))].sort();

test("study views do not filter on properties hidden from the person", async () => {
  const owner = await person("owner"),
    editor = await person("editor"),
    viewer = await person("viewer");
  const wid = await createWorkspace(owner.id, "Kurs");
  const boot = await bootstrap(owner, wid);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, viewer.id, "viewer");
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Deck" })).id;
  let db = await database(pageId);
  const ownerFilter: Filter = { field: "secret", op: "eq", value: "on-exam" };
  await command(owner, {
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Front", type: "text" },
      { id: "back", name: "Back", type: "text" },
      { id: "secret", name: "Exam", type: "text", access: { read: "owners" } },
    ],
    views: [
      { id: "all", name: "All", type: "study", filters: [], sorts: [] },
      { id: "exam", name: "Exam", type: "study", filters: [ownerFilter], sorts: [] },
    ],
  });
  await command(owner, { action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "back" } } });
  const ids: Record<string, string> = {};
  for (const [front, secret] of [["Q1", "on-exam"], ["Q2", "skip"], ["Q3", "on-exam"], ["Q4", "skip"]])
    ids[front] = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: front, back: "A", secret } })).id;
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const exam = [ids.Q1, ids.Q3].sort();

  // The owner reads the property: the view selects as before.
  assert.deepEqual(rowIds(await command(owner, { action: "study.cards", pageId, zone, viewId: "exam" })), exam);
  assert.deepEqual(rowIds(await command(owner, { action: "study.queue", pageId, zone, viewId: "exam" })), exam);

  // A probe view on the hidden property (as a client could have stored it):
  // for the editor the flashcards select what the database view selects.
  db = await database(pageId);
  const probe: View = { id: "probe", name: "Probe", type: "study", filters: [{ field: "secret", op: "contains", value: "exam" }], sorts: [] };
  await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify([...db.views, probe]), pageId);
  for (const [who, viewId, filter] of [
    [editor, "probe", probe.filters],
    [editor, "exam", [ownerFilter]],
    [viewer, "exam", [ownerFilter]],
  ] as const) {
    const seen = await visibleFields(who, page, db.fields);
    assert.ok(!seen.some((f) => f.id === "secret"));
    const regular = (await queryDatabaseRows(who, page, seen, { filters: [...filter], sorts: [] })).rows.map((r) => r.id).sort();
    assert.deepEqual(regular, []);
    assert.deepEqual(rowIds(await command(who, { action: "study.cards", pageId, zone, viewId })), regular, `${who.name} ${viewId}: study.cards`);
    assert.deepEqual(rowIds(await command(who, { action: "study.queue", pageId, zone, viewId })), regular, `${who.name} ${viewId}: study.queue`);
    assert.deepEqual(rowIds(await command(who, { action: "study.custom", pageId, zone, viewId, mode: "cram" })), regular, `${who.name} ${viewId}: study.custom`);
  }
  // Without a view every readable card is there.
  assert.equal(rowIds(await command(editor, { action: "study.cards", pageId, zone })).length, 4);
});

test("database.update keeps a view's conditions on hidden properties but adds none", async () => {
  const owner = await person("owner2"),
    editor = await person("editor2");
  const wid = await createWorkspace(owner.id, "Kurs 2");
  const boot = await bootstrap(owner, wid);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, editor.id, "editor");
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Deck" })).id;
  let db = await database(pageId);
  const ownerFilter: Filter = { field: "secret", op: "eq", value: "on-exam" };
  await command(owner, {
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Front", type: "text" },
      { id: "secret", name: "Exam", type: "text", access: { read: "owners" } },
    ],
    views: [{ id: "exam", name: "Exam", type: "table", filters: [ownerFilter], sorts: [] }],
  });
  db = await database(pageId);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const seen = await visibleFields(editor, page, db.fields);
  const added = { field: "secret", op: "contains", value: "x" };
  await command(editor, {
    action: "database.update",
    pageId,
    version: db.version,
    fields: seen,
    views: [
      { ...db.views[0], name: "Exam (renamed)", filters: [ownerFilter, added, { field: "title", op: "contains", value: "Q" }] },
      { id: "probe", name: "Probe", type: "study", filters: [], sorts: [], filterGroup: { kind: "group", join: "and", rules: [{ ...added, kind: "condition" }] } },
    ],
  });
  db = await database(pageId);
  const exam = db.views.find((v: View) => v.id === "exam")!;
  assert.equal(exam.name, "Exam (renamed)");
  assert.deepEqual(exam.filters, [ownerFilter, { field: "title", op: "contains", value: "Q" }]);
  const probe = db.views.find((v: View) => v.id === "probe")!;
  assert.deepEqual(probe.filterGroup?.rules, []);
  // The owner may add one.
  await command(owner, { action: "database.update", pageId, version: db.version, fields: db.fields, views: [{ ...exam, filters: [...exam.filters, added] }, probe] });
  db = await database(pageId);
  assert.deepEqual(db.views.find((v: View) => v.id === "exam")!.filters.length, 3);
});
