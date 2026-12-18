// Importing tickets from other tools through the API (#1263,
// modules/databases/record-import.ts): row.create and rows.import update the record with
// the same key (`match`) instead of adding a second one, keep an original
// creation time (`createdAt`, API tokens with write access only) and an
// existing ticket number; comment.create imports a comment's history (its
// time and author's name) without notifying anyone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ticket-import-"));
const { all, one, run, id, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { importedTime } = await import("../modules/databases/record-import");
const { ticketCounter } = await import("../modules/database-model/ticket-numbers");
const { createdResult } = await import("./helpers/created-result");

// The answers of the commands and pages this file reads.
const rowAnswer = z.strictObject({ id: z.string(), status: z.string() });
const numbered = z.object({ id: z.string(), number: z.number() });
const shownRows = z.object({ rows: z.array(z.object({ id: z.string(), created_at: z.string() })) });
const shownComments = z.object({ comments: z.array(z.object({ id: z.string(), name: z.string(), importedAuthor: z.string().optional() })) });
const importReport = z.object({
  imported: z.number(),
  results: z.array(z.object({ index: z.number(), id: z.string().optional(), status: z.string(), reason: z.string().optional(), number: z.number().optional() })),
});
const rerunReport = z.object({ imported: z.number(), updated: z.number(), results: z.array(z.object({ id: z.string(), status: z.string() })) });
const quietReport = z.object({ results: z.array(z.object({})).optional() });
const statusCells = z.object({ status: z.string() });
const titleCells = z.object({ title: z.string() });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  const person: Identity = { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
  return person;
}
const owner = await user("Owner"),
  editor = await user("Editor");
const wid = await createWorkspace(owner.id, "Support");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
// The same people through an API token (modules/auth/api-tokens.ts).
const ownerToken: Identity = { ...owner, apiScope: "write" };
const editorToken: Identity = { ...editor, apiScope: "write" };
const readToken: Identity = { ...owner, apiScope: "read" };

const FIELDS: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "ext", name: "External ID", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "nr", name: "Nr", type: "id", prefix: "PRJ" },
  { id: "created", name: "Erstellt", type: "created_at" },
];
// Each database its own prefix (prefixes are unique per workspace); the
// imported values keep "PRJ-": the number counts under the database's prefix.
let made = 0;
async function tickets() {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tickets", kind: "database" })).id;
  const d = await database(pageId);
  const prefix = `T${String.fromCharCode(65 + made++)}`;
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields: FIELDS.map((f) => (f.type === "id" ? { ...f, prefix } : f)) });
  return pageId;
}
const refused = async (promise: ReturnType<typeof command>, status: number, message?: RegExp) =>
  await assert.rejects(promise, (cause) => cause instanceof HttpError && cause.status === status && (!message || message.test(cause.message)));
const record = async (rowId: string) =>
  (await one<{ cells: string; number: number; created_at: string }>("SELECT cells,number,created_at FROM rows WHERE id=?", rowId))!;
const count = async (pageId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n);

test("imported times: ISO 8601, UTC without a zone, not in the future, not before 1970", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  assert.equal(importedTime("2024-03-01", now), Date.parse("2024-03-01T00:00:00Z"));
  assert.equal(importedTime("2024-03-01T09:30", now), Date.parse("2024-03-01T09:30:00Z"));
  assert.equal(importedTime("2024-03-01 09:30:15", now), Date.parse("2024-03-01T09:30:15Z"));
  assert.equal(importedTime("2024-03-01T09:30:00+0200", now), Date.parse("2024-03-01T07:30:00Z"));
  assert.equal(importedTime("2024-03-01T09:30:00.123456Z", now), Date.parse("2024-03-01T09:30:00.123Z"));
  assert.equal(importedTime("1970-01-01T00:00:00Z", now), 0);
  // A little clock skew is fine and counts as now.
  assert.equal(importedTime("2026-12-17T12:00:30Z", now), now);
  for (const bad of ["2024-02-31", "yesterday", "", "1.3.2024", 1709285400000, null])
    assert.throws(() => importedTime(bad, now), (cause) => cause instanceof HttpError && cause.status === 400);
  for (const bad of ["2026-12-18T00:00:00Z", "1969-12-31T23:59:59Z"])
    assert.throws(() => importedTime(bad, now), (cause) => cause instanceof HttpError && cause.status === 400 && /Zukunft/.test(cause.message));
});

