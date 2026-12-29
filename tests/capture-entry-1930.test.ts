// #1930: quick capture into an existing record of a database – found by
// title, written to like a page, with the record's own permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-entry-1930-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, all, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { withContentLocale } = await import("../lib/content-locale");
const { captureEntries } = await import("../lib/capture-entries");
const D = await import("../lib/desktop-capture");
const { widgetAction } = await import("../lib/mobile-widget-actions");
const { captureParse } = await import("../lib/mobile-capture");

const TODAY = new Date().toISOString().slice(0, 10);
const TOMORROW = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const en = <T>(fn: () => T) => withContentLocale("en", fn);
async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const O = await account("Owner"),
  editor = await account("Editor"),
  viewer = await account("Viewer"),
  stranger = await account("Stranger");
const wid = await createWorkspace(O.id, "Entries");
const sid = (await bootstrap(O, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await createWorkspace(stranger.id, "Elsewhere");

const db = ((await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Projects" })) as { id: string }).id;
const record = async (title: string, content?: string) => {
  const { rowId } = (await command(O, { action: "capture.record", pageId: db, title, text: "" }, true)) as { rowId: string };
  if (content) {
    await run("DELETE FROM row_documents WHERE row_id=?", rowId);
    await run("UPDATE rows SET content=? WHERE id=?", content, rowId);
  }
  return rowId;
};
const website = await record("Website Relaunch", "<h2>Next</h2><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p>Domain</p></li></ul><h2>Notes</h2><p>Text about a kitchen</p>");
const secret = await record("Website Secret");
await run("UPDATE rows SET access='private',created_by=? WHERE id=?", O.id, secret);
const html = async (rowId: string) => (await one<{ content: string }>("SELECT content FROM rows WHERE id=?", rowId))!.content;
const tasks = async (rowId: string) => (await all<{ text: string; due: string | null }>("SELECT text,due FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx", db, rowId)).map((t) => ({ ...t }));
const names = async (user: Identity, q: string) => (await en(() => captureEntries(user, { q }))).entries.map((e) => e.name).sort();
const save = (user: Identity, body: Record<string, unknown>) => en(() => D.desktopCaptureSave(user, { targetId: db, today: TODAY, timeZone: "UTC", locale: "en", dueToday: false, task: true, ...body }));
const refused = (status: number) => (e: unknown) => (e as { status?: number }).status === status;

test("the search: records by title that the person may edit", async () => {
  assert.deepEqual(await names(O, "website"), ["Website Relaunch", "Website Secret"]);
  assert.deepEqual(await names(O, "relaunch web"), ["Website Relaunch"], "every word, in any order");
  assert.deepEqual(await names(O, "kitchen"), [], "the title counts, not the text");
  assert.deepEqual(await names(O, "w"), [], "two characters at least");
  assert.deepEqual(await names(O, "#website: (relaunch)"), ["Website Relaunch"], "no search language");
  assert.deepEqual(await names(editor, "website"), ["Website Relaunch"], "not a private record of somebody else");
  assert.deepEqual(await names(viewer, "website"), []);
  assert.deepEqual(await names(stranger, "website"), []);
  const [entry] = (await captureEntries(O, { q: "relaunch" })).entries;
  assert.deepEqual({ pageId: entry.pageId, rowId: entry.rowId, database: entry.database }, { pageId: db, rowId: website, database: "Projects" });
});

test("a task joins the record's list, under a heading, shows with the record as its source; undo", async () => {
  const before = await all("SELECT id FROM rows WHERE page_id=?", db);
  const preview = await en(() => D.capturePreview(editor, { targetId: db, rowId: website, text: "Mail Ana tomorrow #next", today: TODAY, task: true, locale: "en" }));
  assert.deepEqual(preview.target, { id: db, kind: "entry", rowId: website });
  assert.deepEqual((preview as { headings?: string[] }).headings, ["Next", "Notes"]);
  assert.deepEqual(preview.chips.filter((c) => c.applies).map((c) => c.kind).sort(), ["date", "heading"]);
  const saved = await save(editor, { rowId: website, text: "Mail Ana tomorrow #next" });
  assert.equal(saved.kind, "append");
  assert.equal(saved.target, "Website Relaunch");
  assert.ok(saved.url.includes(website));
  assert.deepEqual(await tasks(website), [{ text: "Domain", due: null }, { text: "Mail Ana", due: TOMORROW }]);
  assert.equal((await all("SELECT id FROM rows WHERE page_id=?", db)).length, before.length, "no new record");
  assert.ok((await html(website)).indexOf("Mail Ana") < (await html(website)).indexOf("Notes"));
  assert.ok(saved.kind === "append");
  assert.deepEqual(await en(() => D.captureUndo(editor, { kind: "append", pageId: db, rowId: website, ...saved.undo })), { undone: true });
  assert.deepEqual(await tasks(website), [{ text: "Domain", due: null }]);
});

test("a note, and a record nobody opened yet", async () => {
  const fresh = await record("Fresh");
  await save(O, { rowId: fresh, text: "Just a thought", task: false });
  assert.match(await html(fresh), /<p>Just a thought<\/p>/);
  await save(O, { rowId: fresh, text: "First" });
  assert.deepEqual(await tasks(fresh), [{ text: "First", due: null }]);
});

test("refused: viewers, strangers, somebody else's private record, a locked database, another database's id", async () => {
  await assert.rejects(save(viewer, { rowId: website, text: "x" }), refused(403));
  await assert.rejects(save(stranger, { rowId: website, text: "x" }), refused(404));
  await assert.rejects(save(editor, { rowId: secret, text: "x" }), refused(404));
  await assert.rejects(en(() => D.capturePreview(editor, { targetId: db, rowId: secret, text: "x", today: TODAY })), refused(404));
  await assert.rejects(en(() => D.captureUndo(editor, { kind: "append", pageId: db, rowId: secret, blocks: 1, digest: "0".repeat(32) })), refused(404));
  const other = ((await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Other" })) as { id: string }).id;
  await assert.rejects(save(O, { targetId: other, rowId: website, text: "x" }), refused(404));
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  await assert.rejects(save(O, { rowId: website, text: "x" }), refused(409));
  assert.deepEqual(await names(O, "website"), []);
  await run("UPDATE pages SET locked=0 WHERE id=?", db);
});

test("the phone: task with its text, note, photo; the chips as for a page", async () => {
  const phone = await record("Phone");
  const act = (body: Record<string, unknown>, file: { name: string; type: string; bytes: Buffer } | null = null) => en(() => widgetAction(O, { targetId: db, rowId: phone, ...body }, file));
  const shorthand = { parse: true, today: TODAY, locale: "en", zone: "UTC" };
  const done = await act({ action: "capture.task", title: "Buy tiles tomorrow", text: "White ones\nfrom the shop", ...shorthand });
  assert.equal(done.rowId, phone);
  assert.deepEqual(await tasks(phone), [{ text: "Buy tiles", due: TOMORROW }]);
  assert.match(await html(phone), /White ones<br ?\/?>from the shop/);
  // Without the parser too.
  await act({ action: "capture.task", title: "Plain", text: "More" });
  assert.equal((await tasks(phone)).length, 2);
  assert.match(await html(phone), /<p>More<\/p>/);
  await act({ action: "capture.note", title: "A note", text: "Details", ...shorthand });
  assert.match(await html(phone), /<p>A note<\/p><p>Details<\/p>/);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await act({ action: "capture.upload", type: "photo" }, { name: "wall.png", type: "image/png", bytes: png });
  assert.match(await html(phone), /<img[^>]+\/api\/files\//);
  const chips = await en(() => captureParse(O, { text: "Mail tomorrow #next", today: TODAY, locale: "en", targetId: db, rowId: website }));
  assert.deepEqual(chips.chips.map((c) => c.kind).sort(), ["date", "heading"]);
  await assert.rejects(en(() => widgetAction(viewer, { action: "capture.task", targetId: db, rowId: website, title: "x" })), refused(403));
});

test("the phone: more text of a task into a page is kept as well", async () => {
  const page = ((await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "document", title: "List" })) as { id: string }).id;
  await en(() => widgetAction(O, { action: "capture.task", targetId: page, title: "Call", text: "Ask for the price", parse: true, today: TODAY, locale: "en" }));
  const stored = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html;
  assert.match(stored, /Call[\s\S]*Ask for the price/);
  assert.deepEqual((await all<{ text: string }>("SELECT text FROM doc_tasks WHERE page_id=?", page)).map((t) => t.text), ["Call"]);
});
