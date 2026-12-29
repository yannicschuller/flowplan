// Uploading files through MCP (#924, lib/mcp-files.ts): base64 or a url
// fetched with safeFetch, the limits, type checks and rights of an upload
// in the browser, the Markdown to put into the page.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-files-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
const { uploadFile, MCP_CONTENT_MAX_BYTES, MCP_MAX_BODY } = await import("../lib/mcp-files");
const { setUserLimits } = await import("../lib/user-limits");
const { uploadPath } = await import("../lib/storage");
import type { Identity } from "../lib/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope: "read" | "write") {
  const { token } = (await command(user, { action: "token.create", name: `MCP ${scope}`, scope })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
let seq = 0;
async function call(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { error: !!answer.result.isError, text: answer.result.content[0].text };
}
type Uploaded = { id: string; url: string; absoluteUrl: string; name: string; mime: string; size: number; pageId: string; markdown: string; note?: string; page?: { id: string; title: string; url: string } };
const ok = async (user: Identity, args: Record<string, unknown>) => {
  const answer = await call(user, "upload_file", args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text) as Uploaded;
};
const fileRow = async (fid: string) => await one<{ page_id: string; name: string; mime: string; size: number; created_by: string }>("SELECT page_id,name,mime,size,created_by FROM files WHERE id=?", fid);

// A 1×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.cookie)</script></svg>');

const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo"),
  dora = await person("Dora");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, dora.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const doc = await createPage(wid, space, ana.id, "Wiki import");
const benWrite = await tokenFor(ben, "write"),
  benRead = await tokenFor(ben, "read"),
  cleoWrite = await tokenFor(cleo, "write"),
  doraWrite = await tokenFor(dora, "write"),
  anaWrite = await tokenFor(ana, "write");

// A local server standing in for the other wiki (never the network).
const server = createServer((req, res) => {
  if (req.url === "/shot.png") return res.writeHead(200, { "content-type": "image/png" }).end(PNG);
  if (req.url === "/download") return res.writeHead(200, { "content-type": "application/pdf", "content-disposition": 'attachment; filename="Q3 report.pdf"' }).end("%PDF-1.4 test");
  if (req.url === "/big.bin") return res.writeHead(200, { "content-type": "application/octet-stream" }).end(Buffer.alloc(1024 * 1024 + 10, 1));
  if (req.url === "/drawing.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end(SVG);
  if (req.url === "/missing") return res.writeHead(404).end("nope");
  if (req.url?.startsWith("/loop")) return res.writeHead(302, { location: `/loop${Number(req.url.slice(5) || 0) + 1}` }).end();
  res.writeHead(404).end();
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => server.close());

test("upload_file is a write tool for write tokens, reaches outside, and names the request limit", async () => {
  assert.ok(mcpToolNames(benWrite).includes("upload_file"));
  assert.equal(mcpToolNames(benRead).includes("upload_file"), false);
  const listed = (
    (await handleMcpMessage(benWrite, { jsonrpc: "2.0", id: ++seq, method: "tools/list" })) as unknown as {
      result: { tools: { name: string; description: string; annotations: { readOnlyHint: boolean; openWorldHint: boolean } }[] };
    }
  ).result.tools.find((t) => t.name === "upload_file")!;
  assert.equal(listed.annotations.readOnlyHint, false);
  assert.equal(listed.annotations.openWorldHint, true);
  assert.match(listed.description, /about 1\.4 MB/);
  assert.match(listed.description, /use url for larger/);
  // A third larger as base64, with room for the request around it.
  assert.ok(Math.ceil(MCP_CONTENT_MAX_BYTES / 3) * 4 < MCP_MAX_BODY);
});

test("a base64 picture is stored on the page and its Markdown works in update_page", async () => {
  const file = await ok(benWrite, { pageId: doc, content: PNG.toString("base64"), name: "Screenshot 1.png", alt: "The dialog" });
  assert.equal(file.url, `/api/files/${file.id}`);
  assert.equal(file.absoluteUrl, `https://flowplan.example.test/api/files/${file.id}`);
  assert.equal(file.mime, "image/png");
  assert.equal(file.size, PNG.length);
  assert.equal(file.pageId, doc);
  assert.equal(file.markdown, `![The dialog](/api/files/${file.id})`);
  const row = await fileRow(file.id);
  assert.deepEqual({ ...row }, { page_id: doc, name: "Screenshot 1.png", mime: "image/png", size: PNG.length, created_by: ben.id });
  assert.deepEqual(readFileSync(uploadPath(file.id)), PNG);
  // No temporary file left behind.
  const incoming = join(process.env.FLOWPLAN_DATA_DIR!, "uploads", ".incoming");
  assert.deepEqual(existsSync(incoming) ? readdirSync(incoming) : [], []);
  const updated = await call(benWrite, "update_page", { pageId: doc, markdown: `# Setup\n\n${file.markdown}\n\nAfter the dialog.` });
  assert.equal(updated.error, false, updated.text);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", doc))!.html;
  assert.match(html, new RegExp(`<img[^>]+src="/api/files/${file.id}"`));
  assert.match(html, /alt="The dialog"/);
  const read = await call(benWrite, "read_page", { pageId: doc });
  assert.match(read.text, new RegExp(`/api/files/${file.id}`));
  // A data: URL and the type from the name.
  const data = await ok(benWrite, { pageId: doc, content: `data:image/png;base64,${PNG.toString("base64")}`, name: "pixel.png" });
  assert.equal(data.mime, "image/png");
  assert.equal(data.markdown, `![pixel](/api/files/${data.id})`);
});

test("a PDF gets its block (#1932), other files a link; with asFilePage the file becomes a page of its own", async () => {
  const pdf = await ok(benWrite, { pageId: doc, content: Buffer.from("%PDF-1.4 test").toString("base64"), name: "Spec [v2].pdf" });
  assert.equal(pdf.mime, "application/pdf");
  assert.equal(pdf.markdown, `::file[Spec \\[v2\\].pdf]{id=${pdf.id}}`);
  const updated = await call(benWrite, "append_to_page", { pageId: doc, markdown: pdf.markdown });
  assert.equal(updated.error, false, updated.text);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", doc))!.html, new RegExp(`data-pdf="/api/files/${pdf.id}" data-title="Spec \\[v2\\].pdf"[^>]*data-display="full"`));
  // A file that is no PDF inside stays a link, whatever its name says.
  const zip = await ok(benWrite, { pageId: doc, content: Buffer.from("PK\u0003\u0004zip").toString("base64"), name: "data.zip" });
  assert.equal(zip.markdown, `[data.zip](</api/files/${zip.id}>)`);

  const own = await ok(benWrite, { asFilePage: true, parentId: doc, content: Buffer.from("%PDF-1.4 test").toString("base64"), name: "Handbook.pdf" });
  assert.ok(own.page);
  assert.equal(own.page!.title, "Handbook");
  assert.equal(own.pageId, own.page!.id);
  const page = await one<{ parent_id: string; space_id: string; title: string }>("SELECT parent_id,space_id,title FROM pages WHERE id=?", own.page!.id);
  assert.deepEqual({ ...page }, { parent_id: doc, space_id: space, title: "Handbook" });
  assert.equal((await fileRow(own.id))!.page_id, own.page!.id);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", own.page!.id))!.html, new RegExp(`/api/files/${own.id}`));
  const top = await ok(benWrite, { asFilePage: true, spaceId: space, content: PNG.toString("base64"), name: "Logo.png" });
  assert.equal((await one<{ parent_id: string | null }>("SELECT parent_id FROM pages WHERE id=?", top.page!.id))!.parent_id, null);
  const mixed = await call(benWrite, "upload_file", { asFilePage: true, pageId: doc, content: PNG.toString("base64"), name: "x.png" });
  assert.equal(mixed.error, true);
  assert.match(mixed.text, /spaceId|parentId/);
});

test("SVG with a script and a type that does not match the content are stored as plain downloads", async () => {
  const svg = await ok(benWrite, { pageId: doc, content: SVG.toString("base64"), name: "drawing.svg", mime: "image/svg+xml" });
  assert.equal(svg.mime, "application/octet-stream");
  assert.equal(svg.markdown, `[drawing.svg](</api/files/${svg.id}>)`);
  assert.match(svg.note!, /plain download/);
  assert.equal((await fileRow(svg.id))!.mime, "application/octet-stream");
  // Without a type: taken from the name, then checked the same way.
  assert.equal((await ok(benWrite, { pageId: doc, content: SVG.toString("base64"), name: "logo.svg" })).mime, "application/octet-stream");
  const fake = await ok(benWrite, { pageId: doc, content: Buffer.from("<html><script>alert(1)</script>").toString("base64"), name: "photo.png", mime: "image/png" });
  assert.equal(fake.mime, "application/octet-stream");
  assert.doesNotMatch(fake.markdown, /^!/);
  const html = await ok(benWrite, { pageId: doc, content: Buffer.from("<script>alert(1)</script>").toString("base64"), name: "page.html", mime: "text/html" });
  assert.equal(html.mime, "application/octet-stream");
  // Names lose path parts and control characters.
  assert.equal((await ok(benWrite, { pageId: doc, content: PNG.toString("base64"), name: "../../etc/\u0007passwd.png" })).name, "etcpasswd.png");
});

test("bad input is refused", async () => {
  for (const [args, pattern] of [
    [{ pageId: doc, name: "x.png" }, /content|url/],
    [{ pageId: doc, content: PNG.toString("base64"), url: `${base}/shot.png`, name: "x.png" }, /content|url/],
    [{ pageId: doc, content: PNG.toString("base64") }, /name/],
    [{ pageId: doc, content: "not base64 at all!", name: "x.png" }, /Base64|base64/],
    [{ content: PNG.toString("base64"), name: "x.png" }, /pageId/],
  ] as const) {
    const answer = await call(benWrite, "upload_file", args);
    assert.equal(answer.error, true, JSON.stringify(args));
    assert.match(answer.text, pattern);
  }
});

test("a url is downloaded with safeFetch: name and type from the answer, errors, size cap, redirects", async () => {
  const shot = await uploadFile(benWrite, { pageId: doc, url: `${base}/shot.png` }, { allowPrivate: true });
  assert.equal(shot.name, "shot.png");
  assert.equal(shot.mime, "image/png");
  assert.equal(shot.markdown, `![shot](/api/files/${shot.id})`);
  assert.deepEqual(readFileSync(uploadPath(shot.id)), PNG);
  const pdf = await uploadFile(benWrite, { pageId: doc, url: `${base}/download`, alt: "ignored" }, { allowPrivate: true });
  assert.equal(pdf.name, "Q3 report.pdf");
  assert.equal(pdf.mime, "application/pdf");
  const named = await uploadFile(benWrite, { pageId: doc, url: `${base}/shot.png`, name: "Login.png" }, { allowPrivate: true });
  assert.equal(named.name, "Login.png");
  const svg = await uploadFile(benWrite, { pageId: doc, url: `${base}/drawing.svg` }, { allowPrivate: true });
  assert.equal(svg.mime, "application/octet-stream");
  await assert.rejects(uploadFile(benWrite, { pageId: doc, url: `${base}/missing` }, { allowPrivate: true }), /Status 404/);
  await assert.rejects(uploadFile(benWrite, { pageId: doc, url: `${base}/loop0` }, { allowPrivate: true }), /Weiterleitungen/);
  // Stopped while downloading once larger than the person's limit.
  await setUserLimits(dora.id, { uploadMb: 1 });
  await assert.rejects(uploadFile(doraWrite, { pageId: doc, url: `${base}/big.bin` }, { allowPrivate: true }), /zu groß: Du kannst Dateien bis 1 MB/);
  await setUserLimits(dora.id, {});
});

test("internal addresses are refused, as by every other fetch of the server", async () => {
  const port = (server.address() as { port: number }).port;
  for (const url of [`https://127.0.0.1:${port}/shot.png`, `https://[::1]:${port}/shot.png`, `https://169.254.169.254/latest/meta-data/`, `https://10.0.0.1/x.png`]) {
    const answer = await call(benWrite, "upload_file", { pageId: doc, url });
    assert.equal(answer.error, true, url);
    assert.match(answer.text, /Interne Adressen|Internal addresses/, url);
  }
  // A name that resolves to a local address: refused in the lookup.
  const local = await call(benWrite, "upload_file", { pageId: doc, url: `https://localhost:${port}/shot.png` });
  assert.equal(local.error, true);
  assert.match(local.text, /Interne Adressen|Internal addresses|intern/i);
  // Plain http and credentials in the address.
  for (const url of [`${base}/shot.png`, `https://user:secret@example.test/x.png`, "file:///etc/passwd"]) {
    const answer = await call(benWrite, "upload_file", { pageId: doc, url });
    assert.equal(answer.error, true, url);
    assert.match(answer.text, /HTTPS|Adresse|address/i, url);
  }
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE name LIKE 'shot%' AND created_by=?", ben.id))!.n), 1);
});

test("the person's largest upload, storage and the workspace's quota apply", async () => {
  await setUserLimits(dora.id, { uploadMb: 1 });
  const big = Buffer.alloc(1024 * 1024 + 1, 7).toString("base64");
  const tooLarge = await call(doraWrite, "upload_file", { pageId: doc, content: big, name: "big.bin" });
  assert.equal(tooLarge.error, true);
  assert.match(tooLarge.text, /zu groß|too large/i);
  await setUserLimits(dora.id, { storageMb: 1 });
  const half = Buffer.alloc(600 * 1024, 7).toString("base64");
  await ok(doraWrite, { pageId: doc, content: half, name: "first.bin" });
  const full = await call(doraWrite, "upload_file", { pageId: doc, content: half, name: "second.bin" });
  assert.equal(full.error, true);
  assert.match(full.text, /Speicher ist voll|storage is full/i);
  assert.equal(await one("SELECT 1 FROM files WHERE name='second.bin'"), undefined);
  await setUserLimits(dora.id, {});
  const other = await createWorkspace(dora.id, "Small");
  const otherSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", other))!.id;
  const otherDoc = await createPage(other, otherSpace, dora.id, "Notes");
  await run("UPDATE workspaces SET quota_mb=1 WHERE id=?", other);
  await ok(doraWrite, { pageId: otherDoc, content: half, name: "one.bin" });
  const quota = await call(doraWrite, "upload_file", { pageId: otherDoc, content: half, name: "two.bin" });
  assert.equal(quota.error, true);
  assert.match(quota.text, /Speicherkontingent|quota/i);
});

test("rights: edit rights on the page, write tokens only, not locked, not encrypted", async () => {
  const content = PNG.toString("base64");
  const viewer = await call(cleoWrite, "upload_file", { pageId: doc, content, name: "x.png" });
  assert.equal(viewer.error, true);
  const reader = await call(benRead, "upload_file", { pageId: doc, content, name: "x.png" });
  assert.equal(reader.error, true);
  assert.match(reader.text, /only read/);
  // Neither a page made for the viewer.
  const viewerPage = await call(cleoWrite, "upload_file", { asFilePage: true, spaceId: space, content, name: "x.png" });
  assert.equal(viewerPage.error, true);
  const locked = await createPage(wid, space, ana.id, "Locked");
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  const refused = await call(benWrite, "upload_file", { pageId: locked, content, name: "x.png" });
  assert.equal(refused.error, true);
  assert.match(refused.text, /schreibgeschützt|read-only/i);
  const vault = String(((await command(ana, { action: "space.create", workspaceId: wid, name: "Vault" })) as { id: string }).id);
  const secret = await createPage(wid, vault, ana.id, "Secret");
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const encrypted = await call(anaWrite, "upload_file", { pageId: secret, content, name: "x.png" });
  assert.equal(encrypted.error, true);
  assert.match(encrypted.text, /verschlüssel|encrypt/i);
  // Nothing stored by any refusal.
  assert.equal(await one("SELECT 1 FROM files WHERE name='x.png'"), undefined);
});
