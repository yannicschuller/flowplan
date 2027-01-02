// "Filter when choosing" of a relation (#1709): what the server stores and
// sends – conditions that work, that the person may see, and nothing that
// tells of one they may not – and that copies, renamed options and the
// linked database's changes keep it right.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row, View } from "../lib/types";
import { matchesFilterGroup } from "../lib/database-filters";
import { copiedPickerFilter, initialPickerFilter, usableConditions, withoutPickerFilters, type PickerCondition, type PickerFilter } from "../lib/relation-default-filter";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-relation-default-"));
const { relationOrder } = await import("../lib/relation-order");
const { id, one, run } = await import("../lib/db");
const { bootstrap, command, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { exportArchive, importArchive } = await import("../lib/archive");
const { queryDatabaseRows } = await import("../lib/database-query");

const title: Field = { id: "title", name: "Name", type: "text" };
const filter = (...rules: (Partial<PickerCondition> & Pick<PickerCondition, "field" | "op">)[]): PickerFilter => ({ kind: "group", join: "and", rules: rules.map((r) => ({ value: "", ...r, kind: "condition" })) });
const kind = { field: "kind", op: "eq", value: "Workshop" } as const;
const secret = { field: "secret", op: "eq", value: "Confidential" } as const;
const month = { field: "when", op: "in_relative", value: "this_month", timeZone: "Europe/Berlin" } as const;
const eventFields: Field[] = [
  title,
  { id: "kind", name: "Kind", type: "select", options: ["Workshop", "Talk"] },
  { id: "when", name: "When", type: "date" },
  { id: "secret", name: "Secret", type: "text", access: { read: "owners" } },
  { id: "room", name: "Room", type: "relation", relationPage: "rooms" },
];

test("only conditions that fit the linked database are used", () => {
  const used = (...rules: Parameters<typeof filter>) => usableConditions(filter(...rules), eventFields).map((r) => r.field);
  assert.deepEqual(used(kind, month), ["kind", "when"]);
  // Deleted, another type since, an operator the type has not, no value yet.
  assert.deepEqual(used({ ...kind, field: "gone" }, { ...kind, type: "text" }, { field: "kind", op: "gt", value: "1" }, { field: "kind", op: "eq" }), []);
  assert.deepEqual(used({ ...kind, type: "select" }), ["kind"]);
  // The picker gets the conditions without the type; none at all is no filter.
  assert.deepEqual(initialPickerFilter({ pickerFilter: filter({ ...kind, type: "select" }) }, eventFields), filter(kind));
  assert.deepEqual(initialPickerFilter({ pickerFilter: filter({ ...kind, field: "gone" }) }, eventFields).rules, []);
  assert.deepEqual(initialPickerFilter({}, eventFields).rules, []);
  // A linked database with nothing but its title has no filter (#1694).
  assert.deepEqual(usableConditions(filter({ field: "title", op: "contains", value: "a" }), [title]), []);
});

test("“This month” is the month of the day the picker opens", () => {
  const group = initialPickerFilter({ pickerFilter: filter(month) }, eventFields);
  const at = (now: string, when: string) => matchesFilterGroup({ when }, group, eventFields, new Date(now));
  assert.equal(at("2026-02-15T12:00:00Z", "2026-02-01"), true);
  assert.equal(at("2026-02-15T12:00:00Z", "2026-03-01"), false);
  // 23:30 UTC on the last day of February is March in Berlin.
  assert.equal(at("2026-02-28T23:30:00Z", "2026-03-01"), true);
  assert.equal(at("2026-02-28T23:30:00Z", "2026-02-28"), false);
});

test("a copy keeps the property ids and names the copied records", () => {
  const relation: Field = { id: "event", name: "Event", type: "relation", relationPage: "p", pickerFilter: filter({ field: "room", op: "any_of", values: ["r1", "r9"], type: "relation" }, { field: "title", op: "eq", value: "r1", type: "text" }) };
  const rows = new Map([["r1", "r2"]]);
  assert.deepEqual(copiedPickerFilter(relation, rows).pickerFilter, filter({ field: "room", op: "any_of", values: ["r2", "r9"], type: "relation" }, { field: "title", op: "eq", value: "r1", type: "text" }));
  assert.equal(copiedPickerFilter(relation), relation);
  // Without its linked database there is nothing to filter.
  assert.ok(!("pickerFilter" in copiedPickerFilter({ ...relation, relationPage: undefined }, rows)));
  assert.ok(!("pickerFilter" in withoutPickerFilters([relation])[0]));
});

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("owner"),
  editor = await person("editor");
const wid = await createWorkspace(owner.id, "Events");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (name: string, parentId?: string) => ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: name, kind: "database", ...(parentId ? { parentId } : {}) })) as { id: string }).id;
async function database(name: string, fields: Field[], parentId?: string) {
  const pid = await page(name, parentId);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  return pid;
}
type Schema = { fields: Field[]; views: View[]; version: number };
const seen = async (user: Identity, pid: string) => ((await pageData(user, pid, { presence: false })) as unknown as { database: Schema }).database;
const stored = async (pid: string) => (JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid))!.fields) as Field[]).find((f) => f.type === "relation")?.pickerFilter;
// Saves the schema as this person has it, changed.
async function save(user: Identity, pid: string, change: (fields: Field[]) => Field[], extra: Record<string, unknown> = {}) {
  const { fields, views, version } = await seen(user, pid);
  await command(user, { action: "database.update", pageId: pid, version, fields: change(structuredClone(fields)), views, ...extra });
}
const relationWith = (pickerFilter: unknown) => (fields: Field[]) => fields.map((f) => (f.type === "relation" ? ({ ...f, pickerFilter } as Field) : f));
const setUp = async (rules: PickerFilter) => {
  const events = await database("Events", eventFields.slice(0, 4));
  const people = await database("People", [title, { id: "event", name: "Event", type: "relation", relationPage: events }]);
  await save(owner, people, relationWith(rules));
  return { events, people };
};

