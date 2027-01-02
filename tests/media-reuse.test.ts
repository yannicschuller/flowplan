// Reusing files of the media library and finding duplicates (#947): content
// hashes on upload and for older files, the link that lets a page show a
// file of another page (and nobody beyond its readers), duplicate groups,
// merging with every kind of reference rewritten and the others in the
// file trash, the upload that reuses an existing file, and the actions
// "Als Eintrag in Datenbank" / "In Seite einfügen".
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-media-reuse-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { all, one, run, id, transaction } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { mediaLibrary } = await import("../lib/media-library");
const { readableFile } = await import("../lib/file-access");
const { hashPendingFiles, sha256File } = await import("../lib/file-hashes");
const { duplicateGroups } = await import("../lib/file-duplicates");
const { acceptUpload } = await import("../lib/upload-request");
const { htmlState } = await import("../lib/document-server");
const { pageUsesFile } = await import("../lib/file-usage");
const { listFileTrash } = await import("../lib/file-trash");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer");
const wid = await createWorkspace(owner.id, "Reuse");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
const page = async (title: string, spaceId = team, kind = "document", actor = owner) =>
  ((await command(actor, { action: "page.create", workspaceId: wid, spaceId, title, kind })) as { id: string }).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
// A stored file with the given bytes (hash left for the worker unless `hashed`).
async function file(pageId: string, name: string, content: string, options: { mime?: string; hashed?: boolean; created?: string } = {}) {
  const fid = id();
  writeFileSync(join(uploads, fid), content);
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)",
    fid,
    pageId,
    name,
    options.mime || "image/png",
    Buffer.byteLength(content),
    owner.id,
    options.hashed ? sha(content) : null,
    options.created || new Date().toISOString().replace("T", " ").slice(0, 19),
  );
  return fid;
}
const setHtml = async (pageId: string, html: string) =>
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
const docHtml = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const readable = async (as: Identity, fid: string) =>
  await readableFile(as, fid).then(
    () => true,
    () => false,
  );
const fields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
function incoming(content: string) {
  const path = join(uploads, `incoming-${randomUUID()}`);
  writeFileSync(path, content);
  return { path, size: Buffer.byteLength(content), head: Buffer.from(content).subarray(0, 64) };
}
const upload = async (as: Identity, pageId: string, name: string, content: string, extra: Record<string, string> = {}) =>
  (await acceptUpload(as, fields({ pageId, ...extra }), { name, type: "text/plain", ...incoming(content) })) as {
    id: string;
    url: string;
    name: string;
    reused?: boolean;
  };

test("uploads get their content hash; older files get theirs from the worker ('' when unreadable)", async () => {
  const p = await page("Hashes");
  const made = await upload(owner, p, "notiz.txt", "hash me");
  assert.equal((await one<{ sha256: string }>("SELECT sha256 FROM files WHERE id=?", made.id))!.sha256, sha("hash me"));
  const old = await file(p, "alt.png", "old bytes");
  const gone = await file(p, "weg.png", "missing");
  rmSync(join(uploads, gone));
  while (await hashPendingFiles(50)) {}
  assert.equal((await one<{ sha256: string }>("SELECT sha256 FROM files WHERE id=?", old))!.sha256, sha("old bytes"));
  assert.equal((await one<{ sha256: string }>("SELECT sha256 FROM files WHERE id=?", gone))!.sha256, "");
  assert.equal(await sha256File(join(uploads, old)), sha("old bytes"));
});

