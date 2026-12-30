// The image library's providers next to Pexels (#1128, lib/image-library.ts,
// lib/image-provider-openverse.ts, lib/image-provider-pixabay.ts): which one
// is used (the default: Pexels with a key, else Openverse), Openverse's
// licences and attribution, its host allow-list for the full picture,
// Pixabay with an administrator's key (never sent to browsers, only in the
// API's query) and its 24-hour cache, the switch. The providers are local
// mocks (tests/image-providers-mock.ts, tests/pexels-mock.ts), never the
// network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { hit, providersMock, uuid, work } from "./image-providers-mock";
import { EXIF_MARK, pexelsMock } from "./pexels-mock";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-image-providers-"));
delete process.env.PEXELS_API_KEY;
delete process.env.PIXABAY_API_KEY;
delete process.env.OPENVERSE_CLIENT_ID;
delete process.env.OPENVERSE_CLIENT_SECRET;
const { id, run, one } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { fileCredit } = await import("../lib/file-credits");
const { creditPieces } = await import("../lib/cover-credit");
const { creditHtml } = await import("../lib/export-xhtml");
const lib = await import("../lib/image-library");
const { forgetOpenverseToken, licenseOf } = await import("../lib/image-provider-openverse");

async function user(name: string, extra: Partial<Identity> = {}): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "", ...extra };
}
const admin = await user("admin", { isAdmin: true }),
  owner = await user("owner"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Covers"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const pageId = (await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Mountain trip", kind: "document" }) as { id: string }).id;
const PIXABAY_KEY = "12345678-0123456789abcdef0123456789ab";
const PEXELS_KEY = "pexelsTestKey0123456789abcdefABCDEF0123456789";
const mock = providersMock();
mock.state.pixabayKey = PIXABAY_KEY;
const pexels = pexelsMock();
// One fetch for all providers: Pexels' hosts to its mock, the rest to the other.
const both: Parameters<typeof lib.setImageLibraryFetch>[0] = (url, request) => (/\.pexels\.com$/.test(new URL(url).hostname) ? pexels.fetch(url, request) : mock.fetch(url, request));
lib.setImageLibraryFetch(both);

const status = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    if ((error as Error).name === "ZodError") return 400;
    return (error as { status?: number }).status ?? 500;
  }
};
const src = (thumbnail: string) => new URL(thumbnail, "http://x").searchParams.get("src")!;

test("the default without a Pexels key is Openverse: on out of the box, no key needed", async () => {
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: true, provider: "openverse" });
  const view = await lib.imageLibraryAdminView();
  assert.equal(view.choice, "auto");
  assert.equal(view.provider, "openverse");
  assert.equal(view.openverseCredentials, false);
  assert.deepEqual(await lib.libraryStatus({ ...owner, demo: true }), { enabled: false });
});

test("switched off: 404 everywhere, no provider is asked", async () => {
  await saveInstanceSettings({ imageLibrary: false });
  const before = mock.calls.length;
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: false });
  assert.equal(await status(() => lib.searchLibrary(owner, { pageId, q: "x" })), 404);
  assert.equal(await status(() => lib.randomPhoto(owner, { pageId })), 404);
  assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: uuid(1) })), 404);
  assert.equal(await status(() => lib.importPhoto(owner, { pageId, photoId: uuid(1) })), 404);
  assert.equal(mock.calls.length, before);
  await saveInstanceSettings({ imageLibrary: true });
});

