// The image library for covers (#831, modules/files/image-library.ts): the Pexels key
// (sealed, from the administration or PEXELS_API_KEY, never sent back), the
// switch, who may use it, the thumbnails through the server, a chosen photo
// stored like an upload with its attribution, the SSRF guard and the
// limits. Pexels is the local mock (tests/pexels.test-utils.ts), never the network.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { EXIF_MARK, pexelsMock, photo } from "./pexels.test-utils";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-image-library-"));
delete process.env.PEXELS_API_KEY;
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { fileCredit } = await import("../modules/files/file-credits");
const lib = await import("../modules/files/image-library");

async function user(name: string, extra: Partial<Identity> = {}): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "", ...extra };
}
const admin = await user("admin", { isAdmin: true }),
  owner = await user("owner"),
  viewer = await user("viewer"),
  stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Covers"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Mountain trip", kind: "document" })).id;
const KEY = "pexelsTestKey0123456789abcdefABCDEF0123456789";
const mock = pexelsMock();
lib.setPexelsFetch(mock.fetch);

// The status the route would answer (invalid input: 400, as the handler).
const status = async <T>(_u: Identity, fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    if (isZodRejection(error)) return 400;
    return rejectionStatus(error) ?? 500;
  }
};

test("Pexels chosen without a key: the library is off, hidden, and every route answers 404 without asking Pexels", async () => {
  await saveInstanceSettings({ imageLibraryProvider: "pexels" });
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: false });
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId })), 404);
  assert.equal(await status(owner, () => lib.randomPhoto(owner, { pageId })), 404);
  assert.equal(await status(owner, () => lib.libraryThumbnail(owner, { pageId, src: "/photos/101/pexels-photo-101.jpeg" })), 404);
  assert.equal(await status(owner, () => lib.importPhoto(owner, { pageId, photoId: 101 })), 404);
  assert.equal(mock.calls.length, 0);
  // "Automatisch" (the default) then uses Openverse (tests/image-library-providers.test.ts).
  await saveInstanceSettings({ imageLibraryProvider: "auto" });
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: true, provider: "openverse" });
});

test("the key: from PEXELS_API_KEY, or saved by an administrator (sealed, never shown), removable", async () => {
  process.env.PEXELS_API_KEY = "envKey0123456789abcdefghijklmnop";
  assert.equal((await lib.libraryKey()).source, "env");
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: true, provider: "pexels" }, "with a Pexels key, automatic means Pexels, as before");
  delete process.env.PEXELS_API_KEY;
  assert.equal(await status(owner, () => command(owner, { action: "admin.imageLibrary", apiKey: KEY })), 403, "only administrators");
  assert.equal(await status(admin, () => command(admin, { action: "admin.imageLibrary", apiKey: "short" })), 400);
  assert.equal(await status(admin, () => command(admin, { action: "admin.imageLibrary", apiKey: "with space and; header\r\nx" })), 400);
  const view = await command(admin, { action: "admin.imageLibrary", apiKey: KEY });
  if (!(view instanceof Object) || !("keys" in view) || !("provider" in view)) throw new Error("Expected image library settings");
  const keys = z.record(z.string(), z.looseObject({ source: z.string().nullable(), hint: z.string().nullable() })).parse(view.keys);
  assert.equal(keys.pexels.source, "stored");
  assert.equal(keys.pexels.hint, KEY.slice(-4));
  assert.equal(view.provider, "pexels");
  assert.ok(!JSON.stringify(view).includes(KEY), "the answer never carries the key");
  assert.ok(!JSON.stringify(await lib.imageLibraryAdminView()).includes(KEY));
  const stored = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='imageLibraryKey'");
  assert.ok(stored && !stored.value.includes(KEY), "stored sealed");
  assert.equal((await lib.libraryKey()).key, KEY);
  // A stored key wins over the environment's.
  process.env.PEXELS_API_KEY = "envKey0123456789abcdefghijklmnop";
  assert.equal((await lib.libraryKey()).key, KEY);
  delete process.env.PEXELS_API_KEY;
  await command(admin, { action: "admin.imageLibrary", apiKey: null });
  assert.equal((await lib.libraryKey()).source, null);
  await command(admin, { action: "admin.imageLibrary", apiKey: KEY });
});

test("switched off, the library is gone even with a key", async () => {
  await saveInstanceSettings({ imageLibrary: false });
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: false });
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId })), 404);
  assert.equal(mock.calls.length, 0);
  await saveInstanceSettings({ imageLibrary: true });
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: true, provider: "pexels" });
});

