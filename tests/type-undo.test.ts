import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { undoFor, type UndoState } from "../lib/undo";
import { hidesLinks } from "../lib/type-conversion";
import type { Database, Field, Identity } from "../lib/types";

// A property that changes its type (lib/type-conversion-server.ts): people
// and links become names in text, and "Rückgängig" brings back exactly what
// was there (lib/type-undo.ts), without touching what others changed since.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-type-undo-"));
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { id, run, all, one } = await import("../lib/db");

async function account(name: string, workspace?: string, guest = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@test.invalid`);
  if (workspace) await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", workspace, uid, "editor");
  if (workspace && guest) await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", workspace, uid);
  return { id: uid, name, email: `${uid}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga");
const wid = await createWorkspace(owner.id, "W");
const ben = await account("Ben", wid);
const spaceId = (await bootstrap(owner)).spaces.find((s) => s.workspace_id === wid)!.id;
const act = async (user: Identity, b: Record<string, unknown>) => (await command(user, b)) as { id: string; typeVersion?: string };
const make = async (fields: Field[], title = "D") => {
  const page = (await act(owner, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), page);
  return page;
};
const add = async (pageId: string, values: Record<string, unknown>) => {
  const row = (await act(owner, { action: "row.create", pageId, cells: {} })).id;
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(values), row);
  return row;
};
const cells = async (pageId: string) => (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => JSON.parse(r.cells));
const state = async (pageId: string): Promise<UndoState> => ({
  boot: { pages: [], spaces: [] } as never,
  data: { page: { id: pageId } as never, database: (await database(pageId)) as Database, rows: [] },
});
// Changes the type as the property dialog does; the way back as the toast's button.
async function retype(pageId: string, fieldId: string, patch: Partial<Field>) {
  const before = await state(pageId);
  const d = before.data!.database!;
  const b = { action: "database.update", pageId, version: d.version, fields: d.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)), views: d.views };
  const result = await act(owner, b);
  const plan = undoFor(b, before, pageId, result)!;
  return { plan, undo: async () => { for (const c of plan.commands(await state(pageId))) await act(owner, c); } };
}
const title: Field = { id: "title", name: "Titel", type: "text" };

test("people and links become names, and undoing links them again", async () => {
  const clients = await make([title], "Kunden");
  const [north, untitled] = [await add(clients, { title: "Nord *GmbH*" }), await add(clients, { title: "" })];
  const who: Field = { id: "who", name: "Zuständig", type: "person", multiPerson: true };
  const link: Field = { id: "to", name: "Kunde", type: "relation", relationPage: clients };
  const page = await make([title, who, link]);
  const gone = id();
  const values = [
    { title: "A", who: [owner.id, ben.id], to: [north, untitled] },
    { title: "B", who: [ben.id, gone], to: [gone] },
    { title: "C" },
  ];
  for (const v of values) await add(page, v);
  await run("INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)", id(), page, "T", JSON.stringify({ who: [ben.id] }), "", 0, owner.id);

  const people = await retype(page, "who", { type: "text", multiPerson: undefined });
  assert.equal(people.plan.message, "Typ von „Zuständig“ geändert");
  assert.deepEqual((await cells(page)).map((c) => c.who), ["Olga, Ben", "Ben, Nicht verfügbar", undefined]);
  const template = async () => JSON.parse((await one<{ cells: string }>("SELECT cells FROM row_templates WHERE page_id=?", page))!.cells);
  assert.deepEqual(await template(), { who: "Ben" });
  const links = await retype(page, "to", { type: "text", relationPage: undefined });
  assert.deepEqual((await cells(page)).map((c) => c.to), ["Nord \\*GmbH\\*, Ohne Titel", "Nicht verfügbar", undefined]);
  await links.undo();
  await people.undo();
  assert.deepEqual(await cells(page), values);
  assert.deepEqual(await template(), { who: [ben.id] });
  assert.deepEqual((await database(page)).fields.map((f) => f.type), ["text", "person", "relation"]);
});

