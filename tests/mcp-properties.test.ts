// Database properties through MCP (#912): create_page with own properties,
// add_property, update_property and delete_property (lib/mcp.ts,
// lib/mcp-properties.ts) – the same command as the property dialog.
import type { StoredVersionContent } from "../lib/version-payload";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-properties-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { versionHtml } = await import("../lib/version-payload");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, database } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
import type { Field, Identity } from "../lib/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope: "read" | "write") {
  const { token } = (await command(user, { action: "token.create", name: `MCP ${scope}`, scope })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
let seq = 0;
async function call(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { error: !!answer.result.isError, text: answer.result.content[0].text, parts: answer.result.content.map((c) => c.text) };
}
type FieldInfo = { id: string; name: string; type: string; options?: string[]; optionSections?: { id: string; name: string; options: string[] }[]; formula?: string; format?: string; decimals?: number; unit?: string; relationDatabaseId?: string; showWithSubPages?: boolean; noTime?: boolean; multiple?: boolean; prefix?: string; aggregate?: string };
const ok = async (user: Identity, name: string, args: Record<string, unknown>) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text) as { id: string; property?: FieldInfo; properties: FieldInfo[]; deleted?: { id: string; name: string }; restore?: string };
};
const fields = async (db: string) => (await database(db)).fields as Field[];
const cellsOf = async (rowId: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells) as Record<string, unknown>;
const snapshots = async (pageId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", pageId))!.n);

const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
const teamSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const benWrite = await tokenFor(ben, "write"),
  benRead = await tokenFor(ben, "read"),
  cleoWrite = await tokenFor(cleo, "write"),
  anaWrite = await tokenFor(ana, "write");

test("the property tools are listed for write tokens only, delete_property and update_property as destructive", async () => {
  for (const name of ["add_property", "update_property", "delete_property"]) {
    assert.ok(mcpToolNames(benWrite).includes(name), name);
    assert.equal(mcpToolNames(benRead).includes(name), false, name);
  }
  const listed = (
    (await handleMcpMessage(benWrite, { jsonrpc: "2.0", id: ++seq, method: "tools/list" })) as unknown as {
      result: { tools: { name: string; description: string; inputSchema: { properties: Record<string, { enum?: string[] }> }; annotations: { destructiveHint: boolean; readOnlyHint: boolean } }[] };
    }
  ).result.tools;
  const tool = (name: string) => listed.find((t) => t.name === name)!;
  assert.equal(tool("delete_property").annotations.destructiveHint, true);
  assert.equal(tool("update_property").annotations.destructiveHint, true);
  assert.equal(tool("add_property").annotations.destructiveHint, false);
  assert.equal(tool("add_property").annotations.readOnlyHint, false);
  assert.match(tool("delete_property").description, /VALUES IN THAT COLUMN ARE REMOVED/);
  assert.ok(tool("add_property").inputSchema.properties.type.enum!.includes("multiselect"));
  assert.ok(tool("create_page").inputSchema.properties.properties);
});

test("create_page makes a database with its own properties instead of the default ones", async () => {
  const created = await ok(benWrite, "create_page", {
    workspaceId: wid,
    spaceId: teamSpace,
    title: "Bücher",
    kind: "database",
    properties: [
      { name: "Autor", type: "text" },
      { name: "Seiten", type: "number", format: "plain" },
      { name: "Preis", type: "number", format: "eur", decimals: 2 },
      { name: "Gelesen am", type: "date", noTime: true },
      { name: "Zustand", type: "select", options: ["Neu", "Gebraucht"] },
      { name: "Genres", type: "multiselect", options: ["Krimi", "Roman"] },
      { name: "Ausgeliehen", type: "checkbox" },
      { name: "Leser", type: "person", multiple: true },
      { name: "Webseite", type: "url" },
      { name: "Kosten je Seite", type: "formula", formula: "{Preis} / {Seiten}" },
    ],
  });
  const stored = await fields(created.id);
  assert.deepEqual(
    stored.map((f) => [f.name, f.type]),
    [["Name", "text"], ["Autor", "text"], ["Seiten", "number"], ["Preis", "number"], ["Gelesen am", "date"], ["Zustand", "select"], ["Genres", "multiselect"], ["Ausgeliehen", "checkbox"], ["Leser", "person"], ["Webseite", "url"], ["Kosten je Seite", "formula"]],
  );
  // No Status, Priority, Due …
  assert.equal(stored.some((f) => ["status", "priority", "date", "assignee", "tags"].includes(f.id)), false);
  const byName = (name: string) => stored.find((f) => f.name === name)!;
  assert.equal(byName("Preis").format, "eur");
  assert.equal(byName("Preis").decimals, 2);
  assert.equal(byName("Gelesen am").noTime, true);
  assert.equal(byName("Leser").multiPerson, true);
  assert.deepEqual(byName("Zustand").options, ["Neu", "Gebraucht"]);
  // Options get colours as in the dialog (#242).
  assert.ok(byName("Zustand").optionColors?.Neu);
  // The formula is stored by property ID and shown by name.
  assert.equal(byName("Kosten je Seite").formula!.includes(byName("Preis").id), true);
  assert.equal(created.properties.find((f) => f.name === "Kosten je Seite")!.formula, 'prop("Preis") / prop("Seiten")');
  // read_page lists the properties with ID and type.
  const read = await call(benWrite, "read_page", { pageId: created.id });
  const facts = JSON.parse(read.parts[1]) as { properties: FieldInfo[] };
  assert.deepEqual(facts.properties.map((f) => f.id), stored.map((f) => f.id));
  assert.equal(facts.properties.find((f) => f.name === "Seiten")!.type, "number");
  // A record goes in by the new names.
  await ok(benWrite, "create_record", { databaseId: created.id, properties: { Name: "Momo", Seiten: 300, Zustand: "Neu", Genres: ["Roman"] } });
  // Without properties the default task list stays.
  const plain = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Aufgaben", kind: "database" });
  assert.ok((await fields(plain.id)).some((f) => f.id === "priority"));
});

test("create_page with a refused property creates nothing", async () => {
  const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE workspace_id=? AND title='Kaputt'", wid))!.n);
  const before = await count();
  const bad = await call(benWrite, "create_page", {
    workspaceId: wid,
    spaceId: teamSpace,
    title: "Kaputt",
    kind: "database",
    properties: [{ name: "Summe", type: "formula", formula: "{Gibt es nicht} + 1" }],
  });
  assert.equal(bad.error, true);
  assert.match(bad.text, /Gibt es nicht/);
  const twice = await call(benWrite, "create_page", {
    workspaceId: wid,
    spaceId: teamSpace,
    title: "Kaputt",
    kind: "database",
    properties: [{ name: "A", type: "text" }, { name: "a", type: "number" }],
  });
  assert.equal(twice.error, true);
  assert.match(twice.text, /already exists|gibt es schon/);
  const wrongSetting = await call(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Kaputt", kind: "database", properties: [{ name: "A", type: "text", options: ["x"] }] });
  assert.equal(wrongSetting.error, true);
  assert.match(wrongSetting.text, /options/);
  const document = await call(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Kaputt", properties: [{ name: "A", type: "text" }] });
  assert.equal(document.error, true);
  assert.equal(await count(), before);
});

test("add_property adds each common type, at a position, and a relation with a rollup", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Projekte", "database");
  const before = (await fields(db)).length;
  const types: Record<string, unknown>[] = [
    { name: "Notiz", type: "text" },
    { name: "Budget", type: "number", format: "percent", unit: "kg" },
    { name: "Start", type: "date" },
    { name: "Phase", type: "select", options: ["Idee", "Umsetzung"], optionColors: { Idee: "blue" } },
    { name: "Labels", type: "multiselect", options: ["A", "B"] },
    { name: "Fertig", type: "checkbox" },
    { name: "Mail", type: "email" },
    { name: "Telefon", type: "phone" },
    { name: "Link", type: "url" },
    { name: "Liste", type: "checklist" },
    { name: "Team", type: "person" },
    { name: "Anhänge", type: "files" },
    { name: "Nummer", type: "id" },
    { name: "Erstellt", type: "created_at", format: "iso" },
    { name: "Von", type: "created_by" },
  ];
  for (const spec of types) {
    const answer = await ok(benWrite, "add_property", { databaseId: db, ...spec });
    assert.equal(answer.property!.name, spec.name);
    assert.equal(answer.property!.type, spec.type);
  }
  const stored = await fields(db);
  assert.equal(stored.length, before + types.length);
  assert.equal(stored.find((f) => f.name === "Phase")!.optionColors!.Idee, "blue");
  assert.equal(stored.find((f) => f.name === "Nummer")!.prefix, "PROJ");
  // A position right after the title.
  const first = await ok(benWrite, "add_property", { databaseId: db, name: "Kunde", type: "text", position: 1 });
  assert.equal((await fields(db))[1].id, first.property!.id);
  // A relation to another database and a rollup over it.
  const people = await createPage(wid, teamSpace, ana.id, "Personen", "database");
  await ok(benWrite, "add_property", { databaseId: people, name: "Alter", type: "number" });
  await ok(benWrite, "add_property", { databaseId: db, name: "Mitwirkende", type: "relation", relationDatabaseId: people, twoWay: true, inverseName: "Projekte" });
  assert.ok((await fields(people)).some((f) => f.name === "Projekte" && f.type === "relation" && f.relationPage === db));
  const rollup = await ok(benWrite, "add_property", { databaseId: db, name: "Durchschnittsalter", type: "rollup", relationProperty: "Mitwirkende", rollupProperty: "Alter", aggregate: "average" });
  assert.equal(rollup.property!.aggregate, "average");
  // Its records with the sub-pages (#2013), and off again.
  const shown = await ok(benWrite, "update_property", { databaseId: db, property: "Mitwirkende", showWithSubPages: true });
  assert.equal(shown.property!.showWithSubPages, true);
  assert.equal((await fields(db)).find((f) => f.name === "Mitwirkende")!.showWithSubPages, true);
  assert.ok(!("showWithSubPages" in (await ok(benWrite, "update_property", { databaseId: db, property: "Mitwirkende", showWithSubPages: false })).property!));
  // Wrong inputs are refused with a clear message.
  const noTarget = await call(benWrite, "add_property", { databaseId: db, name: "Ohne Ziel", type: "relation" });
  assert.equal(noTarget.error, true);
  assert.match(noTarget.text, /relationDatabaseId/);
  const badFormat = await call(benWrite, "add_property", { databaseId: db, name: "X", type: "number", format: "furlong" });
  assert.equal(badFormat.error, true);
  assert.match(badFormat.text, /furlong/);
  const badType = await call(benWrite, "add_property", { databaseId: db, name: "X", type: "status" });
  assert.equal(badType.error, true);
  assert.match(badType.text, /Invalid arguments: type/);
  const taken = await call(benWrite, "add_property", { databaseId: db, name: "phase", type: "text" });
  assert.equal(taken.error, true);
  assert.match(taken.text, /“phase” already exists|„phase“ gibt es schon/);
  // In the reader's language: English.
  const { localizedMessage } = await import("../lib/i18n-errors");
  assert.equal(localizedMessage("Die Eigenschaft „X“ gibt es in dieser Datenbank nicht. Vorhanden: A, B.", "en"), "The property “X” does not exist in this database. Its properties: A, B.");
  assert.equal(localizedMessage("Die Einstellung „unit“ passt nicht zum Typ „date“.", "en"), "The setting “unit” does not fit the type “date”.");
  const notDb = await createPage(wid, teamSpace, ana.id, "Dokument");
  assert.equal((await call(benWrite, "add_property", { databaseId: notDb, name: "X", type: "text" })).error, true);
});

test("update_property renames, moves, changes the type and the options", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Bestellungen", "database");
  const { property: menge } = await ok(benWrite, "add_property", { databaseId: db, name: "Menge", type: "text" });
  const { property: status } = await ok(benWrite, "add_property", { databaseId: db, name: "Stand", type: "select", options: ["Offen", "Zu"] });
  const { id: rowId } = (await ok(benWrite, "create_record", { databaseId: db, properties: { Aufgabe: "Papier", Menge: "42", Stand: "Offen" } })) as unknown as { id: string };
  // Rename, by name.
  const renamed = await ok(benWrite, "update_property", { databaseId: db, property: "Menge", name: "Anzahl" });
  assert.equal(renamed.property!.name, "Anzahl");
  assert.equal(renamed.property!.id, menge!.id);
  // The title property can be renamed.
  await ok(benWrite, "update_property", { databaseId: db, property: "Aufgabe", name: "Artikel" });
  assert.equal((await fields(db))[0].name, "Artikel");
  // text → number: a value that is one becomes the number, as in the dialog.
  const number = await ok(benWrite, "update_property", { databaseId: db, property: menge!.id, type: "number", decimals: 0 });
  assert.equal(number.property!.type, "number");
  assert.equal(number.property!.decimals, 0);
  assert.equal((await cellsOf(rowId))[menge!.id], 42);
  // New numbers go in as numbers.
  await ok(benWrite, "update_record", { databaseId: db, recordId: rowId, properties: { Anzahl: "7" } });
  assert.equal((await cellsOf(rowId))[menge!.id], 7);
  // Options: renamed with the records, a new one added.
  const options = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", renameOptions: [{ from: "Offen", to: "In Arbeit" }] });
  assert.deepEqual(options.property!.options, ["In Arbeit", "Zu"]);
  assert.equal((await cellsOf(rowId))[status!.id], "In Arbeit");
  const added = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", options: ["In Arbeit", "Zu", "Storniert"] });
  assert.deepEqual(added.property!.options, ["In Arbeit", "Zu", "Storniert"]);
  // An option left out of the list: the record keeps its value.
  await ok(benWrite, "update_property", { databaseId: db, property: "Stand", options: ["Zu", "Storniert"] });
  assert.equal((await cellsOf(rowId))[status!.id], "In Arbeit");
  await ok(benWrite, "update_property", { databaseId: db, property: "Stand", options: ["In Arbeit", "Zu", "Storniert"] });
  // select → multiselect keeps the options.
  const multi = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", type: "multiselect" });
  assert.equal(multi.property!.type, "multiselect");
  assert.deepEqual(multi.property!.options, ["In Arbeit", "Zu", "Storniert"]);
  // Sections of the options (#2144): by name, the options follow them; one
  // that stays keeps its id, a renamed option its section.
  const sectioned = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", optionSections: [{ name: "Fertig", options: ["Storniert", "Zu"] }] });
  assert.deepEqual(sectioned.property!.options, ["Storniert", "Zu", "In Arbeit"]);
  const again = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", optionSections: [{ name: "Offen", options: [] }, { name: "fertig", options: ["Zu"] }] });
  assert.equal(again.property!.optionSections![1].id, sectioned.property!.optionSections![0].id);
  const kept = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", renameOptions: [{ from: "Zu", to: "Geschlossen" }] });
  assert.deepEqual(kept.property!.optionSections!.map((s) => s.options), [[], ["Geschlossen"]]);
  assert.match((await call(benWrite, "update_property", { databaseId: db, property: "Stand", optionSections: [{ name: "X", options: ["Fehlt"] }] })).text, /„Stand“|“Stand” has no option “Fehlt”/);
  const bare = await ok(benWrite, "update_property", { databaseId: db, property: "Stand", optionSections: [] });
  assert.equal(bare.property!.optionSections, undefined);
  assert.equal(bare.property!.options!.length, 3);
  // Moved to the place after the title.
  await ok(benWrite, "update_property", { databaseId: db, property: "Stand", position: 1 });
  assert.equal((await fields(db))[1].id, status!.id);
  // A formula over the renamed property.
  await ok(benWrite, "add_property", { databaseId: db, name: "Doppelt", type: "formula", formula: "{Anzahl} * 2" });
  const formula = await ok(benWrite, "update_property", { databaseId: db, property: "Doppelt", formula: "{Anzahl} * 3" });
  assert.equal(formula.property!.formula, 'prop("Anzahl") * 3');
  // …also written as prop("…").
  await ok(benWrite, "update_property", { databaseId: db, property: "Doppelt", formula: 'prop("Anzahl") * 4' });
  // Refusals: unknown property, unknown option, a setting of another type,
  // the title as an ID, the title moved, a name in use, nothing to change.
  const unknown = await call(benWrite, "update_property", { databaseId: db, property: "Gibt es nicht", name: "X" });
  assert.equal(unknown.error, true);
  assert.match(unknown.text, /(„Gibt es nicht“ gibt es in dieser Datenbank nicht\. Vorhanden|“Gibt es nicht” does not exist in this database\. Its properties): Artikel, Stand, Status, .*Anzahl, Doppelt\./);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Stand", renameOptions: [{ from: "Nie", to: "X" }] })).error, true);
  assert.match((await call(benWrite, "update_property", { databaseId: db, property: "Anzahl", options: ["x"] })).text, /„options“ passt nicht zum Typ „number“|“options” does not fit the type “number”/);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Artikel", type: "id" })).error, true);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Artikel", position: 2 })).error, true);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Anzahl", name: "stand" })).error, true);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Anzahl" })).error, true);
  assert.equal((await fields(db))[0].type, "text");
});

