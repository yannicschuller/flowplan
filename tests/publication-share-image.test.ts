// The drawn preview image of published pages without a cover (#1547): the
// title, the start of the text and the place it is on – and nothing for
// anything a visitor could not open: a password, an end date, a private
// link, an encrypted space, a page taken off the web, an own branding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-share-image-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { publicationMetadata, drawnPublicationImage } = await import("../modules/publishing/publication-meta");
const { customHostRoute } = await import("../modules/publishing/custom-domain-routing");
const { publicHostRoute } = await import("../modules/publishing/public-pages");
const { shareProtection, unlockValue, SHARE_COOKIE } = await import("../modules/publishing/share-access");
const branding = await import("../modules/publishing/branding");
const { drawable } = await import("../modules/publishing/share-image");
const { sharpModule } = await import("../modules/platform/sharp-module");
const route = await import("../app/api/share/[token]/share-image/[pageId]/handler");

// Nothing of a page may leave the server while an image is drawn.
const asked: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const address = String(url instanceof Request ? url.url : url);
  if (/^https?:/.test(address)) {
    asked.push(address);
    throw new Error("no network");
  }
  return realFetch(url, init);
}) as typeof fetch;

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  wid = await createWorkspace(owner.id, "Bilder"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, html = "", parentId?: string) => {
  const page = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, parentId })) as { id: string }).id;
  if (html) await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", page, html);
  return page;
};
const publish = async (pageId: string, includeChildren = false) => {
  await command(owner, { action: "page.publish", pageId, enabled: true, includeChildren });
  return String((await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", pageId))?.public_token);
};
type Meta = { openGraph?: { images?: { url: string; width?: number }[] }; twitter?: { card: string; images?: string[] } };
const metaOf = async (token: string, pageId?: string) =>
  (await inRequestScope(new Request("https://flowplan.example.test/", { headers: { host: "flowplan.example.test" } }), () => publicationMetadata(token, pageId))).value as Meta;
const drawnOf = async (token: string, pageId: string) =>
  (await inRequestScope(new Request("https://flowplan.example.test/", { headers: { host: "flowplan.example.test" } }), () => drawnPublicationImage(token, pageId))).value;
let visitor = 0;
const fetchImage = async (token: string, pageId: string, headers: Record<string, string> = {}) => {
  const req = new Request(`https://flowplan.example.test/api/share/${token}/share-image/${pageId}`, { headers: { host: "flowplan.example.test", "x-forwarded-for": `192.0.2.${++visitor % 250}`, ...headers } });
  return (await inRequestScope(req, () => route.GET(req, { params: Promise.resolve({ token, pageId }) }))).value;
};
const none = async (token: string, pageId: string, status = 404, headers: Record<string, string> = {}) => {
  const answer = await fetchImage(token, pageId, headers);
  assert.equal(answer.status, status);
  assert.match(answer.headers.get("Content-Type")!, /json/);
};

test("a published page without a cover gets a drawn image with its title, its text and its place", async () => {
  const page = await create("Sommerfest 2026", "<h1>Sommerfest 2026</h1><p>Wir feiern am <strong>12. Juli</strong> im Garten.</p>");
  const token = await publish(page);
  assert.deepEqual(await drawnOf(token, page), { title: "Sommerfest 2026", text: "Wir feiern am 12. Juli im Garten.", meta: "flowplan.example.test" });
  const meta = await metaOf(token);
  const image = meta.openGraph!.images![0];
  assert.match(image.url, new RegExp(`^https://flowplan\\.example\\.test/api/share/${token}/share-image/${page}\\?v=[0-9a-f]{16}$`));
  assert.equal(image.width, 1200);
  assert.deepEqual([meta.twitter!.card, meta.twitter!.images![0]], ["summary_large_image", image.url]);
  const answer = await fetchImage(token, page);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("Content-Type"), "image/png");
  assert.match(answer.headers.get("Cache-Control")!, /no-store/);
  const bytes = Buffer.from(await answer.arrayBuffer());
  const { width, height } = await (await sharpModule())!(bytes).metadata();
  assert.deepEqual([width, height], [1200, 630]);

  // Another title: another address, and the old address shows the new image.
  await run("UPDATE pages SET title=? WHERE id=?", "Herbstfest 2026", page);
  assert.notEqual((await metaOf(token)).openGraph!.images![0].url, image.url);
  assert.notDeepEqual(Buffer.from(await (await fetchImage(token, page)).arrayBuffer()), bytes);
});

test("an uploaded cover stays the preview", async () => {
  const page = await create("Mit Cover");
  const fid = randomUUID();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, "cover.png", "image/png", 1, owner.id);
  await run("UPDATE pages SET cover=? WHERE id=?", `/api/files/${fid}`, page);
  const token = await publish(page);
  assert.equal((await metaOf(token)).openGraph!.images![0].url, `https://flowplan.example.test/api/share/${token}/files/${fid}`);
  await none(token, page);
  // A cover colour is no picture.
  await run("UPDATE pages SET cover=? WHERE id=?", "#ffcc00", page);
  assert.match((await metaOf(token)).openGraph!.images![0].url, /share-image/);
});

