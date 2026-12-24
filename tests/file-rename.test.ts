// Renaming uploaded files (#1138): the stored name changes, the extension,
// id, address, content and links stay; validation, rights, encrypted
// spaces; downloads, exports and search; documents stay unchanged (their
// blocks show the current name when shown, #1143,
// tests/file-live-name-1143.test.ts); the command, the MCP tool and the
// viewers' name endpoint.
import { z } from "zod";
import { mcpClient, mcpJson } from "./helpers/mcp-response";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-rename-"));
process.env.FLOWPLAN_DATA_DIR = dir;

const { one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { mediaLibrary } = await import("../modules/files/media-library");
const { fileResponse } = await import("../modules/files/file-response");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { processSearchIndex } = await import("../modules/search/search-index");
const { fileNameState } = await import("../modules/databases/file-rename-server");
const { fileNameProblem, renamedFileName, splitFileName } = await import("../modules/files/file-rename");
const { fileTools } = await import("../modules/mcp/mcp-files");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Files");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, kind = "document") =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind })).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(pageId: string, name: string, mime = "application/pdf") {
  const fid = id();
  writeFileSync(join(uploads, fid), `%PDF- bytes of ${name}`);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, 20, owner.id);
  return fid;
}
const rename = async (as: Identity, fileId: string, name: string) =>
  z.object({ ok: z.literal(true), id: z.string(), name: z.string(), url: z.string() }).parse(await command(as, { action: "file.rename", fileId, name }));
const stored = async (fid: string) => (await one<{ name: string }>("SELECT name FROM files WHERE id=?", fid))!.name;
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;

test("names: the extension is split off and kept, the rules of uploads apply", () => {
  assert.deepEqual(splitFileName("Scan 0042.pdf"), { base: "Scan 0042", extension: ".pdf" });
  assert.deepEqual(splitFileName("archive.tar.gz"), { base: "archive.tar", extension: ".gz" });
  assert.deepEqual(splitFileName("README"), { base: "README", extension: "" });
  assert.deepEqual(splitFileName(".env"), { base: ".env", extension: "" });
  assert.deepEqual(renamedFileName("Scan.pdf", "Booking confirmation"), { name: "Booking confirmation.pdf" });
  // The whole name with the same extension is fine; another one stays part of the name.
  assert.deepEqual(renamedFileName("Scan.pdf", " Booking confirmation.PDF "), { name: "Booking confirmation.pdf" });
  assert.deepEqual(renamedFileName("Scan.pdf", "notes.txt"), { name: "notes.txt.pdf" });
  assert.deepEqual(renamedFileName("Scan.pdf", "   "), { problem: "empty" });
  assert.deepEqual(renamedFileName("Scan.pdf", "a/b"), { problem: "characters" });
  assert.deepEqual(renamedFileName("Scan.pdf", "a\\b"), { problem: "characters" });
  assert.deepEqual(renamedFileName("Scan.pdf", "line\nbreak"), { problem: "characters" });
  assert.deepEqual(renamedFileName("Scan.pdf", ".hidden"), { problem: "dot" });
  assert.deepEqual(renamedFileName("Scan.pdf", "x".repeat(196)), { name: `${"x".repeat(196)}.pdf` });
  assert.equal(fileNameProblem("x".repeat(197), ".pdf"), "long");
});

test("renaming keeps the extension, id, address and content; documents are not changed, the old name is kept", async () => {
  const doc = await page("Reise");
  const fid = await file(doc, "Scan 0042.pdf");
  const url = `/api/files/${fid}`;
  await run(
    "UPDATE documents SET html=?,state=NULL WHERE page_id=?",
    `<div data-pdf="${url}" data-title="Scan 0042.pdf" class="pdf-block"><a href="${url}">Scan 0042.pdf</a></div>` +
      `<p>See <a href="${url}">Scan 0042.pdf</a> and <a href="${url}">the booking</a>.</p>` +
      `<div data-pdf="${url}" data-title="My own label" class="pdf-block"><a href="${url}">My own label</a></div>`,
    doc,
  );
  const answer = await rename(editor, fid, "Booking confirmation");
  assert.deepEqual(answer, { ok: true, id: fid, name: "Booking confirmation.pdf", url });
  assert.equal(await stored(fid), "Booking confirmation.pdf");
  // The document stays as it was (#1143): its blocks read the name when shown.
  const before = `<div data-pdf="${url}" data-title="Scan 0042.pdf" class="pdf-block"><a href="${url}">Scan 0042.pdf</a></div>`;
  assert.ok((await html(doc)).startsWith(before));
  const former = await one<{ former_names: string }>("SELECT former_names FROM files WHERE id=?", fid);
  assert.deepEqual(JSON.parse(former!.former_names), ["Scan 0042.pdf"]);
  // Its search entry is renewed.
  assert.ok(await one("SELECT 1 FROM search_dirty WHERE page_id=? AND row_id=''", doc));
  // Still the same file at the same address.
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE id=?", fid))!.n, 1);
  // The download carries the new name.
  const response = await fileResponse(new Request(`http://localhost${url}`), { id: fid, name: await stored(fid), mime: "application/pdf" });
  assert.match(response.headers.get("Content-Disposition") || "", /filename\*=UTF-8''Booking%20confirmation\.pdf/);
  assert.match(Buffer.from(await response.arrayBuffer()).toString(), /bytes of Scan 0042\.pdf/);
  // Logged like the other file actions.
  const logged = await one<{ detail: string }>("SELECT detail FROM audit WHERE action='file.renamed' AND resource_id=?", fid);
  assert.equal(logged?.detail, "Scan 0042.pdf → Booking confirmation.pdf");
  // The media library and the viewers' endpoint show the new name.
  const listed = (await mediaLibrary(owner, wid, {})).items.find((item) => item.id === fid)!;
  assert.equal(listed.name, "Booking confirmation.pdf");
  assert.equal(listed.canRename, true);
  assert.deepEqual(await fileNameState(owner, fid), { id: fid, name: "Booking confirmation.pdf", mime: "application/pdf", canRename: true, canVersion: true, version: 1, annotated: false });
  // The same name again changes nothing.
  assert.equal((await rename(owner, fid, "Booking confirmation.pdf")).name, "Booking confirmation.pdf");
});