test("Openverse search: only reusable licences, through the server, thumbnails from Openverse itself", async () => {
  lib.clearImageLibraryCache();
  mock.state.works = [
    work(1),
    work(2, { license: "cc0", license_version: "1.0", license_url: "https://creativecommons.org/publicdomain/zero/1.0/", creator: null, creator_url: null }),
    work(3, { license: "by-nc", license_url: "https://creativecommons.org/licenses/by-nc/2.0/" }),
    work(4, { license: "by-nd" }),
    work(5, { mature: true }),
    work(6, { license: "by-sa", license_version: "4.0", license_url: "https://evil.example/license", creator_url: "javascript:alert(1)", foreign_landing_url: "https://commons.wikimedia.org/wiki/File:X.jpg" }),
  ];
  const found = await lib.searchLibrary(owner, { pageId, q: "mountains" });
  assert.equal(found.provider, "openverse");
  assert.deepEqual(found.photos.map((p) => p.id), [uuid(1), uuid(2), uuid(6)], "no NC, ND or mature works");
  assert.equal(found.more, true);
  const call = new URL(mock.calls.at(-1)!.url);
  assert.equal(call.origin + call.pathname, "https://api.openverse.org/v1/images/");
  assert.equal(call.searchParams.get("q"), "mountains");
  assert.equal(call.searchParams.get("license"), "cc0,pdm,by,by-sa");
  assert.equal(mock.calls.at(-1)!.headers.authorization, undefined, "anonymous without credentials");
  assert.deepEqual(found.photos[0].credit, {
    provider: "openverse",
    author: "Creator 1",
    authorUrl: "https://www.flickr.com/photos/someone",
    sourceUrl: "https://www.flickr.com/photos/someone/1",
    title: "Work 1",
    license: "CC BY 2.0",
    licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
  });
  assert.equal(found.photos[1].credit.license, "CC0 1.0");
  assert.equal(found.photos[1].credit.author, "");
  // Links: only http(s) for people and sources, only creativecommons.org for licences.
  assert.equal(found.photos[2].credit.authorUrl, "");
  assert.equal(found.photos[2].credit.licenseUrl, "https://creativecommons.org/licenses/by-sa/4.0/");
  assert.equal(found.photos[2].credit.license, "CC BY-SA 4.0");
  // The thumbnail: Openverse's own, by the work's id – never the work's host.
  assert.equal(src(found.photos[0].thumbnail), uuid(1));
  const thumb = await lib.libraryThumbnail(owner, { pageId, src: uuid(1) });
  assert.equal(thumb.type, "image/png");
  assert.equal(mock.calls.at(-1)!.url, `https://api.openverse.org/v1/images/${uuid(1)}/thumb/`);
  // Without a query: Openverse's landscapes.
  await lib.searchLibrary(owner, { pageId });
  assert.equal(new URL(mock.calls.at(-1)!.url).searchParams.get("q"), "landscape");
  // A page beyond what anonymous requests reach is empty, without a request.
  const before = mock.calls.length;
  assert.deepEqual((await lib.searchLibrary(owner, { pageId, q: "mountains", resultPage: 13 })).photos, []);
  assert.equal(mock.calls.length, before);
});

