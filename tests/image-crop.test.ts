// Cropped, turned and mirrored pictures (#804): the stored attributes, the
// math the browser (CSS) and the server (sharp) share, the exports and the
// EXIF orientation of photos on the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-image-crop-"));
process.env.APP_URL = "https://flowplan.example.test";
const {
  PLAIN_VIEW,
  exportImageSource,
  flipView,
  isPlainView,
  moveCrop,
  normalCrop,
  parseCrop,
  pixelCrop,
  ratioCrop,
  resizeCrop,
  rotateView,
  sameView,
  splitViewSource,
  viewAspect,
  viewAttrs,
  viewOf,
  viewPlacement,
  viewSource,
} = await import("../modules/shared/image-view");
type ImageView = import("../modules/shared/image-view").ImageView;
const { drawImageView, exportPicture, turnedJpeg } = await import("../modules/files/image-view-render");
const { cleanHtml, htmlJson, htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { coverSchema, imageFileId } = await import("../modules/ui/page-appearance");
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { exportDocx, imageSize } = await import("../modules/import-export/export-docx");
const { exportEpub } = await import("../modules/import-export/export-epub");
const { exportPrintHtml } = await import("../modules/import-export/export-pdf");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { fileResponse, withViewSlot } = await import("../modules/files/file-response");
const { computePlaceholder } = await import("../modules/files/image-placeholders");
const { uprightImage } = await import("../modules/files/ocr");

// A picture of four colours: red top left, green top right, blue bottom
// left, white bottom right (40 × 20).
const QUADRANTS = { tl: [255, 0, 0], tr: [0, 255, 0], bl: [0, 0, 255], br: [255, 255, 255] } as const;
type Colour = keyof typeof QUADRANTS;
async function quadrants(format: "png" | "jpeg" = "png", orientation?: number) {
  const raw = Buffer.alloc(40 * 20 * 3);
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 40; x++) {
      const c = QUADRANTS[`${y < 10 ? "t" : "b"}${x < 20 ? "l" : "r"}`];
      raw.set(c, (y * 40 + x) * 3);
    }
  const image = sharp(raw, { raw: { width: 40, height: 20, channels: 3 } });
  if (format === "jpeg") return await (orientation ? image.withMetadata({ orientation }) : image).jpeg({ quality: 100 }).toBuffer();
  return await image.png().toBuffer();
}
// The quadrant a colour is closest to.
function colourOf(rgb: ArrayLike<number>): Colour {
  let best: Colour = "tl",
    distance = Infinity;
  for (const name of ["tl", "tr", "bl", "br"] as const) {
    const c = QUADRANTS[name];
    const d = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2;
    if (d < distance) [best, distance] = [name, d];
  }
  return best;
}
async function colourAt(bytes: Buffer, u: number, v: number) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const x = Math.min(info.width - 1, Math.floor(u * info.width)),
    y = Math.min(info.height - 1, Math.floor(v * info.height));
  return colourOf(data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3));
}
// What the CSS shows at (u, v) of the box (modules/files/image-view-dom.ts, app/
// globals.css): the inverse of translate(-50%, -50%) scale(sx, sy)
// rotate(r) around the image's centre, as a share of the image.
function cssColourAt(view: ImageView, width: number, height: number, u: number, v: number): Colour {
  const turned = view.rotate % 180 !== 0;
  const ow = turned ? height : width,
    oh = turned ? width : height;
  const p = viewPlacement(view, ow / oh);
  const c = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  const bw = c.w * ow,
    bh = c.h * oh;
  let dx = (u - p.x) * bw,
    dy = (v - p.y) * bh;
  dx /= p.sx;
  dy /= p.sy;
  const a = (-view.rotate * Math.PI) / 180;
  const lx = dx * Math.cos(a) - dy * Math.sin(a),
    ly = dx * Math.sin(a) + dy * Math.cos(a);
  const ix = lx / (p.w * bw) + 0.5,
    iy = ly / (p.h * bh) + 0.5;
  assert.ok(ix > -0.01 && ix < 1.01 && iy > -0.01 && iy < 1.01, `inside the picture: ${ix}, ${iy}`);
  return `${iy < 0.5 ? "t" : "b"}${ix < 0.5 ? "l" : "r"}`;
}

