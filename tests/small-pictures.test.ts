// Small versions of uploaded pictures (?small=<edge>, lib/small-pictures.ts):
// upright, transparent and much smaller where that works, the original where
// it does not; exactly the rights of the file on every address; kept in a
// folder of bounded size that goes with the files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { sqliteOnly } from "./helpers/backend";
import type { Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-small-pictures-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { createSession, cookieName } = await import("../lib/auth");
const { inRequestScope } = await import("./helpers/next-request");
const { fileResponse } = await import("../lib/file-response");
const { smallPictureUrl, wholePictureUrl } = await import("../lib/small-picture-address");
const { smallPicturePath, smallPicturesDir } = await import("../lib/small-picture-files");
const { smallPicture, staysSo, tidySmallPictures } = await import("../lib/small-pictures");
const { replaceFileContent } = await import("../lib/file-versions");
const { instanceBackupStream } = await import("../lib/instance-backup");
const { readExportZip } = await import("./helpers/read-export-zip");
const api = await import("../app/api/[...path]/handler");
const share = await import("../app/api/share/[token]/files/[fileId]/handler");

const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("olga"),
  stranger = await person("uwe");
const wid = await createWorkspace(owner.id, "Bilder");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (b: Record<string, unknown>) => (await command(owner, { workspaceId: wid, ...b })) as { id: string };
const page = async (title: string, spaceId = space) => (await act({ action: "page.create", spaceId, title, kind: "document" })).id;
const album = await page("Album");

// A photo with enough detail that its size in bytes matters: red on the
// left, blue on the right.
async function photo(width = 1600, height = 1200) {
  const noise = await sharp({ create: { width: Math.ceil(width / 4), height: Math.ceil(height / 4), channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma: 40 } } })
    .png()
    .toBuffer();
  const half = await sharp({ create: { width: Math.ceil(width / 2), height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.6 } } }).png().toBuffer();
  const rest = await sharp({ create: { width: Math.floor(width / 2), height, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.6 } } }).png().toBuffer();
  const ground = await sharp(noise).resize(width, height, { fit: "fill" }).png().toBuffer();
  return sharp(ground).composite([{ input: half, left: 0, top: 0 }, { input: rest, left: Math.ceil(width / 2), top: 0 }]);
}
const jpeg = await (await photo()).jpeg({ quality: 92 }).toBuffer();

async function file(bytes: Buffer, name = "foto.jpg", mime = "image/jpeg", pageId = album) {
  const fid = id();
  writeFileSync(join(uploads, fid), bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, bytes.length, owner.id);
  return { id: fid, name, mime };
}
const ask = async (stored: { id: string; name: string; mime: string }, query: string, init: RequestInit = {}) =>
  await fileResponse(new Request(`https://x.test/api/files/${stored.id}${query}`, init), stored);
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());
const original = async (stored: { id: string; name: string; mime: string }, edge = 480) => {
  const answer = await ask(stored, `?small=${edge}`);
  assert.equal(answer.status, 200);
  return (await bytesOf(answer)).equals(readFileSync(join(uploads, stored.id)));
};

test("the address: own files in the app and behind a link, nothing else", () => {
  const fid = id();
  assert.equal(smallPictureUrl(`/api/files/${fid}`, 480), `/api/files/${fid}?small=480`);
  assert.equal(smallPictureUrl(`/api/share/abc-DEF/files/${fid}`, 96), `/api/share/abc-DEF/files/${fid}?small=96`);
  assert.equal(smallPictureUrl(`/api/files/${fid}#rotate=90`, 960), `/api/files/${fid}?small=960#rotate=90`);
  for (const other of [`/api/files/${fid}?fileVersion=${id()}`, `/api/files/${fid}?rotate=90`, `/api/files/${fid}/preview`, `https://example.test/api/files/${fid}`, "blob:https://x.test/1", "data:image/png;base64,AA", "", undefined, null])
    assert.equal(smallPictureUrl(other, 480), other, String(other));
  assert.equal(smallPictureUrl(`/api/files/${fid}`, 480, "Katze.GIF"), `/api/files/${fid}`);
  assert.equal(smallPictureUrl(`/api/files/${fid}`, 480, "Logo.svg"), `/api/files/${fid}`);
  // And back, for the viewer.
  for (const whole of [`/api/files/${fid}`, `/api/share/abc-DEF/files/${fid}`, `/api/files/${fid}#rotate=90`, `/api/files/${fid}?rotate=90`, "https://example.test/a.jpg?small=480", "https://example.test/?"])
    assert.equal(wholePictureUrl(smallPictureUrl(whole, 480)), whole);
  assert.equal(wholePictureUrl(`/api/files/${fid}?small=480&v=x1#rotate=90`), `/api/files/${fid}?v=x1#rotate=90`);
});

