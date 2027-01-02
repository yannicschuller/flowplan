// #1104: the sub-page block (and "recently updated", query results, the
// heads of embeds and synced blocks) draws each target's own icon in front
// of its link. The editor's page-link chips (app/globals.css: frame, hover
// fill and a generic page symbol as ::before) are for links in the text
// only – on those lists' links they put a second, grey icon in front of
// the page's own. The browser check is tests/browser/page-blocks.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

// The containers whose links draw their own icon, and where they are drawn.
const OWN_ICON: [string, string][] = [
  ["page-list", "components/page-blocks-view.tsx"],
  ["library-nav-block", "components/library-nav.tsx"],
  ["query-block-results", "components/query-block-view.tsx"],
  ["page-embed-head", "components/page-embed-view.tsx"],
  ["synced-block-bar", "components/synced-block.tsx"],
  ["whiteboard-embed-head", "components/whiteboard/embed-view.tsx"],
];

// The chip rules: every rule on links to pages in documents that draws the
// frame, the hover fill or the page symbol (not the chips' own variants).
const chipRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.replace(/\s+/g, " ").trim(), body }))
  .filter(({ selector }) => selector.includes(".document-editor") && selector.includes('a[href*="#page="]') && !/data-page-link|mention-colored|block=|:has\(/.test(selector))
  .filter(({ body }) => /\b(border|background|content)\s*:/.test(body));

test("the page-link chip's frame, hover and page symbol leave out the lists that draw their own icon", () => {
  assert.ok(chipRules.length >= 3, `the chip, its hover and its ::before symbol (found ${chipRules.length})`);
  assert.ok(chipRules.some((r) => r.selector.endsWith("::before") && /content\s*:\s*""/.test(r.body)), "the page symbol rule");
  for (const { selector } of chipRules) {
    const excluded = /:not\(:where\(([^)]*)\) \*\)/.exec(selector)?.[1] || "";
    for (const [name] of OWN_ICON) assert.ok(excluded.split(",").map((s) => s.trim()).includes(`.${name}`), `${selector} leaves out .${name}`);
  }
});

test("the left-out containers are the ones the components draw", () => {
  for (const [name, file] of OWN_ICON) assert.match(read(file), new RegExp(`className=["{\`][^"\`]*\\b${name}\\b`), `${file} draws .${name}`);
});
