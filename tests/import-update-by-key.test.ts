// Re-importing a file into a database by a key column (#1175,
// modules/databases/import-keys.ts, modules/databases/import-update.ts): rows whose key matches exactly
// one record update its mapped properties, the others are added (or left
// out), and nothing is guessed – keys the file or the database has more
// than once are skipped and counted. Empty cells keep the value unless
// "Leere Zellen leeren" is on. Also: who may, the preview
// (rows.import.match) and a file of 10,000 rows in batches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity, Row } from "../modules/shared/types";
import { fileKeys, importKey, importPreview, isKeyField, updateCells, type ImportSummary, type MatchAnswer } from "../modules/databases/import-keys";
import { importInBatches } from "../modules/databases/import-batches";
import { csvImporter, parseCsvFile } from "../modules/databases/database-csv";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-update-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer");
const wid = await createWorkspace(owner.id, "Bestellungen");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;

const FIELDS: Field[] = [
  { id: "title", name: "Bestellnummer", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["offen", "versandt"] },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "note", name: "Notiz", type: "text" },
  { id: "paid", name: "Bezahlt", type: "checkbox" },
];
async function orders(records: Row["cells"][] = []) {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Bestellungen", kind: "database" })).id;
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields: FIELDS });
  if (records.length) await command(owner, { action: "rows.import", pageId, rows: records });
  return pageId;
}
const byKey = async (pageId: string) =>
  new Map(
    (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => {
      const cells: Row["cells"] = JSON.parse(r.cells);
      return [String(cells.title), cells] as const;
    }),
  );
const count = async (pageId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n);
const refused = async (promise: Promise<unknown>, status: number) =>
  await assert.rejects(promise, (e) => e instanceof HttpError && e.status === status);
const skipped = z.looseObject({
  duplicateInFile: z.number(),
  duplicateInDatabase: z.number(),
  noKey: z.number(),
  readOnly: z.number(),
  notAdded: z.number(),
}) satisfies z.ZodType<ImportSummary["skipped"]>;
const answerOf = z.looseObject({ imported: z.number(), updated: z.number(), unchanged: z.number(), skipped });
const matchOf = z.looseObject({
  matched: z.number(),
  readOnly: z.number(),
  ambiguous: z.number(),
  missing: z.number(),
  ambiguousKeys: z.array(z.string()),
}) satisfies z.ZodType<MatchAnswer>;

test("keys: text without formatting, white space trimmed, letter case counts; lists are no key", () => {
  const text: Field = { id: "nr", name: "Nr", type: "text" };
  const fields = [FIELDS[0], text];
  assert.equal(importKey("  A-12  ", text, fields), "A-12");
  assert.equal(importKey("A\\_12", text, fields), "A_12");
  assert.equal(importKey("a-12"), "a-12");
  assert.equal(importKey(42), "42");
  assert.equal(importKey(1.5), "1.5");
  assert.equal(importKey("Ａ１"), "A1");
  for (const none of [null, undefined, "", "   ", ["A"], { a: 1 }]) assert.equal(importKey(none), "");
  assert.deepEqual(
    FIELDS.filter(isKeyField).map((f) => f.id),
    ["title", "status", "amount", "note"],
  );
});

test("the file's keys: rows without a key and repeated keys are set apart", () => {
  const plan = fileKeys(["A", "B", "", "A", "C", "A", " "]);
  assert.deepEqual(plan.unique, [1, 4, 6]);
  assert.deepEqual(plan.noKey, [2]);
  assert.deepEqual(plan.duplicates, [{ key: "A", rows: [0, 3, 5] }]);
  // " " is a key here: the keys come normalised (importKey) – then it is none.
  assert.deepEqual(fileKeys(["A", "B", ""].map((k) => importKey(k))).noKey, [2]);
  const answer: MatchAnswer = { matched: 1, readOnly: 0, ambiguous: 0, missing: 1, ambiguousKeys: [] };
  assert.deepEqual(importPreview(fileKeys(["A", "B", "", "A"]), answer, true), {
    updated: 1,
    added: 1,
    skipped: { duplicateInFile: 2, duplicateInDatabase: 0, noKey: 1, readOnly: 0, notAdded: 0 },
  });
  assert.equal(importPreview(fileKeys(["B"]), answer, false).skipped.notAdded, 1);
});

