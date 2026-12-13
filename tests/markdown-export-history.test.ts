// The comments and versions files of the Markdown ZIP (history: true) for a
// page and a record: comments of the page only (not its records'), one
// without an author, inline threads with their messages (deleted ones
// left out), and versions newest first without empty ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-md-history-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { enterContentLocale } = await import("../modules/platform/content-locale");
enterContentLocale("de");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const admin: Identity = { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
const wid = await createWorkspace(admin.id, "Familie");
const space = (await bootstrap(admin, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(b: Input) => command(admin, { workspaceId: wid, ...b });
const notes = createdResult(await act({ action: "page.create", spaceId: space, title: "Notizen", kind: "database", databaseKind: "documents" })).id;
const record = createdResult(await act({ action: "row.create", pageId: notes, cells: { title: "Versicherung" } })).id;
const doc = createdResult(await act({ action: "page.create", spaceId: space, title: "Haus", kind: "document" })).id;

const comment = (pageId: string, rowId: string | null, author: string | null, body: string, at: string) =>
  run("INSERT INTO comments(id,page_id,row_id,author_id,body,created_at) VALUES(?,?,?,?,?,?)", id(), pageId, rowId, author, body, at);
await comment(notes, record, uid, "Police prüfen", "2026-01-02 10:00:00");
await comment(notes, record, null, "Von früher", "2026-01-01 10:00:00");
await comment(notes, null, uid, "Zur Datenbank", "2026-01-03 10:00:00");
await comment(doc, null, uid, "Zur Seite", "2026-01-04 10:00:00");
const thread = id();
await run("INSERT INTO inline_threads(id,page_id,row_id,anchor,resolved,created_at) VALUES(?,?,?,?,1,?)", thread, doc, null, JSON.stringify({ quote: "Keller" }), "2026-01-05 10:00:00");
await run("INSERT INTO inline_threads(id,page_id,row_id,anchor,created_at) VALUES(?,?,?,?,?)", id(), doc, record, JSON.stringify({ quote: "Fremd" }), "2026-01-05 10:00:00");
const message = (body: string, at: string, deleted = 0) =>
  run("INSERT INTO inline_messages(id,thread_id,author_name,body,deleted,created_at) VALUES(?,?,?,?,?,?)", id(), thread, "Ben", body, deleted, at);
await message("Zweite", "2026-01-05 12:00:00");
await message("Erste", "2026-01-05 11:00:00");
await message("Gelöscht", "2026-01-05 11:30:00", 1);
const snap = (html: string, at: string) =>
  run("INSERT INTO snapshots(id,page_id,state,html,title,created_at) VALUES(?,?,?,?,?,?)", id(), doc, htmlState(html || "<p></p>"), html, "Haus", at);
await snap("<p>Alt</p>", "2026-01-01 08:00:00");
await snap("<p>Neu</p>", "2026-01-02 08:00:00");
await snap("", "2026-01-03 08:00:00");
const rowSnap = (html: string, at: string) =>
  run("INSERT INTO row_snapshots(id,row_id,state,html,created_at) VALUES(?,?,?,?,?)", id(), record, htmlState(html), html, at);
await rowSnap("<p>Stand A</p>", "2026-01-01 09:00:00");
await rowSnap("<p>Stand B</p>", "2026-01-02 09:00:00");

const zip = async (pageId: string) => await readExportZip((await exportMarkdown(admin, { pageId, format: "zip", includeSubpages: true, history: true })).bytes);

test("a record's comments file has its comments only, oldest first, without an author", async () => {
  const files = await zip(notes);
  const name = [...files.keys()].find((n) => n.endsWith(`-${record}.comments.md`))!;
  assert.ok(name, [...files.keys()].join(", "));
  const text = files.get(name)!.toString("utf8");
  assert.ok(text.indexOf("Von früher") < text.indexOf("Police prüfen"));
  assert.match(text, /## Unbekannt · 2026-01-01 10:00\n\nVon früher/);
  assert.doesNotMatch(text, /Zur Datenbank|Fremd/);
  const versions = [...files.keys()].filter((n) => n.includes(`-${record}.versions/`)).sort();
  assert.equal(versions.length, 2);
  assert.match(files.get(versions[0])!.toString("utf8"), /Stand A/);
});

test("a page's comments file has its own comments and inline threads; versions skip empty ones", async () => {
  const files = await zip(doc);
  const text = files.get("index.comments.md")!.toString("utf8");
  assert.match(text, /Zur Seite/);
  assert.match(text, /## Zur Textstelle · erledigt\n\n> Keller/);
  assert.ok(text.indexOf("Erste") < text.indexOf("Zweite"));
  assert.doesNotMatch(text, /Gelöscht|Fremd/);
  const versions = [...files.keys()].filter((n) => n.startsWith("index.versions/")).sort();
  assert.equal(versions.length, 2);
  assert.match(files.get(versions[1])!.toString("utf8"), /Neu/);
});
