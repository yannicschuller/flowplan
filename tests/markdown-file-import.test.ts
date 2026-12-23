// A Markdown file imported as a page (#1636): numbered lists, tasks, tables
// and nested lists arrive as such, not line by line; only web targets stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { importedDocument } from "../lib/document-import";

test("numbered lists, tasks, tables and nesting survive the import", () => {
  const { html } = importedDocument("markdown", ["# Plan", "", "1. eins", "2. zwei", "3. drei", "", "- [ ] offen", "- [x] fertig", "", "| A | B |", "| - | - |", "| 1 | 2 |", "", "- oben", "  - unten"].join("\r\n"));
  assert.equal(html.match(/<ol/g)?.length, 1);
  assert.match(html, /<ol[^>]*>.*eins.*zwei.*drei.*<\/ol>/s);
  assert.equal(html.match(/data-type="taskItem"/g)?.length, 2);
  assert.match(html, /data-checked="true"/);
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /\[ \]|\| A/);
  assert.match(html, /<ul[^>]*><li[^>]*>.*oben.*<ul/s);
});

test("links and pictures: web addresses only", () => {
  const { html } = importedDocument("markdown", "[a](https://example.test/a) [b](javascript:alert(1)) [c](notes.md)");
  assert.match(html, /href="https:\/\/example\.test\/a"/);
  assert.doesNotMatch(html, /javascript:|notes\.md"/);
});
