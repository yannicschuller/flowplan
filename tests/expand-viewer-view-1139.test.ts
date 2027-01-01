// The viewer of images shows a cropped, turned or mirrored picture as the
// page does (#1139, #804): the view from an image's attributes or a cover's
// fragment, the size zoom and fit work on (90°/270° swap width and height),
// and the file's placement in the frame, the same as in the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { fitView, imageItem, imageViewOf, opensOriginal, viewedContent, viewAttributesOf } from "../lib/expand-viewer";
import { PLAIN_VIEW, viewPlacement } from "../lib/image-view";

test("the view: from the attributes, else from the address's fragment", () => {
  assert.deepEqual(imageViewOf("/api/files/a", { rotate: "90", crop: null, flip: null }), {
    src: "/api/files/a",
    view: { crop: null, rotate: 90, flipH: false, flipV: false },
  });
  assert.deepEqual(imageViewOf("/api/files/a", { flip: "hv" }).view, { crop: null, rotate: 0, flipH: true, flipV: true });
  // A cover keeps it in the fragment; the original is loaded without it.
  assert.deepEqual(imageViewOf("/api/files/c#crop=0.1,0.2,0.5,0.5&rotate=270"), {
    src: "/api/files/c",
    view: { crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, rotate: 270, flipH: false, flipV: false },
  });
  // A view in the query is drawn by the server already: not again.
  assert.deepEqual(imageViewOf("/api/files/c?crop=0.1,0.2,0.5,0.5&rotate=90"), { src: "/api/files/c?crop=0.1,0.2,0.5,0.5&rotate=90", view: PLAIN_VIEW });
  // Another fragment stays part of the address.
  assert.deepEqual(imageViewOf("/x.png#top"), { src: "/x.png#top", view: PLAIN_VIEW });
  // Plain: nothing.
  assert.deepEqual(imageViewOf("/api/files/a", { crop: null, rotate: null, flip: null }), { src: "/api/files/a", view: PLAIN_VIEW });
});

test("the item: with its view only when it has one, `src` the original", () => {
  assert.deepEqual(imageItem({ src: "/api/files/a", alt: "a.png" }), { kind: "image", src: "/api/files/a", alt: "a.png", title: "a.png" });
  assert.deepEqual(imageItem({ src: "/api/files/a#rotate=90&flip=h", alt: "a", title: "Titel" }), {
    kind: "image",
    src: "/api/files/a",
    alt: "a",
    title: "Titel",
    view: { crop: null, rotate: 90, flipH: true, flipV: false },
  });
});

test("“Open original”: of files decrypted here only raster pictures, never an SVG or an unknown type", () => {
  const blob = "blob:https://flowplan.test/1";
  for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]) assert.equal(opensOriginal(imageItem({ src: blob, alt: "a", mime }) as { src: string }), true, mime);
  for (const mime of ["image/svg+xml", "IMAGE/SVG+XML; charset=utf-8", "text/html", "application/pdf", "application/octet-stream", "", undefined])
    assert.equal(opensOriginal(imageItem({ src: blob, alt: "a.png", mime }) as { src: string }), false, String(mime));
  assert.equal(opensOriginal({ src: "BLOB:https://flowplan.test/1", mime: "image/svg+xml" }), false);
  // The server's own files keep it: they come with its headers.
  assert.equal(opensOriginal(imageItem({ src: "/api/files/a", alt: "a.svg" }) as { src: string }), true);
});

test("the shown size: turned by a quarter, width and height change places; a crop is its part", () => {
  const natural = { width: 4000, height: 3000 };
  assert.deepEqual(viewedContent(natural).size, natural);
  assert.deepEqual(viewedContent(natural, { ...PLAIN_VIEW, rotate: 90 }).size, { width: 3000, height: 4000 });
  assert.deepEqual(viewedContent(natural, { ...PLAIN_VIEW, rotate: 180 }).size, natural);
  assert.deepEqual(viewedContent(natural, { ...PLAIN_VIEW, rotate: 270 }).size, { width: 3000, height: 4000 });
  assert.deepEqual(viewedContent(natural, { ...PLAIN_VIEW, flipH: true }).size, natural);
  // Cropped after turning: relative to the upright picture.
  assert.deepEqual(viewedContent(natural, { crop: { x: 0, y: 0.5, w: 0.5, h: 0.5 }, rotate: 90, flipH: false, flipV: false }).size, { width: 1500, height: 2000 });
});

