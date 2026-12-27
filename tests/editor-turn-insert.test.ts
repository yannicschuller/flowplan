// What menus and dialogs do to a document keeps what is there: inserting
// next to a selected block, turning text into another block, pasting code
// into a line (lib/safe-commands.ts, lib/code-block.ts, lib/inline-text.ts).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { caretIn, closeWindow, editorOf, outline, placeOf, positionOf, selectNode, type TestEditor } from "./helpers/document-editor";
import { blockToMath, blockToToggle } from "../lib/block-turn";

after(closeWindow);
const p = (text: string) => `<p>${text}</p>`;
const image = (n: number) => ({ type: "image", attrs: { src: `/api/files/${n}`, alt: String(n) } });
const toggle = (content: string) => `<details><summary>Title</summary>${content}</details>`;

test("a file inserted while the last one is still selected goes below it", () => {
  const { editor } = editorOf("<p></p>");
  for (const n of [1, 2, 3]) editor.chain().focus().insertContent(image(n)).run();
  const alts: string[] = [];
  editor.state.doc.descendants((node) => void (node.type.name === "image" && alts.push(node.attrs.alt)));
  assert.deepEqual(alts, ["1", "2", "3"]);
});

test("nothing inserted replaces a selected block", () => {
  const contents = {
    text: "words",
    chip: { type: "mention", attrs: { userId: "u", label: "Ann" } },
    chipAndSpace: [{ type: "mention", attrs: { userId: "u", label: "Ann" } }, { type: "text", text: " " }],
    block: { type: "callout", content: [{ type: "paragraph" }] },
    formula: { type: "mathBlock", attrs: { expression: "x" } },
  };
  for (const [name, content] of Object.entries(contents))
    for (const html of [p("a") + '<img src="/api/files/1">' + p("b"), `<ul><li>${p("a")}<img src="/api/files/1"></li></ul>`]) {
      const { editor } = editorOf(html);
      selectNode(editor, positionOf(editor.state.doc, "image"));
      const before = editor.state.doc;
      assert.equal(editor.chain().focus().insertContent(content).run(), true);
      assert.notEqual(positionOf(editor.state.doc, "image"), -1, `${name}: ${outline(editor.state.doc)}`);
      assert.ok(editor.state.doc.nodeSize > before.nodeSize, `${name} is there`);
      editor.state.doc.check();
    }
});

test("a selected chip or text is still replaced", () => {
  const { editor } = editorOf(p("one two"));
  editor.commands.setTextSelection({ from: 5, to: 8 });
  editor.commands.insertContent("three");
  assert.match(outline(editor.state.doc), /^paragraph\(one three\)/);
});

test("turning text inside a toggle into another block keeps the toggle and its title", () => {
  const turns: Record<string, (editor: TestEditor) => unknown> = {
    text: (editor) => editor.chain().clearNodes().run(),
    heading: (editor) => editor.chain().clearNodes().setHeading({ level: 2 }).run(),
    list: (editor) => editor.chain().clearNodes().toggleBulletList().run(),
    quote: (editor) => editor.chain().clearNodes().toggleBlockquote().run(),
    code: (editor) => editor.chain().clearNodes().setCodeBlock().run(),
  };
  for (const [name, turn] of Object.entries(turns))
    for (const content of [p("words"), p("words") + p("more"), `<ul><li>${p("words")}</li></ul>`, `<blockquote>${p("words")}</blockquote>`]) {
      const { editor } = editorOf(toggle(content));
      caretIn(editor, "words");
      turn(editor);
      assert.match(outline(editor.state.doc), /^toggle«Title»\(.*words/, `${name}: ${outline(editor.state.doc)}`);
    }
});

test("lists, quotes and callouts are still left", () => {
  for (const html of [`<ul><li>${p("words")}</li></ul>`, `<blockquote>${p("words")}</blockquote>`, `<aside data-callout="note">${p("words")}</aside>`, "<h2>words</h2>"]) {
    const { editor } = editorOf(html);
    caretIn(editor, "words");
    editor.commands.clearNodes();
    assert.match(outline(editor.state.doc), /^paragraph\(words\)/);
  }
});

test("code turned into text keeps its lines as line breaks", () => {
  const { editor } = editorOf("<pre><code>one\ntwo</code></pre>");
  caretIn(editor, "one");
  editor.commands.clearNodes();
  assert.match(outline(editor.state.doc), /^paragraph\(one<hardBreak>two\)/);
});

test("part of a code block pasted into a line keeps its lines", () => {
  const from = editorOf("<pre><code>one\ntwo</code></pre>").editor;
  from.commands.setTextSelection({ from: 1, to: 8 });
  const { dom } = from.view.serializeForClipboard(from.state.selection.content());
  const { editor } = editorOf(p("AB"));
  editor.commands.setTextSelection(2);
  editor.view.pasteHTML(dom.innerHTML);
  assert.match(outline(editor.state.doc), /^paragraph\(Aone<hardBreak>twoB\)/);
});

test("chips keep their text where a block becomes plain", () => {
  const html = `<p>Ask <span data-mention="u1">@Ann</span> about <a href="/#page=11111111-1111-4111-8111-111111111111" data-page-link>Plan</a></p>`;
  const words = "Ask @Ann about Plan";
  const asToggle = editorOf(html).editor;
  asToggle.commands.command(({ tr }) => blockToToggle(tr, 0, null));
  assert.equal(asToggle.state.doc.firstChild!.attrs.title, words);
  const asMath = editorOf(html).editor;
  asMath.commands.command(({ tr }) => blockToMath(tr, 0));
  assert.equal(asMath.state.doc.firstChild!.attrs.expression, words);
  for (const command of ["setCodeBlock", "toggleCodeBlock"] as const) {
    const { editor } = editorOf(html);
    caretIn(editor, "Ask");
    editor.commands[command]();
    assert.match(outline(editor.state.doc), /^codeBlock\(Ask @Ann about Plan\)/);
    assert.equal(placeOf(editor.state.doc, "@Ann"), 5);
  }
});

// The page's editor lists its extensions itself instead of taking
// documentExtensions: the commands were missing there at first.
test("every editor has the safe commands", () => {
  const root = join(import.meta.dirname, "..");
  const without: string[] = [];
  for (const folder of ["components", "lib"])
    for (const entry of readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(entry)) continue;
      const text = readFileSync(join(root, folder, entry), "utf8");
      if (/StarterKit\.configure\(|\bStarterKit,/.test(text) && !/^\s*SafeCommands,/m.test(text)) without.push(`${folder}/${entry}`);
    }
  assert.deepEqual(without, [], "add SafeCommands (lib/safe-commands.ts) to its extensions");
});
