// A picture stored without alternative text (imports, the API, documents
// from before) froze the tab when its document opened: the live file names
// (modules/files/ui/file-live-names.ts, #1143) set alt="" on the drawn picture;
// the placeholder's image view (modules/documents/ui/image-placeholder-view.ts)
// answered "not ignored" for that change, so ProseMirror read the picture
// anew from the screen (alt null → ""), drew it again without it, and the
// names set it again – without end. The view now leaves such changes to
// ProseMirror's default for a view without content: ignored.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

// No network in the test: the live names are asked for and not answered.
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: { beforeAsyncRequest: async ({ window }) => new window.Response(JSON.stringify({ names: {} }), { status: 200, headers: { "Content-Type": "application/json" } }) } } },
});
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLImageElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia", "CustomEvent", "Event"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
for (const [key, value] of Object.entries({ fetch: win.fetch.bind(win) })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(async () => {
  await win.happyDOM.close();
});
async function open(html: string, resize: boolean) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const Y = await import("yjs");
  const { documentExtensions, AnnotatedImage } = await import("../modules/document-model/document-schema");
  const { htmlState } = await import("../modules/document-model/document-server");
  const { viewedImageNodeView, viewedImageNodeViews } = await import("../modules/documents/ui/image-view-node");
  const { imagePlaceholderView } = await import("../modules/documents/ui/image-placeholder-view");
  const { commentMarkedNodeView } = await import("../modules/comments/inline-comment-plugin");
  const { LiveFileNames } = await import("../modules/files/ui/file-live-names");
  // As modules/screens/ui/editor.tsx draws pictures.
  const Image = AnnotatedImage.extend({
    addNodeView() {
      const render = this.parent?.();
      const size = this.options.resize && this.options.resize.enabled ? this.options.resize : false;
      return viewedImageNodeViews(
        imagePlaceholderView(render ? commentMarkedNodeView(render, "img") : null),
        commentMarkedNodeView(viewedImageNodeView(size && { directions: size.directions, minWidth: size.minWidth }, this.options.HTMLAttributes), "img"),
      );
    },
  }).configure({ allowBase64: false, resize: resize ? { enabled: true, directions: ["left", "right"], minWidth: 60, alwaysPreserveAspectRatio: true } : false });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const element = document.createElement("div");
  document.body.appendChild(element);
  let changes = 0;
  const editor = new Editor({
    element,
    extensions: [...documentExtensions.filter((e) => e.name !== "image"), Image, LiveFileNames, Collaboration.configure({ document: doc })],
    onTransaction: ({ transaction }) => {
      if (!transaction.docChanged) return;
      // Stop a loop instead of hanging the test.
      if (++changes > 20 && !editor.isDestroyed) editor.destroy();
    },
  });
  const settled = changes;
  await new Promise((done) => setTimeout(done, 300));
  const result = { extra: changes - settled, json: editor.isDestroyed ? null : editor.getJSON(), element };
  if (!editor.isDestroyed) editor.destroy();
  element.remove();
  return result;
}

const src = "/api/files/11111111-1111-4111-8111-111111111111";
for (const resize of [true, false])
  test(`a picture without alternative text opens without the document changing (${resize ? "editable" : "read only"})`, async () => {
    for (const html of [`<p>Oben</p><img src="${src}"><p>Unten</p>`, `<p>Oben</p><img src="${src}?rotate=90" data-rotate="90"><p>Unten</p>`, `<p>Oben</p><img src="${src}" alt="Bild"><p>Unten</p>`]) {
      const opened = await open(html, resize);
      assert.equal(opened.extra, 0, `no edits after opening: ${html}`);
      const image = opened.json?.content?.find((n) => n.type === "image");
      assert.equal(image?.attrs?.alt ?? null, /alt="Bild"/.test(html) ? "Bild" : null, "the stored alternative text stays as it was");
    }
  });
