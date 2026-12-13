// A board with nothing to group by (#933): "Gruppe hinzufügen" creates a
// select property ("Status", or the next free name) with the typed option,
// groups the board by it – the option becomes a column, the records stay
// in "Ohne Gruppe" – in one database.update that only editors may send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-board-group-source-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { addGroupSource, freeFieldName, GROUP_SOURCE_NAME } = await import("../modules/databases/board-group-source");
const { groupingField, databaseGroups, configuredGroups } = await import("../modules/database-model/database-groups");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer"),
  wid = await createWorkspace(owner.id, "Board groups"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");

const board: View = { id: "board", name: "Board", type: "board", filters: [], sorts: [] };
const plainFields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "note", name: "Notiz", type: "text" },
];

test("the new property is called Status, or the next free name", () => {
  assert.equal(GROUP_SOURCE_NAME, "Status");
  assert.equal(freeFieldName(plainFields), "Status");
  // Any property of that name counts, whatever its type or letter case.
  assert.equal(freeFieldName([...plainFields, { id: "s", name: "status", type: "text" }]), "Status 2");
  assert.equal(
    freeFieldName([...plainFields, { id: "s", name: "Status", type: "text" }, { id: "s2", name: "Status 2", type: "number" }]),
    "Status 3",
  );
});

test("the schema: a select property with the option, the board grouped by it", () => {
  assert.equal(groupingField(plainFields, board), undefined, "Automatic finds nothing to group by");
  const others: View = { id: "table", name: "Table", type: "table", filters: [], sorts: [] };
  const hiding: View = { ...board, groupSettings: { hideEmpty: true, sort: "manual", collapsed: [] } };
  const next = addGroupSource({ fields: plainFields, views: [others, hiding] }, "board", "  Backlog ", "status-id");
  assert.deepEqual(next.field, { id: "status-id", name: "Status", type: "select", options: ["Backlog"] });
  assert.deepEqual(next.fields, [...plainFields, next.field]);
  assert.deepEqual(next.views[0], others, "other views stay as they are");
  assert.equal(next.views[1].groupBy, "status-id");
  // An empty new column would be hidden: the board shows empty groups.
  assert.equal(next.views[1].groupSettings?.hideEmpty, false);
  assert.equal(groupingField(next.fields, next.views[1])?.id, "status-id");
});

test("adding the first group creates the property and the column; records stay in No group; viewers cannot", async () => {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Ideas", kind: "database" })).id;
  await command(owner, { action: "database.update", pageId, version: (await database(pageId)).version, fields: plainFields, views: [board] });
  await command(owner, { action: "row.create", pageId, cells: { title: "First idea" } });
  const before = await database(pageId);
  const next = addGroupSource(before, "board", "Next", id());

  // A viewer's change is refused and leaves the database as it was.
  await assert.rejects(
    async () => await command(viewer, { action: "database.update", pageId, version: before.version, fields: next.fields, views: next.views }),
  );
  assert.equal((await database(pageId)).fields.length, plainFields.length);

  // An editor's goes through.
  await command(editor, { action: "database.update", pageId, version: before.version, fields: next.fields, views: next.views });
  const after = await database(pageId);
  const created = after.fields.find((f) => f.id === next.field.id);
  assert.equal(created?.name, "Status");
  assert.equal(created?.type, "select");
  assert.deepEqual(created?.options, ["Next"]);
  const view = after.views.find((v) => v.id === "board")!;
  assert.equal(view.groupBy, next.field.id);

  // The columns as the board shows them: No group with the record, then
  // the new option, empty.
  const data = await pageData(owner, pageId);
  if (!("rows" in data) || !data.rows) throw new Error("Expected database rows");
  const groups = configuredGroups(databaseGroups(data.rows, groupingField(after.fields, view), {}), view);
  const labels = groups.map((g) => [g.value === null ? null : g.label, g.rows.length]);
  assert.deepEqual(
    labels.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [
      ["Next", 0],
      [null, 1],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
});
