// The placeholder a page opens with has its kind's shape (#1354,
// lib/page-skeleton.ts, components/page-skeleton.tsx): picked from the kind
// the page tree knows, kept per tab for the placeholder of a reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ENCRYPTED_TITLE } from "../lib/e2ee";
import { knownPageHead, PAGE_SHAPE_KEY, pageShapeOf, pageSkeletonVariant, rememberPageShape, skeletonBlockRoom } from "../lib/page-skeleton";

// Style sheets and Next's error boundary have no meaning here.
registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

test("every kind of page gets the shape of its loaded layout", () => {
  assert.equal(pageSkeletonVariant("document"), "document");
  assert.equal(pageSkeletonVariant("database"), "database");
  assert.equal(pageSkeletonVariant("whiteboard"), "whiteboard");
  assert.equal(pageSkeletonVariant("notebook"), "canvas");
  assert.equal(pageSkeletonVariant("workflow"), "canvas");
  assert.equal(pageSkeletonVariant("dashboard"), "canvas");
  assert.equal(pageSkeletonVariant("journal"), "list");
  // Not known yet (a link to a page the tree does not list): a document.
  assert.equal(pageSkeletonVariant(undefined), "document");
  assert.equal(pageSkeletonVariant(null), "document");
  assert.equal(pageSkeletonVariant("something-new"), "document");
});

test("the head starts where the text starts only on an editable, unlocked document", () => {
  assert.equal(skeletonBlockRoom({ kind: "document", locked: 0 }, true), true);
  assert.equal(skeletonBlockRoom({ kind: "document", locked: 1 }, true), false);
  assert.equal(skeletonBlockRoom({ kind: "document" }, false), false);
  assert.equal(skeletonBlockRoom({ kind: "database" }, true), false);
  assert.equal(skeletonBlockRoom({ kind: "whiteboard" }, true), false);
  assert.equal(skeletonBlockRoom(undefined, true), true);
});

test("the shape of a page opened in this tab is kept for its reload, documents need no entry", () => {
  const store = memoryStore();
  assert.equal(pageShapeOf("a", store), "document");
  rememberPageShape("a", "database", store);
  rememberPageShape("b", "whiteboard", store);
  rememberPageShape("c", "document", store);
  assert.equal(pageShapeOf("a", store), "database");
  assert.equal(pageShapeOf("b", store), "whiteboard");
  assert.equal(pageShapeOf("c", store), "document");
  assert.deepEqual(Object.keys(JSON.parse(store.data.get(PAGE_SHAPE_KEY)!)).sort(), ["a", "b"]);
  // A page that became a document again loses its entry.
  rememberPageShape("a", "document", store);
  assert.equal(pageShapeOf("a", store), "document");
  assert.deepEqual(Object.keys(JSON.parse(store.data.get(PAGE_SHAPE_KEY)!)), ["b"]);
});

test("the kept shapes stay bounded and never break on a broken entry", () => {
  const store = memoryStore();
  for (let i = 0; i < 250; i++) rememberPageShape(`p${i}`, "database", store);
  assert.ok(Object.keys(JSON.parse(store.data.get(PAGE_SHAPE_KEY)!)).length <= 200);
  assert.equal(pageShapeOf("p249", store), "database");
  store.data.set(PAGE_SHAPE_KEY, "{not json");
  assert.equal(pageShapeOf("p249", store), "document");
  store.data.set(PAGE_SHAPE_KEY, JSON.stringify({ x: "<script>" }));
  assert.equal(pageShapeOf("x", store), "document");
  assert.equal(pageShapeOf("x", null), "document");
  assert.doesNotThrow(() => rememberPageShape("y", "database", null));
});