test("Openverse import: the original from an allowed host, with title, creator and licence", async () => {
  mock.state.works = [work(1), work(7, { url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Mount_X%28big%29.jpg" }), work(8, { url: "https://evil.example/picture.jpg" }), work(9, { url: "https://live.staticflickr.com/65535/1009_abcdef12_b.jpg?redirect=x" })];
  let before = mock.calls.length;
  const result = await lib.importPhoto(owner, { pageId, photoId: uuid(1) });
  assert.deepEqual(mock.calls.slice(before).map((c) => c.url), [`https://api.openverse.org/v1/images/${uuid(1)}/`, "https://live.staticflickr.com/65535/1001_abcdef12_b.jpg"]);
  assert.equal(result.mime, "image/png");
  assert.match(result.name, /^Openverse Work 1\.png$/);
  const bytes = readFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", result.id));
  assert.ok(!bytes.toString("latin1").includes(EXIF_MARK), "metadata stripped like an upload");
  const credit = await fileCredit(result.id);
  assert.deepEqual(credit, result.credit);
  assert.equal(credit?.license, "CC BY 2.0");
  assert.equal(credit?.title, "Work 1");
  // The cover carries the credit; the line names title, creator and licence.
  await command(owner, { action: "page.update", pageId, patch: { cover: result.url } });
  const data = (await pageData(owner, pageId)) as { images: { id: string; credit?: unknown }[] };
  assert.deepEqual(data.images.find((i) => i.id === result.id)?.credit, credit);
  const en = (_de: string, english: string) => english.split("||")[0];
  assert.deepEqual(creditPieces(credit!, en), [
    { text: "“Work 1”", href: "https://www.flickr.com/photos/someone/1" },
    { text: " by " },
    { text: "Creator 1", href: "https://www.flickr.com/photos/someone" },
    { text: ", " },
    { text: "CC BY 2.0", href: "https://creativecommons.org/licenses/by/2.0/" },
  ]);
  assert.match(creditHtml(credit, en), /<a href="https:\/\/creativecommons.org\/licenses\/by\/2.0\/">CC BY 2.0<\/a>/);
  // Wikimedia Commons is allowed too.
  before = mock.calls.length;
  await lib.importPhoto(owner, { pageId, photoId: uuid(7) });
  assert.equal(mock.calls.at(-1)!.url, "https://upload.wikimedia.org/wikipedia/commons/a/ab/Mount_X%28big%29.jpg");
  // Another host, or an address with a query: never asked – Openverse's
  // thumbnail in full size instead.
  for (const n of [8, 9]) {
    before = mock.calls.length;
    await lib.importPhoto(owner, { pageId, photoId: uuid(n) });
    assert.deepEqual(mock.calls.slice(before).map((c) => c.url), [`https://api.openverse.org/v1/images/${uuid(n)}/`, `https://api.openverse.org/v1/images/${uuid(n)}/thumb/?full_size=true`]);
  }
  assert.ok(!mock.calls.some((c) => c.url.includes("evil.example")));
  // The original unavailable: the thumbnails, in turn.
  mock.state.failHost["live.staticflickr.com"] = 500;
  before = mock.calls.length;
  lib.clearImageLibraryCache();
  await lib.importPhoto(owner, { pageId, photoId: uuid(1) });
  assert.deepEqual(mock.calls.slice(before).map((c) => new URL(c.url).hostname), ["api.openverse.org", "live.staticflickr.com", "api.openverse.org"]);
  delete mock.state.failHost["live.staticflickr.com"];
  // A work whose licence we don't take, or an id that isn't one: refused.
  mock.state.works.push(work(10, { license: "by-nc" }));
  assert.equal(await status(() => lib.importPhoto(owner, { pageId, photoId: uuid(10) })), 404);
  assert.equal(await status(() => lib.importPhoto(owner, { pageId, photoId: 12 })), 400);
  assert.equal(await status(() => lib.importPhoto(owner, { pageId, photoId: "../../etc" })), 400);
  assert.equal(await status(() => lib.importPhoto(viewer, { pageId, photoId: uuid(1) })), 403);
});

test("Openverse allow-list: fixed paths on api.openverse.org and two image hosts with their patterns", () => {
  for (const url of [
    "https://api.openverse.org/v1/images/?q=x",
    `https://api.openverse.org/v1/images/${uuid(1)}/`,
    `https://api.openverse.org/v1/images/${uuid(1)}/thumb/?full_size=true`,
    "https://api.openverse.org/v1/auth_tokens/token/",
    "https://live.staticflickr.com/65535/123456_abcdef12_b.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/a/ab/Some_file.JPG",
  ])
    assert.equal(lib.allowedLibraryUrl("openverse", url), true, url);
  for (const url of [
    "http://api.openverse.org/v1/images/",
    "https://api.openverse.org:8443/v1/images/",
    "https://api.openverse.org/v1/audio/",
    "https://api.openverse.org/v1/images/not-a-uuid/thumb/",
    "https://api.openverse.org/v1/auth_tokens/register/",
    "https://live.staticflickr.com/65535/123456_abcdef12_b.jpg?x=1",
    "https://live.staticflickr.com/../etc/passwd",
    "https://upload.wikimedia.org/wikipedia/en/a/ab/Some_file.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/a/ab/x.svg",
    "https://farm1.staticflickr.com/1/2_abcdef_b.jpg",
    "https://images.pexels.com/photos/1/a.jpeg",
    "https://pixabay.com/api/",
    "https://169.254.169.254/latest/meta-data",
  ])
    assert.equal(lib.allowedLibraryUrl("openverse", url), false, url);
});

test("Openverse thumbnails: only a work's id; everything else refused before a request", async () => {
  const before = mock.calls.length;
  for (const value of ["https://live.staticflickr.com/65535/1_abcdef12_b.jpg", "/photos/1/a.jpeg", "../x", "", uuid(1).toUpperCase() + "/../x"])
    assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: value })), 400, value);
  assert.equal(mock.calls.length, before);
});

