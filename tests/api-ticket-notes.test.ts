// Notes nested in a ticket import (#1285, modules/databases/record-import.ts): row.create
// and rows.import take each record's comment history (`notes`) and add it
// as imported comments – sorted by time, idempotent by `externalId`, with
// the flags `internal` (only for the team, never for guests) and `system`
// (a system line); comment.create takes the flags as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ticket-notes-"));
const { all, one, run, id, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { markdownComment } = await import("../modules/document-model/comment-markdown");
const { NOTES_PER_RECORD } = await import("../modules/databases/record-import");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { createdResult } = await import("./helpers/created-result");
const { isZodRejection } = await import("./helpers/rejection");

// The answers of the commands and pages this file reads.
const noteCounts = z.object({ created: z.number(), skipped: z.number() });
const withNotes = z.object({ id: z.string(), notes: noteCounts });
const updatedWithNotes = withNotes.extend({ status: z.string() });
const importWithNotes = z.object({
  notes: noteCounts,
  results: z.array(z.object({ index: z.number(), id: z.string(), status: z.string(), notes: noteCounts.optional() })),
});
const commentAnswer = z.strictObject({ id: z.string(), skipped: z.boolean().optional() });
const shownComments = z.object({
  comments: z.array(
    z.object({ row_id: z.string().nullish(), body: z.string(), importedAuthor: z.string().optional(), internal: z.boolean().optional(), system: z.boolean().optional() }),
  ),
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  const person: Identity = { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
  return person;
}
const owner = await user("Owner"),
  guest = await user("Guest");
const wid = await createWorkspace(owner.id, "Support");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const token: Identity = { ...owner, apiScope: "write" };
const readToken: Identity = { ...owner, apiScope: "read" };

const FIELDS: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "ext", name: "External ID", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
];
async function tickets() {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tickets", kind: "database" })).id;
  const d = await database(pageId);
  await command(owner, { action: "database.update", pageId, version: d.version, views: d.views, fields: FIELDS });
  return pageId;
}
const refused = async (promise: ReturnType<typeof command>, status: number, message?: RegExp) =>
  await assert.rejects(
    promise,
    // An input zod refuses answers 400 as well (modules/api/api.ts).
    (cause) => (cause instanceof HttpError ? cause.status === status && (!message || message.test(cause.message)) : status === 400 && isZodRejection(cause)),
  );
type Stored = { body: string; rich_body: string | null; created_at: string; import_author: string | null; import_ref: string | null; internal: number | null; system: number | null };
const stored = async (rowId: string) =>
  await all<Stored>("SELECT body,rich_body,created_at,import_author,import_ref,internal,system FROM comments WHERE row_id=? ORDER BY created_at", rowId);
const shownTo = async (who: Identity, pageId: string, rowId: string) =>
  shownComments.parse(await pageData(who, pageId)).comments.filter((c) => c.row_id === rowId);

// The reporter's JSON shape (#1285), mapped to the API.
const reporterNotes = [
  { externalId: 2000008, authorName: "Person A", createdAt: "2026-12-14T14:54:04+01:00", text: "Person A hat diese Anfrage abgeschlossen", system: true },
  { externalId: 2000006, authorName: "Person B", createdAt: "2026-12-14T13:02:43+01:00", text: "Moin, benötigt auch die **Freigabe**." },
  { externalId: "n-3", authorName: "Person A", createdAt: "2026-12-14T13:30:00+01:00", text: "Freigabe beim Team angefragt.", internal: true },
];

test("Markdown notes become formatted comments; a text the format refuses stays as written", () => {
  const { content, body } = markdownComment("# Steps\n\n- **open** the app\n- [docs](https://example.test)\n\n> quoted");
  assert.equal(body, "Steps\nopen the app\ndocs\nquoted");
  assert.deepEqual(
    content.content!.map((n) => n.type),
    ["paragraph", "bulletList", "blockquote"],
  );
  // An unsafe link keeps only its text.
  assert.equal(JSON.stringify(markdownComment("[x](javascript:alert(1))").content).includes("javascript"), false);
  assert.equal(markdownComment("---").body, "---");
});

test("row.create with notes: added in time order with author, flags and external id; nobody notified", async () => {
  const pageId = await tickets();
  await run("DELETE FROM notifications");
  const made = withNotes.parse(await command(token, {
    action: "row.create",
    pageId,
    cells: { title: "Account/Zugang anlegen", ext: "1", status: "Done" },
    createdAt: "2026-12-14T13:02:43+01:00",
    notes: reporterNotes,
  }));
  assert.deepEqual(made.notes, { created: 3, skipped: 0 });
  const comments = await stored(made.id);
  assert.deepEqual(
    comments.map((c) => [c.created_at, c.import_author, c.import_ref, c.internal, c.system]),
    [
      ["2026-12-14 12:02:43", "Person B", "2000006", null, null],
      ["2026-12-14 12:30:00", "Person A", "n-3", 1, null],
      ["2026-12-14 13:54:04", "Person A", "2000008", null, 1],
    ],
  );
  assert.equal(comments[0].body, "Moin, benötigt auch die Freigabe.");
  assert.match(comments[0].rich_body!, /"bold"/);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications"))!.n), 0);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='comment.import' AND detail=?", `row=${made.id} notes=3`));

  // The app shows them as imported, "Intern" and as a system line.
  const shown = await shownTo(owner, pageId, made.id);
  assert.deepEqual(
    shown.map((c) => [c.importedAuthor, c.internal ?? false, c.system ?? false]),
    [
      ["Person B", false, false],
      ["Person A", true, false],
      ["Person A", false, true],
    ],
  );

  // A re-run with match: the record is updated, the notes it has are skipped.
  const again = updatedWithNotes.parse(await command(token, {
    action: "row.create",
    pageId,
    match: { fieldId: "ext" },
    cells: { title: "Account/Zugang anlegen", ext: "1", status: "Done" },
    notes: [...reporterNotes, { externalId: "n-4", text: "Nachtrag", createdAt: "2026-12-15T08:00:00Z" }],
  }));
  assert.equal(again.id, made.id);
  assert.deepEqual(again.notes, { created: 1, skipped: 3 });
  assert.equal((await stored(made.id)).length, 4);
});