test("empty cells: kept by default (left out, also an empty checkbox), cleared on request; the key stays", () => {
  const cells = { title: "A-1", amount: null, note: "", paid: false, status: "offen" };
  const raw = { Bestellnummer: "A-1", Betrag: "", Notiz: " ", Bezahlt: "", Status: "offen" };
  assert.deepEqual(updateCells(cells, raw, FIELDS, "title", false), { title: "A-1", status: "offen" });
  assert.deepEqual(updateCells(cells, raw, FIELDS, "title", true), cells);
});

test("rows.import with match: updates the one record of a key, adds the rest, skips what is not clear", async () => {
  const pageId = await orders([
    { title: "A-1", status: "offen", amount: 10, note: "Rückruf", paid: false },
    { title: "A-2", status: "offen", amount: 20 },
    { title: "A-3", amount: 30 },
    { title: "A-3", amount: 31 },
    { title: "A-4", amount: 40, note: "bleibt" },
  ]);
  // The preview: per unique key of the file.
  const preview = matchOf.parse(await command(owner, { action: "rows.import.match", pageId, fieldId: "title", keys: ["A-1", "A-3", "A-9", "A-4"] }));
  assert.deepEqual(preview, { matched: 2, readOnly: 0, ambiguous: 1, missing: 1, ambiguousKeys: ["A-3"] });

  const answer = answerOf.extend({ newOptions: z.array(z.looseObject({ options: z.array(z.string()) })) }).parse(await command(owner, {
    action: "rows.import",
    pageId,
    match: { fieldId: "title" },
    rows: [
      // Only the mapped properties change; the note has no cell and stays.
      { title: " A-1 ", status: "versandt", amount: 12, paid: true },
      // Two records have A-3: neither is touched.
      { title: "A-3", amount: 99 },
      // New.
      { title: "A-9", status: "neu", amount: 90 },
      // No key.
      { title: "", amount: 1 },
      // Twice in this call: neither row.
      { title: "A-2", amount: 21 },
      { title: "A-2", amount: 22 },
      // A cell given as empty clears (the app leaves empty cells out unless
      // "Leere Zellen leeren" is on).
      { title: "A-4", note: "" },
    ],
  }));
  assert.equal(answer.imported, 1);
  assert.equal(answer.updated, 2);
  assert.equal(answer.unchanged, 0);
  assert.deepEqual(answer.skipped, { duplicateInFile: 2, duplicateInDatabase: 1, noKey: 1, readOnly: 0, notAdded: 0 });
  // A new option of an added row, as before.
  assert.deepEqual(answer.newOptions.map((f) => f.options), [["neu"]]);
  const rows = await byKey(pageId);
  assert.deepEqual(rows.get("A-1"), { title: "A-1", status: "versandt", amount: 12, note: "Rückruf", paid: true });
  assert.equal(rows.get("A-2")!.amount, 20);
  assert.deepEqual((await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", pageId)).map((r) => JSON.parse(r.cells).amount).filter((a) => a === 30 || a === 31).sort(), [30, 31]);
  assert.equal(rows.get("A-9")!.amount, 90);
  assert.equal(rows.get("A-4")!.note, "");
  assert.equal(rows.get("A-4")!.amount, 40);
  assert.equal(await count(pageId), 6);

  // The same rows again: nothing changes, nothing is added twice.
  const again = answerOf.parse(await command(owner, { action: "rows.import", pageId, match: { fieldId: "title" }, rows: [{ title: "A-1", status: "versandt", amount: 12 }, { title: "A-9", amount: 90 }] }));
  assert.deepEqual([again.imported, again.updated, again.unchanged], [0, 0, 2]);
  assert.equal(await count(pageId), 6);

  // "Neue hinzufügen" off: rows without a match are left out.
  const only = answerOf.parse(await command(owner, { action: "rows.import", pageId, match: { fieldId: "title", addMissing: false }, rows: [{ title: "A-10", amount: 1 }, { title: "A-1", amount: 13 }] }));
  assert.deepEqual([only.imported, only.updated, only.skipped.notAdded], [0, 1, 1]);
  assert.equal(await count(pageId), 6);
  assert.equal((await byKey(pageId)).get("A-1")!.amount, 13);

  // A number property as the key: 7 and "7" are one key.
  const byNumber = answerOf.parse(await command(owner, { action: "rows.import", pageId, match: { fieldId: "amount" }, rows: [{ amount: 90, note: "per Betrag" }] }));
  assert.equal(byNumber.updated, 1);
  assert.equal((await byKey(pageId)).get("A-9")!.note, "per Betrag");
});

test("what cannot be the key, and what does not go with an update", async () => {
  const pageId = await orders([{ title: "A-1" }]);
  await refused(command(owner, { action: "rows.import", pageId, match: { fieldId: "paid" }, rows: [{ title: "A-1" }] }), 400);
  await refused(command(owner, { action: "rows.import", pageId, match: { fieldId: "missing" }, rows: [{ title: "A-1" }] }), 400);
  await refused(command(owner, { action: "rows.import.match", pageId, fieldId: "paid", keys: ["A-1"] }), 400);
  await refused(command(owner, { action: "rows.import", pageId, match: { fieldId: "title" }, ticketFloor: 3, rows: [{ title: "A-1" }] }), 400);
  // A value that does not fit refuses the whole call, the updates too.
  await refused(command(owner, { action: "rows.import", pageId, match: { fieldId: "title" }, rows: [{ title: "A-1", amount: 5 }, { title: "A-2", amount: "viel" }] }), 400);
  assert.equal((await byKey(pageId)).get("A-1")!.amount, undefined);
  // Content goes only with added records.
  const answer = answerOf.parse(
    await command(owner, {
      action: "rows.import",
      pageId,
      match: { fieldId: "title" },
      rows: [{ title: "A-1", note: "x" }, { title: "A-2" }],
      contents: ["# Nicht hier", "Neu hier"],
    }),
  );
  assert.deepEqual([answer.updated, answer.imported], [1, 1]);
  const docs = await all<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE page_id=? ORDER BY position", pageId);
  assert.deepEqual(docs.map((d) => [JSON.parse(d.cells).title, d.content.includes("Neu hier"), d.content.includes("Nicht hier")]), [
    ["A-1", false, false],
    ["A-2", true, false],
  ]);
});

test("permissions: viewers may not; read-only records are skipped, hidden ones are not matched", async () => {
  const pageId = await orders([{ title: "R-1", amount: 1 }, { title: "P-1", amount: 2 }, { title: "E-1", amount: 3 }]);
  const idOf = async (key: string) => (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)).find((r) => JSON.parse(r.cells).title === key)!.id;
  await run("UPDATE rows SET access='readonly' WHERE id=?", await idOf("R-1"));
  await run("UPDATE rows SET access='private' WHERE id=?", await idOf("P-1"));
  await refused(command(viewer, { action: "rows.import", pageId, match: { fieldId: "title" }, rows: [{ title: "E-1", amount: 9 }] }), 403);
  await refused(command(viewer, { action: "rows.import.match", pageId, fieldId: "title", keys: ["E-1"] }), 403);
  await refused(command({ ...editor, apiScope: "read" }, { action: "rows.import.match", pageId, fieldId: "title", keys: ["E-1"] }), 403);

  const preview = matchOf.parse(await command(editor, { action: "rows.import.match", pageId, fieldId: "title", keys: ["R-1", "P-1", "E-1"] }));
  // The private record is not the editor's to see: it counts as missing.
  assert.deepEqual(preview, { matched: 1, readOnly: 1, ambiguous: 0, missing: 1, ambiguousKeys: [] });
  const answer = answerOf.parse(
    await command(editor, {
      action: "rows.import",
      pageId,
      match: { fieldId: "title", addMissing: false },
      rows: [{ title: "R-1", amount: 9 }, { title: "P-1", amount: 9 }, { title: "E-1", amount: 9 }],
    }),
  );
  assert.deepEqual([answer.updated, answer.imported, answer.skipped.readOnly, answer.skipped.notAdded], [1, 0, 1, 1]);
  const rows = await byKey(pageId);
  assert.deepEqual([rows.get("R-1")!.amount, rows.get("P-1")!.amount, rows.get("E-1")!.amount], [1, 2, 9]);
  // The owner sees and may change all three.
  const own = matchOf.parse(await command(owner, { action: "rows.import.match", pageId, fieldId: "title", keys: ["R-1", "P-1", "E-1"] }));
  assert.equal(own.matched, 3);
});

test("the activity says import, the database keeps one version before it", async () => {
  const pageId = await orders([{ title: "V-1", amount: 1 }]);
  await command(owner, { action: "rows.import", pageId, match: { fieldId: "title" }, rows: [{ title: "V-1", amount: 2 }] });
  const rid = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pageId))!.id;
  // One "imported" entry for the update, not one per value (#1091).
  const { rowActivity } = await import("../modules/databases/row-activity");
  assert.deepEqual((await rowActivity(owner, pageId, rid)).entries.map((e) => e.kind), ["imported", "imported"]);
  const versions = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", pageId))!.n);
  await command(owner, { action: "rows.import", pageId, match: { fieldId: "title" }, rows: [{ title: "V-1", amount: 3 }] });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", pageId))!.n), versions);
});

