// The placeholder a page opens with has its kind's shape (#1354,
// lib/page-skeleton.ts, components/page-skeleton.tsx): picked from the kind
// the page tree knows, kept per tab for the placeholder of a reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAGE_SHAPE_KEY, pageShapeOf, pageSkeletonVariant, rememberPageShape, skeletonBlockRoom } from "../lib/page-skeleton";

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

test("the placeholders are built from the loaded pages' own containers", () => {
  const source = readFileSync("components/page-skeleton.tsx", "utf8");
  // The page's column and kind classes come from the same function as the
  // loaded page's (components/page-chrome.tsx).
  assert.match(source, /pageContentClass\(/);
  for (const cls of ["document-header", "large-page-icon", "page-title", "page-properties", "editor-toolbar", "database-tabs", "database-toolbar", "whiteboard", "wb-toolbar", "wb-title-card", "sv-layout", "sv-main", "settings-detail-head", "settings-body", "meetings-screen", "utility-title"])
    assert.match(source, new RegExp(`className=[{"\`]+[^"\`]*\\b${cls}\\b`), cls);
  // The visible "Seite wird geöffnet …" went: the words are for screen readers only.
  assert.doesNotMatch(source, /page-skeleton-label/);
  assert.match(source, /<span className="sr-only">\{label\}<\/span>/);
  // Shimmer only where motion is welcome (app/globals.css .sk).
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sk \{\s*animation: none;/);
  // The page before goes at once when another opens: no two pages through each other.
  assert.match(css, /::view-transition-old\(fp-main\) \{\s*animation: none;\s*opacity: 0;/);
});
