// Which files a link or a publication serves (lib/publication.ts
// publicFile, lib/shown-files.ts), over every place a page can show one: the
// same answer for a single request and for a page asking for all its
// pictures at once, without reading every record's text for each of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatementSync } from "node:sqlite";
import * as Y from "yjs";
import { sqliteOnly } from "./helpers/backend";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-files-"));
const { id, run, one } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { publicFile, publicTree } = await import("../lib/publication");
const { sharedContent } = await import("../lib/shared-content");
const { withReadMemo } = await import("../lib/read-memo");
const { writeWhiteboard } = await import("../lib/whiteboard");
const access = await import("../lib/share-access");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olga", "olga@example.test");
const owner: Identity = { id: uid, name: "Olga", email: "olga@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Galerie");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (action: string, body: Record<string, unknown>): Promise<any> => await command(owner, { action, ...body });
const page = async (kind: string) => (await act("page.create", { workspaceId: wid, spaceId: space, title: kind, kind })).id as string;
async function file(pageId: string) {
  const fid = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, "Bild.png", "image/png", 10, owner.id);
  return fid;
}
const url = (fid: string) => `/api/files/${fid}`;
const img = (fid: string) => `<p>Text</p><img src="${url(fid)}">`;
const publish = async (pageId: string) => {
  await act("page.publish", { pageId, enabled: true });
  return (await one<{ t: string }>("SELECT public_token t FROM pages WHERE id=?", pageId))!.t;
};
const write = async (pageId: string, html: string) =>
  await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", pageId, html);
async function record(pageId: string, options: { cells?: Record<string, unknown>; icon?: string; cover?: string; html?: string; access?: string } = {}) {
  const rid = id();
  await run(
    "INSERT INTO rows(id,page_id,cells,position,icon,cover,access) VALUES(?,?,?,?,?,?,?)",
    rid, pageId, JSON.stringify({ title: "Eintrag", ...options.cells }), 1, options.icon || "", options.cover || "", options.access || "inherit",
  );
  if (options.html) await run("INSERT INTO row_documents(row_id,html,state,generation) VALUES(?,?,?,?)", rid, options.html, new Uint8Array([0, 0]), id());
  return rid;
}
const serves = async (token: string, fid: string) => await publicFile(token, fid).then(() => true, (e) => (assert.equal(e.status, 404), false));
// Every file on its own, as requests for pictures, and all of them within
// one page view.
async function same(token: string, expected: Record<string, [string, boolean]>) {
  const names = Object.keys(expected);
  const want = Object.fromEntries(names.map((n) => [n, expected[n][1]]));
  const single: Record<string, boolean> = {};
  for (const n of names) single[n] = await serves(token, expected[n][0]);
  assert.deepEqual(single, want, "one by one");
  await withReadMemo(async () => {
    const together: Record<string, boolean> = {};
    // The first question of a view is answered on its own: once more at the end.
    for (const n of [...names, names[0]]) together[n] = await serves(token, expected[n][0]);
    assert.deepEqual(together, want, "within one page view");
  });
}

test("a database: covers, icons, cells and texts of public records, nothing hidden", async () => {
  const db = await page("database");
  const other = await page("database");
  // The properties as stored: one with a read rule.
  await run(
    "UPDATE databases SET fields=? WHERE page_id=?",
    JSON.stringify([
      { id: "title", name: "Name", type: "text" },
      { id: "files", name: "Dateien", type: "files" },
      { id: "secret", name: "Geheim", type: "files", access: { read: "owners" } },
    ]),
    db,
  );
  const f = { cover: await file(db), icon: await file(db), cell: await file(db), removed: await file(db), text: await file(db), link: await file(db), pageCover: await file(db), pageText: await file(db), unused: await file(db), quoted: await file(db), secret: await file(db), hiddenCover: await file(db), hiddenCell: await file(db), hiddenText: await file(db), elsewhere: await file(other) };
  await record(db, { cover: `${url(f.cover)}#rotate=90`, icon: url(f.icon), cells: { files: [url(f.cell)], gone: [url(f.removed)], secret: [url(f.secret)] } });
  await record(db, { html: img(f.text) + `<p><a href="${url(f.link)}">Datei</a></p>` });
  // An address written as text shows no file.
  await record(db, { html: `<p>src="${url(f.quoted)}"</p>` });
  await record(db, { access: "private", cover: url(f.hiddenCover), cells: { files: [url(f.hiddenCell)] }, html: img(f.hiddenText) });
  await run("UPDATE pages SET cover=? WHERE id=?", url(f.pageCover), db);
  await write(db, img(f.pageText));
  const token = await publish(db);
  await same(token, {
    cover: [f.cover, true],
    icon: [f.icon, true],
    cell: [f.cell, true],
    text: [f.text, true],
    link: [f.link, true],
    pageCover: [f.pageCover, true],
    pageText: [f.pageText, true],
    removed: [f.removed, false],
    secret: [f.secret, false],
    unused: [f.unused, false],
    quoted: [f.quoted, false],
    hiddenCover: [f.hiddenCover, false],
    hiddenCell: [f.hiddenCell, false],
    hiddenText: [f.hiddenText, false],
    elsewhere: [f.elsewhere, false],
  });
});