test("a photo becomes a small WebP that fills a square of the edge; the file stays as it is", async () => {
  const stored = await file(jpeg, "Urlaub.jpg");
  for (const [edge, width, height] of [
    [96, 128, 96],
    [480, 640, 480],
    [960, 1280, 960],
  ]) {
    const answer = await ask(stored, `?small=${edge}`);
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get("content-type"), "image/webp");
    assert.match(answer.headers.get("content-disposition") || "", /Urlaub\.webp$/);
    assert.equal(answer.headers.get("cache-control"), "private, no-cache");
    const bytes = await bytesOf(answer);
    const meta = await sharp(bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["webp", width, height]);
    assert.ok(bytes.length < jpeg.length / (edge === 960 ? 1.3 : 3), `${edge}: ${bytes.length} of ${jpeg.length}`);
  }
  // Other sizes than these do not exist; neither do small cuts.
  assert.ok((await bytesOf(await ask(stored, "?small=500"))).equals(jpeg));
  assert.ok((await bytesOf(await ask(stored, ""))).equals(jpeg));
  assert.notEqual((await ask(stored, "?small=480&rotate=90")).headers.get("content-type"), "image/webp");
});

test("an instance backup holds the files, not their small versions", { skip: sqliteOnly }, async () => {
  await ask(await file(jpeg), "?small=480");
  const chunks: Buffer[] = [];
  for await (const chunk of await instanceBackupStream()) chunks.push(chunk as Buffer);
  const names = [...(await readExportZip(Buffer.concat(chunks))).keys()];
  assert.ok(names.includes("flowplan.sqlite") && names.some((name) => name.startsWith("uploads/")), names.slice(0, 5).join());
  assert.ok(readdirSync(smallPicturesDir()).length > 0);
  assert.ok(!names.some((name) => name.includes("small-pictures") || name.endsWith(".webp")));
});

test("unchanged, the answer is a 304 without drawing; small and original have tags of their own", async () => {
  const stored = await file(jpeg);
  const tag = (await ask(stored, "?small=480")).headers.get("etag")!;
  for (const other of ["", "?small=96"]) assert.notEqual(tag, (await ask(stored, other, { method: "HEAD" })).headers.get("etag"));
  const again = await ask(stored, "?small=480", { headers: { "if-none-match": tag } });
  assert.deepEqual([again.status, await again.text(), again.headers.get("etag")], [304, "", tag]);
  const head = await ask(stored, "?small=480", { method: "HEAD" });
  assert.deepEqual([head.status, await head.text(), Number(head.headers.get("content-length")) > 1000], [200, "", true]);
});

test("turned phone photos stand upright, transparency stays, a panorama stays bounded", async () => {
  // Lying on its side: red on the left becomes red on top.
  const turned = await file(await (await photo()).withMetadata({ orientation: 6 }).jpeg({ quality: 92 }).toBuffer());
  const { data, info } = await sharp(await bytesOf(await ask(turned, "?small=480"))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [480, 640]);
  const mean = (row: number) => {
    const sum = [0, 0, 0];
    for (let x = 0; x < info.width; x++) for (let c = 0; c < 3; c++) sum[c] += data[(row * info.width + x) * 3 + c];
    return sum;
  };
  assert.ok(mean(20)[0] > mean(20)[2] * 1.5, "red on top");
  assert.ok(mean(620)[2] > mean(620)[0] * 1.5, "blue below");

  const clear = await file(await sharp({ create: { width: 1200, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await (await photo(600, 450)).png().toBuffer(), left: 300, top: 200 }]).png().toBuffer(), "frei.png", "image/png");
  const pixels = await sharp(await bytesOf(await ask(clear, "?small=480"))).raw().toBuffer({ resolveWithObject: true });
  assert.equal(pixels.info.channels, 4);
  assert.equal(pixels.data[3], 0, "the corner is clear");

  const wide = await file(await (await photo(6000, 300)).jpeg({ quality: 92 }).toBuffer());
  const strip = await sharp(await bytesOf(await ask(wide, "?small=96"))).metadata();
  assert.deepEqual([strip.width, strip.height], [768, 38]);
});

