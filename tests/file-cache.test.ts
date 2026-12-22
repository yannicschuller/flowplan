// Files are kept by the browser and asked for again each time (lib/file-response.ts):
// "private, no-cache" with an ETag of the file and its view; unchanged, the
// answer is a 304 without the bytes. The read permission stays the caller's
// check on every request (readableFile, publicFile) – the 304 comes after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const dir = mkdtempSync(join(tmpdir(), "flowplan-file-cache-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { fileResponse, FILE_CACHE_CONTROL } = await import("../lib/file-response");
const { id } = await import("../lib/db");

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

test("the app's header rules let files keep their own caching (a later rule wins over /api's no-store)", async () => {
  const config = (await import("../next.config")).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  const rules = await config.headers();
  const cacheOf = (source: string) => rules.filter((r) => r.source === source).flatMap((r) => r.headers.filter((h) => h.key === "Cache-Control").map((h) => h.value));
  const apiIndex = rules.findIndex((r) => r.source === "/api/:path*");
  for (const source of ["/api/files/:id([0-9a-f-]{36})", "/api/share/:token/files/:fileId([0-9a-f-]{36})"]) {
    assert.deepEqual(cacheOf(source), [FILE_CACHE_CONTROL]);
    assert.ok(rules.findIndex((r) => r.source === source) > apiIndex, `${source} comes after the /api rule`);
  }
});
