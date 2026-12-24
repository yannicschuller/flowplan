// Values an API token writes into records (#1563, modules/databases/client-cells.ts):
// unknown properties and values that do not fit are refused with 400 and
// the property's name – in row.create, rows.import, row.update and
// rows.bulk. The signed-in app keeps sending what it knew when a change was
// made (deleted properties, removed options), so nothing waiting offline is
// lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-client-cells-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { englishMessage, localizedMessage } = await import("../modules/i18n/i18n-errors");
const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const app = { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const token: Identity = { ...app, apiScope: "write" };
const wid = await createWorkspace(uid, "API");
const space = (await bootstrap(app, wid)).spaces[0].id;
const FIELDS: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "hours", name: "Stunden", type: "number" },
  { id: "date", name: "Datum", type: "date" },
  { id: "status", name: "Status", type: "select", options: ["Offen"], defaultValue: { kind: "value", value: "Offen" } } as Field,
  { id: "labels", name: "Labels", type: "multiselect", options: ["A", "B"] },
  { id: "done", name: "Fertig", type: "checkbox" },
  { id: "who", name: "Person", type: "person" },
  { id: "made", name: "Erstellt", type: "created_at" },
];
const db = ((await command(app, { action: "page.create", workspaceId: wid, spaceId: space, title: "DB", kind: "database" })) as { id: string }).id;
const d = await database(db);
await command(app, { action: "database.update", pageId: db, version: d.version, views: d.views, fields: [...FIELDS, { id: "link", name: "Link", type: "relation", relationPage: db }] });
const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", db))!.n);
const row = async (rid: string) => (await one<{ cells: string; version: number }>("SELECT cells,version FROM rows WHERE id=?", rid))!;
const refused = async (promise: Promise<unknown>, name: RegExp) =>
  await assert.rejects(promise, (e) => e instanceof HttpError && e.status === 400 && name.test(e.message));
const create = (who: Identity, cells: Record<string, unknown>, more = {}) => command(who, { action: "row.create", pageId: db, cells, ...more }) as Promise<{ id: string }>;

const BAD: [Record<string, unknown>, RegExp][] = [
  [{ hours: "viele" }, /^Stunden: /],
  [{ date: "2026-02-31" }, /^Datum: /],
  [{ status: "Gibtsnicht" }, /^Status: /],
  [{ labels: ["A", "Z"] }, /^Labels: /],
  [{ done: "ja" }, /^Fertig: /],
  [{ who: id() }, /^Person: /],
  [{ made: "2026-01-01" }, /^Erstellt: /],
  [{ link: [id()] }, /^Link: /],
  [{ title: { a: 1 } }, /^Titel: /],
  [{ unbekannt: "x" }, /unbekannt/],
];

test("row.create through a token: 400 with the property's name, nothing stored", async () => {
  const before = await count();
  for (const [cells, name] of BAD) await refused(create(token, { title: "x", ...cells }), name);
  assert.equal(await count(), before);
});

test("row.update names the property too", async () => {
  const { id: rid } = await create(token, { title: "x" });
  for (const [cells, name] of BAD) await refused(command(token, { action: "row.update", pageId: db, rowId: rid, version: (await row(rid)).version, cells }), name);
  const selected = [{ id: rid, version: (await row(rid)).version }];
  await refused(command(token, { action: "rows.bulk", pageId: db, operation: "update", rows: selected, cells: { unbekannt: "x" } }), /unbekannt/);
});

test("rows.import through a token: new options stay possible, the rest is refused", async () => {
  const before = await count();
  for (const [cells, name] of BAD.filter(([c]) => !("status" in c) && !("labels" in c)))
    await refused(command(token, { action: "rows.import", pageId: db, rows: [{ title: "ok" }, { title: "x", ...cells }] }), new RegExp(name.source.replace(/^\^|: $/g, "")));
  assert.equal(await count(), before);
  const [{ id: other }] = [await create(token, { title: "Ziel" })];
  await command(token, { action: "rows.import", pageId: db, rows: [{ title: 17, status: "Neu", labels: "A", who: uid, link: other, hours: null, date: "" }] });
  const last = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position DESC LIMIT 1", db))!.cells);
  assert.deepEqual([last.title, last.status, last.labels, last.who, last.link], ["17", "Neu", ["A"], uid, [other]]);
});

test("what scripts send legitimately keeps working", async () => {
  const { id: rid } = await create(token, { title: "x", hours: "2.5", date: "", status: null, labels: "A", done: null, who: [uid] });
  const cells = JSON.parse((await row(rid)).cells);
  assert.deepEqual([cells.hours, cells.status, cells.labels, cells.who], [2.5, "Offen", ["A"], uid]);
  // The repeat of a call that made the record stays a no-op, whatever changed since.
  const own = id();
  await create(token, { title: "x" }, { rowId: own });
  assert.equal((await create(token, { title: "x", gone: "1" }, { rowId: own })).id, own);
});

test("the app: values of a deleted property or a removed option do not lose the record", async () => {
  const own = id();
  assert.equal((await create(app, { title: "Offline", gone: "x", status: "Weg", hours: "3" }, { rowId: own })).id, own);
  assert.equal(JSON.parse((await row(own)).cells).title, "Offline");
  await command(app, { action: "rows.import", pageId: db, rows: [{ title: "CSV", gone: "x" }] });
});

test("the messages in other languages", async () => {
  await ensureCatalog("fr");
  assert.equal(englishMessage("Datum: Ungültiges Datum."), "Datum: Invalid date.");
  assert.equal(englishMessage("A: B: Verknüpfter Eintrag fehlt."), "A: B: Linked record missing.");
  assert.equal(englishMessage("Unbekannte Eigenschaft: foo"), "Unknown property: foo");
  assert.match(localizedMessage("Datum: Ungültiges Datum.", "fr"), /^Datum : .*[^.]\.$/);
  assert.notEqual(localizedMessage("Datum: Ungültiges Datum.", "fr"), "Datum : Invalid date.");
});
