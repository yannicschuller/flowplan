// Where the caret of someone else is drawn (#1102): right after the last
// character they typed – never in the empty space after it, where the
// heading's link symbol (invisible until hovered) or other widgets at the
// end of the text stand – and not at all while the text it points into has
// not arrived yet.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import * as Y from "yjs";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-collaborator-caret-"));

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
if (!("requestAnimationFrame" in g)) g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
// The reader's language, before the app's code.
win.document.documentElement.lang = "en";
after(async () => {
  await win.happyDOM.close();
});

const { Extension } = await import("@tiptap/core");
const { Plugin } = await import("@tiptap/pm/state");
const { documentExtensions } = await import("../lib/document-schema");
const { HeadingLinks } = await import("../lib/block-ids-plugin");
const { htmlState } = await import("../lib/document-server");
const { decorations, CARET_SIDE } = await import("../lib/collaboration-cursors");
const { absolutePositionToRelativePosition, ySyncPluginKey } = await import("@tiptap/y-tiptap");

type Peer = import("../lib/collaboration-cursors").Peer;
type Peers = Peer[];

// An editor as in the app (Yjs document, heading links), drawing the peers
// it is given with the cursors' own decorations.
async function editorOf(doc: Y.Doc) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const shown = { peers: [] as Peers };
  const Carets = Extension.create({
    name: "testCarets",
    addProseMirrorPlugins: () => [new Plugin({ props: { decorations: (state) => decorations(state, shown.peers) } })],
  });
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions, HeadingLinks, Collaboration.configure({ document: doc }), Carets],
  });
  const show = (peers: Peers) => {
    shown.peers = peers;
    editor.view.dispatch(editor.state.tr.setMeta("testCarets", true));
  };
  return { editor, show };
}
// The cursor as the typing side sends it (lib/collaboration-cursors.ts localCursor()).
function cursorOf(editor: Awaited<ReturnType<typeof editorOf>>["editor"]) {
  const sync = ySyncPluginKey.getState(editor.state)!;
  const at = (pos: number) => Y.relativePositionToJSON(absolutePositionToRelativePosition(pos, sync.type, sync.binding.mapping));
  return { anchor: at(editor.state.selection.anchor), head: at(editor.state.selection.head) } as Peer["cursor"];
}
const peerOf = (cursor: Peer["cursor"]): Peer => ({
  id: "p1",
  userId: "u2",
  name: "Sebastian Karas",
  cursor,
  expiresInMs: 15_000,
  deadline: Date.now() + 15_000,
});
// What stands right before the caret in the heading, and right after it.
function around(editor: Awaited<ReturnType<typeof editorOf>>["editor"]) {
  const caret = editor.view.dom.querySelector("h1 .collaborator-cursor");
  assert.ok(caret, "the caret is drawn in the heading");
  let before = "";
  const heading = caret.closest("h1")!;
  const walker = win.document.createTreeWalker(heading as never, 4 /* SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((caret as unknown as Node).compareDocumentPosition(n as unknown as Node) & 2 /* PRECEDING */) {
      if (!(n.parentElement?.closest(".collaborator-cursor, .heading-link"))) before += n.textContent;
    }
  }
  const next = caret.nextElementSibling;
  return { before, nextIsLink: !!next?.classList.contains("heading-link"), linkBefore: !!caret.previousElementSibling?.classList.contains("heading-link") };
}

test("the caret is drawn before every other widget at its place", () => {
  // The heading's link symbol, reactions, page link icons (side 1), a
  // comment's count and code line numbers (side -1) all come after it.
  assert.ok(CARET_SIDE < -1);
});

test("someone typing at the end of a heading: the caret stands right after their last letter, before the link symbol", async () => {
  const a = new Y.Doc(),
    b = new Y.Doc();
  Y.applyUpdate(a, htmlState("<h1>Flachs</h1><p>Text</p>"));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const viewer = await editorOf(a),
    writer = await editorOf(b);
  // The heading has its link symbol after the text.
  assert.ok(viewer.editor.view.dom.querySelector("h1 .heading-link"));
  const end = 1 + "Flachs".length;
  writer.editor.commands.setTextSelection(end);
  writer.editor.commands.insertContent("-Produ");
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
  viewer.show([peerOf(cursorOf(writer.editor))]);
  assert.equal(viewer.editor.view.dom.querySelector("h1")!.textContent!.replace("Sebastian Karas", ""), "Flachs-Produ");
  const at = around(viewer.editor);
  assert.equal(at.before, "Flachs-Produ");
  assert.equal(at.linkBefore, false, "the link symbol does not stand between the text and the caret");
  assert.equal(at.nextIsLink, true);
  viewer.editor.destroy();
  writer.editor.destroy();
});

test("a cursor ahead of the text that arrived is not drawn until its text is there", async () => {
  const a = new Y.Doc(),
    b = new Y.Doc();
  Y.applyUpdate(a, htmlState("<h1>Flachs</h1><p>Text</p>"));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const viewer = await editorOf(a),
    writer = await editorOf(b);
  writer.editor.commands.setTextSelection(1 + "Flachs".length);
  writer.editor.commands.insertContent("-Pro");
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
  const vector = Y.encodeStateVector(a);
  writer.editor.commands.insertContent("du");
  // The cursor comes before the save with "du".
  viewer.show([peerOf(cursorOf(writer.editor))]);
  assert.equal(viewer.editor.view.dom.querySelector(".collaborator-cursor"), null);
  // The save arrives: the caret follows the text.
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, vector));
  viewer.show([peerOf(cursorOf(writer.editor))]);
  assert.equal(around(viewer.editor).before, "Flachs-Produ");
  viewer.editor.destroy();
  writer.editor.destroy();
});

test("a guest's caret has its name in the reader's language", async () => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState("<h1>Flachs</h1><p>Text</p>"));
  const { editor, show } = await editorOf(doc);
  editor.commands.setTextSelection(3);
  // As the server names them (lib/share-presence.ts).
  show([{ ...peerOf(cursorOf(editor)), userId: "guest:x", name: "Gast · Kunde" }]);
  const caret = editor.view.dom.querySelector(".collaborator-cursor")!;
  assert.equal(caret.textContent, "Guest · Kunde");
  assert.equal(caret.getAttribute("aria-label"), "Guest · Kunde: Cursor");
  editor.destroy();
});
