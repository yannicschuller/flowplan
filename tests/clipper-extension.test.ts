import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInThisContext } from "node:vm";
import { Window } from "happy-dom";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clipper-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one, all } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { bootstrap } = await import("../lib/api");
const { createApiToken, identityFromApiToken } = await import("../lib/api-tokens");
const { clipHtml, clipperCors, clipperUser, clipperTargets, saveClip, isExtensionOrigin } = await import("../lib/clipper");
const { pageTagNames } = await import("../lib/page-properties-server");
// The content script is a plain script (no module), as the browser runs it.
runInThisContext(readFileSync("extensions/browser/extract.js", "utf8"), { filename: "extract.js" });
type Extract = {
  meta: (doc: Document) => { url: string; title: string; description: string; favicon: string };
  extractArticle: (doc: Document) => { title: string; html: string; text: string; favicon: string };
  selection: (win: Window | typeof globalThis) => { html: string; text: string };
};
const extract = (globalThis as unknown as { FlowplanExtract: Extract }).FlowplanExtract;

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await account("clip-anna"),
  ben = await account("clip-ben");
const wid = await createWorkspace(anna.id, "Clips");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
// Text matched literally inside a regex.
const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

const ARTICLE = `<!doctype html><html><head><title>Fallback</title>
<meta property="og:title" content="Wie Teams besser planen">
<meta name="description" content="Ein Artikel über Planung.">
<link rel="icon" href="/static/icon.png">
</head><body>
<nav class="main-nav"><a href="/">Start</a><a href="/blog">Blog</a></nav>
<div class="cookie-banner">Wir nutzen Cookies.</div>
<div class="layout">
  <aside class="sidebar"><p>Beliebte Beiträge, die du lesen solltest, weil sie sehr beliebt sind und viele Klicks haben.</p></aside>
  <div class="post-content">
    <h1>Wie Teams besser planen</h1>
    <p>Gute Planung beginnt mit klaren Zielen, einem gemeinsamen Verständnis und ehrlichen Schätzungen. Wer das beherzigt, plant besser.</p>
    <p>Zweitens helfen kurze Zyklen, regelmäßige Rückblicke und sichtbare Aufgaben, damit niemand den Überblick verliert, auch nicht <a href="/glossar#zyklus">im Glossar</a>.</p>
    <img data-src="/bilder/plan.png" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Plan">
    <script>window.evil = 1</script>
    <div class="share-buttons"><a href="https://social.example/share">Teilen</a></div>
    <p>Drittens: Dokumentiere Entscheidungen, damit sie später nachvollziehbar bleiben, und verlinke sie mit den Aufgaben, zu denen sie gehören.</p>
  </div>
  <div class="comments"><p>Toller Artikel, danke! Ich habe das gleich in meinem Team ausprobiert und es klappt, wirklich.</p></div>
</div>
<footer><p>Impressum und Datenschutz, alle Rechte vorbehalten, Musterfirma GmbH, Musterstraße 1.</p></footer>
</body></html>`;

test("the content script finds the article, not navigation, ads or comments", () => {
  const window = new Window({ url: "https://news.example/blog/planung.html" });
  window.document.write(ARTICLE);
  const article = extract.extractArticle(window.document as unknown as Document);
  assert.equal(article.title, "Wie Teams besser planen");
  assert.equal(article.favicon, "https://news.example/static/icon.png");
  assert.match(article.html, /Gute Planung beginnt/);
  assert.match(article.html, /Drittens: Dokumentiere/);
  assert.match(article.html, /href="https:\/\/news\.example\/glossar#zyklus"/);
  assert.match(article.html, /src="https:\/\/news\.example\/bilder\/plan\.png"/);
  assert.doesNotMatch(article.html, /Cookies|Beliebte Beiträge|Toller Artikel|Impressum|<script|Teilen|<nav|<h1/);
  const meta = extract.meta(window.document as unknown as Document);
  assert.equal(meta.description, "Ein Artikel über Planung.");
  assert.equal(meta.url, "https://news.example/blog/planung.html");
  window.close();
});