test("the original where a small version would be wrong or no gain", async () => {
  const frames = Buffer.concat([await sharp(await (await photo(700, 600)).raw().toBuffer(), { raw: { width: 700, height: 600, channels: 3 } }).raw().toBuffer(), Buffer.alloc(700 * 600 * 3, 90)]);
  const moving = sharp(frames, { raw: { width: 700, height: 1200, channels: 3, pageHeight: 600 } });
  const gif = await moving.clone().gif().toBuffer();
  assert.equal((await sharp(gif).metadata()).pages, 2);
  assert.ok(await original(await file(gif, "tanz.gif", "image/gif")), "animated GIF");
  const webp = await moving.clone().webp({ quality: 90 }).toBuffer();
  assert.equal((await sharp(webp).metadata()).pages, 2);
  assert.ok(await original(await file(webp, "tanz.webp", "image/webp")), "animated WebP");
  // An animated PNG: acTL (a chunk of 8 bytes) before the picture's data.
  const png = await (await photo(900, 700)).png().toBuffer();
  const actl = Buffer.from([0, 0, 0, 8, ...Buffer.from("acTL"), 0, 0, 0, 2, 0, 0, 0, 0, 0xf3, 0x8d, 0x93, 0x70]);
  const at = 8 + 12 + png.readUInt32BE(8);
  assert.ok(await original(await file(Buffer.concat([png.subarray(0, at), actl, png.subarray(at)]), "tanz.png", "image/png")), "animated PNG");
  assert.ok(!(await original(await file(png, "still.png", "image/png"))), "the same PNG without it");
  // A drawing under a picture's name never reaches a renderer.
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="2000"><rect width="2000" height="2000" fill="red"/></svg>${" ".repeat(50_000)}`);
  assert.ok(await original(await file(svg, "logo.png", "image/png")), "SVG named PNG");
  assert.ok(await original(await file(svg, "logo.svg", "image/svg+xml")), "SVG");
  assert.ok(await original(await file(jpeg.subarray(0, 20_000), "halb.jpg")), "cut off");
  assert.ok(await original(await file(await sharp({ create: { width: 40, height: 30, channels: 3, background: "red" } }).png().toBuffer(), "icon.png", "image/png")), "an icon");
});

test("what cannot be made smaller is found out once", async () => {
  const stored = await file(jpeg.subarray(0, 20_000), "halb.jpg");
  assert.ok(await original(stored));
  assert.equal(statSync(smallPicturePath(stored.id, 480)).size, 0);
  // A file that is not there just now (a bucket out of reach) is no such case.
  const away = { id: id(), name: "weg.jpg", mime: "image/jpeg" };
  await assert.rejects(ask(away, "?small=480"), /Datei fehlt/);
  assert.ok(!existsSync(smallPicturePath(away.id, 480)));
  // Nor is one the system does not let through just now.
  const stuck = id();
  mkdirSync(join(uploads, stuck));
  assert.equal(await smallPicture({ id: stuck, content_key: null }, 480), null);
  assert.ok(!existsSync(smallPicturePath(stuck, 480)));
  // Too slow: once it may be the machine, the second time it is the picture.
  const slow = new Error("timeout: 42% complete");
  assert.deepEqual([staysSo(slow, "a"), staysSo(slow, "b"), staysSo(slow, "a")], [false, false, true]);
  assert.equal(staysSo(new Error("VipsJpeg: out of memory"), "c"), false);
  assert.equal(staysSo(new Error("VipsJpeg: premature end of JPEG image"), "c"), true);
});

test("a grid asks for many at once: each is drawn once, none is refused, none is drawn for nobody", async () => {
  const stored = await Promise.all(Array.from({ length: 24 }, () => file(jpeg)));
  const gone = new AbortController();
  const dropped = await file(jpeg);
  const answers = Promise.all([...stored, ...stored].map(async (one) => await ask(one, "?small=96")));
  const left = ask(dropped, "?small=96", { signal: gone.signal });
  setTimeout(() => gone.abort(), 5);
  for (const answer of await answers) assert.deepEqual([answer.status, answer.headers.get("content-type")], [200, "image/webp"]);
  assert.equal((await left).status, 499);
  await smallPicture(stored[0], 480);
  assert.ok(!existsSync(smallPicturePath(dropped.id, 96)), "nobody waited for it");
  // Kept: read from the folder from now on.
  writeFileSync(smallPicturePath(stored[0].id, 96), "kept");
  assert.equal((await bytesOf(await ask(stored[0], "?small=96"))).toString(), "kept");
});

test("a new version has its own small versions; deleting a file takes them along", async () => {
  const stored = await file(jpeg);
  const first = (await ask(stored, "?small=480")).headers.get("etag");
  const before = smallPicturePath(stored.id, 480);
  assert.ok(existsSync(before));
  const next = await (await photo(900, 1200)).jpeg({ quality: 92 }).toBuffer();
  const path = join(dir, "next.jpg");
  writeFileSync(path, next);
  await replaceFileContent(owner, stored.id, { path, name: "foto.jpg", mime: "image/jpeg", size: next.length });
  const answer = await ask(stored, "?small=480");
  assert.notEqual(answer.headers.get("etag"), first);
  const meta = await sharp(await bytesOf(answer)).metadata();
  assert.deepEqual([meta.width, meta.height], [480, 640]);
  const key = (await one<{ content_key: string }>("SELECT content_key FROM files WHERE id=?", stored.id))!.content_key;
  const after = smallPicturePath(key, 480);
  assert.ok(existsSync(after));
  const { transaction } = await import("../lib/db");
  await transaction(async () => await run("DELETE FROM files WHERE id=?", stored.id));
  assert.ok(!existsSync(before) && !existsSync(after));
});

test("exactly the rights of the file on every address", async () => {
  const stored = await file(jpeg);
  const request = async (query: string, as: Identity | null) => {
    const token = as && (await createSession(as.id, [], undefined, {}, new Headers())).token;
    const req = new Request(`http://127.0.0.1:3000/api/files/${stored.id}${query}`, { headers: token ? { cookie: `${cookieName}=${token}` } : {} });
    return (await inRequestScope(req, () => api.GET(req, { params: Promise.resolve({ path: ["files", stored.id] }) }))).value as Response;
  };
  const shared = async (token: string, query: string) => {
    const req = new Request(`http://127.0.0.1:3000/api/share/${token}/files/${stored.id}${query}`);
    return (await inRequestScope(req, () => share.GET(req, { params: Promise.resolve({ token, fileId: stored.id }) }))).value as Response;
  };
  // Drawn and kept first, so a refusal below is not for want of a picture.
  const mine = await request("?small=480", owner);
  assert.deepEqual([mine.status, mine.headers.get("content-type")], [200, "image/webp"]);
  const tag = mine.headers.get("etag")!;
  for (const as of [stranger, null]) {
    const plain = await request("", as);
    assert.ok(plain.status >= 400);
    const small = await request("?small=480", as);
    assert.equal(small.status, plain.status);
    assert.deepEqual(await small.json(), await plain.json());
  }

  // A link serves what its page shows, and only while it does.
  await act({ action: "page.publish", pageId: album, enabled: true });
  const token = (await one<{ t: string }>("SELECT public_token t FROM pages WHERE id=?", album))!.t;
  assert.equal((await shared(token, "?small=480")).status, 404, "not on the page");
  await run("UPDATE documents SET html=? WHERE page_id=?", `<img src="/api/files/${stored.id}">`, album);
  const open = await shared(token, "?small=480");
  assert.deepEqual([open.status, open.headers.get("content-type")], [200, "image/webp"]);
  await act({ action: "page.publish", pageId: album, enabled: false });
  assert.equal((await shared(token, "?small=480")).status, 404, "no longer published");

  // A protected page's pictures stay out of the offline copy, small ones too.
  await act({ action: "protection.set", spaceId: space, password: "geheim-123" });
  const hidden = await page("Geheim");
  await act({ action: "protection.page", pageId: hidden, protected: true });
  await run("UPDATE files SET page_id=? WHERE id=?", hidden, stored.id);
  const locked = await request("?small=480", owner);
  const lockedPlain = await request("", owner);
  assert.equal(locked.status, lockedPlain.status);
  assert.ok(locked.status >= 400, `locked: ${locked.status}`);
  assert.notEqual(locked.headers.get("etag"), tag);
});

