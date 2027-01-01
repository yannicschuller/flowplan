// The HTML of an open document, for what reads it in the page (export,
// presentation, the pages its text links). While someone writes it is asked
// for again and again with one block changed, and writing out a long
// document takes long enough to be felt: each block's HTML is kept with the
// block itself. ProseMirror replaces a changed block by a new one and keeps
// the others, and what a block becomes depends on nothing but its content
// (as in lib/document-server.ts), so nothing kept here can be out of date.
// Client-safe.
import { DOMSerializer, Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { countWords } from "./word-count";

const written = new WeakMap<ProseMirrorNode, string>();
const counted = new WeakMap<ProseMirrorNode, number>();

// Written out as Tiptap does it (getHTMLFromFragment), with one element for
// all blocks: a document of its own for each would cost more than the block.
let box: HTMLElement | null = null;
function blockHtml(block: ProseMirrorNode) {
  let html = written.get(block);
  if (html === undefined) {
    box ??= document.implementation.createHTMLDocument().createElement("div");
    box.replaceChildren(DOMSerializer.fromSchema(block.type.schema).serializeFragment(Fragment.from(block)));
    html = box.innerHTML;
    box.replaceChildren();
    written.set(block, html);
  }
  return html;
}

// The same text as the editor's getHTML().
export function editorHtml(doc: ProseMirrorNode) {
  const parts: string[] = [];
  doc.forEach((block) => void parts.push(blockHtml(block)));
  return parts.join("");
}

// The same number as countWords() of all of it: no word goes over the end
// of a block.
export function editorWords(doc: ProseMirrorNode) {
  let words = 0;
  doc.forEach((block) => {
    let count = counted.get(block);
    if (count === undefined) counted.set(block, (count = countWords(blockHtml(block))));
    words += count;
  });
  return words;
}
