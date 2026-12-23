// Two people open the same page at the same moment (#1633): nothing that
// tidies the document may run on loading or after the other's changes, or
// both do the same and Yjs keeps both results – list items and table cells
// came out twice, and were saved, although nobody typed. The person's own
// edits are tidied as before (lib/own-edits.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import * as Y from "yjs";
import type { Editor as TiptapEditor } from "@tiptap/core";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-open-together-"));
process.env.APP_URL = "https://flowplan.example.test";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
if (!("requestAnimationFrame" in g)) g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
const editors: TiptapEditor[] = [];
after(async () => {
  for (const editor of editors) editor.destroy();
  await win.happyDOM.close();
});

const { Editor } = await import("@tiptap/core");
const Collaboration = (await import("@tiptap/extension-collaboration")).default;
const { documentExtensions } = await import("../lib/document-schema");
const { htmlState } = await import("../lib/document-server");

type Peer = { doc: Y.Doc; editor: TiptapEditor };
// The editor is there first, the stored state arrives in it, as in the app.
function open(state: Uint8Array): Peer {
  const doc = new Y.Doc();
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions, Collaboration.configure({ document: doc })],
  });
  editors.push(editor);
  Y.applyUpdate(doc, state, "remote");
  return { doc, editor };
}
// Placing the caret is enough for the binding to store what a plugin changed.
const look = ({ editor }: Peer) => {
  editor.commands.setTextSelection(3);
  editor.commands.setTextSelection(4);
};
const sync = (a: Peer, b: Peer) => {
  const [fromA, fromB] = [Y.encodeStateAsUpdate(a.doc), Y.encodeStateAsUpdate(b.doc)];
  Y.applyUpdate(b.doc, fromA, "remote");
  Y.applyUpdate(a.doc, fromB, "remote");
};
const stored = (state: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc.getXmlFragment("default").toString();
};
const content = (peer: Peer) => peer.doc.getXmlFragment("default").toString();
const items = (peer: Peer) => {
  const out: string[] = [];
  peer.editor.state.doc.descendants((node) => void (node.type.name === "listItem" && out.push(node.textContent)));
  return out;
};
// Where `text` ends.
const endOf = (editor: TiptapEditor, text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => void (node.isText && node.text === text && (at = pos + node.nodeSize)));
  assert.ok(at > 0, text);
  return at;
};

const LISTS = "<ul><li><p>One</p></li><li><p>Two</p></li></ul><ul><li><p>Three</p></li><li><p>Four</p></li></ul><p>End</p>";

for (const [name, html] of [
  ["two bullet lists after each other", LISTS],
  ["a table with a row that is too short", "<table><tbody><tr><td><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></tbody></table><p>End</p>"],
  ["an indented paragraph in a list", '<ul><li><p data-indent="2">One</p></li></ul><p>End</p>'],
] as const)
  test(`opened by two people at once, the page stays as it was: ${name}`, () => {
    const state = htmlState(html);
    const before = stored(state);
    const a = open(state),
      b = open(state);
    look(a);
    look(b);
    sync(a, b);
    look(a);
    look(b);
    sync(a, b);
    assert.equal(content(a), before);
    assert.equal(content(b), before);
    assert.deepEqual(a.editor.getJSON(), b.editor.getJSON());
  });

test("lists side by side after someone else's change are left to that person's editor", () => {
  const state = htmlState("<ul><li><p>One</p></li></ul><p>Between</p><ul><li><p>Two</p></li></ul><p>End</p>");
  const a = open(state),
    b = open(state);
  // As an older version or the API leaves them: only the paragraph goes.
  a.doc.transact(() => a.doc.getXmlFragment("default").delete(1, 1), "remote");
  const before = content(a);
  sync(a, b);
  look(a);
  look(b);
  sync(a, b);
  assert.equal(content(a), before);
  assert.equal(content(b), before);
});

test("a person's own edit still joins the lists, once for everyone", () => {
  const between = "<ul><li><p>One</p></li></ul><p>Between</p><ul><li><p>Two</p></li></ul><p>End</p>";
  const state = htmlState(between);
  const a = open(state),
    b = open(state);
  const paragraph = a.editor.state.doc.child(0).nodeSize;
  a.editor.commands.deleteRange({ from: paragraph, to: paragraph + a.editor.state.doc.child(1).nodeSize });
  sync(a, b);
  look(b);
  sync(a, b);
  for (const peer of [a, b]) {
    assert.deepEqual(items(peer), ["One", "Two"]);
    assert.equal(peer.editor.state.doc.childCount, 2, "one list and the paragraph");
  }
  // Undo brings the paragraph back, in both.
  a.editor.commands.undo();
  sync(a, b);
  for (const peer of [a, b]) assert.deepEqual([items(peer), peer.editor.state.doc.childCount], [["One", "Two"], 4]);
});

test("typing in a page with two lists from before joins them, also for the other person", () => {
  const state = htmlState(LISTS);
  const a = open(state),
    b = open(state);
  a.editor.view.dispatch(a.editor.state.tr.insertText("!", endOf(a.editor, "End")));
  sync(a, b);
  look(b);
  sync(a, b);
  for (const peer of [a, b]) {
    assert.deepEqual(items(peer), ["One", "Two", "Three", "Four"]);
    assert.equal(peer.editor.state.doc.childCount, 2);
    assert.equal(peer.editor.state.doc.lastChild!.textContent, "End!");
  }
});

test("a person's own edit in a table still completes it", () => {
  const a = open(htmlState("<table><tbody><tr><td><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></tbody></table><p>End</p>"));
  a.editor.view.dispatch(a.editor.state.tr.insertText("!", endOf(a.editor, "C")));
  const table = a.editor.state.doc.firstChild!;
  assert.deepEqual([table.child(0).childCount, table.child(1).childCount], [2, 2]);
});
