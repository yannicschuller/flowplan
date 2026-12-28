// Lock and key behind a page's title (#1880, components/page-marks.tsx): one
// component for the page tree, the favourites, the document list and the
// start page's widgets, with the same names everywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "../components/i18n";
import { PageMarks } from "../components/page-marks";
import type { HomeEnv } from "../components/home/widgets";
import type { HomeWidget } from "../lib/home-layout-schema";
import type { Page } from "../lib/types";

// The widgets import their style sheets.
registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
const { HomeEnvContext, WidgetBody } = await import("../components/home/widgets");

const LOCK = /role="img" aria-label="Read-only"/g;
const KEY = /role="img" aria-label="Protected with password"/g;
const page = (id: string, extra: Partial<Page> = {}) =>
  ({ id, title: `Page ${id}`, kind: "document", icon: "file", locked: 0, protected_at: null, parent_id: null, space_id: "s", position: 0, updated_at: "2026-03-01 10:00:00", ...extra }) as unknown as Page;
const pages = [page("open"), page("locked", { locked: 1 }), page("secret", { protected_at: "2026-03-01 10:00:00" }), page("both", { locked: 1, protected_at: "2026-03-01 10:00:00" })];
const english = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(LocaleProvider, { locale: "en", children: node }));
function widget(kind: string, config: Record<string, unknown>, data?: Record<string, unknown>) {
  const w = { id: "w", kind, size: "m", config } as unknown as HomeWidget;
  const env = {
    boot: { user: { id: "u" }, favorites: pages.map((p) => p.id), favoriteRows: [], recentVisits: pages.map((p) => ({ pageId: p.id, seenAt: 1 })), notifications: [] },
    pages,
    clock: 2,
    today: "2026-03-01",
    locale: "en",
    canCreate: false,
    editing: false,
    data: data ? { w: { id: "w", kind, ok: true, data } } : {},
  } as unknown as HomeEnv;
  return english(createElement(HomeEnvContext.Provider, { value: env }, createElement(WidgetBody, { widget: w })));
}
const marks = (html: string) => [(html.match(LOCK) ?? []).length, (html.match(KEY) ?? []).length];

test("the marks: a lock for read-only, a key for protected, nothing else; named and with a tooltip", () => {
  assert.equal(english(createElement(PageMarks, { page: pages[0] })), "");
  assert.equal(english(createElement(PageMarks, { page: undefined })), "");
  assert.deepEqual(marks(english(createElement(PageMarks, { page: pages[1] }))), [1, 0]);
  assert.deepEqual(marks(english(createElement(PageMarks, { page: pages[2] }))), [0, 1]);
  const both = english(createElement(PageMarks, { page: pages[3] }));
  assert.deepEqual(marks(both), [1, 1]);
  assert.match(both, /<title>Read-only<\/title>/);
});

test("every widget that names pages shows them; an ordinary page's row stays as it was", () => {
  for (const style of ["cards", "row", "list"])
    for (const mode of ["edited", "viewed"]) assert.deepEqual(marks(widget("recent", { mode, style, max: 12 })), [2, 2], `${style} ${mode}`);
  assert.deepEqual(marks(widget("favorites", { max: 10 })), [2, 2]);
  const list = widget("pages", {});
  assert.deepEqual(marks(list), [2, 2]);
  assert.ok(list.includes("<strong>Page open</strong>"));
  // The title and the marks side by side: the title is what gives way.
  assert.match(list, /<strong><span class="home-marked"><span>Page locked<\/span><svg/);
  const items = pages.map((p) => ({ id: p.id, title: p.title, icon: "file", kind: "document", url: `/#page=${p.id}` }));
  assert.deepEqual(marks(widget("pinned", { pageId: "locked", preview: true }, { id: "locked", kind: "document", icon: "file", items })), [3, 2], "the heading and the sub-pages");
  assert.deepEqual(marks(widget("database", { pageId: "secret", style: "list" }, { title: "Page secret", items: [], url: "/#page=secret" })), [0, 1]);
  assert.deepEqual(marks(widget("journal", {}, { journal: { id: "locked", name: "Diary", url: "", today: "", streak: 0 } })), [1, 0]);
  const activity = [...pages.map((p) => ({ type: "page", pageId: p.id, title: p.title })), { type: "record", pageId: "locked", rowId: "r", title: "Record", page: "Page locked" }];
  assert.deepEqual(marks(widget("activity", {}, { items: activity.map((a) => ({ ...a, icon: "file", by: "Kim", mine: false, at: 1 })) })), [2, 2], "a record has none");
  assert.deepEqual(marks(widget("study", {}, { due: 0, streak: 0, decks: [{ pageId: "both", title: "Deck", icon: "file", new: 0, learning: 0, review: 0 }] })), [1, 1]);
});

test("tree, favourites and document list use the same component, and the mark never shrinks", () => {
  for (const [file, at] of [["page-tree-row", "p"], ["workspace-app", "p"], ["document-list", "p"]])
    assert.ok(readFileSync(`components/${file}.tsx`, "utf8").includes(`<PageMarks page={${at}} />`), file);
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /svg\.page-mark \{\s*flex: none;/);
  assert.match(css, /\.home-marked > span \{\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/);
});