// A lazy image whose real address is only in the <noscript> next to it,
// which a page with scripts on holds as text: parsed inertly (DOMParser, no
// innerHTML – addons.mozilla.org's linter, #937).
test("the content script reads a lazy image's address from its noscript text", () => {
  const window = new Window({ url: "https://news.example/blog/lazy.html" });
  window.document.write(ARTICLE.replace('<img data-src="/bilder/plan.png" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Plan">', '<img class="lazy" alt="Plan"><noscript id="ns"></noscript>'));
  window.document.getElementById("ns")!.textContent = '<img src="/bilder/echt.png" alt="Plan">';
  const article = extract.extractArticle(window.document as unknown as Document);
  assert.match(article.html, /src="https:\/\/news\.example\/bilder\/echt\.png"/);
  assert.doesNotMatch(article.html, /noscript/);
  window.close();
});

test("the content script takes the selection as HTML and text", () => {
  const window = new Window({ url: "https://news.example/x" });
  window.document.write(`<body><p id="a">Vorher <b>fett</b> und <a href="/ziel">Link</a> danach.</p><p>Rest</p></body>`);
  const range = window.document.createRange();
  range.selectNodeContents(window.document.getElementById("a")!);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  const picked = extract.selection(window);
  assert.match(picked.html, /<b>fett<\/b>/);
  assert.match(picked.html, /href="https:\/\/news\.example\/ziel"/);
  assert.match(picked.text, /Vorher fett und Link danach\./);
  assert.doesNotMatch(picked.html, /Rest/);
  window.getSelection()!.removeAllRanges();
  assert.deepEqual(extract.selection(window), { html: "", text: "" });
  window.close();
});

test("the server sanitises clipped HTML and makes addresses absolute", () => {
  const clean = clipHtml(
    `<h1 style="color:red" onclick="x()">Titel</h1><p class="lead">Text <a href="/a">rel</a> <a href="javascript:alert(1)">js</a></p>
     <img src="bild.png" onerror="x()"><img src="data:image/png;base64,AAAA"><img data-src="//cdn.example/lazy.jpg">
     <script>alert(1)</script><iframe src="https://evil.example"></iframe><style>p{}</style>`,
    "https://site.example/dir/page",
  );
  assert.match(clean, /href="https:\/\/site\.example\/a"/);
  assert.match(clean, /src="https:\/\/site\.example\/dir\/bild\.png"/);
  assert.match(clean, /src="https:\/\/cdn\.example\/lazy\.jpg"/);
  assert.doesNotMatch(clean, /javascript|onclick|onerror|<script|data:image|evil|class=|style=|p\{\}/);
  assert.match(clean, /<a>js<\/a>|>js</);
});

test("clipper tokens only reach the clipper endpoints", async () => {
  const clipper = (await createApiToken(anna, { name: "Browser", scope: "clipper" })).token;
  const write = (await createApiToken(anna, { name: "Skript", scope: "write" })).token;
  const read = (await createApiToken(anna, { name: "Lesen", scope: "read" })).token;
  assert.equal(await identityFromApiToken(`Bearer ${clipper}`), null, "everywhere else a clipper token is no token");
  assert.equal((await identityFromApiToken(`Bearer ${clipper}`, { clipper: true }))?.apiScope, "clipper");
  assert.equal((await clipperUser(`Bearer ${clipper}`)).id, anna.id);
  assert.equal((await clipperUser(`Bearer ${write}`)).apiScope, "write");
  await assert.rejects(async () => clipperUser(`Bearer ${read}`), /nur lesen/);
  await assert.rejects(async () => clipperUser(null), /API-Token/);
  await assert.rejects(async () => clipperUser("Bearer fp_unknownunknownunknownunknown"), /ungültig/);
  assert.equal((await one<{ scope: string }>("SELECT scope FROM api_tokens WHERE prefix=?", clipper.slice(0, 10)))!.scope, "clipper");
});

test("CORS only for browser-extension origins, never with credentials", () => {
  const chrome = clipperCors("chrome-extension://abcdefghijklmnopabcdefghijklmnop");
  assert.equal(chrome["Access-Control-Allow-Origin"], "chrome-extension://abcdefghijklmnopabcdefghijklmnop");
  assert.equal(clipperCors("moz-extension://0b7c8a52-7e5c-4b6a-9f0e-0d5a1c2b3d4e")["Access-Control-Allow-Origin"], "moz-extension://0b7c8a52-7e5c-4b6a-9f0e-0d5a1c2b3d4e");
  for (const origin of ["https://evil.example", "null", "chrome-extension://x", null]) assert.equal(clipperCors(origin)["Access-Control-Allow-Origin"], undefined, String(origin));
  assert.ok(!Object.keys(chrome).some((k) => /credentials/i.test(k)));
  assert.ok(isExtensionOrigin("safari-web-extension://0B7C8A52-7E5C-4B6A-9F0E-0D5A1C2B3D4E"));
});