test("delete_property removes the column and keeps the database before as a version", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Inventar", "database");
  const { property } = await ok(benWrite, "add_property", { databaseId: db, name: "Ort", type: "text" });
  await ok(benWrite, "create_record", { databaseId: db, properties: { Aufgabe: "Stuhl", Ort: "Keller" } });
  const versions = await snapshots(db);
  const answer = await ok(benWrite, "delete_property", { databaseId: db, property: "Ort" });
  assert.equal(answer.deleted!.id, property!.id);
  assert.match(answer.restore!, /Version history/);
  assert.equal((await fields(db)).some((f) => f.id === property!.id), false);
  assert.equal(answer.properties.some((f) => f.id === property!.id), false);
  // The version before holds the property and its value.
  assert.equal(await snapshots(db), versions + 1);
  const version = JSON.parse(versionHtml((await one<StoredVersionContent>("SELECT html,html_gzip FROM snapshots WHERE page_id=? ORDER BY created_at DESC, seq DESC LIMIT 1", db))!)) as {
    database: { fields: Field[] };
    rows: { cells: Record<string, unknown> }[];
  };
  assert.ok(version.database.fields.some((f) => f.id === property!.id));
  assert.equal(version.rows[0].cells[property!.id], "Keller");
  // Gone from what the tools read.
  const query = JSON.parse((await call(benWrite, "query_database", { databaseId: db })).text) as { records: { properties: Record<string, unknown> }[] };
  assert.equal("Ort" in query.records[0].properties, false);
  // The title stays; unknown properties are named.
  const title = await call(benWrite, "delete_property", { databaseId: db, property: "Aufgabe" });
  assert.equal(title.error, true);
  assert.match(title.text, /Titel-Eigenschaft lässt sich nicht löschen|title property cannot be deleted/);
  const unknown = await call(benWrite, "delete_property", { databaseId: db, property: "Ort" });
  assert.equal(unknown.error, true);
  assert.match(unknown.text, /„Ort“ gibt es in dieser Datenbank nicht|“Ort” does not exist/);
});

