// #913: the browser extension with a long real-world article, highlights
// already there, tags on highlights, the page's context menu and the
// message shown in the page itself. The extension's own scripts run in
// happy-dom windows; their requests go through the route code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { Identity } from "../lib/types";
import { wikipediaArticle } from "./helpers/wikipedia-article";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clipper-long-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one, all } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { bootstrap } = await import("../lib/api");
const { createApiToken } = await import("../lib/api-tokens");
const { saveClip, MAX_CLIP_HTML } = await import("../lib/clipper");
const { GET, POST } = await import("../app/api/clipper/[action]/handler");
const { pageTagNames } = await import("../lib/page-properties-server");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Aurelie", "aurelie@example.test");
const aurelie = { id: uid, name: "Aurelie", email: "aurelie@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(aurelie.id, "Clips");
const space = (await bootstrap(aurelie, wid)).spaces[0].id;
const token = (await createApiToken(aurelie, { name: "Browser", scope: "clipper" })).token;
const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const INSTANCE = "https://flowplan.example.test";
const WIKI = "https://en.wikipedia.org/wiki/Amazon_Prime_Video";
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const count = (text: string, part: string) => text.split(part).length - 1;
const source = (file: string) => readFileSync(`extensions/browser/${file}`, "utf8");
type Eval = { eval: (code: string) => unknown };

// A request as the extension sends it, through the route.
async function post(body: unknown, init: { token?: string; locale?: string } = {}) {
  const response = await POST(
    new Request(`${INSTANCE}/api/clipper/save`, {
      method: "POST",
      headers: { authorization: `Bearer ${init.token || token}`, origin: ORIGIN, "content-type": "application/json", "accept-language": init.locale || "en" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ action: "save" }) },
  );
  return { status: response.status, data: (await response.json()) as Record<string, unknown> & { error?: string; pageId?: string; rowId?: string } };
}

// A tab with a web page in it, and the extension's background with a fake
// browser API: injected scripts and functions run in the tab (serialised,
// as the browser does), requests go to the route.
function browser(pageHtml: string, url: string, storage: Record<string, unknown>) {
  const tabWindow = new Window({ url });
  tabWindow.document.write(pageHtml);
  // The toast's shadow root is closed for the page; open here to look in.
  const proto = (tabWindow as unknown as { HTMLElement: { prototype: { attachShadow: (init: ShadowRootInit) => ShadowRoot } } }).HTMLElement.prototype;
  const attach = proto.attachShadow;
  proto.attachShadow = function (init: ShadowRootInit) {
    return attach.call(this, { ...init, mode: "open" });
  };
  const inTab = (code: string) => (tabWindow as unknown as Eval).eval(code);
  const tab = { id: 7, url, title: tabWindow.document.title };
  const bg = new Window({ url: `${ORIGIN}/background.html` });
  const host = bg as unknown as Record<string, unknown>;
  const listeners: Record<string, (...args: unknown[]) => unknown> = {};
  const state = { menus: [] as { id: string; contexts: string[] }[], sent: [] as Record<string, unknown>[], popup: 0, badge: "", busy: 0, later: 0 };
  host.chrome = {
    i18n: { getMessage: (key: string) => key, getUILanguage: () => "en" },
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in storage).map((k) => [k, storage[k]])),
        set: async (values: Record<string, unknown>) => void Object.assign(storage, values),
        remove: async () => {},
      },
    },
    scripting: {
      executeScript: async ({ files, func, args, injectImmediately }: { files?: string[]; func?: (...a: unknown[]) => unknown; args?: unknown[]; injectImmediately?: boolean }) => {
        // Every injection runs at once, not when the page is idle (#990).
        if (!injectImmediately) state.later++;
        if (args?.[1] === "busy") state.busy++;
        if (files) {
          for (const file of files) inTab(source(file));
          return [];
        }
        return [{ result: inTab(`(${func!.toString()})(...${JSON.stringify(args || [])})`) }];
      },
    },
    contextMenus: {
      create: (item: { id: string; contexts: string[] }) => void state.menus.push(item),
      removeAll: async () => void (state.menus.length = 0),
      onClicked: { addListener: (f: (...args: unknown[]) => unknown) => (listeners.menu = f) },
    },
    runtime: { onInstalled: { addListener: (f: (...args: unknown[]) => unknown) => (listeners.installed = f) } },
    commands: { onCommand: { addListener: (f: (...args: unknown[]) => unknown) => (listeners.command = f) } },
    action: {
      setBadgeBackgroundColor: async () => {},
      setBadgeText: async ({ text }: { text: string }) => void (text && (state.badge = text)),
      openPopup: async () => void state.popup++,
    },
    tabs: { query: async () => [tab] },
  };
  host.fetch = async (address: string, init: RequestInit) => {
    const headers = { ...(init.headers as Record<string, string>), origin: ORIGIN, "accept-language": "en" };
    const params = { params: Promise.resolve({ action: address.split("/").pop()! }) };
    if (init.method === "POST") state.sent.push(JSON.parse(String(init.body)));
    return init.method === "POST"
      ? POST(new Request(address, { method: "POST", headers, body: init.body }), params)
      : GET(new Request(address, { headers }), params);
  };
  (bg as unknown as Eval).eval(source("api.js"));
  (bg as unknown as Eval).eval(source("background.js"));
  // The message in the page: text and link, once it is there.
  const toast = async () => {
    for (let i = 0; i < 300; i++) {
      const el = tabWindow.document.querySelector("flowplan-clipper-toast") as unknown as { shadowRoot: ShadowRoot } | null;
      const box = el?.shadowRoot?.querySelector("[role]");
      // "Saving …" shows first (#990); the result replaces it.
      if (box && !box.classList.contains("busy")) {
        return { text: box.textContent || "", role: box.getAttribute("role"), link: box.querySelector("a")?.getAttribute("href") || "" };
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("no message in the page");
  };
  const clearToast = () => tabWindow.document.querySelector("flowplan-clipper-toast")?.remove();
  const select = (selector: string) => {
    const range = tabWindow.document.createRange();
    range.selectNodeContents(tabWindow.document.querySelector(selector)!);
    tabWindow.getSelection()!.removeAllRanges();
    tabWindow.getSelection()!.addRange(range);
  };
  const close = async () => {
    await bg.happyDOM.close();
    await tabWindow.happyDOM.close();
  };
  return { tab, tabWindow, listeners, state, toast, clearToast, select, close };
}

test("a long Wikipedia article as the extension 0.5.0 sent it is saved, not refused (#913)", async () => {
  // What extract.js 0.5.0 produced for the page: the article's HTML and its
  // whole text (only a fallback, but unlimited).
  const page = new Window({ url: WIKI });
  page.document.write(wikipediaArticle());
  (page as unknown as Eval).eval(source("extract.js"));
  const article = (page as unknown as { FlowplanExtract: { extractArticle: (d: unknown) => Record<string, string> } }).FlowplanExtract.extractArticle(page.document);
  const container = page.document.createElement("div");
  container.innerHTML = article.html;
  const fullText = (container.textContent || "").replace(/\s+/g, " ").trim();
  await page.happyDOM.close();
  assert.equal(article.title, "Amazon Prime Video - Wikipedia");
  assert.ok(article.html.length > 300_000, `a large article (${article.html.length} characters of HTML)`);
  // Flowplan 0.13.1 allowed 20,000 characters of text: this was refused
  // with "Invalid input." before anything was saved.
  assert.ok(fullText.length > 20_000, `${fullText.length} characters of text`);
  const body = {
    mode: "page",
    target: { workspaceId: wid, spaceId: space },
    url: WIKI,
    title: article.title,
    description: article.description,
    favicon: article.favicon,
    html: article.html,
    text: fullText,
    tags: ["bookmark"],
  };
  const saved = await post(body);
  assert.equal(saved.status, 200, saved.data.error);
  assert.equal(saved.data.truncated, undefined, "this size is kept whole");
  const stored = await html(saved.data.pageId!);
  assert.deepEqual(await pageTagNames(saved.data.pageId!), ["bookmark"], "the tag, as the page's tag (#990)");
  assert.ok(stored.includes("Section 0") && stored.includes("Section 34"), "every section");
  assert.ok(stored.includes("news.example/2015/article-350.html"), "down to the last reference");
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", saved.data.pageId!))!.title, "Amazon Prime Video - Wikipedia");
});

test("a page longer than the limit is shortened after a whole block, with a note (#913)", async () => {
  const page = new Window({ url: WIKI });
  page.document.write(wikipediaArticle("Very Long Article", 90));
  (page as unknown as Eval).eval(source("extract.js"));
  const article = (page as unknown as { FlowplanExtract: { extractArticle: (d: unknown) => Record<string, string> } }).FlowplanExtract.extractArticle(page.document);
  await page.happyDOM.close();
  assert.ok(article.text.length <= 20_000, "the extension sends at most 20,000 characters of text");
  const saved = await post({ mode: "page", target: { workspaceId: wid, spaceId: space }, url: WIKI, title: article.title, html: article.html, text: article.text });
  assert.equal(saved.status, 200, saved.data.error);
  assert.equal(saved.data.truncated, true);
  const stored = await html(saved.data.pageId!);
  assert.ok(stored.includes("Section 0"), "the start is there");
  assert.ok(!stored.includes("article-350.html"), "the end is cut");
  assert.match(stored, /Shortened: Flowplan keeps at most 500,000 characters of a page\./);
  assert.ok(stored.length < MAX_CLIP_HTML + 20_000, `${stored.length}`);
  // The cut falls between whole paragraphs: no half sentence before the note.
  assert.match(stored, /<\/(p|li|tr|table|figure|ol|ul|h2|div)>\s*(<\/[a-z0-9]+>\s*)*<p><em>Shortened/);
});

test("a refused clip says which field and why (#913)", async () => {
  const target = { workspaceId: wid, spaceId: space };
  const file = await post({ mode: "page", target, url: "file:///C:/Users/a/page.html", html: "<p>x</p>" });
  assert.equal(file.status, 400);
  assert.equal(file.data.error, "Only web pages (http:// or https://) can be saved.");
  assert.equal((await post({ mode: "page", target, url: "file:///x", html: "<p>x</p>" }, { locale: "de" })).data.error, "Nur Webseiten (http:// oder https://) lassen sich speichern.");
  const badTarget = await post({ mode: "page", target: { workspaceId: "nope" }, url: WIKI, html: "<p>x</p>" });
  assert.equal(badTarget.status, 400);
  assert.match(badTarget.data.error!, /target is invalid/);
  const mode = await post({ mode: "video", target, url: WIKI });
  assert.equal(mode.data.error, "The field “mode” is invalid.");
  const longUrl = await post({ mode: "page", target, url: `https://a.example/${"x".repeat(2100)}`, html: "<p>x</p>" });
  assert.match(longUrl.data.error!, /address is too long/);
  // What the page decides is shortened instead of refused: a long title or
  // description, odd tags, a null where text was expected.
  const lenient = await post({
    mode: "page",
    target,
    url: "https://lenient.example/a",
    title: "T".repeat(1000),
    description: null,
    favicon: `https://lenient.example/${"f".repeat(3000)}.ico`,
    html: "<p>Inhalt</p>",
    text: "x".repeat(100_000),
    tags: ["#bookmark", " ", "t".repeat(200), ...Array.from({ length: 40 }, (_, i) => `tag${i}`)],
  });
  assert.equal(lenient.status, 200, lenient.data.error);
  const names = await pageTagNames(lenient.data.pageId!);
  assert.ok(names.includes("bookmark") && names.includes("t".repeat(60)), names.join());
  assert.equal(names.length, 20, "at most 20 tags");
  assert.ok(!names.includes("tag19"));
});

test("the same passage of the same source is not highlighted twice (#913)", async () => {
  const url = "https://news.example/zitate";
  const target = { workspaceId: wid, spaceId: space };
  const first = await saveClip(aurelie, { mode: "highlight", target, url, title: "Zitate", html: "<b>Erster</b>  Satz,\n schön.", text: "Erster Satz, schön.", tags: ["bookmark"] });
  const pageTarget = { workspaceId: wid, pageId: first.pageId };
  // Again, as text this time, with the same tag and a new one.
  const again = await saveClip(aurelie, { mode: "highlight", target: pageTarget, url, title: "Zitate", text: "Erster Satz, schön.", tags: ["bookmark", "neu"] });
  assert.equal(again.duplicate, true);
  assert.equal(again.pageId, first.pageId);
  let page = await html(first.pageId);
  assert.equal(count(page, "<blockquote"), 1);
  assert.deepEqual(await pageTagNames(first.pageId), ["bookmark"]);
  assert.doesNotMatch(page, /#bookmark|#neu/, "tags are the page's tags (#990), nothing is added for a skipped highlight");
  // Another passage is appended, with only the tag the page lacks.
  const second = await saveClip(aurelie, { mode: "highlight", target: pageTarget, url, title: "Zitate", text: "Zweiter Satz.", tags: ["Bookmark", "neu"] });
  assert.equal(second.duplicate, undefined);
  page = await html(first.pageId);
  assert.equal(count(page, "<blockquote"), 2);
  assert.deepEqual(await pageTagNames(first.pageId), ["bookmark", "neu"], "the tag the page lacks is added");
  // The same passage from another source is a new quote.
  await saveClip(aurelie, { mode: "highlight", target: pageTarget, url: "https://other.example/", title: "Andere", text: "Zweiter Satz." });
  assert.equal(count(await html(first.pageId), "<blockquote"), 3);
  // A database: one record per passage and source, with the tags.
  const db = await createPage(wid, space, aurelie.id, "Markierungen", "database");
  const fields = [
    { id: "title", name: "Name", type: "text" },
    { id: "link", name: "Link", type: "url" },
    { id: "tags", name: "Tags", type: "multiselect", options: [] },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const dbTarget = { workspaceId: wid, pageId: db };
  const record = await saveClip(aurelie, { mode: "highlight", target: dbTarget, url: `${url}?a=1&b=2_%`, title: "Zitate", text: "Ein Satz im Eintrag.", tags: ["bookmark"] });
  assert.ok(record.rowId);
  assert.deepEqual(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", record.rowId!))!.cells).tags, ["bookmark"]);
  const repeated = await saveClip(aurelie, { mode: "highlight", target: dbTarget, url: `${url}?a=1&b=2_%`, title: "Zitate", text: "Ein  Satz im Eintrag." });
  assert.equal(repeated.duplicate, true);
  assert.equal((await all("SELECT id FROM rows WHERE page_id=?", db)).length, 1);
  await saveClip(aurelie, { mode: "highlight", target: dbTarget, url: `${url}?a=1&b=2_%`, title: "Zitate", text: "Noch ein Satz." });
  assert.equal((await all("SELECT id FROM rows WHERE page_id=?", db)).length, 2);
});

test("context menu: save the page, highlight with the stored tags, see it in the page (#913)", async () => {
  const storage: Record<string, unknown> = { instance: INSTANCE, token, target: { workspaceId: wid, spaceId: space }, tags: "bookmark, #wiki" };
  const b = browser(wikipediaArticle(), WIKI, storage);
  try {
    // Both entries, created again on an update.
    b.listeners.installed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    b.listeners.installed();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(
      JSON.parse(JSON.stringify(b.state.menus.map((m) => [m.id, m.contexts]))),
      [
        ["flowplan-highlight", ["selection"]],
        ["flowplan-save-page", ["page"]],
      ],
    );
    // The whole page from the page's context menu.
    await b.listeners.menu({ menuItemId: "flowplan-save-page" }, b.tab);
    const saved = await b.toast();
    assert.equal(saved.role, "status");
    assert.match(saved.text, /Flowplan.*saved/);
    assert.match(saved.link, /^https:\/\/flowplan\.example\.test\/#page=/);
    assert.deepEqual(b.state.sent[0].tags, ["bookmark", "wiki"]);
    assert.equal(b.state.sent[0].mode, "page");
    // "Saving …" at once, every script injected without waiting for the
    // page to be idle (#990).
    assert.equal(b.state.busy, 1);
    assert.equal(b.state.later, 0);
    const pageId = saved.link.split("#page=")[1];
    assert.deepEqual(await pageTagNames(pageId), ["bookmark", "wiki"]);
    // A highlight goes into the page just saved for this web page (#990).
    b.clearToast();
    b.select("p");
    await b.listeners.command("highlight-selection", b.tab);
    const highlighted = await b.toast();
    assert.match(highlighted.text, /highlighted/);
    assert.deepEqual(b.state.sent[1].tags, ["bookmark", "wiki"]);
    const highlightPage = highlighted.link.split("#page=")[1];
    assert.equal(highlightPage, pageId);
    assert.equal(count(await html(highlightPage), "<blockquote"), 1);
    assert.deepEqual(await pageTagNames(pageId), ["bookmark", "wiki"]);
    // The same passage again: skipped, and said so.
    b.clearToast();
    await b.listeners.menu({ menuItemId: "flowplan-highlight", selectionText: "x" }, b.tab);
    assert.match((await b.toast()).text, /alreadyHighlighted/);
    assert.equal(count(await html(highlightPage), "<blockquote"), 1);
    // An expired token: the error shows in the page too.
    storage.token = "fp_0000000000000000000000000000000000000000";
    b.clearToast();
    await b.listeners.menu({ menuItemId: "flowplan-save-page" }, b.tab);
    const refused = await b.toast();
    assert.equal(refused.role, "alert");
    assert.match(refused.text, /The API token is invalid or has expired\. errorSignInAgain/);
    assert.equal(b.state.badge, "!");
    // No target chosen yet: the popup opens and the page explains.
    storage.token = token;
    delete storage.target;
    b.clearToast();
    await b.listeners.menu({ menuItemId: "flowplan-save-page" }, b.tab);
    assert.match((await b.toast()).text, /errorNoTargetMenu/);
    assert.equal(b.state.popup, 1);
  } finally {
    await b.close();
  }
});

test("the popup remembers the tags for the context menu (#913)", async () => {
  const storage: Record<string, unknown> = { instance: INSTANCE, token, tags: "bookmark" };
  const body = source("popup.html")
    .match(/<body>([\s\S]*)<\/body>/)![1]
    .replace(/<script[^>]*><\/script>/g, "");
  const window = new Window({ url: `${ORIGIN}/popup.html` });
  window.document.body.innerHTML = body;
  const host = window as unknown as Record<string, unknown>;
  host.chrome = {
    i18n: { getMessage: (key: string) => key, getUILanguage: () => "en" },
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in storage).map((k) => [k, storage[k]])),
        set: async (values: Record<string, unknown>) => void Object.assign(storage, values),
        remove: async () => {},
      },
    },
    tabs: { query: async () => [{ id: 1, title: "Tab", url: WIKI }], create: async () => {} },
  };
  // happy-dom has no Option constructor.
  host.Option = function (text: string, value: string) {
    const option = window.document.createElement("option");
    option.textContent = text;
    option.value = value;
    return option;
  };
  host.fetch = async (address: string, init: RequestInit) =>
    GET(new Request(address, { headers: { ...(init.headers as Record<string, string>), origin: ORIGIN } }), { params: Promise.resolve({ action: "targets" }) });
  (window as unknown as Eval).eval(source("api.js"));
  (window as unknown as Eval).eval(source("popup.js"));
  const tags = window.document.getElementById("tags") as unknown as HTMLInputElement;
  for (let i = 0; i < 200 && !storage.target; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(storage.target, `the target is remembered (${window.document.getElementById("status")!.textContent})`);
  assert.equal(tags.value, "bookmark", "the tags come back");
  tags.value = "bookmark, lesen";
  tags.dispatchEvent(new window.Event("input") as unknown as Event);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(storage.tags, "bookmark, lesen");
  await window.happyDOM.close();
});