test("10,000 rows from a CSV in batches: 9,000 updated, 1,000 added, within the time budget", async () => {
  const start = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `B-${i + 1}`, status: "offen", amount: i + 1, note: `Notiz ${i + 1}` }));
  const pageId = await orders();
  await importInBatches({ records: start(9_000), send: async (batch) => z.looseObject({ imported: z.number() }).parse(await command(owner, { action: "rows.import", pageId, ...batch })) });
  assert.equal(await count(pageId), 9_000);

  const lines = ["Bestellnummer,Status,Betrag,Notiz"];
  for (let i = 1; i <= 10_000; i++) lines.push(`B-${i},${i % 2 ? "versandt" : "offen"},${i * 2},${i % 3 ? "" : `Neu ${i}`}`);
  const parsed = parseCsvFile(lines.join("\n"));
  const fields = FIELDS.slice(0, 4);
  const mapped = parsed.rows.map(csvImporter(fields, FIELDS, { untitled: "Untitled", unavailable: "Not available" }));
  const plan = fileKeys(mapped.map((c) => importKey(c.title, FIELDS[0], FIELDS)));
  assert.equal(plan.unique.length, 10_000);
  const records = plan.unique.map((i) => updateCells(mapped[i], parsed.rows[i], fields, "title", false));

  const { triggerLookups } = await import("../modules/workflows/events");
  const lookups = triggerLookups();
  const began = Date.now();
  const preview = matchOf.parse(await command(owner, { action: "rows.import.match", pageId, fieldId: "title", keys: plan.unique.map((i) => plan.keys[i]) }));
  assert.deepEqual([preview.matched, preview.missing], [9_000, 1_000]);
  const seen: number[] = [];
  const outcome = await importInBatches({
    records,
    onProgress: (p) => seen.push(p.done),
    send: async (batch) => answerOf.parse(await command(owner, { action: "rows.import", pageId, ...batch, match: { fieldId: "title" } })),
  });
  const took = Date.now() - began;
  assert.equal(outcome.failed, undefined);
  assert.deepEqual(seen, [0, 5_000, 10_000]);
  assert.deepEqual([outcome.summary!.updated, outcome.summary!.added, outcome.summary!.unchanged], [9_000, 1_000, 0]);
  assert.equal(await count(pageId), 10_000);
  const rows = await byKey(pageId);
  assert.deepEqual(rows.get("B-3"), { title: "B-3", status: "versandt", amount: 6, note: "Neu 3" });
  // An empty cell kept the note.
  assert.deepEqual(rows.get("B-4"), { title: "B-4", status: "offen", amount: 8, note: "Notiz 4" });
  assert.equal(rows.get("B-9999")!.amount, 19_998);
  // What is the same for every record is asked once per call, not per
  // record (modules/platform/batch-facts.ts).
  assert.ok(triggerLookups() - lookups < 10, `${triggerLookups() - lookups} lookups`);
  assert.ok(took < 60_000, `took ${took} ms`);
});