// "Reihenfolge" (#2137): the picker and the cells sort by a property.
test("the order of a relation: stored, shown and kept as the conditions are", async () => {
  const months: Field[] = [
    title,
    { id: "number", name: "Number", type: "number" },
    { id: "season", name: "Season", type: "select", options: ["Winter", "Summer"] },
    { id: "twice", name: "Twice", type: "formula", formula: 'prop("number") * 2' },
    { id: "secret", name: "Secret", type: "text", access: { read: "owners" } },
  ];
  const target = await database("Months", months);
  const made: Record<string, string> = {};
  for (const [name, cells] of Object.entries({ March: { number: 3, season: "Summer", secret: "a" }, January: { number: 1, season: "Winter", secret: "c" }, Undated: {}, February: { number: 2, season: "Winter", secret: "b" } }))
    made[name] = ((await command(owner, { action: "row.create", pageId: target, cells: { title: name, ...cells } })) as { id: string }).id;
  const plan = await database("Plan", [title, { id: "month", name: "Month", type: "relation", relationPage: target }]);
  const sortBy = (pickerSort: unknown) => (fields: Field[]) => fields.map((f) => (f.type === "relation" ? ({ ...f, pickerSort } as Field) : f));
  const shown = async (user: Identity) => {
    const d = (await pageData(user, plan, { presence: false })) as unknown as { database: Schema; related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> };
    const names = new Map(Object.entries(made).map(([name, rowId]) => [rowId, name]));
    const order = relationOrder(d.database.fields[1], d.related, d.relatedSchemas);
    return order && { rows: order.rows.map((r) => names.get(r.id)), cell: order.ids([made.Undated, made.March, "gone", made.January]).map((i) => names.get(i) ?? i) };
  };
  const setting = async () => (JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", plan))!.fields) as Field[])[1].pickerSort;
  assert.equal(await shown(owner), undefined);
  await save(owner, plan, sortBy({ field: "number", direction: "asc" }));
  assert.deepEqual(await shown(owner), { rows: ["January", "February", "March", "Undated"], cell: ["January", "March", "Undated", "gone"] });
  // A calculated property, downwards; without a value still last.
  await save(owner, plan, sortBy({ field: "twice", direction: "desc" }));
  assert.deepEqual((await shown(owner))!.rows, ["March", "February", "January", "Undated"]);
  // Options in their own order.
  await save(owner, plan, sortBy({ field: "season", direction: "asc" }));
  assert.equal((await shown(owner))!.rows[2], "March");
  // By a hidden property: nothing of it for others, and their change keeps it.
  await save(owner, plan, sortBy({ field: "secret", direction: "asc" }));
  assert.deepEqual((await shown(owner))!.rows.slice(0, 3), ["March", "February", "January"]);
  assert.ok(!("pickerSort" in (await seen(editor, plan)).fields[1]));
  assert.equal(await shown(editor), undefined);
  await save(editor, plan, (fields) => fields.map((f) => (f.id === "month" ? { ...f, name: "Moon" } : f)));
  assert.deepEqual(await setting(), { field: "secret", direction: "asc" });
  // Setting it themselves is as if the property did not exist.
  await save(owner, plan, sortBy(undefined));
  await save(editor, plan, sortBy({ field: "secret", direction: "asc" }));
  assert.equal(await setting(), undefined);
  await assert.rejects(save(owner, plan, sortBy({ field: "number", direction: "up" })));
  // Another linked database or type: gone. Copies keep it, forms never see it.
  await save(owner, plan, sortBy({ field: "number", direction: "asc" }));
  const relation = (await seen(owner, plan)).fields[1];
  assert.deepEqual(copiedPickerFilter(relation, new Map()).pickerSort, { field: "number", direction: "asc" });
  assert.ok(!("pickerSort" in copiedPickerFilter({ ...relation, relationPage: undefined })));
  assert.ok(!("pickerSort" in withoutPickerFilters([relation])[0]));
  await save(owner, plan, (fields) => fields.map((f) => (f.id === "month" ? ({ ...f, type: "text", relationPage: undefined } as Field) : f)));
  assert.equal(await setting(), undefined);
});

test("stored with the types; what does not work is left out without an error", async () => {
  const { people } = await setUp(filter(kind, month, { field: "gone", op: "eq", value: "x" }, { field: "kind", op: "gt", value: "1" }));
  assert.deepEqual(await stored(people), filter({ ...kind, type: "select" }, { ...month, type: "date" }));
  // Broken input is refused, like every setting.
  await assert.rejects(save(owner, people, relationWith({ kind: "group", join: "or", rules: [] })));
  await assert.rejects(save(owner, people, relationWith(filter({ field: "when", op: "in_relative", value: "this_month" }))));
  // Cleared, and gone with the type.
  await save(owner, people, relationWith(filter()));
  assert.equal(await stored(people), undefined);
  await save(owner, people, relationWith(filter(kind)));
  await save(owner, people, (fields) => fields.map((f) => (f.type === "relation" ? { ...f, type: "text" } : f)));
  assert.ok(!JSON.stringify((await seen(owner, people)).fields).includes("pickerFilter"));
});

test("a condition whose property is gone or has another type is ignored", async () => {
  const { events, people } = await setUp(filter(kind, month));
  const sent = async () => (await seen(owner, people)).fields[1].pickerFilter?.rules.map((r) => r.field);
  await save(owner, events, (fields) => fields.map((f) => (f.id === "kind" ? { ...f, type: "text" } : f)));
  assert.deepEqual(await sent(), ["when"]);
  await save(owner, events, (fields) => fields.filter((f) => f.id !== "when"));
  assert.equal(await sent(), undefined);
  // The property comes back (undo): so does its condition.
  await save(owner, events, (fields) => [...fields, eventFields[2]]);
  assert.deepEqual(await sent(), ["when"]);
});

test("a condition on a hidden property is not sent, and stays when that person saves", async () => {
  const { events, people } = await setUp(filter(kind, secret));
  const mine = (await seen(editor, people)).fields;
  assert.deepEqual(mine[1].pickerFilter?.rules.map((r) => r.field), ["kind"]);
  assert.ok(!JSON.stringify(await pageData(editor, people, { presence: false })).includes("Confidential"));
  // Another database that relates to this one gets its schema: also without.
  const other = await database("Tickets", [title, { id: "who", name: "Who", type: "relation", relationPage: people }]);
  assert.ok(!JSON.stringify(await pageData(editor, other, { presence: false })).includes("Confidential"));

  // Renaming a property keeps both; replacing the filter keeps the hidden one.
  await save(editor, people, (fields) => fields.map((f) => (f.id === "title" ? { ...f, name: "Person" } : f)));
  assert.deepEqual((await stored(people))?.rules.map((r) => r.field), ["secret", "kind"]);
  await save(editor, people, relationWith(undefined));
  assert.deepEqual((await stored(people))?.rules.map((r) => r.field), ["secret"]);
  assert.ok(!("pickerFilter" in (await seen(editor, people)).fields[1]));
  // Guessing: the hidden property answers like one that is not there.
  await save(editor, people, relationWith(filter({ ...secret, value: "Guess" }, { ...secret, field: "nowhere" })));
  assert.deepEqual((await stored(people))?.rules.map((r) => r.value), ["Confidential"]);

  // Without access to the linked database (here: in the trash) nothing is
  // sent, and nothing is lost.
  await run("UPDATE pages SET deleted_at='2026-01-01' WHERE id=?", events);
  assert.ok(!("pickerFilter" in (await seen(editor, people)).fields[1]));
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", events);
  assert.deepEqual((await seen(owner, people)).fields[1].pickerFilter?.rules.map((r) => r.field), ["secret"]);
});

test("another linked database drops the filter, also one that has the same ids", async () => {
  const { people } = await setUp(filter(kind, secret));
  const twin = await database("Other events", eventFields.slice(0, 4));
  await save(editor, people, (fields) => fields.map((f) => (f.type === "relation" ? { ...f, relationPage: twin } : f)));
  assert.equal(await stored(people), undefined);
  // A new condition may come with the new database.
  const third = await database("Third events", eventFields.slice(0, 4));
  await save(owner, people, (fields) => fields.map((f) => (f.type === "relation" ? { ...f, relationPage: third, pickerFilter: filter(kind) } : f)));
  assert.deepEqual((await stored(people))?.rules.map((r) => r.field), ["kind"]);
});

test("a renamed option takes the condition along, in this and other databases", async () => {
  const { events, people } = await setUp(filter({ field: "kind", op: "any_of", values: ["Workshop", "Talk"] }));
  await save(owner, events, (fields) => [...fields, { id: "next", name: "Next", type: "relation", relationPage: events, pickerFilter: filter(kind) }]);
  const before = (await seen(owner, people)).version;
  await save(owner, events, (fields) => fields.map((f) => (f.id === "kind" ? { ...f, options: ["Course", "Talk"] } : f)), { optionRenames: [{ field: "kind", from: "Workshop", to: "Course" }] });
  assert.deepEqual((await stored(people))?.rules[0].values, ["Course", "Talk"]);
  assert.equal((await stored(events))?.rules[0].value, "Course");
  // An editor open there loads again before it saves the old name back.
  assert.equal((await seen(owner, people)).version, before + 1);
});

test("a duplicate filters by its own records", async () => {
  const rooms = await database("Rooms", [title]);
  const events = await database("Events", [...eventFields.slice(0, 4), { id: "room", name: "Room", type: "relation", relationPage: rooms }], rooms);
  const people = await database("People", [title, { id: "event", name: "Event", type: "relation", relationPage: events }], rooms);
  const hall = ((await command(owner, { action: "row.create", pageId: rooms, cells: { title: "Hall" } })) as { id: string }).id;
  await save(owner, people, relationWith(filter(kind, secret, { field: "room", op: "eq", value: hall })));

  // The database alone: the same linked database, the same records.
  const alone = ((await command(owner, { action: "page.duplicate", pageId: people })) as { id: string }).id;
  assert.deepEqual(await stored(alone), await stored(people));
  // By someone who does not see a property: without its condition.
  const theirs = ((await command(editor, { action: "page.duplicate", pageId: people })) as { id: string }).id;
  assert.deepEqual((await stored(theirs))?.rules.map((r) => r.field), ["kind", "room"]);
  for (const pid of [alone, theirs]) await command(owner, { action: "page.delete", pageId: pid });

  // With all the pages below: the copied database and its copied record.
  const tree = ((await command(owner, { action: "page.duplicate", pageId: rooms })) as { id: string }).id;
  const copy = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND title='People'", tree))!.id;
  const copiedHall = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", tree))!.id;
  assert.notEqual(copiedHall, hall);
  assert.deepEqual((await stored(copy))?.rules.map((r) => [r.field, r.value]), [["kind", "Workshop"], ["secret", "Confidential"], ["room", copiedHall]]);
});

// A database that relates to itself: "Follows" offers talks of one series.
async function sessions(name = "Sessions") {
  const pid = await database(name, [title, { id: "kind", name: "Kind", type: "select", options: ["Workshop", "Talk"] }]);
  const first = ((await command(owner, { action: "row.create", pageId: pid, cells: { title: "Opening" } })) as { id: string }).id;
  await save(owner, pid, (fields) => [...fields, { id: "follows", name: "Follows", type: "relation", relationPage: pid, pickerFilter: filter(kind) }]);
  await save(owner, pid, relationWith(filter(kind, { field: "follows", op: "eq", value: first })));
  return { pid, first };
}
const recordOf = async (pid: string) => (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pid))!.id;

