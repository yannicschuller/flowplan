// Versions of databases stored gzip-compressed (schema 195,
// modules/document-model/version-payload.ts): what goes in comes out unchanged, versions from
// before (plain JSON in html) stay readable and restorable, a restore from a
// compressed version brings the records back, and the background step
// compresses the old ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-version-gzip-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { snapshotChanges } = await import("../modules/documents/version-history");
const { packVersion, versionHtml, packOldDatabaseVersions, resetPackedVersions } = await import("../modules/document-model/version-payload");
const { databaseVersionJson } = await import("../modules/databases/database-operations");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@example.test");
const owner: Identity = { id: uid, name: "Owner", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Versionen");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = <Input extends { action: string }>(body: Input) => command(owner, body);
const create = async (title: string, kind = "database") => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
type Stored = { id: string; html: string | null; html_gzip: Uint8Array | null; html_bytes: number | null };
const stored = (sid: string) => one<Stored>("SELECT id,html,html_gzip,html_bytes FROM snapshots WHERE id=?", sid);
const snapshot = async (pageId: string) => createdResult(await act({ action: "page.snapshot", pageId })).id;
const rowsOf = (pageId: string) => all<{ id: string; cells: string; version: number }>("SELECT id,cells,version FROM rows WHERE page_id=? ORDER BY position", pageId);

test("packing and reading give back the same text, also without compression", async () => {
  const text = JSON.stringify({ rows: [{ cells: { title: "Größe ✓ 漢字 \u{1F600}", empty: "", n: 0 } }], note: "\"quoted\"\n" });
  const packed = await packVersion(text);
  assert.equal(packed.html_bytes, Buffer.byteLength(text));
  assert.equal(packed.html_gzip[0], 0x1f);
  assert.equal(packed.html_gzip[1], 0x8b);
  assert.equal(versionHtml({ html: null, html_gzip: packed.html_gzip }), text);
  // As PostgreSQL and node:sqlite hand blobs over.
  assert.equal(versionHtml({ html: null, html_gzip: new Uint8Array(packed.html_gzip) }), text);
  // Old versions: plain html; nothing at all reads as empty.
  assert.equal(versionHtml({ html: text, html_gzip: null }), text);
  assert.equal(versionHtml({ html: text }), text);
  assert.equal(versionHtml({ html: null, html_gzip: null }), "");
});

test("a database's version is stored compressed and holds the same JSON as before", async () => {
  const table = await create("Bestellungen");
  await act({ action: "rows.import", pageId: table, rows: [{ title: "Ä erste" }, { title: "" }, { title: "Zweite \"x\"" }] });
  const sid = await snapshot(table);
  const row = (await stored(sid))!;
  assert.equal(row.html, null);
  assert.ok(row.html_gzip && row.html_gzip.byteLength > 0);
  const json = versionHtml(row);
  assert.equal(row.html_bytes, Buffer.byteLength(json));
  const data = JSON.parse(json);
  // The shape the readers know: records with their cells as objects.
  const rows = await rowsOf(table);
  assert.deepEqual(data.rows.map((r: { id: string }) => r.id), rows.map((r) => r.id));
  assert.deepEqual(data.rows.map((r: { cells: unknown }) => r.cells), rows.map((r) => JSON.parse(r.cells)));
  assert.equal(data.rows[0].page_id, table);
  assert.ok(Array.isArray(data.database.fields) && Array.isArray(data.comments) && Array.isArray(data.rowTemplates));
  // The records as they were written before (each record's cells parsed,
  // the whole stringified): the same values.
  const before = (await all<{ cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", table)).map((r) => ({ ...r, cells: JSON.parse(r.cells) }));
  assert.deepEqual(data.rows, JSON.parse(JSON.stringify(before)));
  // Records with their own rights keep their grants in the version.
  await run("UPDATE rows SET access='restricted' WHERE id=?", rows[0].id);
  const restricted = JSON.parse(await databaseVersionJson(table));
  assert.ok(Array.isArray(restricted.rows[0].grants));
  assert.equal(restricted.rows[1].grants, undefined);
  await run("UPDATE rows SET access='inherit' WHERE id=?", rows[0].id);
});

test("restoring a compressed version brings the records back; the comparison reads it", async () => {
  const table = await create("Aufträge");
  await act({ action: "rows.import", pageId: table, rows: [{ title: "Alt" }, { title: "Bleibt" }] });
  const sid = await snapshot(table);
  const [first] = await rowsOf(table);
  await act({ action: "row.update", pageId: table, rowId: first.id, version: first.version, cells: { title: "Neu" } });
  const changes = await snapshotChanges(owner, table, sid);
  assert.equal(changes.kind, "database");
  assert.equal(changes.changes.rows.changed.length, 1);
  await act({ action: "snapshot.restore", pageId: table, snapshotId: sid });
  assert.deepEqual((await rowsOf(table)).map((r) => JSON.parse(r.cells).title), ["Alt", "Bleibt"]);
});

test("versions from before (plain JSON) stay readable and restorable", async () => {
  const table = await create("Altbestand");
  await act({ action: "rows.import", pageId: table, rows: [{ title: "Vorher" }] });
  const json = await databaseVersionJson(table);
  const sid = id();
  await run("INSERT INTO snapshots(id,page_id,html,title,created_by) VALUES(?,?,?,?,?)", sid, table, json, "Altbestand", owner.id);
  const [row] = await rowsOf(table);
  await act({ action: "row.update", pageId: table, rowId: row.id, version: row.version, cells: { title: "Nachher" } });
  const changes = await snapshotChanges(owner, table, sid);
  assert.equal(changes.kind, "database");
  await act({ action: "snapshot.restore", pageId: table, snapshotId: sid });
  assert.equal(JSON.parse((await rowsOf(table))[0].cells).title, "Vorher");
});

test("the archive carries compressed versions as plain JSON and stores them compressed again", async () => {
  const table = await create("Archiviert");
  await act({ action: "rows.import", pageId: table, rows: [{ title: "Im Archiv" }] });
  const sid = await snapshot(table);
  const original = JSON.parse(versionHtml((await stored(sid))!));
  const imported = await importArchive(owner, wid, await exportArchive(owner, wid));
  const copy = imported.pageIds[table];
  const versions = await all<Stored>("SELECT id,html,html_gzip,html_bytes FROM snapshots WHERE page_id=?", copy);
  assert.ok(versions.length >= 1);
  for (const v of versions) {
    assert.equal(v.html, null);
    const data = JSON.parse(versionHtml(v));
    assert.equal(data.rows.length, original.rows.length);
    assert.equal(data.rows[0].cells.title, "Im Archiv");
  }
});

test("versions from before are compressed in the background; documents' versions stay as they are", async () => {
  const table = await create("Hintergrund");
  await act({ action: "rows.import", pageId: table, rows: [{ title: "Eins" }, { title: "Zwei" }] });
  const json = await databaseVersionJson(table);
  const old = [id(), id()];
  for (const sid of old) await run("INSERT INTO snapshots(id,page_id,html,title,created_by) VALUES(?,?,?,?,?)", sid, table, json, "Hintergrund", owner.id);
  const doc = await create("Notiz", "document");
  const docVersion = id();
  await run("INSERT INTO snapshots(id,page_id,html,title,created_by) VALUES(?,?,?,?,?)", docVersion, doc, "<p>Text</p>", "Notiz", owner.id);
  resetPackedVersions();
  // No time left: nothing happens, and the next run goes on.
  assert.equal(await packOldDatabaseVersions(0), 0);
  assert.ok(await packOldDatabaseVersions(60_000) >= 2);
  for (const sid of old) {
    const v = (await stored(sid))!;
    assert.equal(v.html, null);
    assert.equal(versionHtml(v), json);
    assert.equal(v.html_bytes, Buffer.byteLength(json));
  }
  assert.equal((await stored(docVersion))!.html, "<p>Text</p>");
  assert.equal((await stored(docVersion))!.html_gzip, null);
  // Done: the next run does not look again.
  assert.equal(await packOldDatabaseVersions(60_000), 0);
  // The comparison reads the compressed old version.
  assert.equal((await snapshotChanges(owner, table, old[0])).kind, "database");
});

test("a database of 10,000 records: the version takes a fraction of the space", async () => {
  const table = await create("Groß");
  const cities = ["Berlin", "München", "Zürich", "Köln"];
  for (let i = 0; i < 10_000; i += 5000)
    await act({
      action: "rows.import",
      pageId: table,
      rows: Array.from({ length: 5000 }, (_, k) => ({ title: `Bestellung ${i + k} – ${cities[(i + k) % 4]}`, status: (i + k) % 3 ? "Open" : "Done" })),
    });
  const sid = await snapshot(table);
  const v = (await one<{ html_bytes: number; packed: number }>("SELECT html_bytes,length(html_gzip) packed FROM snapshots WHERE id=?", sid))!;
  assert.ok(v.html_bytes > 3_000_000, `${v.html_bytes}`);
  // Measured: about a tenth.
  assert.ok(v.packed * 5 < v.html_bytes, `${v.packed} of ${v.html_bytes}`);
  assert.equal(JSON.parse(versionHtml((await stored(sid))!)).rows.length, 10_000);
});