test("notes: API tokens with write access only, sane times, names and limits", async () => {
  const pageId = await tickets();
  const notes = [{ text: "x" }];
  await refused(command(owner, { action: "row.create", pageId, cells: { title: "a" }, notes }), 403);
  await refused(command(readToken, { action: "row.create", pageId, cells: { title: "a" }, notes }), 403);
  await refused(command(owner, { action: "rows.import", pageId, rows: [{ title: "a" }], notes: [notes] }), 403);
  await refused(command(token, { action: "row.create", pageId, cells: { title: "a" }, notes: [{ text: "x", createdAt: "2999-01-01" }] }), 400);
  await refused(command(token, { action: "row.create", pageId, cells: { title: "a" }, notes: [{ text: "x", authorName: " " }] }), 400);
  await refused(command(token, { action: "row.create", pageId, cells: { title: "a" }, notes: [{ text: "  " }] }), 400);
  await refused(command(token, { action: "row.create", pageId, cells: { title: "a" }, notes: Array.from({ length: NOTES_PER_RECORD + 1 }, () => ({ text: "x" })) }), 400);
  // At most 10,000 notes in one call.
  const many = Array.from({ length: 21 }, () => Array.from({ length: 500 }, () => ({ text: "x" })));
  await refused(command(token, { action: "rows.import", pageId, rows: many.map((_, i) => ({ title: `r${i}` })), notes: many }), 413);
  // Nothing was added by the refused calls.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n), 0);
});

test("rows.import with notes by index: per-row counts in the report, a re-run adds only new notes", async () => {
  const pageId = await tickets();
  const call = async (notes: z.JSONType[]) =>
    importWithNotes.parse(await command(token, {
      action: "rows.import",
      pageId,
      match: { fieldId: "ext" },
      report: true,
      rows: [
        { title: "First", ext: "A" },
        { title: "Second", ext: "B" },
        { title: "No notes", ext: "C" },
      ],
      createdAt: ["2024-01-01T08:00:00Z", null, null],
      notes,
    }));
  const first = await call([
    [
      { externalId: "a2", text: "second", createdAt: "2024-01-02T08:00:00Z" },
      { externalId: "a1", text: "first", createdAt: "2024-01-01T09:00:00Z", internal: true },
    ],
    [{ externalId: "b1", text: "closed", system: true }],
    null,
  ]);
  assert.deepEqual(first.notes, { created: 3, skipped: 0 });
  assert.deepEqual(
    first.results.map((r) => [r.status, r.notes]),
    [
      ["created", { created: 2, skipped: 0 }],
      ["created", { created: 1, skipped: 0 }],
      ["created", undefined],
    ],
  );
  assert.deepEqual((await stored(first.results[0].id)).map((c) => c.body), ["first", "second"]);
  const rerun = await call([
    [
      { externalId: "a1", text: "first (changed)" },
      { externalId: "a2", text: "second" },
      { externalId: "a3", text: "third", createdAt: "2024-01-03T08:00:00Z" },
    ],
    [{ externalId: "b1", text: "closed", system: true }],
    null,
  ]);
  assert.deepEqual(rerun.results.map((r) => [r.status, r.notes]), [
    ["unchanged", { created: 1, skipped: 2 }],
    ["unchanged", { created: 0, skipped: 1 }],
    ["unchanged", undefined],
  ]);
  // A skipped note stays as it was.
  assert.deepEqual((await stored(first.results[0].id)).map((c) => c.body), ["first", "second", "third"]);
});