test("a relation to the database itself follows the schema being saved", async () => {
  const { pid } = await sessions();
  assert.deepEqual((await stored(pid))?.rules.map((r) => r.field), ["kind", "follows"]);
  await save(owner, pid, (fields) => fields.map((f) => (f.id === "kind" ? { ...f, type: "text" } : f)));
  assert.deepEqual((await stored(pid))?.rules.map((r) => r.field), ["follows"]);
  await save(owner, pid, relationWith(filter({ ...kind, op: "contains" })));
  await save(owner, pid, (fields) => fields.filter((f) => f.id !== "kind"));
  assert.equal(await stored(pid), undefined);
});

test("templates and imports keep the filter with their own records", async () => {
  const { pid, first } = await sessions("Copied sessions");
  const check = async (copy: string) => {
    const record = await recordOf(copy);
    assert.notEqual(record, first);
    assert.deepEqual((await stored(copy))?.rules.map((r) => [r.field, r.value]), [["kind", "Workshop"], ["follows", record]]);
  };
  const template = ((await command(owner, { action: "template.save", pageId: pid, name: "Sessions" })) as { id: string }).id;
  await check(((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "From template", templateId: template })) as { id: string }).id);

  // The ZIP archive, with the template in it, and the plain JSON export.
  const target = await createWorkspace(owner.id, "Restored");
  await importArchive(owner, target, await exportArchive(owner, wid));
  const imported = async (workspace: string) => (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Copied sessions' AND id IN (SELECT page_id FROM rows)", workspace))!.id;
  await check(await imported(target));
  const again = (await one<{ id: string }>("SELECT id FROM templates WHERE workspace_id=?", target))!.id;
  const place = (await bootstrap(owner, target)).spaces[0].id;
  await check(((await command(owner, { action: "page.create", workspaceId: target, spaceId: place, title: "From template", templateId: again })) as { id: string }).id);

  const plain = await createWorkspace(owner.id, "From JSON");
  const { page: source, rows, database: schema } = (await pageData(owner, pid, { presence: false })) as unknown as { page: { title: string }; rows: unknown[]; database: Schema };
  const backup = { format: "flowplan-1", pages: [{ id: pid, title: source.title, kind: "database", parent_id: null, data: { database: schema, rows } }] };
  await command(owner, { action: "workspace.import", workspaceId: plain, spaceId: (await bootstrap(owner, plain)).spaces[0].id, backup });
  await check(await imported(plain));
});

