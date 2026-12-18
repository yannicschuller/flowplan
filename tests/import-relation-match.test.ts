// Relations matched by another property in the CSV and Excel import (#1268,
// modules/databases/import-relations.ts): a relation column finds its records by an
// e-mail address, a user name or a ticket number of the related database
// instead of by their title – each value of a cell on its own, compared as
// the update by a key column compares keys. A value that finds no record or
// several leaves its link out and is counted; nothing is created in the
// related database. Only readable databases, properties and records count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, Row } from "../modules/shared/types";
import { isRelationMatchField } from "../modules/databases/import-keys";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-relations-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  const identity: Identity = { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
  return identity;
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer");
const wid = await createWorkspace(owner.id, "Helpdesk");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;

async function databasePage(title: string, fields: Field[] | ((pageId: string) => Field[]), records: Row["cells"][] = []) {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields: Array.isArray(fields) ? fields : fields(pageId) });
  if (records.length) await command(owner, { action: "rows.import", pageId, rows: records });
  return pageId;
}
const CONTACT_FIELDS: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "login", name: "Benutzername", type: "text" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["a"] },
  { id: "number", name: "Nr", type: "id", prefix: "KON" },
];
const contacts = await databasePage("Kontakte", CONTACT_FIELDS, [
  { title: "Ada Lovelace", mail: "ada@example.test", login: "ada" },
  { title: "Alan Turing", mail: "alan@example.test", login: "alan" },
  { title: "Grace Hopper", mail: "grace@example.test", login: "grace" },
  // Two records with one login: that login is not clear.
  { title: "Kim A", mail: "kim.a@example.test", login: "kim" },
  { title: "Kim B", mail: "kim.b@example.test", login: "kim" },
  // A login with a comma stays whole.
  { title: "Comma", mail: "comma@example.test", login: "doe, jane" },
]);
const contactId = async (title: string) =>
  (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", contacts)).find((r) => JSON.parse(r.cells).title === title)!.id;
const contactNumber = async (title: string) => Number((await one<{ number: number }>("SELECT number FROM rows WHERE id=?", await contactId(title)))!.number);

async function tickets() {
  return await databasePage("Tickets", (self) => [
    { id: "title", name: "Betreff", type: "text" },
    { id: "requester", name: "Anfragende", type: "relation", relationPage: contacts },
    { id: "ref", name: "Referenz", type: "text" },
    // Subtasks: a relation to the database itself, one parent at most.
    { id: "parent", name: "Übergeordnet", type: "relation", relationPage: self, parent: true },
  ]);
}
const cellsOf = async (pageId: string) =>
  new Map(
    (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => {
      const cells: Row["cells"] = JSON.parse(r.cells);
      return [String(cells.title), cells] as const;
    }),
  );
const refused = async (promise: Promise<unknown>, status: number) =>
  await assert.rejects(promise, (e) => e instanceof HttpError && e.status === status);
// What rows.import.relations answers, and rows.import per relation property.
const matchAnswer = z
  .object({ matched: z.number(), missing: z.number(), ambiguous: z.number(), missingValues: z.array(z.string()), ambiguousValues: z.array(z.string()) })
  .strict();
const importAnswer = z.object({ imported: z.number(), relations: z.record(z.string(), matchAnswer).optional() });

test("the properties a relation can be matched by: one value per record", () => {
  assert.deepEqual(
    CONTACT_FIELDS.filter(isRelationMatchField).map((f) => f.id),
    ["title", "mail", "login", "number"],
  );
});

test("rows.import with relationMatch: one value, several values, not found and not clear", async () => {
  const pageId = await tickets();
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", contacts))!.n);
  const answer = importAnswer.parse(await command(editor, {
    action: "rows.import",
    pageId,
    relationMatch: { requester: "mail" },
    rows: [
      { title: "One", requester: "  ada@example.test " },
      { title: "Several", requester: "ada@example.test, alan@example.test,grace@example.test" },
      { title: "List", requester: ["alan@example.test", "nobody@example.test"] },
      { title: "Missing", requester: "nobody@example.test" },
      // E-mail addresses: letter case and "mailto:" do not count.
      { title: "Case", requester: "ADA@Example.test, mailto:Grace@example.test" },
      { title: "Empty", requester: "" },
    ],
  }));
  assert.equal(answer.imported, 6);
  assert.deepEqual(answer.relations, {
    requester: { matched: 3, missing: 1, ambiguous: 0, missingValues: ["nobody@example.test"], ambiguousValues: [] },
  });
  const rows = await cellsOf(pageId);
  const [ada, alan, grace] = [await contactId("Ada Lovelace"), await contactId("Alan Turing"), await contactId("Grace Hopper")];
  assert.deepEqual(rows.get("One")!.requester, [ada]);
  assert.deepEqual(rows.get("Several")!.requester, [ada, alan, grace]);
  assert.deepEqual(rows.get("List")!.requester, [alan]);
  assert.deepEqual(rows.get("Missing")!.requester, []);
  assert.deepEqual(rows.get("Case")!.requester, [ada, grace]);
  assert.deepEqual(rows.get("Empty")!.requester, []);
  // Nothing was created among the contacts.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", contacts))!.n), before);
});

test("ambiguous values link nothing; a value with a comma a record has stays whole; a parent takes one", async () => {
  const pageId = await tickets();
  const answer = importAnswer.parse(await command(owner, {
    action: "rows.import",
    pageId,
    relationMatch: { requester: "login" },
    rows: [
      { title: "Kim", ref: "T-1", requester: "kim, ada" },
      { title: "Jane", ref: "T-2", requester: "doe, jane" },
    ],
  }));
  assert.deepEqual(answer.relations!.requester, { matched: 2, missing: 0, ambiguous: 1, missingValues: [], ambiguousValues: ["kim"] });
  const rows = await cellsOf(pageId);
  assert.deepEqual(rows.get("Kim")!.requester, [await contactId("Ada Lovelace")]);
  assert.deepEqual(rows.get("Jane")!.requester, [await contactId("Comma")]);
  // A parent (a relation to the database itself) by a reference: the first one found.
  await command(owner, { action: "rows.import", pageId, relationMatch: { parent: "ref" }, rows: [{ title: "Child", parent: "T-2, T-1" }] });
  const jane = (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)).find((r) => JSON.parse(r.cells).title === "Jane")!.id;
  assert.deepEqual((await cellsOf(pageId)).get("Child")!.parent, [jane]);
});

