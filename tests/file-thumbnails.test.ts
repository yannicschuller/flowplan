// Files cells with "Zellen umbrechen" (#1311): the images of a cell as
// thumbnails whose size follows the column's width, the other files as
// chips, and a click on a thumbnail opens the viewer with all of the cell's
// images to page through (components/file-thumbnails.tsx,
// lib/file-thumbnails.ts, lib/file-image-group.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  matchMedia: win.matchMedia.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { FILE_THUMB_MAX, FILE_THUMB_MIN, MAX_CELL_THUMBS, fileThumbSize, fileThumbsWidth, splitCellFiles } = await import("../lib/file-thumbnails");
const { fileImageGroup, isViewableImage } = await import("../lib/file-image-group");
const { FileThumbnails } = await import("../components/file-thumbnails");
const { FileImageHost, fileImageAt } = await import("../components/file-image-viewer");

const file = (n: number) => `/api/files/0b7c2a8e-4c1d-4e5f-9a6b-1c2d3e4f5a${String(n).padStart(2, "0")}`;
const t = (_de: string, en: string) => en;

test("the thumbnails follow the column's width: two to four in a row, 48 to 160 px", () => {
  // The default column (180 px, 155 px of room): two of 74 px.
  assert.equal(fileThumbsWidth(180), 155);
  assert.equal(fileThumbSize(180), 74);
  // Wider: three, then four in a row, never bigger than the maximum.
  assert.equal(fileThumbSize(400), 121);
  assert.equal(fileThumbSize(600), 139);
  assert.equal(fileThumbSize(800), FILE_THUMB_MAX);
  assert.equal(fileThumbSize(5000), FILE_THUMB_MAX, "the room stops growing with the widest column");
  // Narrow: one per row at the minimum.
  assert.equal(fileThumbSize(80), FILE_THUMB_MIN);
  assert.equal(fileThumbSize(Number.NaN), FILE_THUMB_MIN);
  for (let width = 80; width <= 800; width += 7) {
    const size = fileThumbSize(width);
    assert.ok(size >= FILE_THUMB_MIN && size <= FILE_THUMB_MAX, `${width}: ${size}`);
    const perRow = Math.max(1, Math.min(4, Math.floor((fileThumbsWidth(width) + 6) / (size + 6))));
    assert.ok(perRow * size + (perRow - 1) * 6 <= Math.max(fileThumbsWidth(width), size), `${width}: they fit`);
    assert.ok(width < 200 || perRow >= 2, `${width}: at least two in a row`);
  }
});

test("images become thumbnails (at most 12), the other files stay chips", () => {
  const files = [
    { url: file(1), name: "front.jpg", image: true },
    { url: file(2), name: "offer.pdf", image: false },
    ...Array.from({ length: 13 }, (_, i) => ({ url: file(10 + i), name: `angle-${i}.png`, image: true })),
  ];
  const split = splitCellFiles(files);
  assert.equal(split.images.length, MAX_CELL_THUMBS);
  assert.equal(split.hidden, 2);
  assert.deepEqual(split.others.map((f) => f.name), ["offer.pdf"]);
  assert.equal(split.all.length, 14, "the viewer pages through all of them");
  assert.deepEqual(split.all[0], { src: file(1), alt: "front.jpg" });
  assert.equal(isViewableImage("image/webp"), true);
  assert.equal(isViewableImage("image/heic"), false, "served as a download: a chip");
});

test("the group of a thumbnail: only this instance's files, and only when it holds the image", () => {
  const json = JSON.stringify([{ src: file(1), alt: "a.png" }, { src: "https://example.com/x.png", alt: "x" }, { src: file(2) }, 7]);
  assert.deepEqual(fileImageGroup(json, file(2)), { items: [{ src: file(1), alt: "a.png" }, { src: file(2), alt: "" }], index: 1 });
  assert.equal(fileImageGroup(json, file(3)), null);
  assert.equal(fileImageGroup("{broken", file(1)), null);
  assert.equal(fileImageGroup(JSON.stringify({ src: file(1) }), file(1)), null);
  assert.equal(fileImageGroup(null, file(1)), null);
});

