// Handwriting in record documents and on flashcards (#812,
// modules/notebooks/page-ink-store.ts, modules/study/study-content.ts, modules/study/study.ts withCardInk):
// drawing blocks of a record's document are read and written through the
// record (record permissions hold), with a document's limits per record; a
// surface stays with its record; duplicates, search, the trash and exports
// follow; card sides taken from the document carry the drawing as a
// picture, text-only places "[Handschrift]".
import { test } from "node:test";
import { studySettingsSchema } from "../modules/shared/study-schema";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-ink-"));
// As tests/study.test.ts: at least six hours before a study day ends.
const { studyClock } = await import("../modules/study/study-day");
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const store = await import("../modules/notebooks/page-ink-store");
const { emptyInk, withPage } = await import("../modules/shared/ink/model");
const { htmlState } = await import("../modules/document-model/document-server");
const { processSearchIndex, searchWorkspace } = await import("../modules/search/search-index");
const { inkPicture, withInkPictures } = await import("../modules/notebooks/ink-export");
const content = await import("../modules/study/study-content");
const { handwritingText, HANDWRITING_MARK } = await import("../modules/study/study-handwriting");
const { purgeTrashedRow } = await import("../modules/databases/row-trash");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const reader = await user("reader");
const wid = await createWorkspace(owner.id, "Karten"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
const act = async <Input extends { action: string }>(body: Input) => command(owner, body);
const zone = "Europe/Berlin";

async function deck(title: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Vorderseite", type: "text" },
      { id: "back", name: "Rückseite", type: "text" },
    ],
    views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [] }],
  });
  await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { document: "below" } } });
  return pageId;
}
const record = async (pageId: string, title: string, html: string) => {
  const rowId = createdResult(await act({ action: "row.create", pageId, cells: { title } })).id;
  if (await one("SELECT 1 FROM row_documents WHERE row_id=?", rowId)) await run("UPDATE row_documents SET html=?,state=? WHERE row_id=?", html, htmlState(html), rowId);
  else await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rowId, htmlState(html), html, id());
  return rowId;
};
const block = (surface: string, height = 200) => `<div data-ink-block="${surface}" data-ink-height="${height}" data-ink-paper="lined" class="ink-block-placeholder">Handschrift</div>`;
const pen = (n: number) => ({ id: `s${n}`, type: "pen" as const, color: "#1f1f1f", width: 1.6, points: [n, n, 0.5, n + 30, n + 4, 0.6, n + 60, n + 2, 0.55] });
const on = (surface: string, ...items: Parameters<typeof withPage>[2]) => withPage(emptyInk(), surface, items);

test("record documents keep drawing blocks through their record, with a document's limits", async () => {
  const pageId = await deck("Kanji");
  const a = await record(pageId, "水", `<p>Lesung</p><hr>${block("ink-mizu")}`);
  const b = await record(pageId, "火", `<p>Lesung</p>`);
  // Through the record only: the database page itself has no surfaces.
  await assert.rejects(async () => await store.readPageInk(owner, pageId, "ink-mizu"), { status: 400 });
  await assert.rejects(async () => await store.savePageInk(owner, pageId, "ink-mizu", { base: 0, doc: on("ink-mizu", pen(1)) }), { status: 400 });
  const saved = await store.savePageInk(owner, pageId, "ink-mizu", { base: 0, doc: on("ink-mizu", pen(1), pen(2)) }, Date.now(), a);
  assert.equal(saved.version, 1);
  assert.equal((await one<{ row_id: string }>("SELECT row_id FROM page_ink WHERE page_id=? AND surface=?", pageId, "ink-mizu"))!.row_id, a);
  const read = await store.readPageInk(reader, pageId, "ink-mizu", null, a);
  assert.equal(read.doc.pages["ink-mizu"].length, 2);
  assert.equal(read.canEdit, false);
  await assert.rejects(async () => await store.savePageInk(reader, pageId, "ink-mizu", { base: 1, doc: on("ink-mizu") }, Date.now(), a), { status: 403 });
  assert.deepEqual(await store.pageInkVersions(owner, pageId, a), { "ink-mizu": 1 });
  assert.deepEqual(await store.pageInkVersions(owner, pageId, b), {});
  // Another record naming the surface: never its state, a copy to take.
  const other = await store.readPageInk(owner, pageId, "ink-mizu", null, b);
  assert.equal(other.taken, true);
  assert.equal(other.version, 0);
  assert.equal(other.copied, true);
  assert.equal(other.doc.pages["ink-mizu"].length, 2);
  await assert.rejects(async () => await store.savePageInk(owner, pageId, "ink-mizu", { base: 0, doc: on("ink-mizu") }, Date.now(), b), { status: 409 });
  assert.deepEqual(await store.pageInkHistory(owner, pageId, "ink-mizu", b), []);
  // A copy pasted into a page or another record reads its source through the record.
  const fresh = await store.readPageInk(owner, pageId, "ink-copy", `${pageId}/ink-mizu`, b);
  assert.equal(fresh.copied, true);
  assert.equal(fresh.doc.pages["ink-copy"].length, 2);
  // A private record: neither its ink nor a copy of it for others.
  await act({ action: "row.access", pageId, rowId: a, access: "private", grants: [] });
  await assert.rejects(async () => await store.readPageInk(reader, pageId, "ink-mizu", null, a), { status: 404 });
  assert.equal((await store.readPageInk(reader, pageId, "ink-copy", `${pageId}/ink-mizu`, b)).copied, undefined);
  await act({ action: "row.access", pageId, rowId: a, access: "inherit", grants: [] });
  // The same limit as a document, per record.
  const now = Date.now();
  for (let i = 0; i < store.MAX_SURFACES; i++)
    await run("INSERT INTO page_ink(page_id,surface,data,version,updated_at,row_id) VALUES(?,?,?,?,?,?)", pageId, `fill-${i}`, "{}", 1, now, b);
  await assert.rejects(async () => await store.savePageInk(owner, pageId, "ink-one-more", { base: 0, doc: on("ink-one-more", pen(3)) }, Date.now(), b), { status: 413 });
  assert.equal((await store.savePageInk(owner, pageId, "ink-mizu-2", { base: 0, doc: on("ink-mizu-2", pen(3)) }, Date.now(), a)).version, 1);
  await run("DELETE FROM page_ink WHERE page_id=? AND surface LIKE 'fill-%'", pageId);
});

