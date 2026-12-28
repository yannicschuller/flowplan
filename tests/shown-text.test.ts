// The table of contents and the names of blocks repeat the text of a document
// (lib/shown-text.ts): a page link without access names no title there either.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getSchema } from "@tiptap/core";
import { Node } from "@tiptap/pm/model";
import { documentExtensions } from "../lib/document-schema";
import { documentBlocks } from "../lib/document-blocks";
import { shownText, showLinksAs } from "../lib/shown-text";

const schema = getSchema(documentExtensions);
const link = (title: string) => ({ type: "pageLink", attrs: { href: "/#page=1b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d", title } });
const text = (value: string) => ({ type: "text", text: value });
const doc = Node.fromJSON(schema, {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [text("Zu "), link("GEHEIM"), text(" heute")] },
    { type: "paragraph", content: [link("GEHEIM")] },
    { type: "paragraph", content: [text("Nur Text")] },
  ],
});
const labels = () => documentBlocks(doc).map((b) => b.label);

test("what repeats a text shows its links as the reader sees them", () => {
  assert.equal(shownText(doc.child(0)), "Zu GEHEIM heute", "without a page that knows better the stored title counts");
  assert.ok(labels().some((l) => l.includes("GEHEIM")));
  let version = 1,
    shown = "Seite ohne Zugriff";
  showLinksAs(() => shown, () => version);
  // The page has learned who may read what: nothing kept from before is left.
  assert.equal(shownText(doc.child(0)), "Zu Seite ohne Zugriff heute");
  assert.equal(shownText(doc.child(2)), "Nur Text");
  assert.ok(!labels().join().includes("GEHEIM"), labels().join());
  version++;
  shown = "Plan";
  assert.equal(shownText(doc.child(1)), "Plan");
  assert.ok(labels()[0].endsWith("Zu Plan heute"), labels()[0]);
  assert.equal(documentBlocks(doc), documentBlocks(doc), "still once per document and version");
});
