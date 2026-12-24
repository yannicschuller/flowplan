import { z } from "zod";
// Personal filters (#1347): in reading mode, or with read-only rights, a
// person narrows a view for themselves. The pure rules (modules/databases/personal-
// filters.ts) and the storage per person, page and view
// (view_personal_filters, command `view.personalFilters`, delivered as
// `personalFilters` with a database's page data and a linked database's).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Filter, FilterGroup, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-personal-filters-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData, database } = await import("../modules/api/api");
const { linkedDatabaseData } = await import("../modules/databases/linked-databases");
const { htmlState, escaped } = await import("../modules/document-model/document-server");
const { queryRows } = await import("../modules/database-model/database");
const { commandActionNames, commandActions } = await import("../modules/api/openapi");
const { deleteInactiveAccount } = await import("../modules/auth/account-deletion");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const { hasPersonalFilters, personalFiltersSchema, readyPersonal, replacePersonalRule, withPersonalFilters, MAX_PERSONAL_FILTERS } = await import("../modules/database-model/personal-filters");

const cond = (field: string, op: Filter["op"], value = "", extra = {}) => ({ kind: "condition" as const, field, op, value, ...extra });
const group = (...rules: FilterGroup["rules"]): FilterGroup => ({ kind: "group", join: "and", rules });

test("personal filters narrow the view on top of its own", () => {
  const view: View = { id: "v", name: "T", type: "table", filters: [], sorts: [], filterGroup: group(cond("status", "eq", "Done")) };
  assert.equal(withPersonalFilters(view, undefined), view);
  assert.equal(withPersonalFilters(view, group()), view);
  const mine = withPersonalFilters(view, group(cond("title", "contains", "B")));
  assert.deepEqual(mine.filterGroup, group(group(cond("status", "eq", "Done")), cond("title", "contains", "B")));
  // The view object itself is not changed.
  assert.deepEqual(view.filterGroup, group(cond("status", "eq", "Done")));
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Todo", "Done"] },
  ];
  const rows = ["A", "B", "Bb"].map((title, i) => ({ id: `r${i}`, page_id: "p", cells: { title, status: i ? "Done" : "Todo" }, position: i, version: 1, created_at: "", updated_at: "", created_by: "", updated_by: "" }));
  assert.deepEqual(queryRows(rows, fields, view).map((r: { id: string }) => r.id), ["r1", "r2"]);
  assert.deepEqual(queryRows(rows, fields, withPersonalFilters(view, group(cond("title", "eq", "Bb")))).map((r: { id: string }) => r.id), ["r2"]);
  // Without saved filters the personal ones stand alone.
  const plain: View = { ...view, filterGroup: undefined };
  assert.deepEqual(withPersonalFilters(plain, group(cond("title", "eq", "A"))).filterGroup, group(cond("title", "eq", "A")));
});

