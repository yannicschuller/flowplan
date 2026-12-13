// Heading lines in board texts (#1084): "# " at the start of a line, how
// the board, its exports, search and copy read them, and the editing
// helpers (the toolbar's toggle, Backspace after "# ").
import { test } from "node:test";
import assert from "node:assert/strict";
import * as rich from "../modules/whiteboards/whiteboard-richtext";
import { whiteboardSvg } from "../modules/whiteboards/whiteboard-svg";
import { boardCopyText } from "../modules/whiteboards/whiteboard-tools";
import { itemText, type WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { canvasText } from "../modules/import-export/importers/obsidian-canvas";

test("a '# ' line parses as a heading paragraph and round-trips through the markup", () => {
  const text = "# Sprint **Ziele**\nerste Zeile\n- eins";
  const blocks = rich.parseRichText(text);
  assert.deepEqual(blocks[0], { kind: "p", heading: true, spans: [{ text: "Sprint " }, { text: "Ziele", bold: true }] });
  assert.deepEqual(blocks[1], { kind: "p", spans: [{ text: "erste Zeile" }] });
  assert.equal(blocks[2].kind, "ul");
  assert.ok(rich.hasRichText("# Titel"));
  assert.ok(rich.hasRichText("Text\n# Titel"));
  // Toggling off and on again gives the same text back.
  const off = rich.toggleHeading(text, 0, 0);
  assert.equal(off.text, "Sprint **Ziele**\nerste Zeile\n- eins");
  assert.equal(rich.toggleHeading(off.text, 0, 0).text, text);
});

test("old texts read as before: no heading without '# ' at the line start", () => {
  for (const text of ["#tag und #1", "## zwei Rauten", "Preis: 5 # netto", "C# ist eine Sprache", "    # eingerückt"]) {
    const blocks = rich.parseRichText(text);
    assert.equal(blocks.length, 1);
    assert.ok(blocks[0].kind === "p" && !blocks[0].heading, text);
    assert.equal(rich.plainText(text), text);
  }
  assert.equal(rich.hasRichText("#tag"), false);
  // Texts written before stay exactly as they parsed.
  assert.deepEqual(rich.parseRichText("Titel **fett**\n- a"), [
    { kind: "p", spans: [{ text: "Titel " }, { text: "fett", bold: true }] },
    { kind: "ul", items: [[{ text: "a" }]] },
  ]);
});

test("plain text, search, copy and the SVG export keep the heading line", () => {
  const text = "# Titel\nInhalt";
  assert.equal(rich.plainText(text), "Titel\nInhalt");
  assert.equal(itemText({ type: "sticky", text }), "Titel\nInhalt");
  assert.equal(boardCopyText([{ text }]), "Titel\nInhalt");
  assert.equal(rich.summaryHtml(text), "Titel\nInhalt");
  const html = rich.richTextHtml("# <b>Titel</b>\nInhalt");
  assert.equal(html, `<div style="${rich.HEADING_STYLE}">&lt;b&gt;Titel&lt;/b&gt;</div><div>Inhalt</div>`);
  const item: WhiteboardItem = { id: "a", type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 0, text, fontSize: 20 };
  const svg = whiteboardSvg([item], { image: () => null, page: () => null, record: () => null, label: (_de, en) => en }, "Board");
  assert.match(String(svg), /font-size:1\.35em;font-weight:700[^>]*>Titel</);
});

test("the toolbar's toggle works on the lines of the caret or selection", () => {
  // The caret's line, the caret moves with the text.
  assert.deepEqual(rich.toggleHeading("Titel\nText", 3, 3), { text: "# Titel\nText", start: 5, end: 5 });
  assert.deepEqual(rich.toggleHeading("# Titel\nText", 5, 5), { text: "Titel\nText", start: 3, end: 3 });
  assert.deepEqual(rich.toggleHeading("a\nb\nc", 2, 2), { text: "a\n# b\nc", start: 4, end: 4 });
  // A selection over two lines: both, empty lines stay empty.
  assert.equal(rich.toggleHeading("a\n\nb", 0, 4).text, "# a\n\n# b");
  // Some are headings already: all become headings; all are: all off.
  assert.equal(rich.toggleHeading("# a\nb", 0, 5).text, "# a\n# b");
  assert.equal(rich.toggleHeading("# a\n# b", 0, 7).text, "a\nb");
  // A list item becomes a heading line.
  assert.equal(rich.toggleHeading("- Punkt", 3, 3).text, "# Punkt");
  // An empty text gets "# " to write behind.
  assert.deepEqual(rich.toggleHeading("", 0, 0), { text: "# ", start: 2, end: 2 });
  assert.equal(rich.startsWithHeading("# a"), true);
  assert.equal(rich.startsWithHeading("a\n# b"), false);
});

test("'# ' typed at a line start makes a heading; Backspace right after it removes it", () => {
  // Typing "# " is the markup itself: the line renders as a heading.
  const typed = "Notiz\n# ";
  assert.ok(rich.parseRichText(typed + "Titel").some((b) => b.kind === "p" && b.heading));
  // Backspace right after "# ": the prefix goes, the caret to the line start.
  assert.deepEqual(rich.removeHeading("Notiz\n# Titel", 8, 8), { text: "Notiz\nTitel", start: 6, end: 6 });
  assert.deepEqual(rich.removeHeading("# ", 2, 2), { text: "", start: 0, end: 0 });
  // Anywhere else Backspace is the textarea's own.
  assert.equal(rich.removeHeading("# Titel", 4, 4), null);
  assert.equal(rich.removeHeading("# Titel", 0, 0), null);
  assert.equal(rich.removeHeading("# Titel", 2, 4), null);
  assert.equal(rich.removeHeading("Text", 2, 2), null);
});

test("an Obsidian canvas heading becomes a heading line", () => {
  assert.equal(canvasText("## Plan\nText"), "# Plan\nText");
});
