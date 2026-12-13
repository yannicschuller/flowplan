// Large CSV imports into a database (modules/databases/import-batches.ts): the records go
// to rows.import in batches; new properties come with the first batch, new
// options are made once, a batch that fails stops the import with what came
// in, and the CSV export of the view has every record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { countNewOptions, importBatches, importInBatches, mapInSlices, IMPORT_BATCH_ROWS, IMPORT_NEW_OPTIONS_LIMIT } from "../modules/databases/import-batches";
import { csvImporter, databaseCsv, parseCsvFile } from "../modules/databases/database-csv";
import { sqliteOnly } from "./helpers/backend";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-batches-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, rows } = await import("../modules/api/api");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Batches", "batches@example.test");
const owner: Identity = { id: uid, name: "Batches", email: "batches@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Batches");
const space = (await bootstrap(owner, wid)).spaces[0].id;

const importReply = z.looseObject({
  imported: z.number(),
  newOptions: z.array(z.looseObject({ id: z.string(), name: z.string(), options: z.array(z.string()) })),
});

async function orders(fields: Field[]) {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Bestellungen", kind: "database" })).id;
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields });
  return pageId;
}
const ctx = { untitled: "Untitled", unavailable: "Not available" };

test("batches: at most 5,000 records and about 8 MB each, a large record alone", () => {
  const records = Array.from({ length: 12_001 }, (_, i) => ({ title: String(i) }));
  assert.deepEqual(importBatches(records), [
    [0, 5000],
    [5000, 10000],
    [10000, 12001],
  ]);
  assert.equal(IMPORT_BATCH_ROWS, 5000);
  assert.deepEqual(importBatches([]), []);
  // By size: three records of ~400 bytes with a limit of 1,000.
  const wide = Array.from({ length: 3 }, () => ({ note: "x".repeat(400) }));
  assert.deepEqual(importBatches(wide, 5000, 1000), [
    [0, 2],
    [2, 3],
  ]);
  // A record larger than the limit goes alone; multi-byte text counts in bytes.
  assert.deepEqual(importBatches([{ a: "ü".repeat(600) }, { a: "b" }], 5000, 1000), [
    [0, 1],
    [1, 2],
  ]);
});

test("new options are counted for the whole file, as rows.import counts them", () => {
  const fields: Field[] = [
    { id: "s", name: "Status", type: "select", options: ["Offen"] },
    { id: "m", name: "Labels", type: "multiselect", options: ["Rot"] },
    { id: "t", name: "Tags", type: "multiselect", options: [], tagOptions: true },
  ];
  const records = [
    { s: "offen", m: ["rot", "Blau"], t: ["egal"] },
    { s: " In Arbeit ", m: ["blau", "Grün"] },
    { s: "in arbeit", m: [] },
    { s: "" },
  ];
  // "In Arbeit", "Blau", "Grün" – letter case and spaces aside, tags never.
  assert.equal(countNewOptions(fields, records), 3);
  const many = Array.from({ length: IMPORT_NEW_OPTIONS_LIMIT + 1 }, (_, i) => ({ s: `Wert ${i}` }));
  assert.equal(countNewOptions(fields, many), IMPORT_NEW_OPTIONS_LIMIT + 1);
});

test("converting in slices gives the browser turns and can be cancelled", async () => {
  assert.deepEqual(await mapInSlices([1, 2, 3, 4, 5], (n) => n * 2, 2), [2, 4, 6, 8, 10]);
  const stop = new AbortController();
  stop.abort();
  assert.equal(await mapInSlices([1, 2], (n) => n, 1, stop.signal), null);
});

test("a large file in batches: new properties once, options once, records in the file's order", async () => {
  const fields: Field[] = [
    { id: "title", name: "Nr", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["offen"] },
    { id: "labels", name: "Labels", type: "multiselect", options: [] },
    { id: "amount", name: "Betrag", type: "number" },
  ];
  const pageId = await orders(fields);
  const total = 2 * IMPORT_BATCH_ROWS + 500;
  const lines = ["Nr,Status,Labels,Betrag,Region"];
  for (let i = 1; i <= total; i++) lines.push(`${i},${["offen", "Bezahlt", "VERSANDT"][i % 3]},"${i % 2 ? "Eilig" : "eilig, Ausland"}",${i}.5,Region ${i % 4}`);
  const parsed = parseCsvFile(lines.join("\n"));
  // The mapping step made "Region" a new property.
  const region: Field = { id: crypto.randomUUID(), name: "Region", type: "text" };
  const all = [...fields, region];
  const records = parsed.rows.map(csvImporter(all, all, ctx));
  assert.equal(countNewOptions(all, records), 4);
  const sent: { rows: number; newFields: number }[] = [];
  const seen: number[] = [];
  const outcome = await importInBatches({
    records,
    newFields: [region],
    onProgress: (p) => seen.push(p.done),
    send: async (batch) => {
      sent.push({ rows: batch.rows.length, newFields: batch.newFields?.length ?? 0 });
      return importReply.parse(await command(owner, { action: "rows.import", pageId, ...batch }));
    },
  });
  assert.deepEqual(sent, [
    { rows: 5000, newFields: 1 },
    { rows: 5000, newFields: 0 },
    { rows: 500, newFields: 0 },
  ]);
  assert.deepEqual(seen, [0, 5000, 10000, total]);
  assert.equal(outcome.imported, total);
  assert.equal(outcome.failed, undefined);
  // Each new option once, in the first batch that had it; a different
  // letter case takes the option's spelling.
  assert.deepEqual(outcome.newOptions, [
    { id: "status", name: "Status", options: ["Bezahlt", "VERSANDT"] },
    { id: "labels", name: "Labels", options: ["Eilig", "Ausland"] },
  ]);
  const d = await database(pageId);
  assert.deepEqual(d.fields.find((f: Field) => f.id === "status")?.options, ["offen", "Bezahlt", "VERSANDT"]);
  assert.deepEqual(d.fields.find((f: Field) => f.id === "labels")?.options, ["Eilig", "Ausland"]);
  assert.equal(d.fields.filter((f: Field) => f.name === "Region").length, 1);
  const stored = await rows(pageId);
  assert.equal(stored.length, total);
  // In the file's order, also across batches sent within the same second.
  assert.deepEqual(
    stored.slice(4998, 5003).map((r) => r.cells.title),
    ["4999", "5000", "5001", "5002", "5003"],
  );
  assert.equal(stored[stored.length - 1].cells.title, String(total));
  assert.deepEqual(stored[1].cells.labels, ["Eilig", "Ausland"]);
  assert.equal(stored[2].cells[region.id], "Region 3");
  // The CSV export of the view has every record, not just the ones shown.
  const csv = parseCsvFile(databaseCsv(d.fields, d.fields, stored, ctx));
  assert.equal(csv.rows.length, total);
  assert.equal(csv.rows[total - 1].Nr, String(total));
});

