// Comments on images (#883), in an editor as in the app: Yjs, block ids and
// the comment plugin. The end of an image's passage was kept before the next
// block – or, for the last image of a column, at the end of the column – so
// a paragraph started below the image (a click into the gap under it, ↵ on
// the selected image) widened the passage: the image lost its border and
// number, the margin its card, and "go to passage" found nothing. A resize
// or an alignment change also dropped the highlights until the threads
// changed.
//
// In a column that holds only an image, the resize itself started the
// paragraph: after every change in a columns layout, a column without a
// paragraph gets an empty one at its end (tidyColumns, modules/document-model/columns-block.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import * as Y from "yjs";
import { NodeSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Editor as TiptapEditor } from "@tiptap/core";
import type { InlineThread, CommentAnchor } from "../modules/document-model/inline-comment-types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-image-comment-"));
process.env.APP_URL = "https://flowplan.example.test";
const win = new Window({ url: "https://flowplan.test/" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
after(async () => {
  await win.happyDOM.close();
});

const { documentExtensions } = await import("../modules/document-model/document-schema");
const { BlockIds } = await import("../modules/document-model/block-ids-plugin");
const { htmlState } = await import("../modules/document-model/document-server");
const { paragraphAtGap, paragraphOnEnter } = await import("../modules/editor-kit/block-gaps");
const { commentAnchor, commentRange, commentQuote, QUOTE_OBJECT } = await import("../modules/document-model/comment-positions");
const { absolutePositionToRelativePosition } = await import("@tiptap/y-tiptap");
const { inlineCommentExtension, editorCommentBinding, setCommentHighlights, relocatedCommentAnchors } = await import("../modules/comments/inline-comment-plugin");
const { changeBlocks } = await import("../modules/documents/document-blocks");
const G = "generation-1";

async function editorOf(state: Uint8Array) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: [...documentExtensions, BlockIds, Collaboration.configure({ document: doc }), inlineCommentExtension(G)],
  });
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const imageAt = (doc: PMNode, src: string) => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === "image" && node.attrs.src === src) found = pos;
  });
  assert.ok(found >= 0, `${src} is in the document`);
  return found;
};
const thread = (id: string, anchor: CommentAnchor): InlineThread => ({
  id, anchor, resolved: 0, messages: [], messageCount: 2,
  page_id: "p1", row_id: null, author_id: "u1", color: null, version: 1,
  created_at: "2026-01-01 00:00:00", complete: false, canResolve: true,
});
// The passage of a thread is exactly the image, and the image is drawn
// with the thread's mark and its number.
function assertOnImage(editor: TiptapEditor, t: InlineThread, src: string) {
  const binding = editorCommentBinding(editor)!;
  const pos = imageAt(editor.state.doc, src);
  assert.deepEqual(commentRange(binding, t.anchor, G), { from: pos, to: pos + 1 }, `${t.id} is on ${src}`);
  const marked = editor.view.dom.querySelector(`[data-comment-thread="${t.id}"]`);
  assert.ok(marked, `${t.id} is highlighted`);
  assert.equal(marked.getAttribute("src"), src);
  assert.equal(marked.getAttribute("data-comment-count"), "2");
}
function resize(editor: TiptapEditor, src: string, width: number) {
  // As the resize handles commit (modules/documents/ui/image-view-node.ts).
  editor.chain().setNodeSelection(imageAt(editor.state.doc, src)).updateAttributes("image", { width, height: Math.round(width / 2) }).run();
}
// The block after the image in its column.
const columnBelow = (editor: TiptapEditor, src: string) =>
  editor.state.doc.resolve(imageAt(editor.state.doc, src) + 1).nodeAfter?.type.name ?? null;