test("fitting a turned picture: a sideways photo upright fits by its new height", () => {
  const stage = { width: 1200, height: 1000 };
  const natural = { width: 4000, height: 3000 };
  // Unturned: limited by the width (1200 / 4000).
  assert.equal(fitView(viewedContent(natural).size, stage).scale, 0.3);
  // Turned: 3000 × 4000, limited by the height (1000 / 4000), centred.
  const turned = fitView(viewedContent(natural, { ...PLAIN_VIEW, rotate: 90 }).size, stage);
  assert.deepEqual(turned, { scale: 0.25, x: 225, y: 0 });
});

test("the placement in the frame is the page's", () => {
  const natural = { width: 4000, height: 3000 };
  // Without a view the file fills the frame.
  assert.deepEqual(viewedContent(natural).placement, { x: 0.5, y: 0.5, w: 1, h: 1, rotate: 0, sx: 1, sy: 1 });
  // Turned: the file's width lies along the frame's height (4000 / 3000 of its width).
  const turned = { ...PLAIN_VIEW, rotate: 90 as const };
  const p = viewedContent(natural, turned).placement;
  assert.equal(p.rotate, 90);
  assert.equal(p.w, Math.round((4000 / 3000) * 10000) / 10000);
  assert.equal(p.h, Math.round((3000 / 4000) * 10000) / 10000);
  // Same as lib/image-view-dom.ts places it in the page (turned aspect 3000 / 4000).
  const view = { crop: { x: 0.25, y: 0, w: 0.5, h: 1 }, rotate: 270 as const, flipH: true, flipV: false };
  assert.deepEqual(viewedContent(natural, view).placement, viewPlacement(view, 3000 / 4000));
  assert.equal(viewedContent(natural, view).placement.sx, -1);
});

test("a document's image opens with the view it has in the page", async () => {
  const win = new Window({ url: "https://flowplan.test/" });
  Object.assign(globalThis, {
    window: win,
    EventTarget: win.EventTarget,
    document: win.document,
    HTMLElement: win.HTMLElement,
    HTMLImageElement: win.HTMLImageElement,
    Element: win.Element,
    Node: win.Node,
    CustomEvent: win.CustomEvent,
  });
  const { collectExpandItems, expandableImage } = await import("../lib/expand-items");
  const { showImageViews } = await import("../lib/image-view-dom");
  document.body.innerHTML = `
    <div class="document-editor">
      <img id="t" src="/api/files/t" alt="quer.jpg" data-rotate="90" data-flip="h" width="300" height="400">
      <img id="p" src="/api/files/p" alt="">
      <img id="s" src="/api/files/s" alt="" data-crop="0,0,0.5,0.5">
    </div>`;
  const size = (id: string, natural: [number, number], shown: [number, number]) => {
    const img = document.getElementById(id) as unknown as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: natural[0] });
    Object.defineProperty(img, "naturalHeight", { value: natural[1] });
    Object.defineProperty(img, "complete", { value: true });
    img.getBoundingClientRect = () => ({ width: shown[0], height: shown[1] }) as DOMRect;
  };
  size("t", [4000, 3000], [300, 400]);
  size("p", [800, 600], [400, 300]);
  // 300 × 200 cut to 150 × 100 and shown at that size: nothing to gain.
  size("s", [300, 200], [150, 100]);
  const root = document.querySelector(".document-editor") as HTMLElement;
  // Read-only pages box the images with a view (lib/document-html.ts).
  showImageViews(root);
  for (const id of ["t", "s"]) {
    const box = document.getElementById(id)!.parentElement!;
    assert.ok(box.classList.contains("fp-view"));
    box.getBoundingClientRect = () => (id === "t" ? { width: 300, height: 400 } : { width: 150, height: 100 }) as DOMRect;
  }
  assert.deepEqual(viewAttributesOf(document.getElementById("t")!), { crop: null, rotate: "90", flip: "h" });
  assert.equal(expandableImage(document.getElementById("s") as unknown as HTMLImageElement), false, "a small crop at its natural size");
  const { items } = collectExpandItems(root);
  assert.deepEqual(items, [
    { kind: "image", src: "/api/files/t", alt: "quer.jpg", title: "quer.jpg", view: { crop: null, rotate: 90, flipH: true, flipV: false } },
    { kind: "image", src: "/api/files/p", alt: "", title: "" },
  ]);
});
