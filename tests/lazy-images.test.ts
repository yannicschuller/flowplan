// Pictures in the editor load when they come near the screen and decode off
// the main thread (modules/documents/ui/image-view-node.ts LAZY_IMAGE, the image
// extension's attributes in modules/screens/ui/editor.tsx): a long document no
// longer fetches all its pictures while it opens. An update of a picture
// leaves the two attributes alone (a view that dropped and set them again
// would make ProseMirror read the node anew, again and again).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLImageElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
after(async () => {
  await win.happyDOM.close();
});

test("the editor's pictures are lazy and decode asynchronously, also after an update", async () => {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions, AnnotatedImage } = await import("../modules/document-model/document-schema");
  const { LAZY_IMAGE } = await import("../modules/documents/ui/image-view-node");
  const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
  const Y = await import("yjs");
  const Lazy = AnnotatedImage.configure({ HTMLAttributes: LAZY_IMAGE, resize: { enabled: true, directions: ["left", "right"], minWidth: 60, alwaysPreserveAspectRatio: true } });
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [...documentExtensions.filter((e) => e.name !== "image"), Lazy],
    content: '<p>a</p><img src="/api/files/one" alt="eins"><img src="/api/files/two">',
  });
  const images = [...element.querySelectorAll("img")];
  assert.equal(images.length, 2);
  for (const img of images) {
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("decoding"), "async");
  }
  // The document the server stores carries neither.
  const stored = new Y.Doc();
  Y.applyUpdate(stored, htmlState(editor.getHTML()));
  assert.match(stateHtml(stored), /<img src="\/api\/files\/one"/);
  assert.doesNotMatch(stateHtml(stored), /loading=|decoding=/);
  const changes: string[] = [];
  const watch = new MutationObserver((records) => {
    for (const r of records) if (r.type === "attributes") changes.push(String(r.attributeName));
  });
  watch.observe(element, { attributes: true, subtree: true });
  // An update of the picture (its alt text) keeps them.
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "image" && at < 0) at = pos;
  });
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...editor.state.doc.nodeAt(at)!.attrs, alt: "neu" }));
  const updated = element.querySelector("img")!;
  assert.equal(updated.getAttribute("alt"), "neu");
  assert.equal(updated.getAttribute("loading"), "lazy");
  assert.equal(updated.getAttribute("decoding"), "async");
  await win.happyDOM.waitUntilComplete();
  watch.disconnect();
  assert.ok(!changes.includes("loading") && !changes.includes("decoding"), `attributes changed: ${changes.join(", ")}`);
  editor.destroy();
});