test("Openverse thumbnails: asked with an Accept header its API takes, so previews and covers from its copies arrive (#1960)", async () => {
  const thumb = await lib.libraryThumbnail(owner, { pageId, src: uuid(1) });
  assert.equal(thumb.type, "image/png");
  // Pictures first, anything else only as the last choice.
  assert.match(mock.calls.at(-1)!.accept, /^image\/webp,image\/jpeg,image\/png,\*\/\*;q=0\.\d$/);
  // A work on a host outside the allow-list: the cover is Openverse's copy.
  lib.clearImageLibraryCache();
  mock.state.works = [work(7, { url: "https://museum.example/7.jpg" })];
  const before = mock.calls.length;
  assert.equal((await lib.importPhoto(owner, { pageId, photoId: uuid(7) })).mime, "image/png");
  assert.equal(mock.calls.slice(before).at(-1)!.url, `https://api.openverse.org/v1/images/${uuid(7)}/thumb/?full_size=true`);
  // "Anything" is not taken: what is no picture is still refused.
  const image = mock.state.image;
  mock.state.image = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>");
  assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: uuid(1) })), 502);
  mock.state.image = image;
});

test("Openverse credentials (optional): a token for the API and its thumbnails, never for the works' hosts", async () => {
  process.env.OPENVERSE_CLIENT_ID = "client-id-123";
  process.env.OPENVERSE_CLIENT_SECRET = "client-secret-456";
  forgetOpenverseToken();
  lib.clearImageLibraryCache();
  mock.state.works = [work(1)];
  try {
    assert.equal((await lib.imageLibraryAdminView()).openverseCredentials, true);
    let before = mock.calls.length;
    await lib.searchLibrary(owner, { pageId, q: "lake" });
    const [token, search] = mock.calls.slice(before);
    assert.equal(token.url, "https://api.openverse.org/v1/auth_tokens/token/");
    assert.equal(token.method, "POST");
    assert.equal(new URLSearchParams(token.body).get("grant_type"), "client_credentials");
    assert.equal(search.headers.authorization, "Bearer ovtoken-1234567890");
    // Kept: no second token for the next request.
    before = mock.calls.length;
    await lib.libraryThumbnail(owner, { pageId, src: uuid(1) });
    assert.equal(mock.calls.length, before + 1);
    assert.equal(mock.calls.at(-1)!.headers.authorization, "Bearer ovtoken-1234567890");
    before = mock.calls.length;
    await lib.importPhoto(owner, { pageId, photoId: uuid(1) });
    const flickr = mock.calls.slice(before).find((c) => c.url.startsWith("https://live.staticflickr.com/"));
    assert.equal(flickr?.headers.authorization, undefined, "the token never goes to a work's host");
    // No token to be had: anonymous, not failed.
    forgetOpenverseToken();
    mock.state.tokenStatus = 401;
    lib.clearImageLibraryCache();
    await lib.searchLibrary(owner, { pageId, q: "river" });
    assert.equal(mock.calls.at(-1)!.headers.authorization, undefined);
    assert.ok(!JSON.stringify(await lib.imageLibraryAdminView()).includes("client-secret-456"));
  } finally {
    delete process.env.OPENVERSE_CLIENT_ID;
    delete process.env.OPENVERSE_CLIENT_SECRET;
    mock.state.tokenStatus = 200;
    forgetOpenverseToken();
  }
});

