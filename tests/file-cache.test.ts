// Files are kept by the browser and asked for again each time (modules/files/file-response.ts):
// "private, no-cache" with an ETag of the file and its view; unchanged, the
// answer is a 304 without the bytes. The read permission stays the caller's
// check on every request (readableFile, publicFile) – the 304 comes after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { z } from "zod";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-cache-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { fileResponse, FILE_CACHE_CONTROL } = await import("../modules/files/file-response");
const { id } = await import("../modules/platform/db");

// A 2×2 PNG (a view needs a picture it can draw).
function png() {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
mkdirSync(join(dir, "uploads"), { recursive: true });
const fid = id();
writeFileSync(join(dir, "uploads", fid), png());
const file = { id: fid, name: "bild.png", mime: "image/png" };
const get = (query = "", headers: Record<string, string> = {}) => fileResponse(new Request(`https://x.test/api/files/${fid}${query}`, { headers }), file);

test("a file is kept with no-cache and an ETag, and answers 304 when unchanged", async () => {
  const first = await get();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), FILE_CACHE_CONTROL);
  const tag = first.headers.get("etag");
  assert.match(tag || "", /^"f-[\w-]+"$/);
  const again = await get("", { "If-None-Match": tag! });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
  assert.equal(again.headers.get("etag"), tag);
  assert.equal(again.headers.get("content-length"), null);
  // Another tag, a weak one, a list.
  assert.equal((await get("", { "If-None-Match": '"f-other"' })).status, 200);
  assert.equal((await get("", { "If-None-Match": `W/${tag}` })).status, 304);
  assert.equal((await get("", { "If-None-Match": `"x", ${tag}` })).status, 304);
});

test("the tag changes with the name, the stored bytes and the view", async () => {
  const tag = (await get()).headers.get("etag")!;
  const renamed = await fileResponse(new Request(`https://x.test/api/files/${fid}`, { headers: { "If-None-Match": tag } }), { ...file, name: "neu.png" });
  assert.equal(renamed.status, 200);
  assert.notEqual(renamed.headers.get("etag"), tag);
  const viewed = await get("?rotate=90");
  assert.equal(viewed.status, 200);
  const viewTag = viewed.headers.get("etag")!;
  assert.notEqual(viewTag, tag);
  assert.equal(viewed.headers.get("cache-control"), FILE_CACHE_CONTROL);
  assert.equal((await get("?rotate=90", { "If-None-Match": viewTag })).status, 304);
  assert.equal((await get("?rotate=180", { "If-None-Match": viewTag })).status, 200);
  // The stored bytes written anew (another time): another tag.
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(dir, "uploads", fid), later, later);
  assert.equal((await get("", { "If-None-Match": tag })).status, 200);
});

test("the server's default headers let files keep their own caching", async () => {
  process.env.APP_URL = "https://app.example.org";
  const { handleHttp } = await import("../app/http-entry");
  const { cookieName, issueSession } = await import("../modules/auth/auth");
  const { run } = await import("../modules/platform/db");
  const { bootstrap, command } = await import("../modules/api/api");
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, "sub-" + uid, "Ada", "ada@example.org");
  const user = { id: uid, name: "Ada", email: "ada@example.org", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = id();
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", wid, "Team");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, uid, "owner");
  await run("INSERT INTO spaces(id,workspace_id,name) VALUES(?,?,?)", id(), wid, "Bereich");
  const boot = await bootstrap(user);
  const page = z.object({ id: z.string() }).parse(await command(user, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Bild" }));
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page.id, "bild.png", "image/png", 100, uid);
  const signedIn = await handleHttp(new Request("https://app.example.org/"), async () => {
    await issueSession(uid, []);
    return new Response(null);
  });
  const cookie = signedIn.headers.getSetCookie().find((value) => value.startsWith(cookieName + "="))?.split(";")[0] ?? "";
  const ask = (headers: Record<string, string> = {}) => handleHttp(new Request(`https://app.example.org/api/files/${fid}`, { headers: { cookie, ...headers } }), async () => new Response("page"));
  const first = await ask();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), FILE_CACHE_CONTROL);
  assert.equal((await ask({ "If-None-Match": first.headers.get("etag") ?? "" })).status, 304);
});