test("only people who may edit the page; never in the demo", async () => {
  assert.equal(await status(viewer, () => lib.searchLibrary(viewer, { pageId })), 403);
  assert.equal(await status(stranger, () => lib.searchLibrary(stranger, { pageId })), 403);
  assert.equal(await status(viewer, () => lib.importPhoto(viewer, { pageId, photoId: 101 })), 403);
  assert.equal(await status(viewer, () => lib.libraryThumbnail(viewer, { pageId, src: "/photos/101/pexels-photo-101.jpeg" })), 403);
  const demo = { ...owner, demo: true };
  assert.equal(await status(demo, () => lib.searchLibrary(demo, { pageId })), 403);
  assert.deepEqual(await lib.libraryStatus(demo), { enabled: false });
  const reader = { ...owner, apiScope: "read" as const };
  assert.equal(await status(reader, () => lib.importPhoto(reader, { pageId, photoId: 101 })), 403);
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId: "not-a-uuid" })), 400);
  assert.equal(mock.calls.length, 0);
});

test("search and curated photos run through the server, thumbnails too", async () => {
  lib.clearImageLibraryCache();
  const found = await lib.searchLibrary(owner, { pageId, q: "mountains" });
  assert.equal(found.photos.length, 3);
  assert.equal(found.more, true);
  const call = mock.calls.at(-1)!;
  assert.match(call.url, /^https:\/\/api\.pexels\.com\/v1\/search\?/);
  assert.equal(new URL(call.url).searchParams.get("query"), "mountains");
  assert.equal(call.headers.authorization, KEY, "the key goes only to Pexels, in the header");
  const first = found.photos[0];
  assert.equal(first.id, 101);
  assert.ok(first.thumbnail.startsWith("/api/image-library/thumb?"), "browsers load thumbnails from this server");
  assert.deepEqual(first.credit, { provider: "pexels", author: "Photographer 101", authorUrl: "https://www.pexels.com/@photographer-101", sourceUrl: "https://www.pexels.com/photo/test-101/" });
  assert.ok(!JSON.stringify(found).includes(KEY));
  const curated = await lib.searchLibrary(owner, { pageId });
  assert.deepEqual(curated.photos.map((p) => p.id), [201, 202]);
  assert.match(mock.calls.at(-1)!.url, /\/v1\/curated\?/);
  // The thumbnail: a fixed size on images.pexels.com, no key sent.
  const src = new URL(first.thumbnail, "http://x").searchParams.get("src")!;
  const thumb = await lib.libraryThumbnail(owner, { pageId, src });
  assert.equal(thumb.type, "image/png");
  const thumbCall = mock.calls.at(-1)!;
  assert.equal(thumbCall.url, "https://images.pexels.com/photos/101/pexels-photo-101.jpeg?auto=compress&cs=tinysrgb&fit=crop&h=240&w=360");
  assert.equal(thumbCall.headers.authorization, undefined);
});

test("Zufällig: a photo for the title, else a curated one", async () => {
  lib.clearImageLibraryCache();
  const matched = await lib.randomPhoto(owner, { pageId, q: "Mountain trip" }, () => 0.5);
  assert.equal(matched.matched, true);
  assert.equal(matched.photo.id, 102);
  const fallback = await lib.randomPhoto(owner, { pageId, q: "nothing" }, () => 0);
  assert.equal(fallback.matched, false);
  assert.equal(fallback.photo.id, 201);
  const none = await lib.randomPhoto(owner, { pageId }, () => 0.99);
  assert.equal(none.matched, false);
});

test("choosing a photo stores it as a file of the page, without metadata, with its attribution", async () => {
  const before = mock.calls.length;
  const result = await lib.importPhoto(owner, { pageId, photoId: 102 });
  const calls = mock.calls.slice(before).map((c) => c.url);
  assert.deepEqual(calls, ["https://api.pexels.com/v1/photos/102", "https://images.pexels.com/photos/102/pexels-photo-102.jpeg?auto=compress&cs=tinysrgb&w=1920"]);
  assert.equal(result.url, `/api/files/${result.id}`);
  assert.equal(result.mime, "image/png");
  assert.match(result.name, /Pexels 102/);
  const file = await one<{ page_id: string; size: number; created_by: string }>("SELECT page_id,size,created_by FROM files WHERE id=?", result.id);
  assert.equal(file?.page_id, pageId);
  assert.equal(file?.created_by, owner.id);
  const path = join(process.env.FLOWPLAN_DATA_DIR!, "uploads", result.id);
  assert.ok(existsSync(path));
  const bytes = readFileSync(path);
  assert.equal(bytes.length, file?.size);
  assert.ok(!bytes.toString("latin1").includes(EXIF_MARK), "metadata stripped like an upload");
  assert.deepEqual(await fileCredit(result.id), { provider: "pexels", author: "Photographer 102", authorUrl: "https://www.pexels.com/@photographer-102", sourceUrl: "https://www.pexels.com/photo/test-102/" });
  // Chosen as the cover, the page's images carry the credit.
  await command(owner, { action: "page.update", pageId, patch: { cover: result.url, cover_position: 50 } });
  const data = await pageData(owner, pageId);
  assert.equal(data.page.cover, result.url);
  assert.deepEqual(data.images.find((i) => i.id === result.id)?.credit, await fileCredit(result.id));
  // Deleting the file takes its credit along.
  await run("DELETE FROM files WHERE id=?", result.id);
  assert.equal(await fileCredit(result.id), null);
});