test("a library file used on another page is readable there only while that page shows it, never beyond its readers", async () => {
  const secret = await page("Geheim", privateSpace);
  const fid = await file(secret, "plan.png", "plan bytes");
  const shared = await page("Team");
  // The viewer cannot read the private page, so not the file.
  assert.equal(await readable(viewer, fid), false);
  // Writing the address by hand opens nothing: no link.
  await setHtml(shared, `<p><img src="/api/files/${fid}"></p>`);
  assert.equal(await readable(viewer, fid), false);
  // Only someone who may read the file and edit the page can link it.
  await assert.rejects(command(editor, { action: "media.use", fileId: fid, pageId: shared }), /Berechtigung|fehlt/);
  await assert.rejects(command(viewer, { action: "media.use", fileId: fid, pageId: shared }));
  const used = (await command(owner, { action: "media.use", fileId: fid, pageId: shared })) as { url: string };
  assert.equal(used.url, `/api/files/${fid}`);
  assert.equal(await readable(viewer, fid), true);
  assert.equal(await readable(editor, fid), true);
  // Removed from the page: the link opens nothing any more.
  await setHtml(shared, "<p>nichts</p>");
  assert.equal(await pageUsesFile(wid, shared, fid), false);
  assert.equal(await readable(viewer, fid), false);
  // Back on the page, and the page moved to the trash: gone again.
  await setHtml(shared, `<p><img src="/api/files/${fid}"></p>`);
  assert.equal(await readable(viewer, fid), true);
  // A stranger page in a private space of the editor's does not open it to the viewer.
  await command(owner, { action: "page.delete", pageId: shared });
  assert.equal(await readable(viewer, fid), false);
  // A file in the trash is not served through a link either.
  const other = await page("Team 2");
  await command(owner, { action: "media.use", fileId: fid, pageId: other });
  await setHtml(other, `<p><img src="/api/files/${fid}"></p>`);
  assert.equal(await readable(viewer, fid), true);
  await command(owner, { action: "file.delete", fileIds: [fid] });
  assert.equal(await readable(viewer, fid), false);
  // Not into an encrypted page or another workspace.
  const elsewhere = await createWorkspace(owner.id, "Anderswo");
  const foreignSpace = (await bootstrap(owner, elsewhere)).spaces[0].id;
  const foreign = ((await command(owner, { action: "page.create", workspaceId: elsewhere, spaceId: foreignSpace, title: "X" })) as { id: string }).id;
  const visible = await file(other, "frei.png", "free");
  await assert.rejects(command(owner, { action: "media.use", fileId: visible, pageId: foreign }), /404|fehlt/);
});

test("a cover may be a library image of another page (linked)", async () => {
  const source = await page("Bilder");
  const fid = await file(source, "cover.png", "cover bytes");
  const target = await page("Mit Cover");
  await assert.rejects(command(owner, { action: "page.update", pageId: target, patch: { cover: `/api/files/${fid}` } }));
  await command(owner, { action: "media.use", fileId: fid, pageId: target });
  await command(owner, { action: "page.update", pageId: target, patch: { cover: `/api/files/${fid}` } });
  assert.equal((await one<{ cover: string }>("SELECT cover FROM pages WHERE id=?", target))!.cover, `/api/files/${fid}`);
});

test("the media picker lists only files the person may read", async () => {
  const secret = await page("Privat 2", privateSpace);
  const open = await page("Offen");
  await file(secret, "privat-bild.png", "p");
  await file(open, "offen-bild.png", "o");
  const names = async (as: Identity) => (await mediaLibrary(as, wid, { kind: "image", query: "-bild" })).items.map((i) => i.name).sort();
  assert.deepEqual(await names(viewer), ["offen-bild.png"]);
  assert.deepEqual(await names(owner), ["offen-bild.png", "privat-bild.png"]);
});