test("comment.create: internal, system and externalId for imports only; a known external id adds nothing", async () => {
  const pageId = await tickets();
  const rowId = createdResult(await command(token, { action: "row.create", pageId, cells: { title: "T" } })).id;
  const made = createdResult(await command(token, { action: "comment.create", pageId, rowId, body: "Only for us", internal: true, externalId: 7, authorName: "Jane" }));
  const again = commentAnswer.parse(await command(token, { action: "comment.create", pageId, rowId, body: "Only for us", internal: true, externalId: "7" }));
  assert.deepEqual(again, { id: made.id, skipped: true });
  const line = createdResult(await command(token, { action: "comment.create", pageId, rowId, body: "Jane closed this request", system: true }));
  const flags = await one<{ internal: number; system: number | null; import_ref: string }>("SELECT internal,system,import_ref FROM comments WHERE id=?", made.id);
  assert.deepEqual({ ...flags }, { internal: 1, system: null, import_ref: "7" });
  assert.equal((await one<{ system: number }>("SELECT system FROM comments WHERE id=?", line.id))!.system, 1);
  await refused(command(owner, { action: "comment.create", pageId, rowId, body: "x", internal: true }), 403);
  await refused(command(readToken, { action: "comment.create", pageId, rowId, body: "x", system: true }), 403);
  await refused(command(token, { action: "comment.create", pageId, rowId, body: "x", internal: true, kind: "external_reply" }), 400);
});

test("internal notes never reach guests, the customer portal or the requester", async () => {
  const pageId = await tickets();
  const rowId = createdResult(
    await command(token, {
      action: "row.create",
      pageId,
      cells: { title: "Shared" },
      notes: [
        { text: "Public history", createdAt: "2025-01-01T08:00:00Z" },
        { text: "Team only", createdAt: "2025-01-01T09:00:00Z", internal: true },
      ],
    }),
  ).id;
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
  await command(owner, { action: "grant.set", resourceId: pageId, userId: guest.id, role: "viewer" });
  assert.deepEqual((await shownTo(guest, pageId, rowId)).map((c) => c.body), ["Public history"]);
  assert.deepEqual((await shownTo(owner, pageId, rowId)).map((c) => c.body), ["Public history", "Team only"]);
  // The customer portal shows its own conversation (ticket_messages), the
  // requester gets only replies sent as such: imported notes are in neither.
  assert.equal(await one("SELECT 1 FROM ticket_messages WHERE row_id=?", rowId), undefined);
  assert.equal(await one("SELECT 1 FROM comments WHERE row_id=? AND kind IS NOT NULL", rowId), undefined);
  // A guest's Markdown export with history leaves them out as well.
  const text = async (who: Identity) => {
    const { bytes } = await exportMarkdown(who, { pageId, format: "zip", includeSubpages: true, history: true });
    const files = await readExportZip(bytes);
    return [...files.entries()].filter(([path]) => path.endsWith(".comments.md")).map(([, b]) => b.toString("utf8")).join("\n");
  };
  const forOwner = await text(owner);
  assert.match(forOwner, /Team only/);
  const forGuest = await text(guest);
  assert.match(forGuest, /Public history/);
  assert.doesNotMatch(forGuest, /Team only/);
});

test("a record restored from the trash keeps its notes' external ids and flags", async () => {
  const pageId = await tickets();
  const rowId = createdResult(await command(token, { action: "row.create", pageId, cells: { title: "Trash" }, notes: reporterNotes })).id;
  const before = await stored(rowId);
  await command(owner, { action: "row.delete", pageId, rowId });
  assert.equal((await stored(rowId)).length, 0);
  await command(owner, { action: "row.trash.restore", trashId: rowId });
  assert.deepEqual(await stored(rowId), before);
});

test("schema 212: comments.import_ref, internal and system", async () => {
  assert.ok(SCHEMA_VERSION >= 212);
  const { db } = await import("../modules/platform/db-driver");
  const columns = await db.columns("comments");
  for (const name of ["import_ref", "internal", "system"]) assert.ok(columns.includes(name), name);
});
