// A child process for one job (lib/pdf-pages.ts, #1932): the text of some
// pages of a PDF, or the pages drawn as pictures. pdf.js reads the file,
// @napi-rs/canvas (pdf.js's own optional dependency) draws it. A process of
// its own: what the drawing takes goes back to the system, and a broken or
// hostile file ends this process, never the server.
//
// One job over the IPC channel (advanced serialisation):
//   { path, kind: "text", from, count, maxChars }
//     → { value: { total, pages: [{ page, text }] } }
//   { path, kind: "pictures", from, count, width }
//     → { value: { total, pages: [{ page, width, height, bytes }] } }
//   { error: "password" | "broken" | "canvas" } on failure.
// Plain JavaScript that Node.js runs as it is (copied into the standalone
// build with lib/workers/*.mjs, next.config.ts).
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// Longer than wide by more than this: drawn smaller (a till receipt, a plan).
const MAX_HEIGHT = 3000;
const JPEG_QUALITY = 85;
const root = dirname(dirname(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.mjs"))));
const folder = (name) => `${join(root, name)}/`;

async function open(path, pictures) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(await readFile(path)),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    enableXfa: false,
    verbosity: 0,
    ...(pictures ? { standardFontDataUrl: folder("standard_fonts"), cMapUrl: folder("cmaps"), cMapPacked: true, wasmUrl: folder("wasm") } : {}),
  });
  return { doc: await task.promise, mode: pdfjs.AnnotationMode.ENABLE };
}
async function text(page) {
  const content = await page.getTextContent();
  return content.items
    .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}
async function picture(doc, page, mode, width) {
  const natural = page.getViewport({ scale: 1 });
  const scale = Math.min(width / natural.width, MAX_HEIGHT / natural.height);
  const viewport = page.getViewport({ scale });
  const w = Math.max(1, Math.round(viewport.width)),
    h = Math.max(1, Math.round(viewport.height));
  let target;
  try {
    target = doc.canvasFactory.create(w, h);
  } catch {
    throw Object.assign(new Error("canvas"), { reason: "canvas" });
  }
  await page.render({ canvas: target.canvas, viewport, background: "#ffffff", annotationMode: mode }).promise;
  return { width: w, height: h, bytes: await target.canvas.encode("jpeg", JPEG_QUALITY) };
}
async function run({ path, kind, from, count, maxChars, width }) {
  const { doc, mode } = await open(path, kind === "pictures");
  const pages = [];
  let length = 0;
  for (let n = from; n <= Math.min(doc.numPages, from + count - 1); n++) {
    const page = await doc.getPage(n);
    if (kind === "pictures") pages.push({ page: n, ...(await picture(doc, page, mode, width)) });
    else {
      const found = await text(page);
      // The first page always, cut if it has to be; the next only whole.
      if (pages.length && length + found.length > maxChars) break;
      pages.push({ page: n, text: found.slice(0, maxChars), ...(found.length > maxChars ? { cut: true } : {}) });
      length += found.length;
    }
    page.cleanup();
  }
  return { total: doc.numPages, pages };
}

process.on("disconnect", () => process.exit(0));
process.once("message", async (job) => {
  let answer;
  try {
    answer = { value: await run(job) };
  } catch (error) {
    answer = { error: error?.reason ?? (error?.name === "PasswordException" ? "password" : "broken") };
  }
  process.send(answer, () => process.exit(0));
});
