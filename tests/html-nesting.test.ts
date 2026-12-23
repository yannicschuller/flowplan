import test from "node:test";
import assert from "node:assert/strict";
import { MAX_HTML_DEPTH, shallowHtml } from "../modules/shared/html-nesting";
import { cleanHtml, storedDocument } from "../modules/document-model/document-server";
import { clipHtml } from "../modules/capture/clipper";
import { parseHtml, parseXml, text } from "../modules/import-export/importers/html";
import { blockMarkers } from "../modules/document-model/markdown-import";

const deep = "<div>".repeat(200_000) + "Hallo &amp; Welt";

test("HTML nested deeper than the limit keeps its text only", () => {
  assert.equal(shallowHtml(deep), "<p>Hallo &amp; Welt</p>");
  assert.equal(shallowHtml(`<style>a{}</style><script>x()</script>${deep}`), "<p>Hallo &amp; Welt</p>");
  assert.equal(shallowHtml(`<svg><foreignObject>${"<div/>".repeat(MAX_HTML_DEPTH + 1)}a`), "<p>a</p>");
});

test("long pages stay as they are: many tags, implied end tags, void and self-closing ones", () => {
  const n = MAX_HTML_DEPTH * 3;
  for (const html of ["<p>a".repeat(n), "<br>".repeat(n), `<ul>${"<li>a".repeat(n)}</ul>`, `<svg>${"<path/>".repeat(n)}</svg>`, "<div>a</div>".repeat(n), "<div>".repeat(MAX_HTML_DEPTH) + "a"])
    assert.equal(shallowHtml(html), html);
  const xml = `<a>${"<b/>".repeat(n)}</a>`;
  assert.equal(shallowHtml(xml, { xmlMode: true }), xml);
});

test("clips, imports and stored documents answer deep pages quickly", () => {
  const started = performance.now();
  assert.equal(cleanHtml(deep), "<p>Hallo &amp; Welt</p>");
  assert.match(storedDocument(deep).html, /Hallo &amp; Welt/);
  assert.equal(clipHtml(deep, "https://example.org/"), "<p>Hallo &amp; Welt</p>");
  assert.match(blockMarkers(`${deep} ^abc`), /Hallo/);
  assert.equal(text(parseHtml(deep).children), "Hallo & Welt");
  assert.equal(text(parseXml(deep).children), "Hallo & Welt");
  // Seconds to minutes before.
  assert.ok(performance.now() - started < 5000);
});
