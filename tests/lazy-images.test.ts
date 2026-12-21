// Pictures in the editor load when they come near the screen and decode off
// the main thread (components/image-view-node.ts lazyImages): a long
// document no longer fetches all its pictures while it opens.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLImageElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
after(async () => {
  await win.happyDOM.close();
});

test("the editor's pictures are lazy and decode asynchronously, also after an update", async () => {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions, AnnotatedImage } = await import("../lib/document-schema");
  const { lazyImages } = await import("../components/image-view-node");
  const Lazy = AnnotatedImage.extend({
    addNodeView() {
      const render = this.parent?.();
      return render ? lazyImages(render) : null;
    },
  }).configure({ resize: { enabled: true, directions: ["left", "right"], minWidth: 60, alwaysPreserveAspectRatio: true } });
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions.filter((e) => e.name !== "image"), Lazy],
    content: '<p>a</p><img src="/api/files/one" alt="eins"><img src="/api/files/two">',
  });
  const images = [...element.querySelectorAll("img")];
  assert.equal(images.length, 2);
  for (const img of images) {
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("decoding"), "async");
  }
  // The stored document carries neither.
  assert.doesNotMatch(editor.getHTML(), /loading=|decoding=/);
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
  editor.destroy();
});
