// Live file names (#1143): blocks that name an uploaded file without a
// label of their own (a file card's title, an image's alternative text, a
// link's text equal to a name the file has had) show its current name
// wherever they are shown – shared and published pages, exports, search,
// the editor's name lookup – while the stored document stays unchanged.
// Own labels win; a file the reader may not see, or one in the trash,
// keeps the stored text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-live-name-"));
process.env.FLOWPLAN_DATA_DIR = dir;

const { one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { collectExportContent, withExportLookups } = await import("../modules/import-export/export-content");
const { sharedContent } = await import("../modules/publishing/shared-content");
const { processSearchIndex } = await import("../modules/search/search-index");
const { withLiveFileNames, fileNamesFor } = await import("../modules/document-model/file-live-names-server");
const { addFormerName, formerNames, shownFileName, liveFileBlocks } = await import("../modules/files/file-live-names");
const { rewriteSchema } = await import("../modules/document-model/document-rewrite");
const { htmlJson } = await import("../modules/document-model/document-server");
const { Node: PMNode } = await import("@tiptap/pm/model");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Live names");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind: "document" })).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(pageId: string, name: string, mime = "application/pdf") {
  const fid = id();
  writeFileSync(join(uploads, fid), mime === "image/png" ? Buffer.from("89504e470d0a1a0a", "hex") : `%PDF- bytes of ${name}`);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, 20, owner.id);
  return fid;
}
const rename = (fileId: string, name: string) => command(owner, { action: "file.rename", fileId, name });
const stored = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const setDocument = (pageId: string, html: string) => run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, pageId);

// A page with a file card, an image and links: the name, an own label.
async function fixture(title: string) {
  const doc = await page(title);
  const pdf = await file(doc, "Scan 0042.pdf");
  const png = await file(doc, "IMG_7731.png", "image/png");
  const pdfUrl = `/api/files/${pdf}`,
    pngUrl = `/api/files/${png}`;
  const html =
    `<div data-pdf="${pdfUrl}" data-title="Scan 0042.pdf" class="pdf-block"><a href="${pdfUrl}">Scan 0042.pdf</a></div>` +
    `<div data-pdf="${pdfUrl}" data-title="My own label" class="pdf-block"><a href="${pdfUrl}">My own label</a></div>` +
    `<p>See <a href="${pdfUrl}">Scan 0042.pdf</a> and <a href="${pdfUrl}">the booking</a>.</p>` +
    `<img src="${pngUrl}" alt="IMG_7731.png"><img src="${pngUrl}" alt="Harbour at dusk">`;
  await setDocument(doc, html);
  return { doc, pdf, png, html: await stored(doc) };
}

test("pure rules: a label equal to a name the file has had is no label of its own", () => {
  const names = { name: "Booking.pdf", former: ["Scan 0042.pdf", "Draft.pdf"] };
  assert.equal(shownFileName("Scan 0042.pdf", names), "Booking.pdf");
  assert.equal(shownFileName("Draft.pdf", names), "Booking.pdf");
  assert.equal(shownFileName("Booking.pdf", names), "Booking.pdf");
  assert.equal(shownFileName("My own label", names), "My own label");
  assert.equal(shownFileName("", names), "");
  assert.equal(shownFileName("Scan 0042.pdf", null), "Scan 0042.pdf");
  // Earlier names: oldest first, without the current one, no repeats.
  let former = addFormerName(null, "A.pdf", "B.pdf");
  assert.deepEqual(formerNames(former), ["A.pdf"]);
  former = addFormerName(former, "B.pdf", "C.pdf");
  assert.deepEqual(formerNames(former), ["A.pdf", "B.pdf"]);
  former = addFormerName(former, "C.pdf", "A.pdf");
  assert.deepEqual(formerNames(former), ["B.pdf", "C.pdf"]);
  assert.equal(addFormerName(null, "", "A.pdf"), null);
});

test("pure rules: liveFileBlocks changes card titles, image alts and link texts only", () => {
  const fid = "0b5e3a52-6a8e-4a3f-9d1c-1f2e3d4c5b6a";
  const url = `/api/files/${fid}`;
  const doc = PMNode.fromJSON(
    rewriteSchema(),
    htmlJson(
      `<div data-pdf="${url}" data-title="Old.pdf" class="pdf-block"><a href="${url}">Old.pdf</a></div>` +
        `<p><a href="${url}">Old.pdf</a> <a href="${url}">label</a></p><img src="${url}?crop=1" alt="Old.pdf">`,
    ),
  );
  const changed = liveFileBlocks(doc, (id) => (id === fid ? { name: "New.pdf", former: ["Old.pdf"] } : null))!;
  const media: string[] = [],
    alts: string[] = [],
    links: string[] = [];
  changed.descendants((node) => {
    if (node.type.name === "media") media.push(node.attrs.title);
    if (node.type.name === "image") alts.push(node.attrs.alt);
    if (node.isText && node.marks.some((m) => m.type.name === "link")) links.push(node.text!);
    return true;
  });
  assert.deepEqual(media, ["New.pdf"]);
  assert.deepEqual(alts, ["New.pdf"]);
  assert.deepEqual(links, ["New.pdf", "label"]);
  assert.equal(liveFileBlocks(doc, () => null), null);
});