test("e-mail addresses ignore letter case: two records with one address in other cases are not clear; other types keep it", async () => {
  const pageId = await tickets();
  const people = await databasePage("Personen", CONTACT_FIELDS.filter((f) => f.type !== "id"), [
    { title: "Jane 1", mail: "Jane.Doe@example.test", login: "Jane" },
    { title: "Jane 2", mail: "jane.doe@example.test", login: "jane" },
    { title: "Max", mail: "MAX@example.test", login: "max" },
  ]);
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields: [...d.fields, { id: "people", name: "Personen", type: "relation", relationPage: people }] });
  const byMail = matchAnswer.parse(await command(owner, { action: "rows.import.relations", pageId, fieldId: "people", propertyId: "mail", values: ["JANE.DOE@example.test", "mailto:max@EXAMPLE.test", "Max@example.test"] }));
  assert.deepEqual(byMail, { matched: 1, missing: 0, ambiguous: 1, missingValues: [], ambiguousValues: ["jane.doe@example.test"] });
  // A text property (a user name) still counts letter case: "Jane" and "jane" are two.
  const byLogin = matchAnswer.parse(await command(owner, { action: "rows.import.relations", pageId, fieldId: "people", propertyId: "login", values: ["Jane", "jane", "MAX"] }));
  assert.deepEqual(byLogin, { matched: 2, missing: 1, ambiguous: 0, missingValues: ["MAX"], ambiguousValues: [] });
  await command(owner, { action: "rows.import", pageId, relationMatch: { people: "mail" }, rows: [{ title: "M", people: "Mailto:Max@Example.Test" }] });
  const maxId = (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", people)).find((r) => JSON.parse(r.cells).title === "Max")!.id;
  assert.deepEqual((await cellsOf(pageId)).get("M")!.people, [maxId]);
});

test("ticket numbers match as shown (KON-2) or as the number", async () => {
  const pageId = await tickets();
  const n = await contactNumber("Alan Turing");
  await command(owner, { action: "rows.import", pageId, relationMatch: { requester: "number" }, rows: [{ title: "A", requester: `KON-${n}` }, { title: "B", requester: String(n) }] });
  const rows = await cellsOf(pageId);
  const alan = await contactId("Alan Turing");
  assert.deepEqual([rows.get("A")!.requester, rows.get("B")!.requester], [[alan], [alan]]);
});