test("Openverse busy or unreachable is said as such", async () => {
  lib.clearImageLibraryCache();
  mock.state.openverseStatus = 429;
  assert.equal(await status(() => lib.searchLibrary(owner, { pageId, q: "busy" })), 503);
  mock.state.openverseStatus = 500;
  assert.equal(await status(() => lib.searchLibrary(owner, { pageId, q: "down" })), 502);
  mock.state.openverseStatus = 200;
});

test("licence names and deeds", () => {
  assert.deepEqual(licenseOf("by", "4.0", null), { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" });
  assert.deepEqual(licenseOf("pdm", "1.0", "https://creativecommons.org/publicdomain/mark/1.0/"), { name: "Public Domain Mark 1.0", url: "https://creativecommons.org/publicdomain/mark/1.0/" });
  assert.deepEqual(licenseOf("cc0", null, "javascript:x"), { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" });
  for (const refused of ["by-nc", "by-nd", "by-nc-sa", "by-nc-nd", "sampling+", "nc-sampling+", ""]) assert.equal(licenseOf(refused, "2.0", null), null, refused);
});

test("Pixabay: chosen without a key it is off; with the administrator's key, sealed and never sent to browsers", async () => {
  await saveInstanceSettings({ imageLibraryProvider: "pixabay" });
  const before = mock.calls.length;
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: false });
  assert.equal((await lib.imageLibraryAdminView()).provider, null);
  assert.equal(await status(() => lib.searchLibrary(owner, { pageId, q: "x" })), 404);
  assert.equal(mock.calls.length, before);
  // From PIXABAY_API_KEY …
  process.env.PIXABAY_API_KEY = "98765432-ffffffffffffffffffffffffff";
  assert.deepEqual(await lib.libraryStatus(owner), { enabled: true, provider: "pixabay" });
  assert.equal((await lib.imageLibraryAdminView()).keys.pixabay.source, "env");
  delete process.env.PIXABAY_API_KEY;
  // … or saved by an administrator.
  assert.equal(await status(() => command(owner, { action: "admin.imageLibrary", keyFor: "pixabay", apiKey: PIXABAY_KEY })), 403);
  assert.equal(await status(() => command(admin, { action: "admin.imageLibrary", keyFor: "pixabay", apiKey: "bad key&x=1" })), 400);
  assert.equal(await status(() => command(admin, { action: "admin.imageLibrary", keyFor: "unsplash", apiKey: PIXABAY_KEY })), 400);
  const view = (await command(admin, { action: "admin.imageLibrary", keyFor: "pixabay", apiKey: PIXABAY_KEY })) as { keys: Record<string, { source: string; hint: string }>; provider: string };
  assert.equal(view.keys.pixabay.source, "stored");
  assert.equal(view.keys.pixabay.hint, PIXABAY_KEY.slice(-4));
  assert.equal(view.keys.pexels.source, null, "the Pexels key is untouched");
  assert.equal(view.provider, "pixabay");
  assert.ok(!JSON.stringify(view).includes(PIXABAY_KEY));
  const stored = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='imageLibraryPixabayKey'");
  assert.ok(stored && !stored.value.includes(PIXABAY_KEY), "stored sealed");
  assert.equal((await lib.providerKey("pixabay")).key, PIXABAY_KEY);
  assert.ok(!JSON.stringify(await lib.libraryStatus(owner)).includes(PIXABAY_KEY));
});

test("Pixabay search, thumbnails and import: the key only in the API's query, pictures downloaded by the server", async () => {
  lib.clearImageLibraryCache();
  const found = await lib.searchLibrary(owner, { pageId, q: "flowers" });
  assert.equal(found.provider, "pixabay");
  assert.deepEqual(found.photos.map((p) => p.id), [11, 12]);
  assert.equal(found.more, true);
  const call = new URL(mock.calls.at(-1)!.url);
  assert.equal(call.origin + call.pathname, "https://pixabay.com/api/");
  assert.equal(call.searchParams.get("key"), PIXABAY_KEY);
  assert.equal(call.searchParams.get("q"), "flowers");
  assert.equal(call.searchParams.get("safesearch"), "true");
  assert.ok(!JSON.stringify(found).includes(PIXABAY_KEY), "the answer never carries the key");
  assert.deepEqual(found.photos[0].credit, { provider: "pixabay", author: "user11", authorUrl: "https://pixabay.com/users/user11-4011/", sourceUrl: "https://pixabay.com/photos/flower-11/" });
  assert.ok(found.photos[0].thumbnail.startsWith("/api/image-library/thumb?"), "browsers load thumbnails from this server, never from Pixabay");
  await lib.libraryThumbnail(owner, { pageId, src: src(found.photos[0].thumbnail) });
  assert.equal(mock.calls.at(-1)!.url, "https://pixabay.com/get/g11abc_640.jpg");
  assert.ok(!mock.calls.at(-1)!.url.includes(PIXABAY_KEY), "no key to the pictures");
  // Without a query: Editor's Choice.
  await lib.searchLibrary(owner, { pageId });
  assert.equal(new URL(mock.calls.at(-1)!.url).searchParams.get("editors_choice"), "true");
  // Import: by id from the API, then the large picture.
  const before = mock.calls.length;
  const result = await lib.importPhoto(owner, { pageId, photoId: 12 });
  const urls = mock.calls.slice(before).map((c) => c.url);
  assert.equal(new URL(urls[0]).searchParams.get("id"), "12");
  assert.equal(urls[1], "https://pixabay.com/get/g12abc_1280.jpg");
  assert.match(result.name, /^Pixabay 12 – user12\.png$/);
  assert.deepEqual(await fileCredit(result.id), { provider: "pixabay", author: "user12", authorUrl: "https://pixabay.com/users/user12-4012/", sourceUrl: "https://pixabay.com/photos/flower-12/" });
  const en = (_de: string, english: string) => english.split("||")[0];
  assert.deepEqual(creditPieces(result.credit, en).map((p) => p.text).join(""), "Image by user12 on Pixabay");
});

test("Pixabay: answers are cached for 24 hours, the same for everyone", async () => {
  lib.clearImageLibraryCache();
  const other = await user("other");
  await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "editor");
  let before = mock.calls.length;
  await lib.searchLibrary(owner, { pageId, q: "tulips" });
  await lib.searchLibrary(other, { pageId, q: "tulips" });
  await lib.randomPhoto(owner, { pageId, q: "tulips" }, () => 0);
  assert.equal(mock.calls.length, before + 1, "one request for the same query and page");
  await lib.searchLibrary(owner, { pageId, q: "tulips", resultPage: 2 });
  assert.equal(mock.calls.length, before + 2, "another page is another request");
  // A day later it is asked again.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 23 * 3_600_000;
    before = mock.calls.length;
    await lib.searchLibrary(owner, { pageId, q: "tulips" });
    assert.equal(mock.calls.length, before, "still kept after 23 hours");
    Date.now = () => realNow() + 24 * 3_600_000 + 1000;
    await lib.searchLibrary(owner, { pageId, q: "tulips" });
    assert.equal(mock.calls.length, before + 1, "asked again after 24 hours");
  } finally {
    Date.now = realNow;
  }
  // A picture's lookup is kept too; when its temporary address is gone, it
  // is looked up once more, fresh.
  lib.clearImageLibraryCache();
  await lib.importPhoto(owner, { pageId, photoId: 11 });
  mock.state.failHost["pixabay.com/get/"] = 404;
  before = mock.calls.length;
  assert.equal(await status(() => lib.importPhoto(owner, { pageId, photoId: 11 })), 404);
  const urls = mock.calls.slice(before).map((c) => new URL(c.url).pathname);
  assert.deepEqual(urls, ["/get/g11abc_1280.jpg", "/get/g11abc_640.jpg", "/api/", "/get/g11abc_1280.jpg", "/get/g11abc_640.jpg"]);
  delete mock.state.failHost["pixabay.com/get/"];
});