test("search, duplicates, exports and the trash follow the record", async () => {
  const pageId = await deck("Suche");
  const html = `<p>Vokabel</p><hr>${block("ink-search")}`;
  const rowId = await record(pageId, "Wort", html);
  const typed = { id: "t1", type: "text" as const, color: "#1f1f1f", size: 14, x: 10, y: 20, text: "Zwiebelturm" };
  await store.savePageInk(owner, pageId, "ink-search", { base: 0, doc: on("ink-search", typed, pen(1)) }, Date.now(), rowId);
  await processSearchIndex();
  const list = await searchWorkspace(owner, wid, "Zwiebelturm");
  assert.ok(list.some((h) => h.rowId === rowId), "the record is found by its handwriting");
  // Pictures: the record's own surface; a page has none of them.
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  assert.equal((await inkPicture(page, { id: "ink-search", height: 200 }))!.svg, null);
  assert.match((await inkPicture(page, { id: "ink-search", height: 200 }, { row: rowId }))!.svg || "", /<svg/);
  assert.match((await inkPicture(page, { id: "ink-search", height: 200 }, { rows: (r) => r === rowId }))!.svg || "", /<svg/);
  assert.equal((await inkPicture(page, { id: "ink-search", height: 200 }, { rows: () => false }))!.svg, null);
  const strict = await withInkPictures(html, page, { row: rowId, strict: true });
  assert.match(strict, /class="ink-block-static"/);
  assert.doesNotMatch(strict, /style=/);
  // A duplicate gets drawing blocks of its own, with a copy of the ink.
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version;
  const { ids: copied } = z.object({ ids: z.array(z.string()).nonempty() }).parse(await act({ action: "rows.bulk", pageId, operation: "duplicate", rows: [{ id: rowId, version }] }));
  const copyHtml = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", copied[0]))!.html;
  const [copySurface] = store.inkBlockIds(copyHtml);
  assert.ok(copySurface && copySurface !== "ink-search");
  const copy = await store.readPageInk(owner, pageId, copySurface, null, copied[0]);
  assert.equal(copy.taken, undefined);
  assert.equal(copy.doc.pages[copySurface].length, 2);
  // Deleted for good: the ink goes; in the trash it stays.
  await act({ action: "row.delete", pageId, rowId: copied[0] });
  assert.ok(await one("SELECT 1 FROM page_ink WHERE page_id=? AND surface=?", pageId, copySurface));
  const trashed = (await one<{ id: string }>("SELECT id FROM row_trash WHERE id=?", copied[0]))!;
  await purgeTrashedRow(owner, { workspaceId: wid, trashId: trashed.id, id: trashed.id });
  assert.equal(await one("SELECT 1 FROM page_ink WHERE page_id=? AND surface=?", pageId, copySurface), undefined);
  assert.equal((await all("SELECT 1 FROM page_ink_versions WHERE page_id=? AND surface=?", pageId, copySurface)).length, 0);
  assert.ok(await one("SELECT 1 FROM page_ink WHERE page_id=? AND surface=?", pageId, "ink-search"));
});

