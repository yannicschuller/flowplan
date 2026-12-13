// A short-lived child process for the native-heavy part of the file texts
// (#1054, started by modules/files/file-text-child.ts): pdf.js for a PDF's text layer
// and its scanned pages, Tesseract for the text recognition and sharp for
// turning a phone photo upright. Tesseract's WebAssembly memory grows to
// the largest picture it read and never shrinks, and the allocator keeps
// what sharp and pdf.js freed – in the server process that stayed for good
// (a 37-megapixel photo: +600 MB). Here it all goes back to the system when
// this process ends: IDLE_MS after its last job, or with the server.
//
// One job at a time over the IPC channel (advanced serialisation):
//   { id, kind: "image", path, turned, ocr }       → { id, value: text }
//   { id, kind: "pdf", path, ocr, maxPages, ms }   → { id, value: { text, status } }
//   { id, error } on failure.
// `ocr`: { languages, dir } (modules/files/ocr.ts), or null when OCR is off.
// Plain JavaScript that Node.js runs as it is (copied into the standalone
// build with modules/platform/workers/*.mjs, next.config.ts).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MAX_PDF_TEXT, pdfScanImages, pdfText } from "./pdf-core.mjs";

const IDLE_MS = Number(process.env.FLOWPLAN_FILE_TEXT_IDLE_MS) || 30_000;
const MAX_INPUT_PIXELS = 100_000_000;

let idle = null;
let busy = 0;
function arm() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    if (!busy) process.exit(0);
  }, IDLE_MS);
}
// The server went away: so does this process.
process.on("disconnect", () => process.exit(0));

let tesseract = null;
function recogniser(ocr) {
  tesseract ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    // Its worker thread loads the LSTM core (tesseract-worker.mjs).
    const worker = await createWorker(ocr.languages, 1, {
      langPath: ocr.dir,
      cachePath: ocr.dir,
      gzip: true,
      workerPath: fileURLToPath(new URL("./tesseract-worker.mjs", import.meta.url)),
      logger: () => undefined,
      errorHandler: () => undefined,
    });
    // As modules/files/ocr.ts: Chinese without a space between every character.
    if (ocr.languages.includes("chi_sim")) await worker.setParameters({ preserve_interword_spaces: "1" });
    return worker;
  })();
  return tesseract.catch((error) => {
    tesseract = null;
    throw error;
  });
}
const clean = (text) =>
  text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
async function recognise(ocr, image) {
  const { data } = await (await recogniser(ocr)).recognize(image);
  return clean(data.text);
}

let sharp = null;
async function loadSharp() {
  let m;
  try {
    m = await import("sharp");
  } catch {
    return null;
  }
  const s = m.default ?? m;
  s.cache(false);
  s.concurrency(1);
  return s;
}
// A turned JPEG upright (Tesseract ignores the EXIF orientation); without
// sharp, or for a picture it cannot read, as it is.
async function upright(bytes) {
  sharp ??= loadSharp();
  const s = await sharp;
  if (!s) return bytes;
  try {
    return await s(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate().jpeg({ quality: 90 }).toBuffer();
  } catch {
    return bytes;
  }
}

async function image({ path, turned, ocr }) {
  const bytes = readFileSync(path);
  return await recognise(ocr, turned ? await upright(bytes) : bytes);
}
async function pdf({ path, ocr, maxPages, ms }) {
  const data = readFileSync(path);
  const text = await pdfText(data);
  if (text.trim().length >= 20 || !ocr) return { text, status: "ok" };
  const started = Date.now();
  const pages = await pdfScanImages(data, maxPages);
  const recognised = [];
  for (const page of pages) {
    if (Date.now() - started > ms) break;
    recognised.push(await recognise(ocr, page));
  }
  return { text: [text, ...recognised].join("\n").trim().slice(0, MAX_PDF_TEXT), status: pages.length ? "ocr" : "ok" };
}

process.on("message", async (job) => {
  if (!job) return;
  const { id } = job;
  if (!Number.isFinite(id) && !Number.isNaN(id) && id !== Infinity && id !== -Infinity) return;
  busy++;
  if (idle) clearTimeout(idle);
  let answer;
  try {
    answer = { id: job.id, value: job.kind === "image" ? await image(job) : job.kind === "pdf" ? await pdf(job) : null };
  } catch (error) {
    answer = { id: job.id, error: error instanceof Error ? error.message : String(error) };
  }
  busy--;
  try {
    process.send(answer);
  } catch {}
  arm();
});
process.send({ ready: true, pid: process.pid });
arm();