function commentOn(editor: TiptapEditor, id: string, src: string) {
  const pos = imageAt(editor.state.doc, src);
  // As the app: the selected image (modules/comments/ui/inline-comments.tsx).
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  const { from, to } = editor.state.selection;
  const anchor = commentAnchor(editorCommentBinding(editor)!, from, to, G);
  assert.equal(anchor.quote, QUOTE_OBJECT);
  // Stored and loaded as JSON.
  return thread(id, JSON.parse(JSON.stringify(anchor)));
}
const COLUMNS =
  `<p>Intro</p><div data-columns="true"><div data-column="true"><p>Left</p><img src="/api/files/a"></div>` +
  `<div data-column="true"><img src="/api/files/b"></div></div><img src="/api/files/c"><p>End</p>`;

test("an image keeps its comment when paragraphs start below it, in columns and outside", async () => {
  const editor = await editorOf(htmlState(COLUMNS));
  const threads = [commentOn(editor, "a", "/api/files/a"), commentOn(editor, "b", "/api/files/b"), commentOn(editor, "c", "/api/files/c")];
  setCommentHighlights(editor, threads, null);
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  // A click into the gap below the last image of the first column.
  const tr = paragraphAtGap(editor.state, imageAt(editor.state.doc, "/api/files/a") + 1);
  assert.ok(tr, "a paragraph starts below the image");
  editor.view.dispatch(tr);
  editor.commands.insertContent("below");
  // The second column holds only its image: a resize adds the paragraph.
  resize(editor, "/api/files/b", 240);
  assert.equal(columnBelow(editor, "/api/files/b"), "paragraph");
  // ↵ on the selected image outside the columns.
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imageAt(editor.state.doc, "/api/files/c"))));
  editor.view.dispatch(paragraphOnEnter(editor.state)!);
  editor.commands.insertContent("after c");
  await settle();
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  editor.destroy();
});

test("resizing and aligning an image keep its comment and its highlight, also after undo, redo and a reload", async () => {
  const editor = await editorOf(htmlState(COLUMNS));
  const threads = [commentOn(editor, "a", "/api/files/a"), commentOn(editor, "b", "/api/files/b")];
  setCommentHighlights(editor, threads, "a");
  for (let i = 0; i < 4; i++)
    for (const src of ["/api/files/a", "/api/files/b"]) {
      resize(editor, src, 200 + 20 * i);
      // The highlights are drawn again right after the change.
      await settle();
      for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
    }
  editor.chain().setNodeSelection(imageAt(editor.state.doc, "/api/files/b")).updateAttributes("image", { align: "center" }).run();
  await settle();
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  // Deselected: a click into the text.
  editor.commands.setTextSelection(3);
  setCommentHighlights(editor, threads, null);
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  assert.ok(editor.commands.undo(), "undo");
  await settle();
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  assert.ok(editor.commands.redo(), "redo");
  await settle();
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  assert.equal(editor.state.doc.nodeAt(imageAt(editor.state.doc, "/api/files/b"))?.attrs.align, "center");
  // Reload: the stored document in a new editor.
  const binding = editorCommentBinding(editor)!;
  const state = Y.encodeStateAsUpdate(binding.doc);
  editor.destroy();
  const reloaded = await editorOf(state);
  setCommentHighlights(reloaded, threads, null);
  for (const t of threads) assertOnImage(reloaded, t, `/api/files/${t.id}`);
  reloaded.destroy();
});