test("duplicates: exact groups by hash, 'maybe the same' by name and size, the hint counts them", async () => {
  const p = await page("Dubletten");
  const a = await file(p, "foto.jpg", "same bytes!", { created: "2026-01-01 10:00:00" });
  const b = await file(p, "foto (1).jpg", "same bytes!", { created: "2026-02-01 10:00:00" });
  const c = await file(p, "foto.jpg", "diff bytes!", { created: "2026-03-01 10:00:00" });
  const groups = await duplicateGroups(owner, wid, { query: "foto" });
  assert.equal(groups.exact.length, 1);
  assert.deepEqual(groups.exact[0].files.map((f) => f.id), [a, b]);
  assert.equal(groups.exact[0].canMerge, true);
  assert.equal(groups.duplicates, 1);
  assert.equal(groups.maybe.length, 1);
  assert.deepEqual(groups.maybe[0].files.map((f) => f.id).sort(), [a, c].sort());
  assert.equal((await mediaLibrary(owner, wid, { query: "foto" })).duplicates, 2);
  // The viewer may not merge: they cannot edit the page.
  const asViewer = await duplicateGroups(viewer, wid, { query: "foto" });
  assert.equal(asViewer.exact[0].canMerge, false);
  assert.deepEqual(asViewer.exact[0].blockers, [{ pageId: p, title: "Dubletten", reason: "read-only" }]);
  // Uploaded in the same second: the one uploaded first is first (the
  // default to keep), whatever their random ids – a dozen times over.
  for (let i = 0; i < 12; i++) {
    const q = await page(`Gleichzeitig ${i}`);
    const first = await file(q, `same-${i}-a.png`, `same second ${i}`, { created: "2026-04-01 10:00:00" });
    const second = await file(q, `same-${i}-b.png`, `same second ${i}`, { created: "2026-04-01 10:00:00" });
    const same = await duplicateGroups(owner, wid, { query: `same-${i}-` });
    assert.deepEqual(same.exact[0].files.map((f) => f.id), [first, second]);
  }
});