test("no image, also not one drawn before, once the page is closed to visitors", async () => {
  const page = await create("Geheimplan", "<p>Streng vertraulich</p>");
  const token = await publish(page);
  assert.equal((await fetchImage(token, page)).status, 200);
  // A password: refused, also for a visitor who unlocked the page.
  await command(owner, { action: "publication.protect", pageId: page, password: "geheim-123" });
  await none(token, page, 401);
  const hash = (await shareProtection(token))!.password_hash!;
  await none(token, page, 401, { cookie: `${SHARE_COOKIE}=${encodeURIComponent(unlockValue(token, hash, Date.now() + 60_000))}` });
  assert.equal((await metaOf(token)).openGraph, undefined);
  await command(owner, { action: "publication.protect", pageId: page, password: null });
  assert.equal((await fetchImage(token, page)).status, 200);
  // The end date has passed.
  await run("UPDATE publications SET expires_at=? WHERE page_id=?", Date.now() - 1000, page);
  await none(token, page, 410);
  await run("UPDATE publications SET expires_at=NULL WHERE page_id=?", page);
  // An encrypted space.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  await none(token, page);
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  assert.equal((await fetchImage(token, page)).status, 200);
  // Taken off the web, and in the trash.
  await command(owner, { action: "page.publish", pageId: page, enabled: false, includeChildren: false });
  await none(token, page);
  await publish(page);
  await run("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", page);
  await none(token, page);
});

test("private share links and pages outside the publication have none", async () => {
  const page = await create("Nur für Kunden");
  const { token: link } = (await command(owner, { action: "share.create", pageId: page, role: "viewer", name: "Kunde" })) as { token: string };
  await none(link, page);
  assert.equal((await metaOf(link)).openGraph, undefined);
  // The same page published too: the link still has none.
  const token = await publish(page);
  await none(link, page);
  assert.equal((await fetchImage(token, page)).status, 200);
  const child = await create("Intern", "<p>nicht veröffentlicht</p>", page);
  await none(token, child);
  await none("no-such-token", page);
});

test("a title the fonts cannot draw becomes a neutral image, and nothing is asked of Google Fonts", async () => {
  for (const title of ["Базы данных", "数据库", "🚀🎉"]) {
    const page = await create(title, "<p>Some text</p>");
    const token = await publish(page);
    assert.equal(drawable(title), null);
    assert.deepEqual(await drawnOf(token, page), { title: "flowplan.example.test" });
    assert.equal((await fetchImage(token, page)).status, 200);
  }
  const mixed = await create("🚀 Start – „Größe“", "<p>Текст</p>");
  assert.deepEqual(await drawnOf(await publish(mixed), mixed), { title: "Start – „Größe“", meta: "flowplan.example.test" });
  assert.deepEqual(asked, []);
});

test("an own branding of the workspace or the publication wins", async () => {
  const page = await create("Preisliste");
  const token = await publish(page);
  await run("INSERT INTO publication_themes(page_id,theme,updated_at) VALUES(?,?,?)", page, JSON.stringify({ hideBranding: true }), Date.now());
  await none(token, page);
  assert.equal((await metaOf(token)).openGraph!.images, undefined);
  await run("DELETE FROM publication_themes WHERE page_id=?", page);
  assert.equal((await fetchImage(token, page)).status, 200);
  const icon = await (await sharpModule())!({ create: { width: 512, height: 512, channels: 4, background: "#336600" } }).png().toBuffer();
  await branding.uploadBranding(owner, { workspaceId: wid, slot: "icon", bytes: icon });
  await none(token, page);
  const meta = await metaOf(token);
  assert.match(meta.openGraph!.images![0].url, /\/api\/branding\/[^/]+\/icon-512/);
  assert.equal(meta.twitter!.card, "summary");
  await command(owner, { action: "workspace.branding.remove", workspaceId: wid, slot: "icon" });
});

test("the image answers on the publication's own domain and the address for public pages", () => {
  const page = randomUUID();
  const state = { status: "verified" as const, token: "abc" };
  assert.deepEqual(customHostRoute(state, `/api/share/abc/share-image/${page}`, "GET"), { kind: "next" });
  assert.deepEqual(customHostRoute(state, `/api/share/other/share-image/${page}`, "GET"), { kind: "notFound" });
  assert.deepEqual(publicHostRoute(`/api/share/abc/share-image/${page}`, "GET"), { kind: "next" });
});

test("too many requests from one address are refused", async () => {
  const page = await create("Oft gefragt");
  const token = await publish(page);
  const headers = { "x-forwarded-for": "198.51.100.7" };
  let last = 200;
  for (let i = 0; i < 61; i++) last = (await fetchImage(token, page, headers)).status;
  assert.equal(last, 429);
});
