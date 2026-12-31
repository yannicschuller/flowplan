// A picture stored without alternative text (imports, the API, documents
// from before) froze the tab when its document opened: the live file names
// (components/file-live-names.ts, #1143) set alt="" on the drawn picture;
// the placeholder's image view (components/image-placeholder-view.ts)
// answered "not ignored" for that change, so ProseMirror read the picture
// anew from the screen (alt null → ""), drew it again without it, and the
// names set it again – without end. The view now leaves such changes to
// ProseMirror's default for a view without content: ignored.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLImageElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia", "CustomEvent", "Event"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
after(async () => {
  await win.happyDOM.close();
});
// No network in the test: the live names are asked for and not answered.
globalThis.fetch = (async () => new Response(JSON.stringify({ names: {} }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;

async function open(html: string, resize: boolean, use?: (editor: import("@tiptap/core").Editor, element: InstanceType<typeof win.HTMLElement>) => void) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const Y = await import("yjs");
  const { documentExtensions, AnnotatedImage } = await import("../lib/document-schema");
  const { htmlState } = await import("../lib/document-server");
  const { handlesWhileEditable, viewedImageNodeView, viewedImageNodeViews } = await import("../components/image-view-node");
  const { imagePlaceholderView } = await import("../components/image-placeholder-view");
  const { commentMarkedNodeView } = await import("../lib/inline-comment-plugin");
  const { LiveFileNames } = await import("../components/file-live-names");
  // As components/editor.tsx draws pictures.
  const Image = AnnotatedImage.extend({
    addNodeView() {
      const render = this.parent?.();
      const size = this.options.resize && this.options.resize.enabled ? this.options.resize : false;
      return handlesWhileEditable(viewedImageNodeViews(
        imagePlaceholderView(render ? commentMarkedNodeView(render, "img") : null),
        commentMarkedNodeView(viewedImageNodeView(size && { directions: size.directions as never, minWidth: size.minWidth }, this.options.HTMLAttributes), "img"),
      ));
    },
  }).configure({ allowBase64: false, resize: { enabled: true, directions: ["left", "right"], minWidth: 60, alwaysPreserveAspectRatio: true } });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  let changes = 0;
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    editable: resize,
    extensions: [...documentExtensions.filter((e) => e.name !== "image"), Image, LiveFileNames, Collaboration.configure({ document: doc })],
    onTransaction: ({ transaction }) => {
      if (!transaction.docChanged) return;
      // Stop a loop instead of hanging the test.
      if (++changes > 20 && !editor.isDestroyed) editor.destroy();
    },
  });
  const settled = changes;
  await new Promise((done) => setTimeout(done, 300));
  if (!editor.isDestroyed) use?.(editor, element as never);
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

// The handles were made or left out once, when the document opened (#1991).
test("a picture opened for reading gets its handles once one writes, and loses them again", async () => {
  await open(`<p>Oben</p><img src="${src}"><img src="${src}?rotate=90" data-rotate="90">`, false, (editor, element) => {
    const handles = () => element.querySelectorAll("[data-resize-handle]").length;
    assert.equal(element.querySelectorAll("img").length, 2);
    assert.equal(handles(), 0);
    editor.setEditable(true);
    assert.equal(handles(), 4);
    editor.setEditable(false);
    assert.equal(handles(), 0);
  });
  await open(`<img src="${src}">`, true, (_editor, element) => assert.equal(element.querySelectorAll("[data-resize-handle]").length, 2));
});