test("merging rewrites every reference to the kept file, links it, and trashes the others (restorable)", async () => {
  const home = await page("Quelle");
  const keep = await file(home, "logo.png", "LOGO", { hashed: true, created: "2025-01-01 00:00:00" });
  const dupe = await file(home, "logo.png", "LOGO", { hashed: true, created: "2025-06-01 00:00:00" });
  const url = `/api/files/${dupe}`;
  // A document in a private space of the owner, which the editor cannot read.
  const doc = await page("Dokument", privateSpace);
  await setHtml(doc, `<p>Bild:</p><p><img src="${url}"></p>`);
  await run("UPDATE pages SET cover=? WHERE id=?", url, doc);
  await run("INSERT INTO comments(id,page_id,author_id,body,rich_body) VALUES(?,?,?,?,?)", id(), doc, owner.id, "x", JSON.stringify({ src: url }));
  // A database: Files property, record document, record cover.
  const db = await page("Datenbank", team, "database");
  const row = ((await command(owner, { action: "row.create", pageId: db, cells: { title: "Eintrag", files: [url] } })) as { id: string }).id;
  await run("UPDATE rows SET cover=? WHERE id=?", url, row);
  const rowHtml = `<p><img src="${url}"></p>`;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", row, htmlState(rowHtml), rowHtml, "g1");
  // A whiteboard with the image as an item and in a link card.
  const board = await page("Board", team, "whiteboard");
  const ydoc = new Y.Doc();
  const item = new Y.Map<unknown>();
  ydoc.getMap("items").set("i1", item);
  item.set("type", "image");
  item.set("src", url);
  item.set("preview", { picture: url });
  await run(
    "INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state",
    board,
    Y.encodeStateAsUpdate(ydoc),
    "g",
  );
  // A dashboard and the workspace's default start page.
  const dash = await page("Cockpit", team, "dashboard");
  await run(
    "INSERT INTO dashboards(page_id,tiles) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET tiles=excluded.tiles",
    dash,
    JSON.stringify([{ image: url }]),
  );
  await run(
    "INSERT INTO home_defaults(workspace_id,layout,updated_at) VALUES(?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET layout=excluded.layout",
    wid,
    JSON.stringify({ banner: url }),
    Date.now(),
  );

  // The editor may not edit the private document (nor change the
  // workspace's settings): the merge is refused and nothing changes.
  const groups = await duplicateGroups(editor, wid, { query: "logo" });
  assert.equal(groups.exact.length, 1);
  assert.equal(groups.exact[0].canMerge, false);
  assert.ok(groups.exact[0].blockers!.some((b) => b.reason === "unreadable" && !b.pageId && !b.title));
  assert.ok(groups.exact[0].blockers!.some((b) => b.reason === "workspace"));
  await assert.rejects(command(editor, { action: "files.merge", fileIds: [keep, dupe], keepId: keep }), /403|bearbeiten/);
  assert.ok((await docHtml(doc)).includes(dupe));

  const result = (await command(owner, { action: "files.merge", fileIds: [keep, dupe], keepId: keep })) as { merged: number; pages: number };
  assert.equal(result.merged, 1);
  const none = (text: string | null | undefined, where: string) => {
    assert.ok(!String(text).includes(dupe), `${where} still refers to the duplicate`);
    assert.ok(String(text).includes(keep), `${where} does not refer to the kept file`);
  };
  none(await docHtml(doc), "document");
  const state = new Y.Doc();
  Y.applyUpdate(state, (await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", doc))!.state);
  none(Buffer.from(Y.encodeStateAsUpdate(state)).toString("latin1"), "document state");
  none((await one<{ cover: string }>("SELECT cover FROM pages WHERE id=?", doc))!.cover, "page cover");
  none((await one<{ rich_body: string }>("SELECT rich_body FROM comments WHERE page_id=?", doc))!.rich_body, "comment");
  const stored = (await one<{ cells: string; cover: string }>("SELECT cells,cover FROM rows WHERE id=?", row))!;
  none(stored.cells, "Files property");
  none(stored.cover, "record cover");
  none((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row))!.html, "record document");
  const boardDoc = new Y.Doc();
  Y.applyUpdate(boardDoc, (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", board))!.state);
  const boardItem = (boardDoc.getMap("items").get("i1") as Y.Map<unknown>).toJSON();
  none(JSON.stringify(boardItem), "whiteboard");
  none((await one<{ tiles: string }>("SELECT tiles FROM dashboards WHERE page_id=?", dash))!.tiles, "dashboard");
  none((await one<{ layout: string }>("SELECT layout FROM home_defaults WHERE workspace_id=?", wid))!.layout, "start page");
  // The duplicate is in the file trash; the kept file is linked where the duplicate was used.
  assert.ok((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM files WHERE id=?", dupe))!.deleted_at);
  assert.ok((await listFileTrash(owner, wid)).some((f) => f.id === dupe));
  const links = (await all<{ page_id: string }>("SELECT page_id FROM file_links WHERE file_id=?", keep)).map((l) => l.page_id).sort();
  assert.deepEqual(links, [board, dash, db, doc].sort());
  // Readers of the team pages see the kept file there; the private
  // document does not open it to anyone else.
  assert.equal(await readable(viewer, keep), true);
  // Undo: the duplicate comes back from the trash unchanged.
  await command(owner, { action: "file.restore", fileId: dupe });
  assert.equal(await readable(owner, dupe), true);
  assert.equal(await readable(owner, keep), true);
  // Files that are not the same are never merged.
  const other = await file(home, "logo.png", "OTHER", { hashed: true });
  await assert.rejects(command(owner, { action: "files.merge", fileIds: [keep, other], keepId: keep }), /409|nicht gleich/);
});

test("an upload equal to a readable file of the workspace reuses it; otherwise a copy is stored", async () => {
  const first = await page("Erste");
  const second = await page("Zweite");
  const made = await upload(owner, first, "bericht.txt", "same report");
  const again = await upload(owner, second, "bericht.txt", "same report");
  assert.equal(again.id, made.id);
  assert.equal(again.reused, true);
  assert.equal((await all("SELECT id FROM files WHERE sha256=?", sha("same report"))).length, 1);
  assert.ok(await one("SELECT 1 FROM file_links WHERE file_id=? AND page_id=?", made.id, second));
  // Another name, or a comment's attachment: a copy as before.
  const renamed = await upload(owner, second, "anders.txt", "same report");
  assert.notEqual(renamed.id, made.id);
  const attached = await upload(owner, second, "bericht.txt", "same report", { purpose: "comment" });
  assert.notEqual(attached.id, made.id);
  // A PDF: a copy to write on – its annotations belong to the file.
  const form = await upload(owner, first, "Formular.pdf", "%PDF-1.4 blank form");
  const formAgain = await upload(owner, second, "Formular.pdf", "%PDF-1.4 blank form");
  assert.notEqual(formAgain.id, form.id);
  assert.equal(formAgain.reused, undefined);
  // A file the uploader cannot read is never reused (nor revealed).
  const secret = await page("Geheimbericht", privateSpace);
  const hidden = await upload(owner, secret, "geheim.txt", "secret report");
  const editorPage = await page("Editor-Seite", team, "document", editor);
  const copy = await upload(editor, editorPage, "geheim.txt", "secret report");
  assert.notEqual(copy.id, hidden.id);
  assert.equal(copy.reused, undefined);
});

test("a picture uploaded again answers with its size and blurred picture too", async () => {
  const landscape = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));
  const send = async (pageId: string) => {
    const path = join(uploads, `incoming-${randomUUID()}`);
    writeFileSync(path, landscape);
    return (await acceptUpload(owner, fields({ pageId }), { name: "Landschaft.jpg", type: "image/jpeg", path, size: landscape.length, head: landscape.subarray(0, 64) })) as {
      id: string;
      reused?: boolean;
      placeholder?: { w: number; h: number; hash?: string };
    };
  };
  const first = await send(await page("Bild eins"));
  const again = await send(await page("Bild zwei"));
  assert.equal(again.id, first.id);
  assert.equal(again.reused, true);
  assert.equal(first.placeholder?.w, 900);
  assert.ok(first.placeholder?.hash);
  assert.deepEqual(again.placeholder, first.placeholder);
});

test("media.toRecord and media.toPage use the existing file", async () => {
  const source = await page("Quelle 2");
  const fid = await file(source, "Rechnung Mai.pdf", "%PDF-1.4 rechnung", { mime: "application/pdf" });
  const db = await page("Belege", team, "database");
  const made = (await command(owner, { action: "media.toRecord", fileId: fid, pageId: db, createFileField: true })) as {
    id: string;
    record: { rowId: string; fileField: string };
  };
  assert.equal(made.id, fid);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", made.record.rowId))!.cells);
  assert.deepEqual(cells[made.record.fileField], [`/api/files/${fid}`]);
  assert.equal(Object.values(cells).includes("Rechnung Mai"), true);
  assert.equal((await all("SELECT id FROM files WHERE name='Rechnung Mai.pdf'")).length, 1);

  const target = await page("Ziel");
  await setHtml(target, "<p>Erster Absatz</p>");
  await command(owner, { action: "media.toPage", fileId: fid, pageId: target });
  const html = await docHtml(target);
  assert.ok(html.indexOf("Erster Absatz") < html.indexOf(`/api/files/${fid}`), html);
  assert.equal(await pageUsesFile(wid, target, fid), true);
  // Not into a page the person may only read.
  await assert.rejects(command(viewer, { action: "media.toPage", fileId: fid, pageId: target }));
});

test("a Files property takes a reused file, keeps it when it changes, and the record takes it along", async () => {
  const { transferRows } = await import("../lib/row-transfer");
  const { recordToPage } = await import("../lib/record-to-page");
  const database = async (title: string) => {
    const pid = await page(title, team, "database");
    const { version } = (await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pid))!;
    await command(owner, {
      action: "database.update",
      pageId: pid,
      version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "media", name: "Anhänge", type: "files" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    return pid;
  };
  const mediaOf = async (rowId: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells).media as string[];
  const first = await database("Angebote");
  const second = await database("Aufträge");
  const made = await upload(owner, first, "foto.png", "same photo");
  const again = await upload(owner, second, "foto.png", "same photo");
  assert.equal(again.id, made.id);
  // The same file uploaded to a second database, first alone, then with another.
  const { id: row } = (await command(owner, { action: "row.create", pageId: second, cells: { title: "Auftrag" } })) as { id: string };
  const save = async (media: string[]) => {
    const { version } = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!;
    await command(owner, { action: "row.update", pageId: second, rowId: row, version, cells: { media } });
  };
  await save([again.url]);
  const plan = await upload(owner, second, "plan.txt", "a plan");
  await save([again.url, plan.url]);
  assert.deepEqual(await mediaOf(row), [again.url, plan.url]);
  // A file of a page that never linked it stays refused.
  const elsewhere = await upload(owner, first, "fremd.txt", "not linked");
  await assert.rejects(save([elsewhere.url]), /gehört nicht zu dieser Datenbank/);

  // Copied to another database: files of its own there.
  const third = await database("Ablage");
  await transferRows(owner, second, { rowIds: [row], targetPageId: third, mode: "copy" });
  const copied = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", third))!;
  const copies = await mediaOf(copied.id);
  assert.equal(copies.length, 2);
  for (const url of copies) assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", url.split("/").pop()!))?.page_id, third);

  // Turned into a page: the same.
  await transaction(() => recordToPage(owner, second, row, { spaceId: team, parentId: null, keepProperties: true }), owner);
  const turned = await all<{ name: string }>("SELECT f.name FROM files f JOIN pages p ON p.id=f.page_id WHERE p.title='Auftrag' ORDER BY f.name");
  assert.deepEqual(turned.map((f) => f.name), ["foto.png", "plan.txt"]);
});

test("a reused file shows on links and publications of the page that shows it, and nowhere else", async () => {
  const { publicFile } = await import("../lib/publication");
  const notFound = (token: string, fid: string) => assert.rejects(publicFile(token, fid), /nicht veröffentlicht/);
  // The image belongs to an unshared page; an upload of the same bytes on a
  // published page reuses it.
  const home = await page("Bildquelle intern");
  const own = await upload(owner, home, "karte.png", "map bytes");
  const shown = await page("Veröffentlicht");
  const again = await upload(owner, shown, "karte.png", "map bytes");
  assert.equal(again.id, own.id);
  await command(owner, { action: "page.publish", pageId: shown, enabled: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", shown))!.public_token;
  // Not yet in the published page: not served.
  await notFound(token, own.id);
  await setHtml(shown, `<p><img src="${own.url}"></p>`);
  assert.equal((await publicFile(token, own.id)).shown_on, shown);
  // A share link of the page: the same.
  const share = (await command(owner, { action: "share.create", pageId: shown, role: "viewer", name: "Link" })) as { token: string };
  assert.equal((await publicFile(share.token, own.id)).id, own.id);
  // Copying the publication copies the image into the copied page.
  const copy = (await command(owner, { action: "publication.copy", token, workspaceId: wid, spaceId: team })) as { id: string };
  const copyHtml = await docHtml(copy.id);
  const copied = /\/api\/files\/([\w-]+)/.exec(copyHtml)?.[1];
  assert.ok(copied && copied !== own.id, copyHtml);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", copied))!.page_id, copy.id);
  // Gone from the page: not served any more. A hand-written address on a
  // page without a link serves nothing either.
  await setHtml(shown, "<p>Kein Bild</p>");
  await notFound(token, own.id);
  const other = await page("Fremd");
  await setHtml(other, `<p><img src="${own.url}"></p>`);
  await command(owner, { action: "page.publish", pageId: other, enabled: true });
  const otherToken = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", other))!.public_token;
  await notFound(otherToken, own.id);
});

test("annotated PDFs: one annotated file stays (default, no other may be chosen); two or more are never merged", async () => {
  const pdf = { mime: "application/pdf", hashed: true };
  // Ink on the file (file_ink); "{}" – an empty document – is no annotation.
  const ink = async (fid: string, items = 1) =>
    await run(
      "INSERT INTO file_ink(file_id,data,text,version,updated_at) VALUES(?,?,?,?,?)",
      fid,
      JSON.stringify({
        format: "flowplan-ink",
        version: 1,
        unit: "pt",
        pages: {
          "1": Array.from({ length: items }, (_, n) => ({ id: `s${n}`, type: "pen", color: "#1f1f1f", width: 1.6, points: [n, n, 0.5, n + 10, n + 2, 0.6] })),
        },
      }),
      "",
      1,
      Date.now(),
    );
  const group = async (query: string, as = owner) => (await duplicateGroups(as, wid, { query })).exact[0];

  // One annotated file (the newest): the default kept file; merging keeps its ink.
  const a = await page("Anmerkungen A");
  const plain = await file(a, "vertrag-eins.pdf", "%PDF-1.4 contract one", { ...pdf, created: "2026-01-01 10:00:00" });
  const blank = await file(a, "vertrag-eins.pdf", "%PDF-1.4 contract one", { ...pdf, created: "2026-01-02 10:00:00" });
  const marked = await file(a, "vertrag-eins.pdf", "%PDF-1.4 contract one", { ...pdf, created: "2026-01-03 10:00:00" });
  await run("INSERT INTO file_ink(file_id,data,text,version,updated_at) VALUES(?,?,?,?,?)", blank, "{}", "", 1, Date.now());
  await ink(marked);
  const single = await group("vertrag-eins");
  assert.deepEqual(single.annotated, [marked]);
  assert.equal(single.keepId, marked);
  assert.equal(single.canMerge, true);
  assert.equal(single.blocked, undefined);
  // Choosing a file without annotations to keep is refused; nothing changes.
  await assert.rejects(command(owner, { action: "files.merge", fileIds: [plain, blank, marked], keepId: plain }), /409|Anmerkungen/);
  assert.equal((await all("SELECT id FROM files WHERE id IN (?,?,?) AND deleted_at IS NULL", plain, blank, marked)).length, 3);
  // Without keepId the annotated file stays, with its ink.
  const merged = (await command(owner, { action: "files.merge", fileIds: [plain, blank, marked] })) as { kept: string; merged: number };
  assert.equal(merged.kept, marked);
  assert.equal(merged.merged, 2);
  assert.ok(await one("SELECT 1 FROM file_ink WHERE file_id=?", marked));
  assert.equal((await all("SELECT id FROM files WHERE id IN (?,?) AND deleted_at IS NOT NULL", plain, blank)).length, 2);

  // Two annotated files: blocked, with the pages that show them.
  const b = await page("Anmerkungen B");
  const secret = await page("Anmerkungen geheim", privateSpace);
  const first = await file(b, "vertrag-zwei.pdf", "%PDF-1.4 contract two", { ...pdf, created: "2026-02-01 10:00:00" });
  const second = await file(secret, "vertrag-zwei.pdf", "%PDF-1.4 contract two", { ...pdf, created: "2026-02-02 10:00:00" });
  const third = await file(b, "vertrag-zwei.pdf", "%PDF-1.4 contract two", { ...pdf, created: "2026-02-03 10:00:00" });
  await ink(first);
  await ink(second, 2);
  const two = await group("vertrag-zwei");
  assert.equal(two.blocked, "annotations");
  assert.equal(two.canMerge, false);
  assert.deepEqual([...(two.annotated || [])].sort(), [first, second].sort());
  assert.deepEqual(two.annotationPages?.map((p) => p.title).sort(), ["Anmerkungen B", "Anmerkungen geheim"]);
  assert.equal(two.annotationPagesHidden, 0);
  // Someone who can't read a page showing one sees it counted, not named.
  const showing = await page("Zeigt geheim", privateSpace);
  await run("UPDATE files SET page_id=? WHERE id=?", b, second);
  await command(owner, { action: "media.use", fileId: second, pageId: showing });
  await setHtml(showing, `<p><img src="/api/files/${second}"></p>`);
  const forEditor = await group("vertrag-zwei", editor);
  assert.equal(forEditor?.blocked, "annotations");
  assert.deepEqual(
    forEditor.annotationPages?.map((p) => p.title),
    ["Anmerkungen B"],
  );
  assert.equal(forEditor.annotationPagesHidden, 1);
  // The server refuses the merge whichever file is kept; deleting one by hand stays possible.
  for (const keepId of [first, second, third, undefined])
    await assert.rejects(command(owner, { action: "files.merge", fileIds: [first, second, third], keepId }), /409|Anmerkungen/);
  assert.equal((await all("SELECT id FROM files WHERE id IN (?,?,?) AND deleted_at IS NULL", first, second, third)).length, 3);
  await command(owner, { action: "file.delete", fileIds: [third] });
  assert.ok(await one("SELECT 1 FROM files WHERE id=? AND deleted_at IS NOT NULL", third));
});
