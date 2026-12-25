// Links for one file (#1751, lib/mcp-upload-links.ts): the tool, the
// upload, single use, the end with the time and the token, rights and limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-links-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { PUT } = await import("../app/api/mcp/upload/[token]/handler");
const { createWorkspace, createPage } = await import("../lib/seed");
const { createApiToken, identityFromApiToken, revokeApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage } = await import("../lib/mcp");
const { createUploadLink, receiveUploadLink, UPLOAD_LINKS_OPEN } = await import("../lib/mcp-upload-links");
const { incomingDir } = await import("../lib/multipart-stream");
const { setUserLimits } = await import("../lib/user-limits");
const { uploadPath, uploadsDir } = await import("../lib/storage");
import type { Identity } from "../lib/types";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, disabled: 0, created_at: Date.now(), avatar: null, demo_until: null, groups: [], isAdmin: false } as unknown as Identity;
}
async function tokenOf(user: Identity, scope: "read" | "write" = "write") {
  const made = await createApiToken(user, { name: `MCP ${scope}`, scope });
  return { id: made.id, as: (await identityFromApiToken(`Bearer ${made.token}`))! };
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const spaceId = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", wid))!.id;
const pageId = await createPage(wid, spaceId, ana.id, "Workshop");
const mcp = await tokenOf(ana);

type Link = { uploadUrl: string; expiresAt: string; maxMb: number };
const link = async (as: Identity = mcp.as, args: Record<string, unknown> = {}) => (await createUploadLink(as, { pageId, name: "flipchart.png", ...args })) as Link;
const tokenIn = (made: Link) => made.uploadUrl.split("/").pop()!;
async function send(made: Link, body: Buffer = PNG, headers: Record<string, string> = {}) {
  const req = new Request(made.uploadUrl, { method: "PUT", body: new Uint8Array(body), headers });
  const answer = await PUT(req, { params: Promise.resolve({ token: tokenIn(made) }) });
  return { status: answer.status, body: (await answer.json()) as Record<string, string> };
}
const count = async (table: "files" | "mcp_upload_links") => Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${table}`))!.n);

test("the tool returns a link, the file goes there and the answer is the one of upload_file", async () => {
  const answer = (await handleMcpMessage(mcp.as, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_upload_link", arguments: { pageId, name: "Flipchart 1.png", alt: "Goals" } } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  assert.ok(!answer.result.isError, answer.result.content[0].text);
  const made = JSON.parse(answer.result.content[0].text) as Link;
  assert.match(made.uploadUrl, /^https:\/\/flowplan\.example\.test\/api\/mcp\/upload\/[A-Za-z0-9_-]{43}$/);
  assert.equal(await one("SELECT 1 FROM mcp_upload_links WHERE link_hash=?", tokenIn(made)), undefined, "only the hash is stored");
  const sent = await send(made);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.pageId, pageId);
  assert.equal(sent.body.mime, "image/png");
  assert.equal(sent.body.markdown, `![Goals](/api/files/${sent.body.id})`);
  assert.deepEqual(readFileSync(uploadPath(sent.body.id)), PNG);
  const file = await one<{ created_by: string; page_id: string }>("SELECT created_by,page_id FROM files WHERE id=?", sent.body.id);
  assert.deepEqual({ ...file }, { created_by: ana.id, page_id: pageId });
});

test("a link takes one file, also when two arrive at once", async () => {
  const made = await link();
  const before = await count("files");
  const answers = await Promise.all([send(made), send(made), send(made)]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 404, 404]);
  assert.equal((await send(made)).status, 404);
  assert.equal(await count("files"), before + 1);
});

test("a refused file leaves the link open and nothing behind", async () => {
  await setUserLimits(ana.id, { uploadMb: 1 });
  try {
    const made = await link();
    assert.equal(made.maxMb, 1);
    const big = randomBytes(1024 * 1024 + 10);
    assert.equal((await send(made, big)).status, 413);
    assert.equal((await send(made, big, { "content-length": String(big.length) })).status, 413);
    assert.equal((await send(made, Buffer.alloc(0))).status, 400);
    assert.equal((await send(made, PNG, { "content-length": "9999" })).status, 400);
    const form = await send(made, PNG, { "content-type": "multipart/form-data; boundary=x" });
    assert.equal(form.status, 415);
    assert.match(form.body.error, /Send the file itself/);
    const dir = incomingDir(uploadsDir());
    assert.deepEqual(existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("mcp-")) : [], []);
    assert.equal((await send(made)).status, 200);
  } finally {
    await setUserLimits(ana.id, {});
  }
});

test("a link ends after ten minutes and with its token", async () => {
  const late = await link();
  const req = new Request(late.uploadUrl, { method: "PUT", body: new Uint8Array(PNG) });
  await assert.rejects(receiveUploadLink(req, tokenIn(late), Date.now() + 10 * 60_000 + 1), { status: 404 });
  const other = await tokenOf(ana);
  const revoked = await link(other.as);
  await revokeApiToken(ana, other.id);
  assert.equal((await send(revoked)).status, 404);
  const expired = await tokenOf(ana);
  const made = await link(expired.as);
  await run("UPDATE api_tokens SET expires_at=? WHERE id=?", Date.now() - 1, expired.id);
  assert.equal((await send(made)).status, 404);
});

test("rights are checked when the link is made and when the file comes", async () => {
  const bens = await tokenOf(ben);
  const made = await link(bens.as);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  assert.ok([403, 404].includes((await send(made)).status));
  await assert.rejects(link(bens.as), (e: { status: number }) => [403, 404].includes(e.status));
  await assert.rejects(link((await tokenOf(ana, "read")).as), { status: 403 });
  await assert.rejects(link(ana), { status: 403 });
  const locked = await link();
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  assert.equal((await send(locked)).status, 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  await run("UPDATE users SET disabled=1 WHERE id=?", ana.id);
  assert.equal((await send(locked)).status, 404);
  await run("UPDATE users SET disabled=0 WHERE id=?", ana.id);
});

test("a type a browser could run becomes a plain download, unknown links say so in English", async () => {
  const made = await link(mcp.as, { name: "note.svg" });
  const sent = await send(made, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  assert.equal(sent.body.mime, "application/octet-stream");
  assert.ok(sent.body.note);
  const unknown = await send({ ...made, uploadUrl: `https://flowplan.example.test/api/mcp/upload/${"a".repeat(43)}` });
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /^This upload link is not valid/);
});

test("so many links may wait at once; ended ones are swept", async () => {
  await run("DELETE FROM mcp_upload_links");
  for (let i = 0; i < UPLOAD_LINKS_OPEN; i++) await link();
  await assert.rejects(link(), { status: 429 });
  await createUploadLink(mcp.as, { pageId, name: "a.png" }, Date.now() + 11 * 60_000);
  assert.equal(await count("mcp_upload_links"), 1);
});