test("whiteboards, notebooks and documents show their pictures", async () => {
  const board = await page("whiteboard"),
    onBoard = await file(board),
    preview = await file(board),
    besides = await file(board);
  const doc = new Y.Doc();
  for (const item of [
    { id: "a", type: "image", x: 0, y: 0, width: 10, height: 10, src: url(onBoard) },
    { id: "b", type: "embed", x: 0, y: 0, width: 10, height: 10, url: "https://example.org/", preview: { title: "Karte", image: url(preview) } },
  ])
    doc.getMap("items").set(item.id, new Y.Map(Object.entries(item)));
  await writeWhiteboard(board, Y.encodeStateAsUpdate(doc));
  doc.destroy();
  await same(await publish(board), { onBoard: [onBoard, true], preview: [preview, true], besides: [besides, false] });

  const notebook = await page("notebook"),
    pdf = await file(notebook),
    paper = await file(notebook),
    ink = await file(notebook),
    loose = await file(notebook);
  await run("DELETE FROM notebook_sheets WHERE page_id=?", notebook);
  await run("INSERT INTO notebook_sheets(id,page_id,position,paper,background,created_at) VALUES(?,?,?,?,?,?)", id(), notebook, 1, JSON.stringify({ image: { file: paper } }), JSON.stringify({ file: pdf, page: 1 }), 1);
  await run("INSERT INTO page_ink(page_id,surface,data,text,recognized,version,updated_at) VALUES(?,?,?,?,?,?,?)", notebook, "s", JSON.stringify({ items: [{ file: ink }] }), "", "", 1, 1);
  await same(await publish(notebook), { pdf: [pdf, true], paper: [paper, true], ink: [ink, true], loose: [loose, false] });

  const text = await page("document"),
    shown = await file(text),
    attached = await file(text),
    old = await file(text);
  await write(text, `${img(shown)}<div data-pdf="${url(attached)}"></div>`);
  const token = await publish(text);
  await same(token, { shown: [shown, true], attached: [attached, true], old: [old, false] });
  // The text changed: what it no longer shows is no longer served.
  await write(text, img(old));
  await same(token, { shown: [shown, false], old: [old, true] });
});

test("within one page view, a change counts for the next picture", async () => {
  const db = await page("database"),
    a = await file(db),
    b = await file(db);
  const first = await record(db, { cover: url(a) });
  await record(db, { cover: url(b) });
  const token = await publish(db);
  await withReadMemo(async () => {
    assert.deepEqual([await serves(token, a), await serves(token, b), await serves(token, a)], [true, true, true]);
    await run("UPDATE rows SET access='private' WHERE id=?", first);
    assert.deepEqual([await serves(token, b), await serves(token, a)], [true, false]);
    await act("page.publish", { pageId: db, enabled: false });
    assert.equal(await serves(token, b), false);
  });
});

test("the password is asked for every picture, also when the page is remembered", async () => {
  const db = await page("database"),
    a = await file(db);
  await record(db, { cover: url(a) });
  const token = await publish(db);
  await act("publication.protect", { pageId: db, password: "geheimes-wort" });
  const unlock = (await access.unlockShare(token, "geheimes-wort", "10.0.0.1")).value;
  await withReadMemo(async () => {
    for (let i = 0; i < 3; i++) assert.equal((await access.withShareCookie(unlock, () => publicFile(token, a))).id, a);
    for (const wrong of [undefined, "1.x"]) await assert.rejects(access.withShareCookie(wrong, () => publicFile(token, a)), { status: 401 });
    await assert.rejects(publicTree(token), { status: 401 });
  });
});

test("a gallery reads each record's text at most once, a cover none at all", { skip: sqliteOnly }, async () => {
  const db = await page("database");
  const covers: string[] = [];
  for (let i = 0; i < 60; i++) {
    covers.push(await file(db));
    await record(db, { cover: url(covers[i]), html: `<p>Ein langer Text</p>` });
  }
  const token = await publish(db);
  const statements: string[] = [];
  const kept = { all: StatementSync.prototype.all, get: StatementSync.prototype.get };
  for (const name of ["all", "get"] as const)
    StatementSync.prototype[name] = function (this: StatementSync, ...args: never[]) {
      statements.push(this.sourceSQL);
      return (kept[name] as (...a: never[]) => never).apply(this, args);
    } as never;
  try {
    assert.ok(await serves(token, covers[7]));
    assert.ok(statements.length > 3, "the statements are seen");
    assert.deepEqual(statements.filter((s) => s.includes("row_documents")), [], "a cover is found without the texts");
    statements.length = 0;
    await withReadMemo(async () => {
      for (const fid of covers) assert.ok(await serves(token, fid));
    });
    assert.ok(statements.filter((s) => s.includes("row_documents")).length <= 1, "the texts are read once for all pictures");
    assert.ok(statements.length < covers.length * 7, `${statements.length} statements for ${covers.length} pictures`);
    statements.length = 0;
    await withReadMemo(() => sharedContent(token, db));
    assert.ok(statements.filter((s) => s.includes("row_documents")).length <= 1);
  } finally {
    Object.assign(StatementSync.prototype, kept);
  }
});