test("comments stored before #883 find their image again after a paragraph was added below it", async () => {
  const editor = await editorOf(htmlState(COLUMNS));
  // The anchors as they were made: the end before the next block or at the
  // end of the container.
  const legacy = (id: string, src: string) => {
    const binding = editorCommentBinding(editor)!;
    const pos = imageAt(editor.state.doc, src);
    const position = (p: number) => Y.relativePositionToJSON(absolutePositionToRelativePosition(p, binding.type, binding.mapping));
    return thread(id, { generation: G, quote: commentQuote(binding.content, pos, pos + 1), positions: { anchor: position(pos), head: position(pos + 1) } });
  };
  const threads = [legacy("a", "/api/files/a"), legacy("b", "/api/files/b"), legacy("c", "/api/files/c")];
  // The bug as reported: the image alone in its column, resized.
  assert.equal(columnBelow(editor, "/api/files/b"), null);
  resize(editor, "/api/files/b", 300);
  assert.equal(columnBelow(editor, "/api/files/b"), "paragraph");
  editor.view.dispatch(paragraphAtGap(editor.state, imageAt(editor.state.doc, "/api/files/a") + 1)!);
  editor.commands.insertContent("text");
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imageAt(editor.state.doc, "/api/files/c"))));
  editor.view.dispatch(paragraphOnEnter(editor.state)!);
  editor.commands.insertContent("text");
  // The widened passage the anchor resolves to by itself.
  const a = imageAt(editor.state.doc, "/api/files/a");
  assert.equal(commentQuote(editor.state.doc, a, a + 7), `${QUOTE_OBJECT}\ntext`);
  setCommentHighlights(editor, threads, null);
  for (const t of threads) assertOnImage(editor, t, `/api/files/${t.id}`);
  // Deleted, the image takes its comment with it: no other passage.
  const c = imageAt(editor.state.doc, "/api/files/c");
  editor.view.dispatch(editor.state.tr.delete(c, c + 1));
  assert.equal(commentRange(editorCommentBinding(editor)!, threads[2].anchor, G), null);
  editor.destroy();
});

test("a passage of image and text keeps its text, and text comments are as before", async () => {
  const editor = await editorOf(htmlState(`<img src="/api/files/a"><p>Caption text</p><p>More</p>`));
  const binding = () => editorCommentBinding(editor)!;
  const a = imageAt(editor.state.doc, "/api/files/a");
  const both = thread("both", commentAnchor(binding(), a, a + 2 + "Caption".length, G));
  const word = thread("word", commentAnchor(binding(), a + 2, a + 2 + "Caption".length, G));
  editor.commands.setTextSelection(a + 2 + "Caption text".length);
  editor.commands.insertContent(" added");
  for (const [t, quote] of [[both, `${QUOTE_OBJECT}\nCaption`], [word, "Caption"]] as const) {
    const r = commentRange(binding(), t.anchor, G)!;
    assert.equal(commentQuote(editor.state.doc, r.from, r.to), quote);
  }
  editor.destroy();
});

test("an image moved into a column and out again takes its comment along", async () => {
  const editor = await editorOf(
    htmlState(`<p>Intro</p><div data-columns="true"><div data-column="true"><p>Left</p></div><div data-column="true"><p>Right</p></div></div><img src="/api/files/a"><p>End</p>`),
  );
  let t = commentOn(editor, "a", "/api/files/a");
  const handed: { id: string; anchor: CommentAnchor }[] = [];
  editor.on("transaction", ({ transaction }) => handed.push(...relocatedCommentAnchors(editor, transaction, G)));
  setCommentHighlights(editor, [t], null);
  // The end of the first column, after "Left"; the end of the document.
  const inside = () => {
    let end = -1;
    editor.state.doc.descendants((node, pos) => {
      if (end < 0 && node.type.name === "column") end = pos + node.nodeSize - 1;
    });
    return end;
  };
  const outside = () => editor.state.doc.content.size;
  for (const [target, parent] of [[inside, "column"], [outside, "doc"]] as const) {
    handed.length = 0;
    // As a drag with the block handle (modules/documents/ui/document-block-controls.tsx).
    editor.view.dispatch(changeBlocks(editor.state, [imageAt(editor.state.doc, "/api/files/a")], "move", target()));
    assert.equal(editor.state.doc.resolve(imageAt(editor.state.doc, "/api/files/a")).parent.type.name, parent);
    const fresh = handed.find((h) => h.id === "a");
    assert.ok(fresh, "the moved image's comment gets a fresh anchor");
    // As modules/comments/ui/inline-comments.tsx keeps it (and the server stores it).
    t = thread("a", JSON.parse(JSON.stringify(fresh.anchor)));
    setCommentHighlights(editor, [t], null);
    assertOnImage(editor, t, "/api/files/a");
    // A paragraph below it afterwards keeps it as well.
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imageAt(editor.state.doc, "/api/files/a"))));
    editor.view.dispatch(paragraphOnEnter(editor.state)!);
    await settle();
    assertOnImage(editor, t, "/api/files/a");
  }
  editor.destroy();
});