test("a batch that fails stops the import: what came in stays, the range is named", async () => {
  const pageId = await orders([
    { id: "title", name: "Nr", type: "text" },
    { id: "amount", name: "Betrag", type: "number" },
  ]);
  const records = Array.from({ length: 12 }, (_, i) => ({ title: String(i + 1), amount: i === 6 ? "zwölf" : i }));
  let calls = 0;
  const outcome = await importInBatches({
    records,
    rows: 5,
    send: async (batch) => {
      calls++;
      return importReply.parse(await command(owner, { action: "rows.import", pageId, ...batch }));
    },
  });
  assert.equal(calls, 2);
  assert.equal(outcome.imported, 5);
  assert.equal(outcome.total, 12);
  assert.equal(outcome.failed?.from, 6);
  assert.equal(outcome.failed?.to, 10);
  assert.match(outcome.failed?.message || "", /passt nicht in die Eigenschaft „Betrag“/);
  // The failed batch left nothing (one transaction per batch).
  assert.deepEqual((await rows(pageId)).map((r) => r.cells.title), ["1", "2", "3", "4", "5"]);
});

test("cancel stops before the next batch", async () => {
  const stop = new AbortController();
  const batches: number[] = [];
  const outcome = await importInBatches({
    records: Array.from({ length: 10 }, (_, i) => ({ title: String(i) })),
    rows: 4,
    signal: stop.signal,
    send: async (batch) => {
      batches.push(batch.rows.length);
      stop.abort();
      return { imported: batch.rows.length };
    },
  });
  assert.deepEqual(batches, [4]);
  assert.equal(outcome.cancelled, true);
  assert.equal(outcome.imported, 4);
});

test("the import keeps the database's state before it in the version history", async () => {
  const pageId = await orders([{ id: "title", name: "Nr", type: "text" }]);
  await run("UPDATE pages SET updated_at=? WHERE id=?", "2000-01-01 00:00:00", pageId);
  await run("DELETE FROM snapshots WHERE page_id=?", pageId);
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "1" }] });
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "2" }] });
  const { all } = await import("../modules/platform/db");
  // Once per editing session, not per batch.
  assert.equal((await all("SELECT id FROM snapshots WHERE page_id=?", pageId)).length, 1);
});

test("a database's records come in their order from the index (schema 194)", { skip: sqliteOnly }, async () => {
  const { all } = await import("../modules/platform/db");
  const plans = [
    await all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT * FROM rows WHERE page_id=? ORDER BY position", "x"), // sqlite-only
    await all<{ detail: string }>("EXPLAIN QUERY PLAN SELECT MAX(position) AS p FROM rows WHERE page_id=?", "x"), // sqlite-only
  ];
  for (const plan of plans) {
    assert.ok(plan.some((step) => /rows_page_position/.test(step.detail)), JSON.stringify(plan));
    assert.ok(!plan.some((step) => /TEMP B-TREE/.test(step.detail)), JSON.stringify(plan));
  }
});

test("computed cells: stored values as they are, computed ones worked out", async () => {
  const { computedCells } = await import("../modules/database-model/database");
  const fields: Field[] = [
    { id: "title", name: "Nr", type: "text" },
    { id: "n", name: "Betrag", type: "number" },
    { id: "gone", name: "Leer", type: "text" },
    { id: "f", name: "Doppelt", type: "formula", formula: 'prop("Betrag") * 2' },
    { id: "__proto__", name: "Seltsam", type: "text" },
  ];
  const row = {
    id: "r", page_id: "p", cells: { title: "A-1", n: 21, bad: 1 }, position: 0,
    created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1,
  };
  const cells = computedCells(row, fields);
  assert.equal(cells.title, "A-1");
  assert.equal(cells.f, 42);
  assert.ok(Object.hasOwn(cells, "gone") && cells.gone === undefined);
  assert.ok(Object.hasOwn(cells, "__proto__") && Object.getPrototypeOf(cells) === Object.prototype);
  assert.equal(cells.bad, 1, "cells without a property stay");
  assert.equal(computedCells({ ...row, cells: { n: Infinity } }, fields).n, "#ERROR");
});