test("the placeholders stand in the loaded pages' frames and rules, never as the page itself", () => {
  const source = readFileSync("components/page-skeleton.tsx", "utf8") + readFileSync("components/skeleton.tsx", "utf8");
  // The page's column and kind classes come from the same function as the
  // loaded page's (components/page-chrome.tsx).
  assert.match(source, /pageContentClass\(/);
  const classes = new Set([...source.matchAll(/className=[{"`]+([^"`}]*)/g)].flatMap((m) => m[1].split(/\s+|\$\{/)));
  // What the app and the browser specs look for as the page's title, icon,
  // tabs, board or settings card is never a placeholder (a skeleton
  // .page-title was found instead of the title field, a skeleton
  // .database-tabs made a phone look like a desktop, #1354).
  for (const cls of ["page-title", "large-page-icon", "document-header", "page-properties", "page-properties-add", "editor-toolbar", "editor-wrapper", "document-editor", "database", "database-tabs", "database-toolbar", "whiteboard", "wb-toolbar", "wb-title-card", "sv-side", "sv-side-scroll", "sv-start", "sv-start-tiles", "settings-detail", "settings-detail-head", "settings-breadcrumb", "settings-detail-bar", "settings-back", "setting-group", "setting-row", "my-tasks"])
    assert.ok(!classes.has(cls), `the placeholder uses .${cls}`);
  // Their stand-ins take the real parts' rules, in the same rule.
  const css = ["app/globals.css", "app/page-icon-inline.css", "app/page-properties.css", "app/whiteboard-title-card.css", "app/settings-screen.css"].map((f) => readFileSync(f, "utf8")).join("\n");
  for (const [real, stand] of [
    ["page-title", "sk-title-box"],
    ["large-page-icon", "sk-icon-box"],
    ["document-header", "sk-head"],
    ["page-properties", "sk-page-properties"],
    ["editor-toolbar", "sk-toolbar"],
    ["document-editor", "sk-paragraphs"],
    ["database-tabs", "sk-tabs"],
    ["database-toolbar", "sk-db-toolbar"],
    ["whiteboard", "sk-board-canvas"],
    ["wb-toolbar", "sk-board-rail"],
    ["wb-title-card", "sk-board-card"],
    ["sv-side", "sk-settings-side"],
    ["setting-group", "sk-settings-card"],
    ["setting-row", "sk-setting-row"],
    ["settings-detail-head", "sk-settings-head"],
  ]) {
    assert.ok(classes.has(stand), `the placeholder has .${stand}`);
    assert.match(css, new RegExp(`(^|\\n)\\s*\\.${stand},\\n\\s*\\.${real}( \\{|,)`), `.${stand} shares the rule of .${real}`);
  }
  // The visible "Seite wird geöffnet …" went: the words are for screen readers only.
  assert.doesNotMatch(source, /page-skeleton-label/);
  assert.match(source, /<span className="sr-only">\{label\}<\/span>/);
  // The bars pulse only where motion is welcome (app/globals.css .sk).
  const globals = readFileSync("app/globals.css", "utf8");
  assert.match(globals, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sk \{\s*animation: none;/);
  // The page before goes at once when another opens: no two pages through each other.
  assert.match(globals, /::view-transition-old\(fp-main\) \{\s*animation: none;\s*opacity: 0;/);
});

test("the server's copies of every shape before the first paint are not the page's placeholder", () => {
  // Before the app runs, all of them are in the HTML: none may be what specs
  // and the gallery wait for (.page-skeleton), only the workspace's own one.
  const route = readFileSync("components/route-pending.tsx", "utf8");
  assert.equal((route.match(/marker=\{false\}/g) || []).length, 3);
  assert.doesNotMatch(route, /<(PageLoading|SettingsScreenLoading|UtilityListLoading)(?![^>]*marker=\{false\})[^>]*\/>/);
});

test("the placeholder carries the title and icon the page tree knows, bars for the rest", async () => {
  const { PageLoadingContent } = await import("../components/page-skeleton");
  const html = (page: object | null) => renderToStaticMarkup(createElement(PageLoadingContent, { page }));
  const known = html({ kind: "document", title: "Reiseplan <Juni>", icon: "🏔️" });
  assert.match(known, /<div class="sk-title-box">Reiseplan &lt;Juni&gt;<\/div>/);
  assert.match(known, /class="sk-icon-box sk-chosen-icon"><span class="page-emoji/);
  assert.doesNotMatch(known, /sk-page-title|sk-page-icon|sk-page-cover/);
  // Still a placeholder: what looks for the page's own title does not find it.
  assert.doesNotMatch(known, /class="[^"]*(?<!sk-)page-title|large-page-icon/);
  // Its kind's own icon: hidden where the theme shows none.
  assert.match(html({ kind: "database", title: "Aufgaben", icon: "" }), /class="sk-icon-box"><svg/);
  // A cover keeps its room, so the title stays where it is.
  assert.match(html({ kind: "document", title: "Plan", cover: "#abcdef" }), /sk-page-cover.*sk-title-box/);
  assert.match(html({ kind: "whiteboard", title: "Skizze", icon: "" }), /sk-board-card-name">Skizze</);
  // Not known, without a name, not open here, a journal's day.
  const unknown: (NonNullable<Parameters<typeof knownPageHead>[0]> | null)[] = [null, { kind: "document" }, { title: "Ohne Titel" }, { title: "Untitled" }, { title: ENCRYPTED_TITLE }, { title: "1. März 2026", journal_date: "2026-03-01" }];
  for (const page of unknown) {
    assert.equal(knownPageHead(page), null);
    assert.match(html(page), /sk-page-title/);
  }
});

test("the server's document placeholder has no toolbar for a person who hides it", async () => {
  registerHooks({ load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
  const { RoutePendingPlaceholder } = await import("../components/route-pending");
  const html = (toolbar: boolean) => renderToStaticMarkup(createElement(RoutePendingPlaceholder, { toolbar }));
  assert.match(html(true), /class="sk-toolbar"/);
  assert.doesNotMatch(html(false), /class="sk-toolbar"/);
  assert.match(html(false), /class="sk-paragraphs"/);
});
