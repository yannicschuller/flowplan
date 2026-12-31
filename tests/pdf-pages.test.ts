// "Alle Seiten" of a PDF block (#2001): the choice through cleaning, saving
// and an editor from before it, only on PDFs, and which pages are drawn.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { closeWindow } from "./helpers/document-editor";

const { Editor } = await import("@tiptap/core");
const Collaboration = (await import("@tiptap/extension-collaboration")).default;
const { documentExtensions, Media } = await import("../lib/document-schema");
const { cleanHtml, htmlState, stateHtml } = await import("../lib/document-server");
const { fileBlock, fileBlockDisplay } = await import("../lib/file-blocks");
const { newerLayouts } = await import("../lib/document-format");
const { nearPages, PDF_PAGES_FIRST } = await import("../lib/pdf-stack");

after(() => closeWindow());
const url = "/api/files/0f5c6a1e-2b3c-4d5e-8f90-123456789abc";
const pdf = (display: string) => `<div data-pdf="${url}" data-title="Flipcharts.pdf" data-display="${display}" class="pdf-block"><a href="${url}">Flipcharts.pdf</a></div>`;
const docOf = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(cleanHtml(html)));
  return doc;
};

test("all pages is kept through cleaning and saving, on PDFs only", () => {
  assert.match(stateHtml(docOf(pdf("pages"))), /class="pdf-block" data-display="pages"/);
  const sheet = `<div data-sheet-file="true" data-title="f" data-display="pages" class="sheet-block"><a href="${url}">f</a></div>`;
  assert.doesNotMatch(stateHtml(docOf(sheet)), /data-display/);
  assert.equal(fileBlockDisplay("pages", "pdf"), "pages");
  assert.equal(fileBlockDisplay("pages", "sheet"), "compact");
  // A new PDF still starts at full width, one page at a time.
  assert.equal(fileBlock({ url, name: "a.pdf", type: "application/pdf" }).attrs?.display, "full");
});

test("an editor from before it keeps the block and its choice, also when it writes there", () => {
  const before = documentExtensions.map((extension) =>
    extension.name !== "media"
      ? extension
      : (extension as typeof Media).extend({
          addAttributes() {
            const known = (value: unknown) => (value === "full" ? "full" : "compact");
            return { ...this.parent?.(), display: { default: "compact", parseHTML: (el: HTMLElement) => known(el.getAttribute("data-display")) } };
          },
        }),
  );
  const doc = docOf(`<p>Vor</p>${pdf("pages")}<p>Nach</p>`);
  const editor = new Editor({ extensions: [...before, Collaboration.configure({ document: doc })] });
  editor.commands.insertContentAt(1, "Neu ");
  editor.commands.insertContentAt(editor.state.doc.content.size, "<p>Ende</p>");
  editor.destroy();
  const html = stateHtml(doc);
  assert.match(html, /Neu Vor/);
  assert.match(html, /Ende/);
  assert.match(html, /data-pdf="[^"]+" data-title="Flipcharts.pdf" class="pdf-block" data-display="pages"/);
  // So the server need not keep such a document from it.
  assert.equal(newerLayouts(html), 0);
});

test("only pages near the visible area are drawn", () => {
  assert.equal(PDF_PAGES_FIRST, 10);
  const first = nearPages(new Set(), [1, 2, 3, 4].map((page) => ({ page, near: page < 3 })));
  assert.deepEqual([...first], [1, 2]);
  const next = nearPages(first, [{ page: 1, near: false }, { page: 3, near: true }]);
  assert.deepEqual([...next], [2, 3]);
  assert.equal(nearPages(next, [{ page: 9, near: false }]), next);
});