test("rendered: square, lazy thumbnails sized by a custom property, chips after them", () => {
  const html = renderToStaticMarkup(
    React.createElement(FileThumbnails, {
      files: [
        { url: file(1), name: "front.jpg", image: true },
        { url: file(2), name: "offer.pdf", image: false },
      ],
      columnWidth: 400,
      t,
      chip: (f) => React.createElement("span", { key: f.url, className: "file-chip" }, f.name),
    }),
  );
  assert.match(html, /class="file-thumbs"/);
  assert.match(html, /--file-thumb:121px/);
  assert.match(html, /<a class="file-thumb" href="\/api\/files\/[^"]+" target="_blank" rel="noreferrer noopener" aria-label="front.jpg" title="front.jpg" data-file-image="">/);
  assert.match(html, /<img src="[^"]+" alt="" loading="lazy" decoding="async" width="121" height="121"\/>/);
  // The pictures themselves stay with the viewer: a thumbnail asks for the
  // server's small version.
  assert.match(html, /<img src="\/api\/files\/[0-9a-f-]{36}\?small=480"/);
  assert.match(html, /href="\/api\/files\/[0-9a-f-]{36}"/);
  assert.match(html, /<span class="file-chip">offer.pdf<\/span>/);
  // Without images: only the chips, as before.
  const plain = renderToStaticMarkup(
    React.createElement(FileThumbnails, {
      files: [{ url: file(2), name: "offer.pdf", image: false }],
      columnWidth: 180,
      t,
      chip: (f) => React.createElement("span", { key: f.url, className: "file-chip" }, f.name),
    }),
  );
  assert.equal(plain, '<span class="file-cell"><span class="file-chip">offer.pdf</span></span>');
});

test("a click on a thumbnail opens the viewer at that image, with all of the cell's images", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(FileImageHost)));
  const cell = document.createElement("td");
  document.body.append(cell);
  const cellRoot = createRoot(cell);
  const files = Array.from({ length: 14 }, (_, i) => ({ url: file(i), name: `angle-${i}.jpg`, image: true }));
  await act(async () => cellRoot.render(React.createElement(FileThumbnails, { files, columnWidth: 180, t, chip: () => null })));
  const thumbs = cell.querySelectorAll<HTMLAnchorElement>("a.file-thumb");
  assert.equal(thumbs.length, MAX_CELL_THUMBS);
  assert.equal(cell.querySelector(".file-thumbs-more")?.textContent, "+2");
  const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  const found = fileImageAt({ ...plain, target: thumbs[2] });
  assert.equal(found?.alt, "angle-2.jpg", "its name from its label");
  assert.equal(found?.index, 2);
  assert.equal(found?.items.length, 14);

  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  await act(async () => void thumbs[2].dispatchEvent(event));
  assert.equal(event.defaultPrevented, true, "no tab");
  const viewer = document.querySelector(".image-viewer");
  assert.ok(viewer, "the viewer is open");
  assert.equal(viewer!.querySelector("img")!.getAttribute("src"), file(2));
  assert.equal(viewer!.querySelector(".expand-viewer-count")?.textContent?.replace(/\s+/g, ""), "3/14");
  const next = [...document.querySelectorAll<HTMLButtonElement>(".image-viewer button")].find((b) => ["Next", "Weiter"].includes(b.getAttribute("aria-label") || ""));
  await act(async () => void next!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
  assert.equal(document.querySelector(".image-viewer img")!.getAttribute("src"), file(3), "the next image");
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.ok(document.querySelector(".image-viewer") === null, "closed");

  await act(async () => cellRoot.unmount());
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

// The thumbnails' rules apply only inside a cell's .file-thumbs: the class
// .file-thumb alone is also the 32 px image of a file in the Files editor
// (components/cell-input.tsx), which the unscoped rules of #1311 made 72 px
// with a frame.
test("the thumbnails' styles do not reach the Files editor's image", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(",").map((x) => x.trim()), body: m[2] }));
  const thumbRules = rules.filter((r) => r.body.includes("--file-thumb") || r.selectors.some((x) => /\.file-thumb(?![\w-])/.test(x)));
  assert.ok(thumbRules.some((r) => r.body.includes("var(--file-thumb")), "the sized thumbnail rule");
  for (const r of thumbRules) {
    for (const selector of r.selectors) {
      if (!/\.file-thumb(?![\w-])/.test(selector)) continue;
      // The editor's own rule, and the cell's scoped ones.
      if (selector === ".file-thumb") assert.match(r.body, /width:\s*32px/, "only the editor's 32 px rule stands alone");
      else assert.match(selector, /\.file-thumbs \.file-thumb/, selector);
    }
  }
});
