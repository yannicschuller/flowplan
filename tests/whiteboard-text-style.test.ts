// "Mehr" in the text formats of board elements (#1084): sizes of parts of
// the text and library symbols in the markup, the element's typeface and a
// sticky note's cover picture – stored format, older clients, editing
// helpers, exports, templates and the file of a cover.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wb-text-style-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { usedFileIds } = await import("../modules/workspaces/file-usage");
const rich = await import("../modules/whiteboards/whiteboard-richtext");
const { safeHref } = await import("../modules/whiteboards/whiteboard-links");
const style = await import("../modules/whiteboards/whiteboard-text-style");
const { whiteboardSvg } = await import("../modules/whiteboards/whiteboard-svg");
const { boardExtras } = await import("../modules/whiteboards/whiteboard-embeds");
const { cleanTemplateItems, portableTemplateItems } = await import("../modules/whiteboards/whiteboard-user-templates");
const { itemText } = await import("../modules/whiteboards/whiteboard-model");
const { boardCopyText } = await import("../modules/whiteboards/whiteboard-tools");
type Item = import("../modules/whiteboards/whiteboard-model").WhiteboardItem;

const ROCKET = "icon:Rocket:#337ea9";
const ctx = { image: (src: string) => src, page: () => null, record: () => null, label: (_de: string, en: string) => en };

test("sizes and symbols parse to spans; older clients read them as plain text", () => {
  const text = `[Groß](size:l) und [**fett** mit [Link](https://example.org)](size:s) ${`[Rocket](${ROCKET})`}`;
  const [block] = rich.parseRichText(text);
  assert.equal(block.kind, "p");
  assert.deepEqual(block.kind === "p" && block.spans, [
    { text: "Groß", size: "l" },
    { text: " und " },
    { text: "fett", bold: true, size: "s" },
    { text: " mit ", size: "s" },
    { text: "Link", href: "https://example.org/", size: "s" },
    { text: " " },
    { text: "Rocket", icon: ROCKET },
  ]);
  // The addresses are no links: an older client (its link pattern and
  // safeHref) shows the text in the brackets.
  const old = /\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)/;
  for (const markup of ["[Groß](size:l)", `[Rocket](${ROCKET})`]) {
    const m = old.exec(markup)!;
    assert.equal(m[0], markup);
    assert.equal(safeHref(m[2]), null, "no link: the label is shown as text");
  }
  // Unknown sizes and symbols stay text; sizes do not nest.
  assert.deepEqual(rich.parseRichText("[x](size:xxl) [y](icon:Nope:#337ea9)")[0], { kind: "p", spans: [{ text: "x y" }] });
  assert.deepEqual(rich.parseRichText("[a [b](size:l)](size:s)")[0], { kind: "p", spans: [{ text: "a b", size: "s" }] });
  // Search, plain text and copying keep the words, without the markup.
  assert.equal(rich.plainText(text), "Groß und fett mit Link Rocket");
  assert.equal(itemText({ type: "sticky", text }), "Groß und fett mit Link Rocket");
  assert.equal(boardCopyText([{ text }]), "Groß und fett mit Link Rocket");
  assert.ok(rich.hasRichText("[a](size:l)"));
});

test("a size goes on the selection, or on the caret's line, and comes off again", () => {
  assert.deepEqual(rich.setTextSize("Hallo Welt", 6, 10, "l"), { text: "Hallo [Welt](size:l)", start: 7, end: 11 });
  // An empty selection: the whole line (without its list or heading mark).
  assert.equal(rich.setTextSize("- Punkt", 3, 3, "xl").text, "- [Punkt](size:xl)");
  assert.equal(rich.setTextSize("# Titel", 7, 7, "s").text, "# [Titel](size:s)");
  // Another size replaces it; "normal" takes it off.
  assert.equal(rich.setTextSize("Hallo [Welt](size:l)", 7, 7, "xl").text, "[Hallo Welt](size:xl)");
  assert.equal(rich.setTextSize("Hallo [Welt](size:l)", 0, 20, null).text, "Hallo Welt");
  // A part of a sized run: the rest keeps its size.
  assert.equal(rich.setTextSize("[Big](size:l) x", 2, 3, "s").text, "[B](size:l)[i](size:s)[g](size:l) x");
  // Line by line: sizes never span a line break.
  assert.equal(rich.setTextSize("ab\ncd", 1, 4, "l").text, "a[b](size:l)\n[c](size:l)d");
  // Without editing: the whole text.
  assert.equal(rich.setTextSize("a\nb", 0, 3, "s").text, "[a](size:s)\n[b](size:s)");
  // The round trip gives the text back.
  const sized = rich.setTextSize("eins **zwei** drei", 5, 13, "xl").text;
  assert.equal(sized, "eins [**zwei**](size:xl) drei");
  assert.equal(rich.setTextSize(sized, 0, sized.length, null).text, "eins **zwei** drei");
});