test("search and exports use the new name", async () => {
  const doc = await page("Export");
  const fid = await file(doc, "upload-7f3a.pdf");
  const url = `/api/files/${fid}`;
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", `<p><a href="${url}">upload-7f3a.pdf</a></p>`, doc);
  await rename(owner, fid, "Rechnung März");
  assert.ok(await one("SELECT 1 FROM search_dirty WHERE row_id=?", `f:${fid}`));
  await processSearchIndex();
  const entry = await one<{ title: string }>("SELECT title FROM search_index WHERE row_id=?", `f:${fid}`);
  assert.equal(entry?.title, "Rechnung März.pdf");
  const zip = await readExportZip((await exportMarkdown(owner, { pageId: doc, format: "zip", includeSubpages: false })).bytes);
  const keys = [...zip.keys()];
  assert.ok(keys.some((key) => key.includes("Rechnung")), keys.join(", "));
  assert.ok(!keys.some((key) => key.includes("upload-7f3a")), keys.join(", "));
});

test("validation and rights: refused without edit rights, on locked pages and in encrypted spaces", async () => {
  const doc = await page("Rechte");
  const fid = await file(doc, "Plan.pdf");
  await assert.rejects(rename(owner, fid, ""), (e: { status: number }) => e.status === 400);
  await assert.rejects(rename(owner, fid, "../etc/passwd"), (e: { status: number; message: string }) => e.status === 400 && /Schrägstriche/.test(e.message));
  await assert.rejects(rename(owner, fid, ".versteckt"), (e: { status: number }) => e.status === 400);
  await assert.rejects(rename(owner, fid, "x".repeat(300)), (e: { status: number }) => e.status === 400);
  // A viewer may read but not rename; a stranger does not see the file.
  await assert.rejects(rename(viewer, fid, "Neu"), (e: { status: number }) => e.status === 403);
  assert.deepEqual(await fileNameState(viewer, fid), { id: fid, name: "Plan.pdf", mime: "application/pdf", canRename: false, blocked: "read-only", canVersion: false });
  await assert.rejects(rename(stranger, fid, "Neu"), (e: { status: number }) => e.status === 404 || e.status === 403);
  // A read-only token neither.
  await assert.rejects(rename({ ...owner, apiScope: "read" }, fid, "Neu"), (e: { status: number }) => e.status === 403);
  // A locked page keeps its files' names.
  await run("UPDATE pages SET locked=1 WHERE id=?", doc);
  await assert.rejects(rename(owner, fid, "Neu"), (e: { status: number }) => e.status === 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", doc);
  // The file's name sits inside the encrypted content: refused.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", team);
  try {
    await assert.rejects(rename(owner, fid, "Neu"), (e: { status: number }) => e.status === 409);
    assert.equal((await fileNameState(owner, fid)).canRename, false);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", team);
  }
  assert.equal(await stored(fid), "Plan.pdf");
  // A file in the trash is missing.
  await command(owner, { action: "file.delete", fileIds: [fid] });
  await assert.rejects(rename(owner, fid, "Neu"), (e: { status: number }) => e.status === 404);
});

test("a file of a database (a Files property) is renamed by whoever may edit the database", async () => {
  const db = await page("Belege", "database");
  const fid = await file(db, "IMG_2231.pdf");
  await rename(editor, fid, "Quittung Hotel");
  assert.equal(await stored(fid), "Quittung Hotel.pdf");
  const answer = z.looseObject({ name: z.string() }).parse(await command(owner, { action: "file.rename", fileId: fid, name: "Quittung Hotel Berlin.pdf" }));
  assert.equal(answer.name, "Quittung Hotel Berlin.pdf");
});

test("MCP: rename_file renames through the command", async () => {
  const doc = await page("MCP");
  const fid = await file(doc, "screenshot-1.pdf");
  const tool = fileTools.find((t) => t.name === "rename_file")!;
  assert.ok(tool.write);
  const { handleMcpMessage } = await import("../modules/mcp/mcp");
  const result = await mcpClient(handleMcpMessage).call({ ...owner, apiScope: "write" }, "rename_file", { fileId: fid, name: "Architecture" });
  const answer = mcpJson(result, z.object({ name: z.string() }));
  assert.equal(answer.name, "Architecture.pdf");
  assert.equal(await stored(fid), "Architecture.pdf");
});