test("Pixabay: a refused key is said as such; allow-list of hosts and patterns", async () => {
  lib.clearImageLibraryCache();
  mock.state.pixabayKey = "another-key-0000000000";
  const error = await lib.searchLibrary(owner, { pageId, q: "refused" }).catch((e: Error & { status: number }) => e);
  assert.equal((error as { status: number }).status, 502);
  assert.match((error as Error).message, /Pixabay hat den API-Schlüssel abgelehnt/);
  assert.ok(!(error as Error).message.includes(PIXABAY_KEY));
  mock.state.pixabayKey = PIXABAY_KEY;
  for (const url of ["https://pixabay.com/api/?key=x&q=y", "https://pixabay.com/get/g123abc_640.jpg", "https://cdn.pixabay.com/photo/2013/10/15/09/12/flower-195893_150.jpg"])
    assert.equal(lib.allowedLibraryUrl("pixabay", url), true, url);
  for (const url of [
    "http://pixabay.com/api/",
    "https://pixabay.com/api/videos/",
    "https://pixabay.com/get/x.svg",
    "https://pixabay.com/get/g1_640.jpg?x=1",
    "https://cdn.pixabay.com/photo/../../x.jpg",
    "https://pixabay.com.evil.example/api/",
    "https://www.pixabay.com/api/",
  ])
    assert.equal(lib.allowedLibraryUrl("pixabay", url), false, url);
  // A result pointing elsewhere is left out.
  mock.state.hits = [hit(21, { webformatURL: "https://evil.example/a.jpg", previewURL: "https://evil.example/b.jpg", largeImageURL: "https://evil.example/c.jpg" }), hit(22, { pageURL: "javascript:alert(1)" })];
  lib.clearImageLibraryCache();
  const found = await lib.searchLibrary(owner, { pageId, q: "evil" });
  assert.deepEqual(found.photos.map((p) => p.id), [22]);
  assert.equal(found.photos[0].credit.sourceUrl, "");
  assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: "https://evil.example/a.jpg" })), 400);
  assert.ok(!mock.calls.some((c) => c.url.includes("evil.example")));
  mock.state.hits = [hit(11), hit(12)];
});