test("image attributes: only valid crops, turns and mirrorings are stored, and they survive Yjs", () => {
  const html = cleanHtml(
    '<img src="/api/files/00000000-0000-4000-8000-000000000000" data-crop="0.1,0.2,0.5,0.4" data-rotate="90" data-flip="h" width="200" height="160">' +
      '<img src="/x.png" data-crop="1,1,2,javascript:" data-rotate="45" data-flip="x">',
  );
  assert.match(html, /data-crop="0\.1,0\.2,0\.5,0\.4"/);
  assert.match(html, /data-rotate="90"/);
  assert.match(html, /data-flip="h"/);
  assert.equal((html.match(/data-crop="/g) || []).length, 1);
  assert.equal((html.match(/data-rotate="/g) || []).length, 1);
  assert.equal((html.match(/data-flip="/g) || []).length, 1);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, htmlState(html));
    const stored = stateHtml(doc);
    assert.match(stored, /data-crop="0\.1,0\.2,0\.5,0\.4"/);
    assert.match(stored, /data-rotate="90"/);
    assert.match(stored, /data-flip="h"/);
  } finally {
    doc.destroy();
  }
  const json = JSON.stringify(htmlJson(html));
  assert.match(json, /"crop":"0\.1,0\.2,0\.5,0\.4"/);
  assert.match(json, /"rotate":90/);
  assert.match(json, /"flip":"h"/);
  // The whole picture is no crop.
  assert.equal(parseCrop("0,0,1,1"), null);
  assert.equal(parseCrop("0.5,0.5,0.9,0.9")!.w, 0.5);
  assert.equal(normalCrop({ x: -1, y: 0, w: 0.001, h: 0.5 })!.w, 0.02);
  assert.deepEqual(viewAttrs(PLAIN_VIEW), { crop: null, rotate: null, flip: null });
  assert.ok(isPlainView(viewOf({ crop: "nonsense", rotate: "12", flip: "" })));
});

test("crop math: turning and mirroring keep the same part of the picture", () => {
  const view: ImageView = { crop: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, rotate: 0, flipH: true, flipV: false };
  let turned = view;
  for (let i = 0; i < 4; i++) turned = rotateView(turned, 1);
  assert.ok(sameView(turned, view), "four quarter turns change nothing");
  assert.ok(sameView(rotateView(rotateView(view, 1), -1), view));
  assert.ok(sameView(flipView(flipView(view, "v"), "v"), view));
  // A quarter turn clockwise: the crop's left edge becomes its top.
  assert.deepEqual(rotateView({ ...PLAIN_VIEW, crop: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } }, 1).crop, { x: 0.4, y: 0.1, w: 0.4, h: 0.3 });
  // One mirroring changes its axis with a quarter turn.
  const once = rotateView({ ...PLAIN_VIEW, flipH: true }, 1);
  assert.equal(once.flipH, false);
  assert.equal(once.flipV, true);
  assert.equal(viewAspect(40, 20, { ...PLAIN_VIEW, rotate: 90 }), 0.5);
  assert.equal(viewAspect(40, 20, { ...PLAIN_VIEW, crop: { x: 0, y: 0, w: 0.5, h: 1 } }), 1);
  assert.deepEqual(pixelCrop({ ...PLAIN_VIEW, rotate: 90, crop: { x: 0.5, y: 0, w: 0.5, h: 0.5 } }, 40, 20), { left: 10, top: 0, width: 10, height: 20 });
});

test("crop math: handles keep the opposite side, a fixed ratio and the picture's bounds", () => {
  const rect = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
  // Free: the right edge out, never beyond the picture.
  assert.deepEqual(resizeCrop(rect, "e", 0.1, 0, null, 2), { x: 0.2, y: 0.2, w: 0.5, h: 0.4 });
  assert.equal(resizeCrop(rect, "e", 5, 0, null, 2).w, 0.8);
  // The top left corner in: the bottom right corner stays.
  const corner = resizeCrop(rect, "nw", 0.1, 0.1, null, 2);
  assert.ok(Math.abs(corner.x + corner.w - 0.6) < 1e-9 && Math.abs(corner.y + corner.h - 0.6) < 1e-9);
  // 1:1 on a picture twice as wide as high: h = 2 · w (as shares).
  const square = resizeCrop(rect, "se", 0.1, 0, 1, 2);
  assert.ok(Math.abs(square.h - 2 * square.w) < 1e-9);
  assert.ok(square.y + square.h <= 1 + 1e-9);
  const ratio = ratioCrop(rect, 16 / 9, 2);
  assert.ok(Math.abs((ratio.w * 2) / ratio.h - 16 / 9) < 1e-9);
  assert.ok(ratio.x >= 0 && ratio.y >= 0 && ratio.x + ratio.w <= 1 + 1e-9 && ratio.y + ratio.h <= 1 + 1e-9);
  // Never smaller than the least crop.
  assert.ok(resizeCrop(rect, "w", 1, 0, null, 2).w >= 0.02);
  assert.deepEqual(moveCrop(rect, 1, -1), { x: 0.6, y: 0, w: 0.4, h: 0.4 });
});

test("the view in addresses: covers keep it as the fragment, exports ask the server with the query", () => {
  const fid = "00000000-0000-4000-8000-000000000000";
  const view: ImageView = { crop: { x: 0.25, y: 0, w: 0.5, h: 1 }, rotate: 270, flipH: false, flipV: true };
  const cover = viewSource(`/api/files/${fid}`, view, "#");
  assert.equal(cover, `/api/files/${fid}#crop=0.25,0,0.5,1&rotate=270&flip=v`);
  assert.equal(imageFileId(cover), fid);
  assert.ok(coverSchema.safeParse(cover).success);
  assert.ok(!coverSchema.safeParse(`/api/files/${fid}#evil`).success);
  assert.ok(sameView(splitViewSource(cover).view, view));
  assert.equal(splitViewSource(cover).src, `/api/files/${fid}`);
  assert.equal(splitViewSource("https://example.org/a.png?x=1").src, "https://example.org/a.png?x=1");
  assert.equal(exportImageSource({ src: `/api/files/${fid}`, crop: "0.25,0,0.5,1", rotate: 270, flip: "v" }), `/api/files/${fid}?crop=0.25,0,0.5,1&rotate=270&flip=v`);
  assert.equal(exportImageSource({ src: "https://example.org/a.png", rotate: 90 }), "https://example.org/a.png");
});

test("the server draws what the browser shows, for every turn, mirroring and crop", async () => {
  const png = await quadrants();
  const crops = [null, { x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.25, w: 0.5, h: 0.75 }];
  for (const rotate of [0, 90, 180, 270] as const)
    for (const flipH of [false, true])
      for (const flipV of [false, true])
        for (const crop of crops) {
          const view: ImageView = { crop, rotate, flipH, flipV };
          const drawn = await drawImageView(png, "image/png", view);
          assert.ok(drawn, "drawn");
          const size = { width: Math.round((rotate % 180 ? 20 : 40) * (crop?.w ?? 1)), height: Math.round((rotate % 180 ? 40 : 20) * (crop?.h ?? 1)) };
          assert.deepEqual({ width: drawn.width, height: drawn.height }, size, JSON.stringify(view));
          for (const [u, v] of [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]])
            assert.equal(await colourAt(drawn.bytes, u, v), cssColourAt(view, 40, 20, u, v), `${JSON.stringify(view)} at ${u},${v}`);
        }
  // A quarter turn clockwise: blue (bottom left) comes to the top left.
  const right = await drawImageView(png, "image/png", { ...PLAIN_VIEW, rotate: 90 });
  assert.equal(await colourAt(right!.bytes, 0.2, 0.2), "bl");
  assert.equal(await drawImageView(Buffer.from("<svg/>"), "image/svg+xml", { ...PLAIN_VIEW, rotate: 90 }), null);
});

test("EXIF orientation: exports, OCR and placeholders read phone photos upright", async () => {
  // Orientation 6: stored on its side, shown turned a quarter clockwise.
  const photo = await quadrants("jpeg", 6);
  assert.ok(turnedJpeg(photo));
  assert.deepEqual(imageSize(photo), { width: 40, height: 20 }, "the stored frame");
  const upright = await exportPicture(photo, "image/jpeg", PLAIN_VIEW);
  assert.ok(upright);
  assert.deepEqual(imageSize(upright.bytes), { width: 20, height: 40 });
  assert.ok(!turnedJpeg(upright.bytes));
  assert.equal(await colourAt(upright.bytes, 0.2, 0.2), "bl");
  assert.equal(await exportPicture(await quadrants("jpeg"), "image/jpeg", PLAIN_VIEW), null, "an upright photo goes along unchanged");
  const read = await uprightImage(photo);
  assert.deepEqual(imageSize(read), { width: 20, height: 40 });
  const placeholder = await computePlaceholder(photo);
  assert.deepEqual(placeholder && { width: placeholder.width, height: placeholder.height }, { width: 20, height: 40 });
});

// ---- The exports ----
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await person("Fotografin");
const wid = await createWorkspace(owner.id, "Bilder");
const space = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Alben" })).id;
const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Urlaub", kind: "document" })).id;
const png = await quadrants();
const fid = id();
mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), png);
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, "farben.png", "image/png", png.length, owner.id);
// Turned a quarter clockwise (20 × 40), its right half: 10 × 40, red over green.
const html = `<p>Vorher</p><img src="/api/files/${fid}" alt="Farben" data-crop="0.5,0,0.5,1" data-rotate="90" width="100" height="400"><p>Nachher</p>`;
await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
await run("UPDATE pages SET cover=? WHERE id=?", `/api/files/${fid}#crop=0,0,0.5,1`, pageId);

test("exports show cropped and turned pictures as they are shown; the file stays the original", async () => {
  const docx = await readExportZip((await exportDocx(owner, { pageId })).bytes);
  const media = [...docx.entries()].filter(([name]) => name.startsWith("word/media/"));
  // The cover (left half, 20 × 20) and the block (10 × 40).
  const sizes = media.map(([, bytes]) => imageSize(bytes));
  assert.deepEqual(sizes.sort((a, b) => a!.width - b!.width), [{ width: 10, height: 40 }, { width: 20, height: 20 }]);
  const block = media.find(([, bytes]) => imageSize(bytes)!.width === 10)![1];
  // Turned clockwise, the top left (red) comes to the top right, the top
  // right (green) to the bottom right.
  assert.equal(await colourAt(block, 0.5, 0.2), "tl");
  assert.equal(await colourAt(block, 0.5, 0.8), "tr");

  const epub = await readExportZip((await exportEpub(owner, { pageId })).bytes);
  const pictures = [...epub.keys()].filter((name) => name.startsWith("OEBPS/images/"));
  assert.equal(pictures.length, 2);
  assert.ok(pictures.every((name) => name.includes(`${fid}-`)), "drawn pictures get their own names");

  const print = (await exportPrintHtml(owner, { pageId })).html;
  assert.match(print, new RegExp(`<img src="/api/files/${fid}\\?crop=0\\.5,0,0\\.5,1&amp;rotate=90"`));

  const markdown = await readExportZip((await exportMarkdown(owner, { pageId, format: "zip", includeSubpages: false })).bytes);
  const assets = [...markdown.entries()].filter(([name]) => name.includes("assets/"));
  assert.equal(assets.length, 2);
  assert.deepEqual(assets.map(([, bytes]) => imageSize(bytes)).sort((a, b) => a!.width - b!.width), [{ width: 10, height: 40 }, { width: 20, height: 20 }]);
  const single = await exportMarkdown(owner, { pageId, format: "markdown", includeSubpages: false });
  assert.match(Buffer.from(single.bytes).toString("utf8"), new RegExp(`/api/files/${fid}\\?crop=0\\.5,0,0\\.5,1&rotate=90`));

  // The address the print view loads: the drawn picture; without a view the file.
  const file = { id: fid, name: "farben.png", mime: "image/png" };
  const drawn = await fileResponse(new Request(`https://x.test/api/files/${fid}?crop=0.5,0,0.5,1&rotate=90`), file);
  assert.equal(drawn.headers.get("content-type"), "image/png");
  assert.deepEqual(imageSize(Buffer.from(await drawn.arrayBuffer())), { width: 10, height: 40 });
  const original = await fileResponse(new Request(`https://x.test/api/files/${fid}`), file);
  assert.ok(Buffer.from(await original.arrayBuffer()).equals(png));
});

test("views of a turned phone photo: the same as of the upright picture, drawn in one pass", async () => {
  const photo = await quadrants("jpeg", 6);
  const upright = (await exportPicture(photo, "image/jpeg", PLAIN_VIEW))!.bytes;
  for (const rotate of [0, 90, 180, 270] as const)
    for (const flipH of [false, true])
      for (const flipV of [false, true]) {
        const view: ImageView = { crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 }, rotate, flipH, flipV };
        const [a, b] = [await drawImageView(photo, "image/jpeg", view), await drawImageView(upright, "image/jpeg", view)];
        assert.ok(a && b);
        assert.deepEqual([a.width, a.height], [b.width, b.height], JSON.stringify(view));
        for (const [u, v] of [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]) assert.equal(await colourAt(a.bytes, u, v), await colourAt(b.bytes, u, v), `${JSON.stringify(view)} at ${u},${v}`);
      }
  assert.equal(await drawImageView(await quadrants(), "image/png", { ...PLAIN_VIEW, rotate: 90 }, 799), null, "over the limit: not drawn");
});

test("views asked for in a request: large pictures go out as they are, a few are drawn at a time", async () => {
  // About 41 megapixels, one colour (small as a PNG).
  const big = await sharp({ create: { width: 6400, height: 6400, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
  const bigId = id();
  writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", bigId), big);
  const answer = await fileResponse(new Request(`https://x.test/api/files/${bigId}?rotate=90`), { id: bigId, name: "gross.png", mime: "image/png" });
  assert.ok(Buffer.from(await answer.arrayBuffer()).equals(big), "the original");

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const busy = Array.from({ length: 10 }, () => withViewSlot(() => held));
  await assert.rejects(
    fileResponse(new Request(`https://x.test/api/files/${fid}?rotate=90`), { id: fid, name: "farben.png", mime: "image/png" }),
    (error: { status?: number }) => error.status === 503,
  );
  release();
  await Promise.all(busy);
  const drawn = await fileResponse(new Request(`https://x.test/api/files/${fid}?rotate=90`), { id: fid, name: "farben.png", mime: "image/png" });
  assert.deepEqual(imageSize(Buffer.from(await drawn.arrayBuffer())), { width: 20, height: 40 });
});