test("rows.import.relations previews each value once and changes nothing", async () => {
  const pageId = await tickets();
  const preview = matchAnswer.parse(await command(editor, {
    action: "rows.import.relations",
    pageId,
    fieldId: "requester",
    propertyId: "login",
    values: ["ada, alan", "ada", "kim", "x", ["grace"]],
  }));
  assert.deepEqual(preview, { matched: 3, missing: 1, ambiguous: 1, missingValues: ["x"], ambiguousValues: ["kim"] });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n), 0);
});

test("refused: not a relation, a property that cannot identify a record, viewers", async () => {
  const pageId = await tickets();
  await refused(command(owner, { action: "rows.import", pageId, relationMatch: { title: "mail" }, rows: [{ title: "x" }] }), 400);
  await refused(command(owner, { action: "rows.import", pageId, relationMatch: { requester: "tags" }, rows: [{ title: "x", requester: "a" }] }), 400);
  await refused(command(owner, { action: "rows.import", pageId, relationMatch: { requester: "nope" }, rows: [{ title: "x", requester: "a" }] }), 400);
  await refused(command(owner, { action: "rows.import.relations", pageId, fieldId: "requester", propertyId: "tags", values: ["a"] }), 400);
  await refused(command(viewer, { action: "rows.import.relations", pageId, fieldId: "requester", propertyId: "mail", values: ["a"] }), 403);
  await refused(command(viewer, { action: "rows.import", pageId, relationMatch: { requester: "mail" }, rows: [{ title: "x", requester: "a" }] }), 403);
});

test("permissions: hidden records are not found, an unreadable database refuses", async () => {
  const pageId = await tickets();
  // Grace's record is private to the owner: the editor does not find it.
  await run("UPDATE rows SET access='private' WHERE id=?", await contactId("Grace Hopper"));
  try {
    const preview = matchAnswer.parse(await command(editor, {
      action: "rows.import.relations",
      pageId,
      fieldId: "requester",
      propertyId: "mail",
      values: ["grace@example.test", "ada@example.test"],
    }));
    assert.deepEqual([preview.matched, preview.missing], [1, 1]);
    const own = matchAnswer.parse(await command(owner, { action: "rows.import.relations", pageId, fieldId: "requester", propertyId: "mail", values: ["grace@example.test"] }));
    assert.equal(own.matched, 1);
  } finally {
    await run("UPDATE rows SET access='inherit' WHERE id=?", await contactId("Grace Hopper"));
  }
  // A related database the editor may not read: refused, nothing imported.
  const secret = await databasePage("Geheim", [
    { id: "title", name: "Name", type: "text" },
    { id: "mail", name: "E-Mail", type: "email" },
  ], [{ title: "S", mail: "s@example.test" }]);
  const d = await database(pageId);
  await command(owner, {
    action: "database.update",
    pageId,
    version: d.version,
    views: d.views,
    fields: [...d.fields, { id: "secret", name: "Geheim", type: "relation", relationPage: secret }],
  });
  const privateSpace = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true }));
  await run("UPDATE pages SET space_id=? WHERE id=?", privateSpace.id, secret);
  await refused(command(editor, { action: "rows.import.relations", pageId, fieldId: "secret", propertyId: "mail", values: ["s@example.test"] }), 403);
  const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n);
  await assert.rejects(command(editor, { action: "rows.import", pageId, relationMatch: { secret: "mail" }, rows: [{ title: "x", secret: "s@example.test" }] }), HttpError);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n), count);
  // The owner reads it.
  const own = matchAnswer.parse(await command(owner, { action: "rows.import.relations", pageId, fieldId: "secret", propertyId: "mail", values: ["s@example.test"] }));
  assert.equal(own.matched, 1);
});

test("a property hidden from the person cannot be matched by", async () => {
  const pageId = await tickets();
  const d = await database(contacts);
  const fields = d.fields.map((f) => (f.id === "login" ? { ...f, access: { read: "owners" as const } } : f));
  await command(owner, { action: "database.update", pageId: contacts, version: d.version, views: d.views, fields });
  try {
    await refused(command(editor, { action: "rows.import.relations", pageId, fieldId: "requester", propertyId: "login", values: ["ada"] }), 400);
    await refused(command(editor, { action: "rows.import", pageId, relationMatch: { requester: "login" }, rows: [{ title: "x", requester: "ada" }] }), 400);
    const own = matchAnswer.parse(await command(owner, { action: "rows.import.relations", pageId, fieldId: "requester", propertyId: "login", values: ["ada"] }));
    assert.equal(own.matched, 1);
  } finally {
    const now = await database(contacts);
    await command(owner, { action: "database.update", pageId: contacts, version: now.version, views: now.views, fields: CONTACT_FIELDS });
  }
});