test("a renamed or deleted tag is followed", async () => {
  const save_ = async (values: Record<string, unknown>) => (await command(owner, { action: "tag.save", workspaceId: wid, ...values })) as { id: string };
  const tag = (await save_({ name: "Music" })).id;
  const events = await database("Tagged", [title]);
  await save(owner, events, (fields) => [...fields, { id: "tags", name: "Tags", type: "multiselect", tagOptions: true }]);
  const people = await database("People", [title, { id: "event", name: "Event", type: "relation", relationPage: events }]);
  await save(owner, people, relationWith(filter({ field: "tags", op: "any_of", values: ["Music"] })));
  await save_({ tagId: tag, name: "Concert" });
  assert.deepEqual((await stored(people))?.rules[0].values, ["Concert"]);
  await command(owner, { action: "tag.delete", workspaceId: wid, tagId: tag });
  assert.equal(await stored(people), undefined);
});

test("“this month” on the server, with a fixed clock", async () => {
  const { events, people } = await setUp(filter(month));
  const february = ((await command(owner, { action: "row.create", pageId: events, cells: { title: "Course", when: "2026-02-10" } })) as { id: string }).id;
  await command(owner, { action: "row.create", pageId: events, cells: { title: "Later", when: "2026-03-10" } });
  const { fields } = await seen(editor, events);
  const group = initialPickerFilter((await seen(editor, people)).fields[1], fields);
  const linked = (await one("SELECT * FROM pages WHERE id=?", events)) as never;
  const found = await queryDatabaseRows(editor, linked, fields, { filters: [], filterGroup: group, sorts: [] }, { now: new Date("2026-02-20T12:00:00Z") });
  assert.deepEqual(found.rows.map((r) => r.id), [february]);
});