test("a record's cover: the record is checked, the photo goes to its database", async () => {
  const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Projects", kind: "database" })).id;
  const row = createdResult(await command(owner, { action: "row.create", pageId: db })).id;
  const result = await lib.importPhoto(owner, { pageId: db, rowId: row, photoId: 101 });
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", result.id))?.page_id, db);
  assert.equal(await status(owner, () => lib.importPhoto(owner, { pageId: db, rowId: id(), photoId: 101 })), 404);
  assert.equal(await status(viewer, () => lib.importPhoto(viewer, { pageId: db, rowId: row, photoId: 101 })), 403);
});

test("SSRF: only api.pexels.com and images.pexels.com, fixed patterns; everything else is refused before a request", async () => {
  for (const url of [
    "https://api.pexels.com/v1/search?query=x",
    "https://api.pexels.com/v1/curated",
    "https://api.pexels.com/v1/photos/12",
    "https://images.pexels.com/photos/12/pexels-photo-12.jpeg?w=10",
  ])
    assert.equal(lib.allowedPexelsUrl(url), true, url);
  for (const url of [
    "http://api.pexels.com/v1/search",
    "https://api.pexels.com:8443/v1/search",
    "https://user:pw@api.pexels.com/v1/search",
    "https://api.pexels.com/v1/collections",
    "https://api.pexels.com/v1/photos/12/../../x",
    "https://images.pexels.com/photos/12/../../etc/passwd.jpeg",
    "https://images.pexels.com/videos/12/x.mp4",
    "https://images.pexels.com.evil.example/photos/12/a.jpeg",
    "https://127.0.0.1/photos/12/a.jpeg",
    "https://169.254.169.254/latest/meta-data",
    "https://example.org/photos/12/a.jpeg",
  ])
    assert.equal(lib.allowedPexelsUrl(url), false, url);
  const before = mock.calls.length;
  for (const src of ["https://evil.example/photos/1/a.jpeg", "/photos/1/../../secret.jpeg", "//127.0.0.1/photos/1/a.jpeg", "/photos/1/a.svg", "/photos/abc/a.jpeg", ""])
    assert.equal(await status(owner, () => lib.libraryThumbnail(owner, { pageId, src })), 400, src);
  assert.equal(mock.calls.length, before, "refused before any request");
  // An answer pointing at another host is never followed: left out of the
  // results, refused for a cover.
  const evil = pexelsMock({ photos: [photo(301, { original: "https://evil.example/photos/301/a.jpeg" }), photo(302, { original: "https://images.pexels.com/photos/999/pexels-photo-999.jpeg" }), photo(303, { photographer_url: "https://evil.example/@x", url: "javascript:alert(1)" })] });
  lib.setPexelsFetch(evil.fetch);
  lib.clearImageLibraryCache();
  const found = await lib.searchLibrary(owner, { pageId, q: "evil" });
  assert.deepEqual(found.photos.map((p) => p.id), [303]);
  assert.deepEqual(found.photos[0].credit, { provider: "pexels", author: "Photographer 303", authorUrl: "", sourceUrl: "" }, "only links to Pexels");
  assert.equal(await status(owner, () => lib.importPhoto(owner, { pageId, photoId: 301 })), 502);
  assert.equal(await status(owner, () => lib.importPhoto(owner, { pageId, photoId: 302 })), 502);
  assert.ok(evil.calls.every((c) => lib.allowedPexelsUrl(c.url)));
  lib.setPexelsFetch(mock.fetch);
});

test("a refused key or an unavailable Pexels is said as such", async () => {
  const refused = pexelsMock({ status: 401 });
  lib.setPexelsFetch(refused.fetch);
  lib.clearImageLibraryCache();
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId, q: "x1" })), 502);
  const busy = pexelsMock({ status: 429 });
  lib.setPexelsFetch(busy.fetch);
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId, q: "x2" })), 503);
  lib.setPexelsFetch(async () => {
    throw new Error("connect ECONNREFUSED");
  });
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId, q: "x3" })), 502);
  lib.setPexelsFetch(mock.fetch);
});

test("rate limits per person: searches, imports", async () => {
  const busy = await user("busy");
  await run("INSERT INTO members VALUES(?,?,?)", wid, busy.id, "editor");
  const statuses: number[] = [];
  for (let i = 0; i < 32; i++) statuses.push(await status(busy, () => lib.searchLibrary(busy, { pageId, q: "mountains" })));
  assert.deepEqual(statuses.slice(0, 30), Array(30).fill(200));
  assert.equal(statuses[31], 429);
  // Someone else is not affected.
  assert.equal(await status(owner, () => lib.searchLibrary(owner, { pageId, q: "mountains" })), 200);
  const imports: number[] = [];
  for (let i = 0; i < 21; i++) imports.push(await status(busy, () => lib.importPhoto(busy, { pageId, photoId: 101 })));
  assert.equal(imports.filter((s) => s === 200).length, 20);
  assert.equal(imports[20], 429);
});