test("card sides with handwriting: extraction, text fallback, typed and choice answers", () => {
  const html = `<p>Was heißt <strong>Wasser</strong>?</p><hr>${block("ink-a")}<p>みず</p>`;
  const below = content.splitCardHtml(html, "below");
  assert.match(below, /data-ink-block="ink-a"/);
  assert.equal(content.htmlHasContent(block("ink-b")), true);
  assert.equal(content.htmlPlain(below), `${HANDWRITING_MARK}\nみず`);
  assert.equal(content.sidePlain({ html: block("ink-c") }), HANDWRITING_MARK);
  assert.equal(handwritingText(`${HANDWRITING_MARK} · x`, "[Handwriting]"), "[Handwriting] · x");
  // A typed card never expects the drawing.
  assert.equal(content.typedAnswer({ html: below }), "みず");
  const fields: import("../modules/shared/types").Field[] = [
    { id: "title", name: "Vorderseite", type: "text" },
    { id: "back", name: "Rückseite", type: "text" },
  ];
  // The answer side is a drawing block: a card.
  const settings = studySettingsSchema.parse({ version: 1, front: { field: "title" }, back: { document: "below" }, type: { fixed: "basic" } });
  const cards = content.deriveCards(settings, fields, { title: "水" }, `<p>Kanji</p><hr>${block("ink-d")}`);
  assert.equal(cards.length, 1);
  assert.equal(content.hasHandwriting(cards[0].back), true);
  // A whole document that is only a drawing is all answer.
  assert.equal(content.deriveCards(settings, fields, { title: "火" }, block("ink-e")).length, 1);
  // Multiple choice with a handwritten answer is asked like a basic card.
  const choice = content.deriveCards({ ...settings, type: { fixed: "choice" } }, fields, { title: "木" }, `<hr>${block("ink-f")}`);
  assert.equal(choice[0].kind, "basic");
  // Typed with only a drawing as answer: no card (nothing to type).
  assert.equal(content.deriveCards({ ...settings, type: { fixed: "typed" } }, fields, { title: "金" }, `<hr>${block("ink-g")}`).length, 0);
});

test("focus mode and the card list get the drawing of the card's own record", async (t) => {
  const now = Date.now();
  const { end } = studyClock(now, zone);
  if (end - now < 6 * 3600_000) t.mock.timers.enable({ apis: ["Date"], now: end + 3600_000 });
  const pageId = await deck("Lernen mit Handschrift");
  const rowId = await record(pageId, "山", `<p>Lesung</p><hr>${block("ink-yama")}`);
  await store.savePageInk(owner, pageId, "ink-yama", { base: 0, doc: on("ink-yama", pen(1), pen(2)) }, Date.now(), rowId);
  const queue = z.object({ cards: z.array(z.object({ rowId: z.string(), back: z.object({ html: z.string().optional() }) })) });
  const q = queue.parse(await command(reader, { action: "study.queue", pageId, zone }));
  const card = q.cards.find((c: { rowId: string }) => c.rowId === rowId);
  assert.ok(card);
  assert.ok(card.back.html);
  assert.match(card.back.html, /<div[^>]*class="ink-block-static"[^>]*><svg class="ink-block-picture"/);
  assert.doesNotMatch(card.back.html, /style=/);
  assert.match(card.back.html, /<path/);
  // Another record naming the same surface shows no drawing of it.
  const other = await record(pageId, "川", `<p>Lesung</p><hr>${block("ink-yama")}`);
  const q2 = queue.parse(await command(owner, { action: "study.queue", pageId, zone }));
  const otherCard = q2.cards.find((c: { rowId: string }) => c.rowId === other);
  assert.ok(otherCard && otherCard.back.html !== undefined);
  assert.doesNotMatch(otherCard.back.html, /<path/);
  // The card list: text with the mark.
  const listed = z.object({ cards: z.array(z.object({ rowId: z.string(), back: z.string() })) }).parse(await command(owner, { action: "study.cards", pageId, zone }));
  assert.equal(listed.cards.find((c: { rowId: string }) => c.rowId === rowId)?.back, HANDWRITING_MARK);
});

test("a workspace archive keeps the records' handwriting", async () => {
  const pageId = await deck("Archiv");
  const rowId = await record(pageId, "森", `<p>Lesung</p><hr>${block("ink-mori")}`);
  await store.savePageInk(owner, pageId, "ink-mori", { base: 0, doc: on("ink-mori", pen(1), pen(2), pen(3)) }, Date.now(), rowId);
  const dest = await createWorkspace(owner.id, "Wiederhergestellt");
  const imported = await importArchive(owner, dest, await exportArchive(owner, wid));
  const restored = imported.pageIds[pageId];
  const row = (await one<{ row_id: string }>("SELECT row_id FROM page_ink WHERE page_id=? AND surface=?", restored, "ink-mori"))!;
  assert.ok(row.row_id && row.row_id !== rowId);
  assert.equal((await store.readPageInk(owner, restored, "ink-mori", null, row.row_id)).doc.pages["ink-mori"].length, 3);
});