test("the route answers preflights and refuses cookies", async () => {
  const { OPTIONS, GET, POST } = await import("../app/api/clipper/[action]/handler");
  const origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const preflight = OPTIONS(new Request("https://flowplan.example.test/api/clipper/save", { method: "OPTIONS", headers: { origin } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  const token = (await createApiToken(anna, { name: "Route", scope: "clipper" })).token;
  const params = (action: string) => ({ params: Promise.resolve({ action }) });
  const ok = await GET(new Request("https://flowplan.example.test/api/clipper/targets", { headers: { origin, authorization: `Bearer ${token}` } }), params("targets"));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("access-control-allow-origin"), origin);
  assert.ok(((await ok.json()) as { workspaces: unknown[] }).workspaces.length >= 1);
  const cookie = await GET(new Request("https://flowplan.example.test/api/clipper/targets", { headers: { origin, cookie: "flowplan_session=abc" } }), params("targets"));
  assert.equal(cookie.status, 401);
  const bad = await POST(
    new Request("https://flowplan.example.test/api/clipper/save", { method: "POST", headers: { authorization: `Bearer ${token}`, "accept-language": "en" }, body: "{" }),
    params("save"),
  );
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: string }).error, "Invalid input.");
});

test("targets list writable spaces, pages and databases only", async () => {
  const db = await createPage(wid, space, anna.id, "Leseliste", "database");
  const targets = await clipperTargets(anna);
  const workspace = targets.workspaces.find((w) => w.id === wid)!;
  assert.ok(workspace.spaces.some((s) => s.id === space));
  assert.ok(workspace.pages.some((p) => p.id === db && p.kind === "database"));
  assert.equal((await clipperTargets(ben)).workspaces.find((w) => w.id === wid), undefined, "viewers cannot save");
});