test("only finished conditions filter; badges are replaced and removed by index", () => {
  const draft = group(cond("title", "contains", ""), cond("status", "empty"), cond("status", "any_of", "", { values: [] }), group(), group(cond("title", "eq", "A")));
  assert.deepEqual(readyPersonal(draft), group(cond("status", "empty"), group(cond("title", "eq", "A"))));
  assert.equal(hasPersonalFilters(group(group())), false);
  assert.equal(hasPersonalFilters(group(cond("status", "empty"))), true);
  const two = group(cond("title", "eq", "A"), cond("status", "empty"));
  assert.deepEqual(replacePersonalRule(two, 0, null), group(cond("status", "empty")));
  assert.deepEqual(replacePersonalRule(two, 1, cond("status", "notempty")), group(cond("title", "eq", "A"), cond("status", "notempty")));
  // Joined with AND, bounded.
  assert.equal(personalFiltersSchema.safeParse({ ...two, join: "or" }).success, false);
  assert.equal(personalFiltersSchema.safeParse(group(...Array.from({ length: MAX_PERSONAL_FILTERS + 1 }, () => cond("status", "empty")))).success, false);
  assert.equal(personalFiltersSchema.safeParse({ ...group(), rules: [{ ...cond("status", "eq"), op: "nonsense" }] }).success, false);
});

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("kept per person and view; readers may set their own, nobody else sees them", async () => {
  const owner = await account("Olga"),
    viewer = await account("Vera"),
    stranger = await account("Sven");
  const wid = await createWorkspace(owner.id, "Agentur");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const team = (await bootstrap(owner, wid)).spaces[0].id;
  const act = (input: Parameters<typeof command>[1], as = owner) => command(as, input);
  const page = async (title: string, kind: string) => z.object({ id: z.string() }).parse(await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind })).id;
  const db = await page("Packliste", "database");
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "packed", name: "Gepackt", type: "checkbox" },
  ];
  const views: View[] = [
    { id: "all", name: "Alle", type: "table", filters: [], sorts: [] },
    { id: "board", name: "Board", type: "table", filters: [], sorts: [] },
  ];
  await act({ action: "database.update", pageId: db, version: (await database(db)).version, fields, views });
  const before = await database(db);
  const mine = (pageId: string, as = owner) => pageData(as, pageId).then((d) => z.object({ personalFilters: z.record(z.string(), personalFiltersSchema).optional() }).parse(d).personalFilters);
  const set = (viewId: string, filters: FilterGroup | null, as = owner, extra = {}) => act({ action: "view.personalFilters", pageId: db, viewId, filters, ...extra }, as);
  const unpacked = group(cond("packed", "unchecked"));

  assert.deepEqual(await mine(db), {});
  assert.deepEqual(await set("all", unpacked, viewer), { viewId: "all", filters: unpacked });
  assert.deepEqual(await mine(db, viewer), { all: unpacked });
  // The owner, the view and its version stay as they were.
  assert.deepEqual(await mine(db), {});
  const after = await database(db);
  assert.equal(after.version, before.version);
  assert.deepEqual(after.views, before.views);
  // Another view of the same person, then removed again.
  await set("board", group(cond("title", "contains", "Zelt")), viewer);
  assert.deepEqual(Object.keys((await mine(db, viewer))!).sort(), ["all", "board"]);
  assert.deepEqual(await set("board", null, viewer), { viewId: "board", filters: null });
  assert.deepEqual(await set("all", group(), viewer), { viewId: "all", filters: null });
  assert.deepEqual(await mine(db, viewer), {});
  // Only who may read the database, only its views and properties.
  await assert.rejects(set("all", unpacked, stranger));
  await assert.rejects(set("nope", unpacked, viewer), /Ansicht/);
  await assert.rejects(set("all", group(cond("missing", "empty")), viewer), /unbekannte Eigenschaft/);
  await assert.rejects(set("all", { kind: "group", join: "or", rules: [] }, viewer));
  const doc = await page("Notiz", "document");
  await assert.rejects(act({ action: "view.personalFilters", pageId: doc, viewId: "all", filters: unpacked }));

  // A linked database: kept with the document that holds it, for its own
  // views – not the source's.
  const block = id();
  const linkedViews = [{ id: "linked-view", name: "Offen", type: "table", filters: [{ field: "packed", op: "unchecked", value: "" }], sorts: [] }];
  const html = `<p>Liste</p><div data-linked-database="${block}" data-linked-source="${db}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify(linkedViews))}">Linked</div>`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), doc);
  const tent = group(cond("title", "contains", "Zelt"));
  await act({ action: "view.personalFilters", pageId: doc, blockId: block, viewId: "linked-view", filters: tent }, viewer);
  assert.deepEqual((await linkedDatabaseData(viewer, doc, block)).personalFilters, { "linked-view": tent });
  assert.deepEqual((await linkedDatabaseData(owner, doc, block)).personalFilters, {});
  // The source's own views are not the embed's.
  await assert.rejects(act({ action: "view.personalFilters", pageId: doc, blockId: block, viewId: "all", filters: tent }, viewer), /Ansicht/);
  await assert.rejects(act({ action: "view.personalFilters", pageId: doc, blockId: block, viewId: "linked-view", filters: tent }, stranger));
  assert.ok(await one("SELECT 1 AS ok FROM view_personal_filters WHERE user_id=? AND page_id=?", viewer.id, doc));

  // Record edits in the embed (what reading mode now lets through) still
  // follow the rights on the source: a reader is refused, an editor not.
  const row = z.object({ id: z.string() }).parse(await act({ action: "row.create", pageId: db, cells: { title: "Zelt" } })).id;
  const generation = (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", doc))!.generation;
  const edit = (as: Identity) =>
    act({ action: "linked.command", pageId: doc, blockId: block, generation, mutation: { action: "row.update", rowId: row, version: 1, cells: { packed: true } } }, as);
  await assert.rejects(edit(viewer));
  await edit(owner);
  assert.equal(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", row))!.cells).packed, true);

  // Merged accounts take them along; gone with the account.
  assert.equal(USER_REFERENCES["view_personal_filters.user_id"], "move");
  await deleteInactiveAccount(viewer.id);
  assert.equal(await one("SELECT 1 AS ok FROM view_personal_filters WHERE user_id=?", viewer.id), undefined);
});

test("listed for the API", () => {
  assert.ok(commandActionNames.includes("view.personalFilters"));
  assert.ok(commandActions.some((a) => a.action === "view.personalFilters"));
});
