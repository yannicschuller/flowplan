// Blocks at the content's width (#1000): page links as cards, file blocks
// at full width or compact. Old documents stay as they were; new file
// blocks start at full width; the HTML keeps the choice through cleaning
// and saving.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { Transform } from "@tiptap/pm/transform";
import { Node as PMNode } from "@tiptap/pm/model";
import { cleanHtml, htmlState, stateHtml, htmlJson } from "../modules/document-model/document-server";
import { documentSchema } from "../modules/document-model/document-schema";
import { FILE_CARD_KINDS, fileBlock, fileBlockDisplay } from "../modules/files/file-blocks";
import { chipDisplay, chipsIn, pageChipContent, setChipDisplay } from "../modules/document-model/page-chip";

const id = "0f5c6a1e-2b3c-4d5e-8f90-123456789abc";
const page = "1a2b3c4d-1111-4222-8333-444455556666";
const url = `/api/files/${id}`;
const saved = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(cleanHtml(html)));
  return stateHtml(doc);
};

test("new file blocks start at full width, pictures, players and links have no display", () => {
  for (const [name, type, kind] of [
    ["Angebot.pdf", "application/pdf", "pdf"],
    ["Teil.stl", "model/stl", "model"],
    ["Bericht.html", "text/html", "html"],
    ["Haushalt.xlsx", "", "sheet"],
    ["Folien.pptx", "", "office"],
  ] as const) {
    const block = fileBlock({ url, name, type });
    assert.equal(block.attrs?.kind, kind, name);
    assert.equal(block.attrs?.display, "full", name);
  }
  assert.equal(fileBlock({ url, name: "Foto.png", type: "image/png" }).attrs?.display, undefined);
  assert.equal(fileBlock({ url, name: "Clip.mp4", type: "video/mp4" }).attrs?.display, undefined);
  assert.equal(fileBlock({ url, name: "x.zip", type: "application/zip" }).type, "paragraph");
  assert.deepEqual([...FILE_CARD_KINDS], ["pdf", "model", "html", "sheet", "office"]);
  assert.equal(fileBlockDisplay(undefined), "compact");
  assert.equal(fileBlockDisplay("full"), "full");
  assert.equal(fileBlockDisplay("wide"), "compact");
});

test("a file block's display survives cleaning and saving; old blocks stay compact", () => {
  const old = `<div data-pdf="${url}" data-title="Vertrag.pdf" class="pdf-block"><a href="${url}">Vertrag.pdf</a></div>`;
  const oldHtml = saved(old);
  assert.doesNotMatch(oldHtml, /data-display/);
  const file = z.object({ attrs: z.object({ display: z.string() }) });
  const parsed = z.object({ content: z.array(file) }).parse(htmlJson(oldHtml));
  assert.equal(parsed.content[0].attrs.display, "compact");
  const full = saved(`<div data-pdf="${url}" data-title="Vertrag.pdf" data-display="full" class="pdf-block"><a href="${url}">Vertrag.pdf</a></div>`);
  assert.match(full, /<div data-pdf="[^"]+" data-title="Vertrag.pdf" class="pdf-block" data-display="full">/);
  for (const [attr, cls] of [
    ["data-model", "model-block"],
    ["data-html-file", "html-block"],
    ["data-sheet-file", "sheet-block"],
    ["data-office-file", "office-block"],
  ]) {
    const html = saved(`<div ${attr}="${attr === "data-model" ? url : "true"}" data-title="f" data-display="full" class="${cls}"><a href="${url}">f</a></div>`);
    assert.match(html, new RegExp(`class="${cls}" data-display="full"`), cls);
  }
  // Only the one value: anything else is dropped (and stays compact).
  assert.doesNotMatch(cleanHtml(`<div data-pdf="${url}" data-display="huge" class="pdf-block"></div>`), /huge/);
});

test("page links: chips by default, cards on request, kept through saving", () => {
  const chip = `<p><a href="/#page=${page}" data-page-link="">Kapitel 1</a></p>`;
  assert.doesNotMatch(saved(chip), /data-display/);
  const card = saved(`<p><a href="/#page=${page}" data-page-link="" data-display="card">Kapitel 1</a></p>`);
  assert.match(card, /<a href="\/#page=[^"]+" data-page-link(="")? data-display="card"[^>]*>Kapitel 1<\/a>/);
  assert.doesNotMatch(cleanHtml(`<p><a href="/#page=${page}" data-page-link="" data-display="banner">K</a></p>`), /banner/);
  assert.equal(chipDisplay(undefined), "chip");
  assert.equal(chipDisplay("card"), "card");
  assert.deepEqual(pageChipContent("/#page=x", "T").attrs, { href: "/#page=x", title: "T" });
  assert.deepEqual(pageChipContent("/#page=x", "T", "card").attrs, { href: "/#page=x", title: "T", display: "card" });
});

test("setChipDisplay turns the page links of a range into cards and back", () => {
  const schema = documentSchema();
  const doc = PMNode.fromJSON(schema, {
    type: "doc",
    content: [
      { type: "paragraph", content: [pageChipContent(`/#page=${page}`, "Eins")] },
      { type: "paragraph", content: [{ type: "text", text: "Text " }, pageChipContent(`/#page=${page}`, "Zwei")] },
      { type: "paragraph", content: [pageChipContent(`/#page=${page}`, "Drei")] },
    ],
  });
  const first = { from: 0, to: doc.child(0).nodeSize + doc.child(1).nodeSize };
  const tr = new Transform(doc);
  assert.equal(setChipDisplay(tr, [first], "card"), true);
  assert.deepEqual(
    chipsIn(tr.doc, [{ from: 0, to: tr.doc.content.size }]).map((c) => c.node.attrs.display),
    ["card", "card", "chip"],
  );
  // Nothing to change: false, no step.
  assert.equal(setChipDisplay(tr, [first], "card"), false);
  assert.equal(setChipDisplay(tr, [first], "chip"), true);
  assert.deepEqual(
    chipsIn(tr.doc, [{ from: 0, to: tr.doc.content.size }]).map((c) => c.node.attrs.display),
    ["chip", "chip", "chip"],
  );
});