test("row.create with match: creates, then updates the record with the same key; several with the key change nothing", async () => {
  const pageId = await tickets();
  const first = rowAnswer.parse(await command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext" }, cells: { title: "Login broken", ext: "JIRA-1", status: "Open" } }));
  assert.equal(first.status, "created");
  const again = rowAnswer.parse(await command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext" }, cells: { title: "Login broken", ext: " JIRA-1 ", status: "Done" } }));
  assert.deepEqual(again, { id: first.id, status: "updated" });
  assert.equal(statusCells.parse(JSON.parse((await record(first.id)).cells)).status, "Done");
  const same = rowAnswer.parse(await command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext" }, cells: { ext: "JIRA-1", status: "Done" } }));
  assert.equal(same.status, "unchanged");
  assert.equal(await count(pageId), 1);
  // No key, no match with addMissing: false, a key two records have.
  await refused(command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext" }, cells: { title: "x" } }), 400);
  await refused(command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext", addMissing: false }, cells: { ext: "JIRA-9" } }), 404);
  await command(owner, { action: "rows.import", pageId, rows: [{ ext: "JIRA-2", title: "a" }, { ext: "JIRA-2", title: "b" }] });
  await refused(command(ownerToken, { action: "row.create", pageId, match: { fieldId: "ext" }, cells: { ext: "JIRA-2", title: "c" } }), 409, /Mehrere/);
  const titles = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", pageId)).map((r) => titleCells.parse(JSON.parse(r.cells)).title).sort();
  assert.deepEqual(titles, ["Login broken", "a", "b"]);
  // Not every property can be a key.
  await refused(command(ownerToken, { action: "row.create", pageId, match: { fieldId: "nr" }, cells: { title: "x" } }), 400);
});

test("row.create: createdAt only from write tokens, within bounds, stored as the creation time and audited", async () => {
  const pageId = await tickets();
  const made = createdResult(await command(ownerToken, { action: "row.create", pageId, cells: { title: "Old" }, createdAt: "2021-05-04T08:15:00Z" }));
  assert.equal((await record(made.id)).created_at, "2021-05-04 08:15:00");
  // The "created" property shows it (modules/database-model/database.ts reads it from the record).
  const shown = shownRows.parse(await pageData(owner, pageId));
  assert.equal(shown.rows.find((r) => r.id === made.id)!.created_at, "2021-05-04 08:15:00");
  const audit = await one<{ detail: string }>("SELECT detail FROM audit WHERE action='row.import.createdAt' AND resource_id=?", pageId);
  assert.match(audit!.detail, new RegExp(`row=${made.id} createdAt=2021-05-04T08:15:00.000Z`));
  // The app's own requests and read tokens may not.
  await refused(command(owner, { action: "row.create", pageId, cells: { title: "x" }, createdAt: "2021-05-04T08:15:00Z" }), 403);
  await refused(command(readToken, { action: "row.create", pageId, cells: { title: "x" }, createdAt: "2021-05-04T08:15:00Z" }), 403);
  await refused(command(ownerToken, { action: "row.create", pageId, cells: { title: "x" }, createdAt: "2999-01-01T00:00:00Z" }), 400);
  await refused(command(ownerToken, { action: "row.create", pageId, cells: { title: "x" }, createdAt: "1960-01-01" }), 400);
  assert.equal(await count(pageId), 1);
  // A number stays what it was: the time a record was made offline.
  const offline = createdResult(await command(owner, { action: "row.create", pageId, cells: { title: "y" }, createdAt: Date.now() - 1000 }));
  assert.ok(Date.parse((await record(offline.id)).created_at.replace(" ", "T") + "Z") > Date.now() - 60_000);
});

test("row.create: an existing ticket number is kept when free, refused when taken; new records continue after it", async () => {
  const pageId = await tickets();
  const a = numbered.parse(await command(ownerToken, { action: "row.create", pageId, cells: { title: "A" }, ticketNumber: "PRJ-17" }));
  assert.equal(a.number, 17);
  assert.equal((await record(a.id)).number, 17);
  await refused(command(ownerToken, { action: "row.create", pageId, cells: { title: "B" }, ticketNumber: 17 }), 409, /vergeben/);
  await refused(command(ownerToken, { action: "row.create", pageId, cells: { title: "B" }, ticketNumber: "PRJ-x" }), 400);
  const next = createdResult(await command(ownerToken, { action: "row.create", pageId, cells: { title: "C" } }));
  assert.equal((await record(next.id)).number, 18);
  // A free lower number is kept too; the counter stays.
  const low = createdResult(await command(ownerToken, { action: "row.create", pageId, cells: { title: "D" }, ticketNumber: "0004" }));
  assert.equal((await record(low.id)).number, 4);
  assert.equal((await ticketCounter(pageId)).next, 19);
  // A database without ticket numbers.
  const plain = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Plain", kind: "database" })).id;
  await refused(command(ownerToken, { action: "row.create", pageId: plain, cells: {}, ticketNumber: 3 }), 400);
});

test("rows.import: a batch with key, creation times, ticket numbers, content and a per-row report", async () => {
  const pageId = await tickets();
  await command(owner, { action: "rows.import", pageId, rows: [{ title: "Twin", ext: "T" }, { title: "Twin", ext: "T" }] });
  const answer = importReport.parse(await command(ownerToken, {
    action: "rows.import",
    pageId,
    match: { fieldId: "ext" },
    keepTicketNumbers: true,
    report: true,
    rows: [
      { title: "First", ext: "E-1", status: "Open", nr: "PRJ-40" },
      { title: "Second", ext: "E-2", nr: "PRJ-41" },
      { title: "Ambiguous", ext: "T" },
      { title: "Taken", ext: "E-3", nr: "PRJ-40" },
      { title: "No number", ext: "E-4" },
    ],
    createdAt: ["2020-01-02T03:04:05Z", null, null, null, "2019-06-01"],
    contents: ["# Steps\n\n- open the app", null, null, null, null],
  }));
  assert.equal(answer.imported, 3);
  assert.deepEqual(
    answer.results.map(({ index, status, reason, number }) => ({ index, status, reason, number })),
    [
      { index: 0, status: "created", reason: undefined, number: 40 },
      { index: 1, status: "created", reason: undefined, number: 41 },
      { index: 2, status: "error", reason: "duplicateInDatabase", number: undefined },
      { index: 3, status: "error", reason: "ticketTaken", number: undefined },
      { index: 4, status: "created", reason: undefined, number: undefined },
    ],
  );
  const first = await record(answer.results[0].id!);
  assert.equal(first.created_at, "2020-01-02 03:04:05");
  assert.equal(first.number, 40);
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", answer.results[0].id!))!.html, /<h1>Steps<\/h1>/);
  assert.equal((await record(answer.results[4].id!)).created_at, "2019-06-01 00:00:00");
  assert.equal((await record(answer.results[4].id!)).number, 42);
  // The two twins stay as they were.
  assert.equal((await all("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%Ambiguous%'", pageId)).length, 0);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='row.import.createdAt' AND resource_id=? AND detail='records=2'", pageId));

  // The re-run updates by the key and keeps the creation time and numbers.
  const rerun = rerunReport.parse(await command(ownerToken, {
    action: "rows.import",
    pageId,
    match: { fieldId: "ext" },
    keepTicketNumbers: true,
    report: true,
    rows: [{ title: "First", ext: "E-1", status: "Done", nr: "PRJ-40" }, { title: "Second", ext: "E-2", nr: "PRJ-41" }],
    createdAt: ["2020-01-02T03:04:05Z", null],
  }));
  assert.equal(rerun.imported, 0);
  assert.deepEqual(rerun.results.map((r) => r.status), ["updated", "unchanged"]);
  assert.equal(rerun.results[0].id, answer.results[0].id);
  assert.equal(statusCells.parse(JSON.parse((await record(answer.results[0].id!)).cells)).status, "Done");
  assert.equal((await record(answer.results[0].id!)).created_at, "2020-01-02 03:04:05");

  // createdAt only from write tokens; keepTicketNumbers not with ticketFloor.
  await refused(command(owner, { action: "rows.import", pageId, rows: [{ title: "x" }], createdAt: ["2020-01-01"] }), 403);
  await refused(command(ownerToken, { action: "rows.import", pageId, rows: [{ title: "x" }], createdAt: ["2999-01-01"] }), 400);
  await refused(command(ownerToken, { action: "rows.import", pageId, rows: [{ title: "x" }], keepTicketNumbers: true, ticketFloor: 3 }), 400);
  // Without report the answer stays as it was.
  const quiet = quietReport.parse(await command(owner, { action: "rows.import", pageId, rows: [{ title: "z" }] }));
  assert.equal(quiet.results, undefined);
});

test("comment.create: imported history keeps time and author, notifies nobody, and is shown as imported", async () => {
  const pageId = await tickets();
  const rowId = createdResult(await command(ownerToken, { action: "row.create", pageId, cells: { title: "With history" } })).id;
  await run("DELETE FROM notifications");
  // An ordinary comment of the editor mentioning the owner notifies them …
  await command(editorToken, { action: "comment.create", pageId, rowId, body: "@Owner look" });
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=?", owner.id))!.n) > 0);
  await run("DELETE FROM notifications");
  // … an imported one doesn't.
  const imported = createdResult(await command(editorToken, {
    action: "comment.create",
    pageId,
    rowId,
    body: "@Owner this was in Jira",
    createdAt: "2022-02-02T10:00:00Z",
    authorName: "Jane Doe",
  }));
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications"))!.n), 0);
  const stored = (await one<{ created_at: string; import_author: string; author_id: string }>("SELECT created_at,import_author,author_id FROM comments WHERE id=?", imported.id))!;
  assert.deepEqual(stored, { created_at: "2022-02-02 10:00:00", import_author: "Jane Doe", author_id: editor.id });
  const comments = shownComments.parse(await pageData(owner, pageId)).comments;
  const shown = comments.find((c) => c.id === imported.id)!;
  assert.equal(shown.importedAuthor, "Jane Doe");
  assert.equal(shown.name, "Editor");
  // Imported history comes first, by its time.
  assert.equal(comments[0].id, imported.id);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='comment.import' AND resource_id=?", pageId));
  // Only write tokens; never as a reply by e-mail; sane names and times.
  await refused(command(editor, { action: "comment.create", pageId, rowId, body: "x", authorName: "Jane" }), 403);
  await refused(command(editorToken, { action: "comment.create", pageId, rowId, body: "x", authorName: "Jane", kind: "external_reply" }), 400);
  await refused(command(editorToken, { action: "comment.create", pageId, rowId, body: "x", authorName: "  " }), 400);
  await refused(command(editorToken, { action: "comment.create", pageId, rowId, body: "x", createdAt: "tomorrow" }), 400);
});

test("schema 208: comments.import_author", async () => {
  assert.ok(SCHEMA_VERSION >= 208);
  // db.columns(): SQLite and PostgreSQL alike (no PRAGMA in tests).
  const { db } = await import("../modules/platform/db-driver");
  const columns = await db.columns("comments");
  assert.ok(columns.includes("import_author"));
});