test("files of encrypted spaces have none", async () => {
  const vaultSpace = (await act({ action: "space.create", name: "Tresor" })).id;
  const vault = await page("Tresor", vaultSpace);
  await run("UPDATE spaces SET encrypted=1,key_version=1 WHERE id=?", vaultSpace);
  const leak = await file(jpeg, "foto.jpg", "image/jpeg", vault);
  assert.ok(await original(leak));
  assert.ok(!existsSync(smallPicturePath(leak.id, 480)));
});

test("the folder stays bounded: the longest unused go first, leftovers and deleted contents too", async () => {
  await tidySmallPictures({ limit: 0 });
  const stored = await Promise.all(Array.from({ length: 5 }, () => file(jpeg)));
  for (const one of stored) await ask(one, "?small=480");
  const now = Date.now();
  const size = statSync(smallPicturePath(stored[0].id, 480)).size;
  stored.forEach((one, i) => utimesSync(smallPicturePath(one.id, 480), (now - (5 - i) * 3_600_000) / 1000, (now - (5 - i) * 3_600_000) / 1000));
  const total = (await tidySmallPictures({ now, limit: Infinity })).bytes;
  assert.equal(total, 5 * size);
  const there = () => stored.map((one) => existsSync(smallPicturePath(one.id, 480)));
  assert.deepEqual(there(), [true, true, true, true, true]);
  // Under the limit nothing goes; above it down to four fifths of it.
  await tidySmallPictures({ now, limit: total });
  assert.deepEqual(there(), [true, true, true, true, true]);
  await tidySmallPictures({ now, limit: (total - 1.5 * size) / 0.8 });
  assert.deepEqual(there(), [false, false, true, true, true]);
  // Half a write of a process that ended, a picture unused for a month, one
  // whose content another instance deleted.
  const folder = join(smallPicturesDir(), stored[3].id.slice(0, 2));
  const part = join(folder, `${stored[3].id}-480.webp.${id()}.part`);
  writeFileSync(part, "half");
  utimesSync(part, (now - 7_200_000) / 1000, (now - 7_200_000) / 1000);
  utimesSync(smallPicturePath(stored[2].id, 480), (now - 31 * 86_400_000) / 1000, (now - 31 * 86_400_000) / 1000);
  const orphan = smallPicturePath(id(), 96);
  mkdirSync(join(orphan, ".."), { recursive: true });
  writeFileSync(orphan, "x");
  await tidySmallPictures({ now, limit: Infinity });
  assert.deepEqual([existsSync(part), existsSync(orphan)], [false, true]);
  assert.deepEqual(there().slice(2), [false, true, true]);
  await tidySmallPictures({ now, limit: Infinity, orphans: true });
  assert.ok(!existsSync(orphan));
  assert.deepEqual(there().slice(2), [false, true, true]);
});

test("an uploaded page icon is a small picture, in the app and behind a share link", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { PageIcon } = await import("../components/ui");
  const id = "0b8f4f0e-4f6c-4d2e-9a51-3c1d2e4f5a6b";
  const src = (name: string, size?: number) => /src="([^"]+)"/.exec(renderToStaticMarkup(createElement(PageIcon, { name, size })))?.[1];
  assert.equal(src(`/api/files/${id}`), `/api/files/${id}?small=96`);
  assert.equal(src(`/api/share/abc/files/${id}`, 64), `/api/share/abc/files/${id}?small=480`);
});
