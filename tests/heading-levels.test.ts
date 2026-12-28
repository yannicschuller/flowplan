// A page has one main heading, its title: the document's own headings are one
// level lower for screen readers, in the editor and where it is only read,
// and stay as written in what is stored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { generateJSON } from "@tiptap/html/server";
const { documentExtensions, documentSchema } = await import("../lib/document-schema");
const { headingLevels } = await import("../lib/heading-levels");
const { applyHeadingLevels } = await import("../lib/heading-levels-shown");

const html = "<h1>Ergebnisse</h1><p>Text</p><h2>Offen</h2><h4>Klein</h4>";

test("a document's headings are one level below the page's title", () => {
  const doc = documentSchema().nodeFromJSON(generateJSON(html, documentExtensions));
  const levels = headingLevels(doc)
    .find()
    .map((d) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs["aria-level"]);
  assert.deepEqual(levels, ["2", "3", "5"]);
  const root = new Window().document.createElement("div") as unknown as HTMLElement;
  root.innerHTML = html;
  applyHeadingLevels(root);
  assert.deepEqual([...root.querySelectorAll("[aria-level]")].map((h) => `${h.tagName} ${h.getAttribute("aria-level")}`), ["H1 2", "H2 3", "H4 5"]);
});

test("a document without level 1 headings already fits below the title", () => {
  const without = html.replace("<h1>Ergebnisse</h1>", "");
  assert.equal(headingLevels(documentSchema().nodeFromJSON(generateJSON(without, documentExtensions))).find().length, 0);
  const root = new Window().document.createElement("div") as unknown as HTMLElement;
  root.innerHTML = without;
  applyHeadingLevels(root);
  assert.equal(root.querySelectorAll("[aria-level]").length, 0);
});

test("every editor of a page's text has them, and the open page's heading says its title", () => {
  for (const file of ["editor", "encrypted-editor", "shared-editor"]) assert.match(readFileSync(`components/${file}.tsx`, "utf8"), /^\s+HeadingLevels,$/m, file);
  assert.match(readFileSync("components/read-only-document.tsx", "utf8"), /applyHeadingLevels\(root\)/);
});