test("whole page and selection: new page in a space, sub-page, record with tags", async () => {
  const url = "https://news.example/blog/planung.html";
  const saved = await saveClip(anna, {
    mode: "page",
    target: { workspaceId: wid, spaceId: space },
    url,
    title: "Wie Teams besser planen",
    html: `<p>Inhalt <a href="/x">x</a></p><script>alert(1)</script>`,
    tags: ["planung", "teams"],
  });
  assert.equal(saved.url, `https://flowplan.example.test/#page=${saved.pageId}`);
  const page = await html(saved.pageId);
  assert.match(page, new RegExp(`<a [^>]*href="${literal(url)}"`));
  // The tags are the page's tags, not text (#990).
  assert.deepEqual(await pageTagNames(saved.pageId), ["planung", "teams"]);
  assert.doesNotMatch(page, /#planung|#teams/);
  assert.match(page, /href="https:\/\/news\.example\/x"/);
  assert.doesNotMatch(page, /<script/);
  const parent = await createPage(wid, space, anna.id, "Recherche", "document");
  const sub = await saveClip(anna, { mode: "selection", target: { workspaceId: wid, pageId: parent }, url, title: "Auszug", html: "<p>Nur dieser Satz.</p>" });
  assert.equal((await one<{ parent_id: string }>("SELECT parent_id FROM pages WHERE id=?", sub.pageId))!.parent_id, parent);
  // A database: a record; its "Tags" property gets the tags.
  const db = await createPage(wid, space, anna.id, "Artikel", "database");
  const fields = [
    { id: "title", name: "Name", type: "text" },
    { id: "link", name: "Link", type: "url" },
    { id: "tags", name: "Tags", type: "multiselect", options: ["teams"] },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const record = await saveClip(anna, { mode: "page", target: { workspaceId: wid, pageId: db }, url, title: "Artikel A", html: "<p>Text</p>", tags: ["Teams", "neu"] });
  assert.ok(record.rowId);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", record.rowId!))!.cells);
  assert.equal(cells.title, "Artikel A");
  assert.equal(cells.link, url);
  assert.deepEqual(cells.tags, ["teams", "neu"]);
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", record.rowId!))!.html, /Text/);
  // Viewers and foreign workspaces are refused.
  await assert.rejects(async () => await saveClip(ben, { mode: "page", target: { workspaceId: wid, spaceId: space }, url, html: "<p>x</p>" }));
  await assert.rejects(async () => await saveClip(anna, { mode: "page", target: { workspaceId: wid, spaceId: space }, url: "javascript:alert(1)", html: "<p>x</p>" }));
});

test("bookmarks: title, address, description, favicon and tags; no duplicates", async () => {
  const url = "https://tools.example/editor";
  const saved = await saveClip(anna, {
    mode: "bookmark",
    target: { workspaceId: wid, spaceId: space },
    url,
    title: "Ein Editor",
    description: "Schreibt Texte.",
    favicon: "https://tools.example/favicon.ico",
    tags: ["werkzeug"],
  });
  const row = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", saved.rowId!))!.cells);
  assert.equal(row.title, "Ein Editor");
  assert.equal(row.bm_url, url);
  assert.equal(row.bm_note, "Schreibt Texte.");
  assert.equal(row.bm_favicon, "https://tools.example/favicon.ico");
  assert.deepEqual(row.bm_tags, ["werkzeug"]);
  await assert.rejects(async () => await saveClip(anna, { mode: "bookmark", target: { workspaceId: wid, spaceId: space }, url }), /schon unter den Lesezeichen/);
});

test("highlights: quotes with a link to the source, appended to one page", async () => {
  const url = "https://news.example/blog/zitat.html";
  const first = await saveClip(anna, { mode: "highlight", target: { workspaceId: wid, spaceId: space }, url, title: "Zitate", html: "<b>Erster</b> Satz", text: "Erster Satz" });
  await saveClip(anna, { mode: "highlight", target: { workspaceId: wid, pageId: first.pageId }, url, title: "Zitate", text: "Zweiter Satz" });
  const page = await html(first.pageId);
  assert.equal((page.match(/<blockquote>/g) || []).length, 2);
  assert.match(page, /<strong>Erster<\/strong> Satz/);
  assert.match(page, /Zweiter Satz/);
  assert.match(page, new RegExp(`— <a [^>]*href="${literal(url)}"[^>]*>Zitate</a>`));
  assert.ok(page.indexOf("Erster") < page.indexOf("Zweiter"));
  await assert.rejects(async () => await saveClip(anna, { mode: "highlight", target: { workspaceId: wid, pageId: first.pageId }, url, text: "" }), /Kein Text/);
  assert.equal((await all("SELECT id FROM pages WHERE title='Zitate'")).length, 1);
});

test("end-to-end encrypted spaces are neither offered nor written to", async () => {
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  try {
    const workspace = (await clipperTargets(anna)).workspaces.find((w) => w.id === wid)!;
    assert.ok(!workspace.spaces.some((s) => s.id === space));
    await assert.rejects(async () => await saveClip(anna, { mode: "page", target: { workspaceId: wid, spaceId: space }, url: "https://a.example/", html: "<p>x</p>" }), (e: { status?: number }) => e.status === 409);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  }
});

test("saving below a page needs the rights of page.create; guests only append and capture", async () => {
  const { command } = await import("../lib/api");
  const guest = await account("clip-guest"),
    outsider = await account("clip-outsider");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, outsider.id, "editor");
  await command(anna, { action: "member.guest", workspaceId: wid, userId: guest.id, guest: true });
  const shared = await createPage(wid, space, anna.id, "Geteilt", "document");
  const table = await createPage(wid, space, anna.id, "Sammlung", "database");
  for (const pageId of [shared, table]) await command(anna, { action: "grant.set", resourceId: pageId, userId: guest.id, role: "editor" });
  // A private space the member has no role in, with one page granted.
  const secret = ((await command(anna, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
  const granted = await createPage(wid, secret, anna.id, "Freigegeben", "document");
  await command(anna, { action: "grant.set", resourceId: granted, userId: outsider.id, role: "editor" });
  const children = async (parent: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", parent))!.n);
  const url = "https://news.example/clip";
  for (const [who, parent] of [[guest, shared], [outsider, granted]] as const) {
    for (const mode of ["page", "selection"] as const)
      await assert.rejects(
        async () => await saveClip(who, { mode, target: { workspaceId: wid, pageId: parent }, url, title: "Unterseite", html: "<p>x</p>" }),
        (e: { status?: number }) => e.status === 403,
      );
    // No bookmarks database lands in the space either.
    await assert.rejects(async () => await saveClip(who, { mode: "bookmark", target: { workspaceId: wid, pageId: parent }, url }), (e: { status?: number }) => e.status === 403);
    assert.equal(await children(parent), 0);
    // Highlights are appended to the shared page.
    assert.equal((await saveClip(who, { mode: "highlight", target: { workspaceId: wid, pageId: parent }, url, text: "Ein Satz" })).pageId, parent);
    assert.match(await html(parent), /Ein Satz/);
  }
  // A record in a shared database.
  const record = await saveClip(guest, { mode: "page", target: { workspaceId: wid, pageId: table }, url, title: "Als Eintrag", html: "<p>Text</p>" });
  assert.equal(record.pageId, table);
  assert.ok(record.rowId);
  // Members with the space rights still create sub pages.
  const sub = await saveClip(anna, { mode: "page", target: { workspaceId: wid, pageId: shared }, url, title: "Erlaubt", html: "<p>ok</p>" });
  assert.equal((await one<{ parent_id: string }>("SELECT parent_id FROM pages WHERE id=?", sub.pageId))!.parent_id, shared);
});

test("the extension asks for minimal permissions and ships its strings", () => {
  const manifest = JSON.parse(readFileSync("extensions/browser/manifest.json", "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "contextMenus", "scripting", "storage"]);
  assert.equal(manifest.host_permissions, undefined, "host access is requested at runtime for the instance only");
  assert.equal(manifest.content_scripts, undefined, "nothing is injected into every page");
  const de = JSON.parse(readFileSync("extensions/browser/_locales/de/messages.json", "utf8"));
  const en = JSON.parse(readFileSync("extensions/browser/_locales/en/messages.json", "utf8"));
  assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
  assert.equal(de.menuHighlight.message, "In Flowplan markieren");
  const sources = ["popup.html", "popup.js", "background.js", "api.js"].map((f) => readFileSync(`extensions/browser/${f}`, "utf8")).join("\n");
  for (const key of new Set([...sources.matchAll(/(?:msg\(|data-i18n=)"([A-Za-z]+)"/g)].map((m) => m[1]))) assert.ok(en[key], key);
});

// #937: one source tree, a manifest per store – Chrome's service worker,
// Firefox's event page with the Gecko id and data-collection declaration.
test("the packages get a manifest per browser", async () => {
  const { targetManifest } = await import("../scripts/extension-zip.mjs");
  const manifest = JSON.parse(readFileSync("extensions/browser/manifest.json", "utf8"));
  const chrome = targetManifest(manifest, "chrome");
  assert.deepEqual(chrome.background, { service_worker: "background.js" });
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.equal(chrome.minimum_chrome_version, manifest.minimum_chrome_version);
  const firefox = targetManifest(manifest, "firefox");
  assert.deepEqual(firefox.background, { scripts: ["api.js", "background.js"] });
  assert.equal(firefox.minimum_chrome_version, undefined);
  assert.equal(firefox.browser_specific_settings.gecko.id, "web-clipper@flowplan.org");
  assert.ok(firefox.browser_specific_settings.gecko.data_collection_permissions.required.length);
  assert.deepEqual(firefox.permissions, manifest.permissions);
  assert.deepEqual(firefox.optional_host_permissions, manifest.optional_host_permissions);
  for (const size of Object.values(manifest.icons) as string[]) assert.ok(readFileSync(`extensions/browser/${size}`).length, size);
  assert.throws(() => targetManifest(manifest, "safari"));
});

// #903: the popup goes back to the setup when the instance refuses the token
// – whatever language the instance answers in (the message is localized,
// the status is not).
test("the popup reopens the setup for a refused token in every language", async () => {
  const { GET } = await import("../app/api/clipper/[action]/handler");
  const readOnly = (await createApiToken(anna, { name: "Popup lesen", scope: "read" })).token;
  const body = readFileSync("extensions/browser/popup.html", "utf8")
    .match(/<body>([\s\S]*)<\/body>/)![1]
    .replace(/<script[^>]*><\/script>/g, "");
  const origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  async function popup(token: string, locale: string) {
    const window = new Window({ url: `${origin}/popup.html` });
    window.document.body.innerHTML = body;
    const host = window as unknown as Record<string, unknown>;
    host.chrome = {
      i18n: { getMessage: (key: string) => key, getUILanguage: () => locale },
      storage: { local: { get: async () => ({ instance: "https://flowplan.example.test", token }), set: async () => {}, remove: async () => {} } },
      tabs: { query: async () => [{ id: 1, title: "Tab", url: "https://news.example/" }], create: async () => {} },
    };
    let answered = "";
    host.fetch = async (url: string, init: RequestInit) => {
      const headers = { ...(init.headers as Record<string, string>), "accept-language": locale, origin };
      const response = await GET(new Request(url, { headers }), { params: Promise.resolve({ action: "targets" }) });
      answered = ((await response.clone().json()) as { error: string }).error;
      return response;
    };
    const run = (window as unknown as { eval: (code: string) => unknown }).eval;
    run(readFileSync("extensions/browser/api.js", "utf8"));
    run(readFileSync("extensions/browser/popup.js", "utf8"));
    const setup = window.document.getElementById("setup") as unknown as HTMLElement;
    for (let i = 0; i < 100 && setup.hidden; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    const state = { setup: !setup.hidden, status: window.document.getElementById("status")!.textContent, answered };
    await window.happyDOM.close();
    return state;
  }
  for (const locale of ["fr", "ru", "zh", "en", "de"]) {
    const revoked = await popup("fp_0000000000000000000000000000000000000000", locale);
    assert.ok(revoked.answered, locale);
    assert.equal(revoked.status, revoked.answered, `${locale}: the instance's message is shown`);
    assert.ok(revoked.setup, `${locale}: an invalid token reopens the setup`);
    assert.ok((await popup(readOnly, locale)).setup, `${locale}: a read-only token reopens the setup`);
  }
});

// #2025: the message in the page can be reached and used with the keyboard –
// longer with a link, not away under the focus, gone with Escape.
test("the message in the page waits for the keyboard", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const window = new Window();
  const document = window.document;
  let shadow!: ReturnType<typeof document.body.attachShadow>;
  const attach = window.HTMLElement.prototype.attachShadow;
  window.HTMLElement.prototype.attachShadow = function (options) {
    return (shadow = attach.call(this, options));
  };
  const root = {} as { FlowplanApi: { pageToast: { toString(): string } } };
  new Function("globalThis", "self", "window", readFileSync("extensions/browser/api.js", "utf8")).call(root, root, root, root);
  // Self-contained, as the browser injects it.
  const show = new Function("document", "CSSStyleSheet", `return (${root.FlowplanApi.pageToast})`)(document, class { replaceSync() {} }) as (...args: string[]) => void;
  const shown = () => document.querySelectorAll("flowplan-clipper-toast").length;
  show("Gespeichert", "ok", "In Flowplan öffnen", "https://flowplan.example.test/", "Schließen");
  const box = shadow.querySelector(".toast")!;
  t.mock.timers.tick(6000);
  assert.equal(shown(), 1, "a link needs more than the usual 4.5 s");
  box.dispatchEvent(new window.Event("focusin"));
  t.mock.timers.tick(60_000);
  assert.equal(shown(), 1, "it stays while the focus is in it");
  // The pointer leaving does not take it from under the focus.
  box.dispatchEvent(new window.Event("mouseenter"));
  box.dispatchEvent(new window.Event("mouseleave"));
  t.mock.timers.tick(60_000);
  assert.equal(shown(), 1);
  box.dispatchEvent(new window.Event("focusout"));
  t.mock.timers.tick(10_000);
  assert.equal(shown(), 0);
  show("Gespeichert", "ok", "In Flowplan öffnen", "https://flowplan.example.test/", "Schließen");
  shadow.querySelector(".toast")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(shown(), 0);
});

// #2027: the first connect. Typed without https:// the browser's own check
// refused it, and what is no address came as "Invalid URL".
test("the instance's address: without https://, and a sentence for what is none", async () => {
  const window = new Window({ url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html" });
  const host = window as unknown as { chrome: unknown; eval: (code: string) => unknown; FlowplanApi: { normalizeInstance: (input: string) => string } };
  host.chrome = { i18n: { getMessage: (key: string) => key } };
  host.eval(readFileSync("extensions/browser/api.js", "utf8"));
  const { normalizeInstance } = host.FlowplanApi;
  assert.equal(normalizeInstance(" flowplan.example.org "), "https://flowplan.example.org");
  assert.equal(normalizeInstance("https://flowplan.example.org/#page=1"), "https://flowplan.example.org");
  assert.equal(normalizeInstance("http://localhost:3000"), "http://localhost:3000");
  assert.throws(() => normalizeInstance("http://flowplan.example.org"), /errorHttps/);
  for (const none of ["", "meine instanz", "https://"]) assert.throws(() => normalizeInstance(none), /errorAddress/);
  window.document.body.innerHTML = readFileSync("extensions/browser/popup.html", "utf8");
  assert.equal(window.document.getElementById("instance")!.getAttribute("type"), "text");
  await window.happyDOM.close();
});
