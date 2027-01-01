// An open dialog marks the blocks around it with aria-hidden. They are no
// edits: a block between two marked ones keeps its view, and with it the
// dialog it has just opened (#2069, a meeting's settings on a phone).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { closeWindow, editorOf } from "./helpers/document-editor";
import { dialogMarksPlugin } from "../lib/dialog-marks";

after(closeWindow);
const settled = () => new Promise((done) => setTimeout(done, 60));

test("the marks of an open dialog draw no block anew", async () => {
  const { editor } = editorOf("<p>Davor</p><hr><p>Danach</p>");
  editor.registerPlugin(dialogMarksPlugin());
  await settled();
  const blocks = [...editor.view.dom.children];
  assert.equal(blocks.length, 3);
  for (const mark of ["aria-hidden", "data-aria-hidden"]) for (const block of [blocks[0], blocks[2]]) block.setAttribute(mark, "true");
  await settled();
  assert.deepEqual(
    [...editor.view.dom.children].map((el, i) => el === blocks[i]),
    [true, true, true],
  );
  // Typing is still read.
  blocks[0].firstChild!.nodeValue = "Davor.";
  await settled();
  assert.equal(editor.state.doc.firstChild!.textContent, "Davor.");
  editor.destroy();
});
