// Many photos dropped into a page at once: they take turns (lib/turns.ts),
// each has its placeholder from the start, and they land in the order they
// were dropped in, whichever arrives first (lib/upload-placeholders.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { JSONContent } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { closeWindow, editorOf, typeText } from "./helpers/document-editor";
import { caretBelow } from "../lib/block-gaps";
import { fileBlock } from "../lib/file-blocks";
import { turns, uploadTurn } from "../lib/turns";
import { addPlaceholder, placeholderAtCaret, placeholderPosition, removePlaceholder, uploadPlaceholderPlugin } from "../lib/upload-placeholders";

after(closeWindow);
const tick = () => new Promise((done) => setTimeout(done));

test("at most so many at a time, in the order they came; a place given back twice counts once", async () => {
  const turn = turns(2);
  const order: number[] = [];
  const ends: (() => void)[] = [];
  const all = Array.from({ length: 6 }, async (_, i) => {
    const done = await turn();
    order.push(i);
    await new Promise<void>((end) => (ends[i] = end));
    done();
    done();
  });
  await tick();
  assert.deepEqual(order, [0, 1]);
  ends[1]();
  await tick();
  assert.deepEqual(order, [0, 1, 2]);
  ends[0]();
  ends[2]();
  await tick();
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
  for (const i of [3, 4]) ends[i]();
  await tick();
  ends[5]();
  await Promise.all(all);
  assert.deepEqual(order, [0, 1, 2, 3, 4, 5]);
});

test("another file does not wait behind the photos", async () => {
  const photos = await Promise.all([uploadTurn(true), uploadTurn(true)]);
  let third = false;
  const waits = uploadTurn(true).then((done) => ((third = true), done()));
  const other = await uploadTurn(false);
  assert.equal(third, false);
  other();
  for (const done of photos) done();
  await waits;
});

const texts = { label: (n: string) => n, cancel: (n: string) => n, of: (a: string, b: string) => `${a}/${b}` };
type Editor = ReturnType<typeof editorOf>["editor"];
// As components/editor.tsx puts a file in its place.
function land(editor: Editor, slot: { id: string }, name: string) {
  const content = { type: "image", attrs: { src: `/api/files/${name}`, alt: name } };
  const at = placeholderPosition(editor.state, slot.id);
  const drop = (tr: Transaction) => (removePlaceholder(tr, slot.id), true);
  if (at === null || placeholderAtCaret(editor.state, slot.id)) editor.chain().focus().insertContent(content).command(({ tr }) => drop(tr) && caretBelow(tr)).run();
  else editor.chain().insertContentAt(at, content, { updateSelection: false }).command(({ tr }) => drop(tr)).run();
}
const pictures = (editor: Editor) => {
  const names: string[] = [];
  editor.state.doc.descendants((node) => void (node.type.name === "image" && names.push(node.attrs.alt)));
  return names;
};

test("pictures dropped together keep their order, whichever arrives first", () => {
  for (const [html, caret] of [
    ["<p>Vorher</p><p></p><p>Nachher</p>", 9],
    ["<p>Vorher</p>", 7],
    ["<p>Vorher</p>", 4],
    ["<ul><li><p>eins</p></li></ul>", 7],
  ] as const)
    for (const order of [[1, 0, 2, 3], [3, 2, 1, 0], [0, 1, 2, 3], [2, 0, 3, 1]]) {
      const { editor } = editorOf(html);
      editor.registerPlugin(uploadPlaceholderPlugin);
      editor.commands.setTextSelection(caret);
      const slots = [0, 1, 2, 3].map((i) => addPlaceholder(editor.view, `${i}.jpg`, 1000, texts, () => {}));
      assert.equal(editor.view.dom.querySelectorAll(".upload-placeholder").length, 4, "each has its placeholder at once");
      for (const i of order) land(editor, slots[i], `${i}.jpg`);
      assert.deepEqual(pictures(editor), ["0.jpg", "1.jpg", "2.jpg", "3.jpg"], `${html} at ${caret}, arriving ${order}`);
      assert.equal(editor.view.dom.querySelectorAll(".upload-placeholder").length, 0);
      editor.destroy();
    }
});

test("the next letter after a file was put in goes below it, the file stays", () => {
  const url = "/api/files/1";
  const files = {
    image: { type: "image", attrs: { src: url, alt: "a.jpg" } },
    media: fileBlock({ url, name: "a.webm", type: "audio/webm" }) as JSONContent,
    pdf: fileBlock({ url, name: "a.pdf", type: "application/pdf" }) as JSONContent,
  };
  for (const content of Object.values(files)) {
    const type = content.type!;
    for (const [html, caret, expected] of [
      ["<p></p>", 1, [type, "x"]],
      ["<p>Vorher</p><p></p><p>Nachher</p>", 9, ["Vorher", type, "xNachher"]],
      ["<p>Vorher</p>", 7, ["Vorher", type, "x"]],
      ["<p>Vorher</p><p></p><hr><p>Nachher</p>", 9, ["Vorher", type, "x", "horizontalRule", "Nachher"]],
      ["<p>Vorher</p><p></p><ul><li><p>eins</p></li></ul>", 9, ["Vorher", type, "xeins"]],
    ] as const) {
      const { editor } = editorOf(html);
      editor.commands.setTextSelection(caret);
      editor.chain().focus().insertContent(content).command(({ tr }) => caretBelow(tr)).run();
      typeText(editor, "x");
      const blocks: string[] = [];
      editor.state.doc.forEach((node) => blocks.push(node.textContent || (node.isTextblock ? "" : node.type.name)));
      assert.deepEqual(blocks.filter(Boolean), expected, `${type} in ${html}`);
      editor.destroy();
    }
  }
});
