// Atom blocks that write their own attributes (query, metric, table of
// contents, sub-pages, recently updated) keep their block id through a
// save, so block links to them stay valid.
import { test } from "node:test";
import assert from "node:assert/strict";

const { documentExtensions } = await import("../lib/document-schema");
const { generateHTML, generateJSON } = await import("@tiptap/html/server");

const ID = "b1c2d3e4f5";
const blocks = [
  `<div data-query-block="{}" data-block-id="${ID}"></div>`,
  `<div data-metric="{}" data-block-id="${ID}"></div>`,
  `<div data-toc-block="3" data-block-id="${ID}"></div>`,
  `<div data-sub-pages="" data-block-id="${ID}"></div>`,
  `<div data-recent-pages="" data-block-id="${ID}"></div>`,
  `<div data-library-nav="" data-block-id="${ID}"></div>`,
];

for (const html of blocks)
  test(`keeps the block id: ${html.slice(5, html.indexOf("="))}`, () => {
    const json = generateJSON(html, documentExtensions);
    assert.equal(json.content[0].attrs.blockId, ID, "parsed");
    assert.match(generateHTML(json, documentExtensions), new RegExp(`data-block-id="${ID}"`), "written again");
  });