test("people and links become a choice by name, never by id", async () => {
  const clients = await make([title], "Kunden");
  const [north, south] = [await add(clients, { title: "Nord, GmbH" }), await add(clients, { title: "Süd" })];
  const who: Field = { id: "who", name: "Wer", type: "person", multiPerson: true };
  const link: Field = { id: "to", name: "Kunde", type: "relation", relationPage: clients };
  const page = await make([title, who, link]);
  await add(page, { title: "A", who: [owner.id, ben.id], to: [north, south] });
  await add(page, { title: "B", who: [ben.id], to: [south] });
  await add(page, { title: "C" });
  const before = await cells(page);
  const field = async (fieldId: string) => ((await database(page)).fields as Field[]).find((f) => f.id === fieldId)!;
  const people = await retype(page, "who", { type: "select", multiPerson: undefined, options: [] });
  assert.deepEqual((await cells(page)).map((c) => c.who), ["Olga, Ben", "Ben", undefined]);
  assert.deepEqual((await field("who")).options, ["Olga, Ben", "Ben"]);
  await people.undo();
  assert.deepEqual(await cells(page), before);
  // Several choices: each name one, also with a comma in it.
  const links = await retype(page, "to", { type: "multiselect", relationPage: undefined, options: [] });
  assert.deepEqual((await field("to")).options, ["Nord, GmbH", "Süd"]);
  assert.deepEqual((await cells(page)).map((c) => c.to), [["Nord, GmbH", "Süd"], ["Süd"], undefined]);
  await links.undo();
  assert.deepEqual(await cells(page), before);
});

test("people and links in a type that holds no names: names where one writes, ids kept where not", async () => {
  const clients = await make([title], "Kunden");
  const north = await add(clients, { title: "Nord" });
  const who: Field = { id: "who", name: "Wer", type: "person", multiPerson: true };
  const link: Field = { id: "to", name: "Kunde", type: "relation", relationPage: clients };
  const page = await make([title, who, link]);
  await add(page, { title: "A", who: [owner.id, ben.id], to: [north] });
  const before = await cells(page);
  for (const type of ["number", "date", "url", "email", "phone"] as const) {
    const people = await retype(page, "who", { type, multiPerson: undefined });
    const links = await retype(page, "to", { type, relationPage: undefined });
    assert.deepEqual(await cells(page), [{ title: "A", who: "Olga, Ben", to: "Nord" }], type);
    await links.undo();
    await people.undo();
    assert.deepEqual(await cells(page), before, type);
  }
  const box = await retype(page, "who", { type: "checkbox", multiPerson: undefined });
  assert.deepEqual(await cells(page), before);
  await box.undo();
  const change = (from: Field["type"], to: Field["type"]) => ({ before: { type: from }, after: { type: to } });
  assert.ok(hidesLinks(change("person", "checkbox")) && hidesLinks(change("relation", "person")), "asked first");
  assert.ok(!hidesLinks(change("person", "person")) && !hidesLinks(change("person", "number")) && !hidesLinks(change("text", "checkbox")));
});

test("undo keeps what somebody changed meanwhile, in values and properties", async () => {
  const page = await make([title, { id: "n", name: "Zahl", type: "text" }]);
  for (const [t, n] of [["A", "1.234,50 "], ["B", "**12**"], ["C", "etwa 3"]]) await add(page, { title: t, n });
  const rows = await all<{ id: string; version: number }>("SELECT id,version FROM rows WHERE page_id=? ORDER BY position", page);
  const change = await retype(page, "n", { type: "number" });
  assert.deepEqual((await cells(page)).map((c) => c.n), [1234.5, 12, "etwa 3"]);
  await act(ben, { action: "row.update", pageId: page, rowId: rows[1].id, version: rows[1].version, cells: { n: 99 } });
  // Another value of a converted record, and a renamed property.
  await act(ben, { action: "row.update", pageId: page, rowId: rows[0].id, version: rows[0].version, cells: { title: "A2" } });
  const d = await database(page);
  await act(ben, { action: "database.update", pageId: page, version: d.version, fields: [{ ...d.fields[0], name: "Name" }, d.fields[1]], views: d.views });
  await change.undo();
  assert.deepEqual((await cells(page)).map((c) => [c.title, c.n]), [["A2", "1.234,50 "], ["B", "99"], ["C", "etwa 3"]]);
  assert.deepEqual((await database(page)).fields.map((f) => [f.name, f.type]), [["Name", "text"], ["Zahl", "text"]]);
});

test("text to options and back; an empty property needs no version", async () => {
  const page = await make([title, { id: "s", name: "Status", type: "text" }]);
  for (const s of ["Offen", "offen", "Fertig, bald"]) await add(page, { title: s, s });
  const change = await retype(page, "s", { type: "multiselect" });
  assert.deepEqual((await cells(page)).map((c) => c.s), [["Offen"], ["Offen"], ["Fertig", "bald"]]);
  await change.undo();
  assert.deepEqual((await cells(page)).map((c) => c.s), ["Offen", "offen", "Fertig, bald"]);
  const empty = await make([title, { id: "x", name: "X", type: "text" }]);
  const none = await retype(empty, "x", { type: "date" });
  assert.equal((none.plan.commands(await state(empty))[0] as { undoTypes?: string }).undoTypes, undefined);
  await none.undo();
  assert.equal((await database(empty)).fields[1].type, "text");
});