test("the choice: automatic is Pexels once a Pexels key exists (nothing changes for existing instances), Openverse can be chosen anyway", async () => {
  await saveInstanceSettings({ imageLibraryProvider: "auto" });
  assert.equal((await lib.libraryStatus(owner)).provider, "openverse");
  await command(admin, { action: "admin.imageLibrary", apiKey: PEXELS_KEY });
  assert.equal((await lib.libraryStatus(owner)).provider, "pexels");
  lib.clearImageLibraryCache();
  const found = await lib.searchLibrary(owner, { pageId, q: "sea" });
  assert.equal(found.provider, "pexels");
  assert.equal(pexels.calls.at(-1)!.headers.authorization, PEXELS_KEY);
  // A Pexels thumbnail's src means nothing to Openverse, and the other way round.
  await saveInstanceSettings({ imageLibraryProvider: "openverse" });
  assert.equal((await lib.libraryStatus(owner)).provider, "openverse");
  assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: "/photos/101/pexels-photo-101.jpeg" })), 400);
  await saveInstanceSettings({ imageLibraryProvider: "pexels" });
  assert.equal(await status(() => lib.libraryThumbnail(owner, { pageId, src: uuid(1) })), 400);
  // Keys of other providers never travel: Openverse and Pixabay requests carry no Pexels key and vice versa.
  for (const call of mock.calls) assert.ok(!JSON.stringify(call).includes(PEXELS_KEY));
  for (const call of pexels.calls) assert.ok(!JSON.stringify(call).includes(PIXABAY_KEY));
  await saveInstanceSettings({ imageLibraryProvider: "auto" });
});
