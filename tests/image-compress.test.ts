// Pictures made smaller before they are uploaded (lib/image-compress.ts): a
// photo with markings drawn on it goes the same way as any other photo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compressImage, markedPicture } from "../lib/image-compress";

// What the browser draws: sizes only. `webp`: whether it writes WebP.
let webp = true,
  alpha = 255,
  written = 400 * 1024;
const drawn: { width: number; height: number; type: string }[] = [];
Object.assign(globalThis, {
  createImageBitmap: async () => ({ width: 4032, height: 3024, close() {} }),
  document: {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(alpha) }) }),
      toBlob(done: (blob: Blob) => void, type: string) {
        const as = type === "image/webp" && !webp ? "image/png" : type;
        drawn.push({ width: this.width, height: this.height, type: as });
        done(new Blob([new Uint8Array(written)], { type: as }));
      },
    }),
  },
});
const canvas = (size: number, type = "image/png") => new Blob([new Uint8Array(size)], { type });

test("a marked photo is uploaded small, under the name of the format it has", async () => {
  const file = await markedPicture(canvas(9 * 1024 * 1024), "IMG_0815.jpeg");
  assert.equal(file.type, "image/webp");
  assert.equal(file.name, "IMG_0815-markiert.webp");
  assert.equal(file.size, written);
  assert.deepEqual(drawn.pop(), { width: 2560, height: 1920, type: "image/webp" });
});

test("where the browser writes no WebP: a JPEG, and a transparent picture stays PNG", async () => {
  webp = false;
  try {
    const photo = await markedPicture(canvas(9 * 1024 * 1024), "foto.png");
    assert.deepEqual([photo.type, photo.name], ["image/jpeg", "foto-markiert.jpg"]);
    alpha = 0;
    const logo = await markedPicture(canvas(9 * 1024 * 1024), "logo.png");
    assert.deepEqual([logo.type, logo.name, logo.size], ["image/png", "logo-markiert.png", 9 * 1024 * 1024]);
  } finally {
    webp = true;
    alpha = 255;
  }
});

test("a file that would hardly get smaller stays as it is, with its name", async () => {
  written = 8.5 * 1024 * 1024;
  try {
    const file = await markedPicture(canvas(9 * 1024 * 1024, "image/jpeg"), null);
    assert.deepEqual([file.type, file.name, file.size], ["image/jpeg", "bild-markiert.jpg", 9 * 1024 * 1024]);
  } finally {
    written = 400 * 1024;
  }
  const gif = new File([new Uint8Array(1024 * 1024)], "a.gif", { type: "image/gif" });
  assert.equal(await compressImage(gif), gif, "an animation is not touched");
});