test("options become text with their stars, once escaped", async () => {
  const page = await make([title, { id: "s", name: "Status", type: "select", options: ["a_b*"] }]);
  await add(page, { title: "A", s: "a_b*" });
  await retype(page, "s", { type: "text" });
  assert.equal((await cells(page))[0].s, "a_b\\*");
});

test("only the person who changed the type brings its values back", async () => {
  const page = await make([title, { id: "who", name: "Wer", type: "person" }]);
  await add(page, { title: "A", who: ben.id });
  const d = await database(page);
  const { typeVersion } = await act(owner, { action: "database.update", pageId: page, version: d.version, fields: [title, { id: "who", name: "Wer", type: "text" }], views: d.views });
  const now = await database(page);
  await act(ben, { action: "database.update", pageId: page, version: now.version, fields: d.fields, views: now.views, undoTypes: typeVersion });
  assert.equal((await cells(page))[0].who, "Ben");
});

test("names only of people and records the acting person may see", async () => {
  const guest = await account("Gast", wid, true);
  const secret = await make([title], "Geheim");
  const hidden = await add(secret, { title: "Vertrag" });
  const open = await add(secret, { title: "Offen" });
  await run("UPDATE rows SET access='private',created_by=? WHERE id=?", owner.id, hidden);
  const { convertTypes } = await import("../lib/type-conversion-server");
  const before: Field[] = [title, { id: "who", name: "Wer", type: "person", multiPerson: true }, { id: "to", name: "Zu", type: "relation", relationPage: secret }];
  const after: Field[] = [title, { id: "who", name: "Wer", type: "text" }, { id: "to", name: "Zu", type: "text" }];
  const page = await make(before);
  const value = { title: "A", who: [guest.id, ben.id], to: [hidden, open] };
  const row = await add(page, value);
  const pageRow = (await one("SELECT * FROM pages WHERE id=?", page)) as never;
  await convertTypes(ben, pageRow, before, after);
  assert.deepEqual((await cells(page))[0], { title: "A", who: "Gast, Ben", to: "Nicht verfügbar, Offen" });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(value), row);
  await convertTypes(guest, pageRow, before, after);
  assert.deepEqual((await cells(page))[0], { title: "A", who: "Gast, Nicht verfügbar", to: "Nicht verfügbar, Nicht verfügbar" });
});

test("a two-way relation is one again after undoing another type or its removal", async () => {
  const target = await make([title], "Kunden");
  const page = await make([title, { id: "to", name: "Kunde", type: "relation", relationPage: target }], "Aufträge");
  const [nord, sued, weg] = [await add(target, { title: "Nord" }), await add(target, { title: "Süd" }), await add(target, { title: "Weg" })];
  const [a, b] = [await add(page, { title: "A", to: [nord, weg] }), await add(page, { title: "B" })];
  const d = await database(page);
  await act(owner, { action: "database.update", pageId: page, version: d.version, fields: d.fields, views: d.views, relation: { fieldId: "to", enabled: true, name: "Aufträge", targetVersion: (await database(target)).version } });
  const back = (await database(target)).fields.at(-1)!.id;
  const links = async (row: string, field: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", row))!.cells)[field] ?? [];
  const link = async (row: string, field: string, to: string[]) => {
    const { page_id, version } = (await one<{ page_id: string; version: number }>("SELECT page_id,version FROM rows WHERE id=?", row))!;
    await act(owner, { action: "row.update", pageId: page_id, rowId: row, version, cells: { [field]: to } });
  };
  const inStep = async () => {
    await link(a, "to", [sued]);
    assert.deepEqual([await links(nord, back), await links(sued, back)], [[], [a]]);
    await link(a, "to", [nord]);
    assert.deepEqual([await links(nord, back), await links(sued, back)], [[a], []]);
  };
  const { undo } = await retype(page, "to", { type: "text", relationPage: undefined });
  assert.equal((await all("SELECT id FROM two_way_relations")).length, 0);
  // Meanwhile a link on the other side, and a linked record gone.
  await link(sued, back, [b]);
  await run("DELETE FROM rows WHERE id=?", weg);
  await undo();
  assert.deepEqual([await links(a, "to"), await links(b, "to")], [[nord], [sued]]);
  await link(b, "to", []);
  await inStep();

  const now = await database(page);
  await act(owner, { action: "database.update", pageId: page, version: now.version, fields: now.fields.filter((f) => f.id !== "to"), views: now.views });
  assert.equal((await all("SELECT id FROM two_way_relations")).length, 0);
  await act(owner, { action: "database.update", pageId: page, version: now.version + 1, fields: now.fields, views: now.views, restoreValues: true });
  assert.deepEqual(await links(a, "to"), [nord]);
  await inStep();
});