test("an emoji or a library symbol goes in at the caret", () => {
  assert.deepEqual(rich.insertSymbol("ab", 1, 1, ROCKET), { text: `a[Rocket](${ROCKET})b`, start: 30, end: 30 });
  assert.deepEqual(rich.insertSymbol("ab", 1, 2, "🚀"), { text: "a🚀", start: 3, end: 3 });
  assert.deepEqual(rich.parseRichText(rich.insertSymbol("", 0, 0, ROCKET).text)[0], { kind: "p", spans: [{ text: "Rocket", icon: ROCKET }] });
});

test("typeface: only known faces, for sticky notes, texts and shapes", () => {
  assert.equal(style.boardFont({ type: "sticky", font: "serif" }), "serif");
  assert.equal(style.boardFont({ type: "image", font: "serif" }), null);
  const invalidText: Parameters<typeof style.boardFont>[0] = { type: "text" };
  Reflect.set(invalidText, "font", "comic");
  assert.equal(style.boardFont(invalidText), null);
  assert.equal(style.boardFontClass({ type: "shape", font: "patrick" }), " wb-font-patrick");
  assert.deepEqual(boardExtras({ font: "mono" }), { font: "mono" });
  const invalidExtras: Parameters<typeof boardExtras>[0] = {};
  Reflect.set(invalidExtras, "font", "<script>");
  assert.deepEqual(boardExtras(invalidExtras), {});
});

test("cover: across the top of a sticky note, the text below it", () => {
  const note = { type: "sticky", x: 10, y: 20, w: 200, h: 200, src: "/api/files/abc" } as const;
  assert.equal(style.stickyCover(note), "/api/files/abc");
  assert.equal(style.coverHeight(note), 100);
  assert.equal(style.coverHeight({ ...note, w: 160 }), 90);
  assert.deepEqual(style.textArea(note), { x: 10, y: 120, w: 200, h: 100, top: 100 });
  // Not for other elements, not from other sources.
  assert.equal(style.coverHeight({ ...note, type: "shape" }), 0);
  assert.equal(style.stickyCover({ ...note, src: "javascript:alert(1)" }), null);
  assert.equal(style.stickyCover({ ...note, src: "http://example.org/a.png" }), null);
});

test("the SVG export draws sizes, the typeface and the cover", () => {
  const items: Item[] = [
    { id: "a", type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: `# [Titel](size:xl)\nText [Rocket](${ROCKET})`, font: "serif", src: "/api/files/abc" },
  ];
  const svg = String(whiteboardSvg(items, ctx, "Board"));
  assert.match(svg, /<span style="font-size:1\.7em">Titel<\/span>/);
  assert.match(svg, /font-family:&quot;Instrument Serif&quot;/);
  assert.match(svg, /<image href="\/api\/files\/abc" width="200" height="100" preserveAspectRatio="xMidYMid slice"\/>/);
  assert.match(svg, /<foreignObject x="0" y="100" width="200" height="100">/);
  assert.match(svg, /border:0\.12em solid #337ea9/);
  assert.doesNotMatch(svg, /icon:Rocket|size:xl/);
});

test("templates keep a cover only from where images may come", () => {
  const [kept, dropped] = cleanTemplateItems([
    { id: "a", type: "sticky", x: 0, y: 0, w: 100, h: 100, text: "x", src: "/api/files/abc", font: "mono" },
    { id: "b", type: "sticky", x: 0, y: 0, w: 100, h: 100, text: "y", src: "javascript:alert(1)", font: "wild" },
  ]);
  assert.equal(kept.src, "/api/files/abc");
  assert.equal(kept.font, "mono");
  assert.equal(dropped.src, undefined);
  assert.equal(dropped.font, undefined);
  // Shared as a file: a cover of this workspace stays here, the note goes.
  const { items, dropped: count } = portableTemplateItems([kept, { ...kept, id: "c", src: "https://example.org/a.png" }]);
  assert.equal(count, 0);
  assert.deepEqual(items.map((i) => i.src), [undefined, "https://example.org/a.png"]);
});

test("a cover's file counts as used by the board", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Cover", "cover@example.test");
  const owner: Identity = { id: uid, name: "Cover", email: "cover@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(owner.id, "Titelbilder");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const board = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Board", kind: "whiteboard" })).id;
  const fileId = id();
  const { whiteboard } = await pageData(owner, board);
  if (!whiteboard) throw new Error("Expected whiteboard data");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const map = new Y.Map<unknown>();
  for (const [k, v] of Object.entries({ type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: "Mit Bild", src: `/api/files/${fileId}` })) map.set(k, v);
  doc.getMap<Y.Map<unknown>>("items").set("n1", map);
  const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
  await command(owner, {
    action: "whiteboard.sync",
    pageId: board,
    generation: whiteboard.generation,
    update: b64(Y.encodeStateAsUpdate(doc, before)),
    vector: b64(Y.encodeStateVector(doc)),
  });
  assert.deepEqual([...(await usedFileIds(wid, [fileId]))], [fileId]);
});