test("rights: viewers, read tokens, locked and encrypted databases are refused", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Geschützt", "database");
  const count = async () => (await fields(db)).length;
  const before = await count();
  // A viewer of the workspace.
  const viewer = await call(cleoWrite, "add_property", { databaseId: db, name: "X", type: "text" });
  assert.equal(viewer.error, true);
  assert.equal((await call(cleoWrite, "update_property", { databaseId: db, property: "Status", name: "Y" })).error, true);
  assert.equal((await call(cleoWrite, "delete_property", { databaseId: db, property: "Status" })).error, true);
  // A read token.
  const read = await call(benRead, "add_property", { databaseId: db, name: "X", type: "text" });
  assert.equal(read.error, true);
  assert.match(read.text, /only read/);
  assert.equal((await call(benRead, "delete_property", { databaseId: db, property: "Status" })).error, true);
  // A locked database.
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  const locked = await call(benWrite, "add_property", { databaseId: db, name: "X", type: "text" });
  assert.equal(locked.error, true);
  assert.match(locked.text, /read-only|schreibgeschützt/);
  assert.equal((await call(benWrite, "update_property", { databaseId: db, property: "Status", name: "Y" })).error, true);
  assert.equal((await call(anaWrite, "delete_property", { databaseId: db, property: "Status" })).error, true);
  await run("UPDATE pages SET locked=0 WHERE id=?", db);
  assert.equal(await count(), before);
  assert.ok((await fields(db)).some((f) => f.name === "Status"));
  // An encrypted space: no new database with properties, no changes.
  const vault = id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id,encrypted) VALUES(?,?,?,?,?,?,1)", vault, wid, "Tresor", "", "workspace", ana.id);
  const sealed = await createPage(wid, vault, ana.id, "Geheim");
  const refused = await call(anaWrite, "add_property", { databaseId: sealed, name: "X", type: "text" });
  assert.equal(refused.error, true);
  assert.match(refused.text, /verschlüsselt|encrypted/i);
  const create = await call(anaWrite, "create_page", { workspaceId: wid, spaceId: vault, title: "Neu", kind: "database", properties: [{ name: "X", type: "text" }] });
  assert.equal(create.error, true);
  assert.match(create.text, /verschlüsselt|encrypted/i);
});