test("a rename changes no document; exports show the current name, own labels win", async () => {
  const { doc, pdf, png, html } = await fixture("Trip");
  await rename(pdf, "Booking confirmation");
  await rename(png, "Harbour");
  assert.equal(await stored(doc), html, "the stored document is untouched");

  // Markdown ZIP.
  const zip = await readExportZip((await exportMarkdown(owner, { pageId: doc, format: "zip", includeSubpages: false })).bytes);
  const markdown = [...zip.entries()].filter(([key]) => key.endsWith(".md")).map(([, value]) => value.toString()).join("\n");
  assert.match(markdown, /Booking confirmation\.pdf/);
  assert.match(markdown, /My own label/);
  assert.match(markdown, /the booking/);
  assert.match(markdown, /!\[Harbour\.png\]/);
  assert.match(markdown, /!\[Harbour at dusk\]/);
  assert.doesNotMatch(markdown, /Scan 0042|IMG_7731/);

  // The content of the PDF, DOCX and EPUB exports.
  const content = await withExportLookups(await collectExportContent(owner, { pageId: doc, maxPages: 10, format: "PDF" }), (c) => c);
  const shown = content.pages[0].html;
  assert.match(shown, /data-title="Booking confirmation\.pdf"/);
  assert.match(shown, /data-title="My own label"/);
  assert.match(shown, /alt="Harbour\.png"/);
  assert.match(shown, /alt="Harbour at dusk"/);
  assert.doesNotMatch(shown, /Scan 0042|IMG_7731/);
});

test("shared pages and search show the current name", async () => {
  const { doc, pdf } = await fixture("Shared");
  await rename(pdf, "Invoice");
  const token = tokenResult(await command(owner, { action: "share.create", pageId: doc, role: "viewer", name: "Read" })).token;
  const shared = await sharedContent(token);
  assert.match(shared.html, /Invoice\.pdf/);
  assert.match(shared.html, /My own label/);
  assert.doesNotMatch(shared.html, /Scan 0042/);

  while ((await processSearchIndex()) > 0);
  const entry = await one<{ body: string }>("SELECT body FROM search_index WHERE page_id=? AND row_id=''", doc);
  assert.match(entry!.body, /Invoice\.pdf/);
  assert.doesNotMatch(entry!.body, /Scan 0042/);
});

test("search keeps the stored name of a database's file (a record may hide it)", async () => {
  const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Private records", kind: "database" })).id;
  const recordFile = await file(db, "Salary 2026.pdf");
  const doc = await page("Mentions a record's file");
  const url = `/api/files/${recordFile}`;
  await setDocument(doc, `<p>See <a href="${url}">Salary 2026.pdf</a>.</p>`);
  await rename(recordFile, "Termination notice");

  while ((await processSearchIndex()) > 0);
  const entry = await one<{ body: string }>("SELECT body FROM search_index WHERE page_id=? AND row_id=''", doc);
  assert.match(entry!.body, /Salary 2026/);
  assert.doesNotMatch(entry!.body, /Termination/);
});

test("the editor's lookup: only renamed files the person may read", async () => {
  const doc = await page("Lookup");
  const renamed = await file(doc, "Old name.pdf");
  const untouched = await file(doc, "Same.pdf");
  await rename(renamed, "New name");
  const answer = await fileNamesFor(owner, [renamed, untouched, id()]);
  assert.deepEqual(answer.files, [{ id: renamed, name: "New name.pdf", former: ["Old name.pdf"] }]);
  // Not a member: nothing, so their view keeps what is stored.
  assert.deepEqual((await fileNamesFor(stranger, [renamed])).files, []);
});

test("a file the reader may not see, or one in the trash, keeps the stored text", async () => {
  const { doc, pdf, html } = await fixture("Hidden");
  await rename(pdf, "Secret");
  // Not readable for this reader: stored text.
  assert.equal(await withLiveFileNames(html, { workspaceId: wid, readable: () => false }), html);
  // Another workspace's document does not resolve this workspace's files.
  const other = await createWorkspace(owner.id, "Other");
  assert.equal(await withLiveFileNames(html, { workspaceId: other }), html);
  // In the trash: the export keeps the stored name.
  await run("UPDATE files SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", pdf);
  const zip = await readExportZip((await exportMarkdown(owner, { pageId: doc, format: "zip", includeSubpages: false })).bytes);
  const markdown = [...zip.entries()].filter(([key]) => key.endsWith(".md")).map(([, value]) => value.toString()).join("\n");
  assert.match(markdown, /Scan 0042\.pdf/);
  assert.doesNotMatch(markdown, /Secret/);
});
