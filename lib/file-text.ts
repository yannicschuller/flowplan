import { contentSource } from "./storage";
import { isPagesName } from "./office-files";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { HttpError } from "./auth";
import { all, one, run } from "./db";
import { MAX_PDF_TEXT, pdfScanImages, pdfText } from "./pdf-text";
import { OFFICE_TYPES, officeKind, officeText } from "./office-text";
import { ocrImage, ocrSetup } from "./ocr";
import { fileTextInChild } from "./file-text-child";
import { turnedJpeg } from "./image-view-render";
import { leaderDuty } from "./cluster/leader";

const MAX_PDF_BYTES = 50 * 1024 * 1024,
  TIMEOUT = 30000;
const runtime = globalThis as typeof globalThis & {
  flowplanFileTextTimer?: ReturnType<typeof setInterval>;
  flowplanFileTextBusy?: boolean;
};

function withTimeout<T>(promise: Promise<T>, ms = TIMEOUT) {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// The first bytes of a file (a JPEG's orientation is in its header).
function readHead(path: string, bytes = 256 * 1024) {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(bytes);
    return head.subarray(0, readSync(fd, head, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

const OCR_TIMEOUT = 180000,
  MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ocrEnabled = () => process.env.FLOWPLAN_OCR !== "0";
const IMAGE_TYPES = ["image/png", "image/jpeg"];
// Office and image types are listed for the query; names catch Office
// files uploaded without a specific type.
const officeMimes = Object.keys(OFFICE_TYPES);

async function extract(file: { id: string; name: string; mime: string; content_key: string | null }, at?: string) {
  const path = at ?? (await contentSource(file));
  const size = statSync(path).size;
  const office = officeKind(file.mime, file.name);
  if (office) {
    if (size > MAX_PDF_BYTES) return { text: "", status: "too-large" };
    return {
      text: await withTimeout(officeText(readFileSync(path), office)),
      status: "ok",
    };
  }
  // Apple Numbers (#790): the cells of every sheet, read like the
  // spreadsheet preview (lib/sheet-numbers.ts, with its caps).
  if (/\.numbers$/i.test(file.name.trim())) {
    if (size > MAX_PDF_BYTES) return { text: "", status: "too-large" };
    const { numbersText } = await import("./sheet-numbers");
    return { text: await withTimeout(numbersText(readFileSync(path), MAX_PDF_TEXT)), status: "ok" };
  }
  // Apple Pages (#799): the body text, read like the Office preview
  // (lib/pages-reader.ts, with its caps).
  if (isPagesName(file.name)) {
    if (size > MAX_PDF_BYTES) return { text: "", status: "too-large" };
    const { pagesText } = await import("./pages-reader");
    return { text: await withTimeout(pagesText(readFileSync(path), MAX_PDF_TEXT)), status: "ok" };
  }
  if (IMAGE_TYPES.includes(file.mime)) {
    if (!ocrEnabled()) return { text: "", status: "skipped" };
    if (size > MAX_IMAGE_BYTES) return { text: "", status: "too-large" };
    // In the child process (#1054); here only when none starts.
    const text = await fileTextInChild<string>({ kind: "image", path, turned: turnedJpeg(readHead(path)), ocr: ocrSetup() }, OCR_TIMEOUT);
    if (text !== null) return { text, status: "ocr" };
    return {
      text: await withTimeout(ocrImage(readFileSync(path)), OCR_TIMEOUT),
      status: "ocr",
    };
  }
  if (size > MAX_PDF_BYTES) return { text: "", status: "too-large" };
  // The text layer and, for scans, the recognition of the pages in the
  // child process (#1054); here only when none starts.
  const done = await fileTextInChild<{ text: string; status: string }>(
    { kind: "pdf", path, ocr: ocrEnabled() ? ocrSetup() : null, maxPages: 20, ms: OCR_TIMEOUT },
    TIMEOUT + OCR_TIMEOUT + 10_000,
  );
  if (done) return done;
  const data = readFileSync(path);
  const text = await withTimeout(pdfText(data));
  if (text.trim().length >= 20 || !ocrEnabled()) return { text, status: "ok" };
  // Scanned documents: recognise the page images.
  const pages = await withTimeout(pdfScanImages(data), OCR_TIMEOUT);
  const recognised: string[] = [];
  const started = Date.now();
  for (const image of pages) {
    if (Date.now() - started > OCR_TIMEOUT) break;
    recognised.push(await withTimeout(ocrImage(image), OCR_TIMEOUT));
  }
  return {
    text: [text, ...recognised].join("\n").trim().slice(0, MAX_PDF_TEXT),
    status: pages.length ? "ocr" : "ok",
  };
}
// The text of an Office, Numbers or Pages file now (read_file,
// lib/mcp-read-file.ts): the stored one, or read here when the round has
// not come to a new file yet. null for other files.
export async function officeTextNow(file: { id: string; name: string; mime: string; content_key?: string | null }, path: string): Promise<string | null> {
  if (!officeKind(file.mime, file.name) && !/\.numbers$/i.test(file.name.trim()) && !isPagesName(file.name)) return null;
  const stored = await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", file.id);
  if (stored?.status === "ok") return stored.text;
  try {
    const { text, status } = await extract({ ...file, content_key: file.content_key ?? null }, path);
    if (status === "ok") return text;
  } catch {}
  throw new HttpError(422, "Der Text dieser Datei lässt sich nicht lesen; sie ist vielleicht beschädigt, geschützt oder zu groß.");
}
// Extracts text of PDFs, Office, Numbers and Pages files and images without a stored result;
// failures are stored too, so a broken file is not retried on every run.
export async function extractPendingFileTexts(limit = 5) {
  const pending = await all<{ id: string; name: string; mime: string; content_key: string | null; version: number }>(
    `SELECT f.id,f.name,f.mime,f.content_key,f.version FROM files f LEFT JOIN file_texts t ON t.file_id=f.id
     WHERE t.file_id IS NULL AND f.deleted_at IS NULL AND (f.mime IN (${["application/pdf", ...IMAGE_TYPES, ...officeMimes].map(() => "?").join(",")})
       OR lower(f.name) LIKE '%.docx' OR lower(f.name) LIKE '%.xlsx' OR lower(f.name) LIKE '%.pptx'
       OR lower(f.name) LIKE '%.odt' OR lower(f.name) LIKE '%.ods' OR lower(f.name) LIKE '%.odp'
       OR lower(f.name) LIKE '%.numbers' OR lower(f.name) LIKE '%.pages')
     LIMIT ?`,
    "application/pdf",
    ...IMAGE_TYPES,
    ...officeMimes,
    limit,
  );
  for (const file of pending) {
    let text = "",
      status = "ok";
    try {
      ({ text, status } = await extract(file));
    } catch (error) {
      status = "error";
      console.error(
        `Text extraction failed for file ${file.id}:`,
        (error as Error).message,
      );
    }
    // The file may have been deleted meanwhile, or replaced by a new version
    // (#1659), whose text the next round reads; then nothing is stored.
    await run(
      "INSERT INTO file_texts(file_id,text,status) SELECT id,?,? FROM files WHERE id=? AND version=? ON CONFLICT DO NOTHING",
      text.slice(0, MAX_PDF_TEXT),
      status,
      file.id,
      file.version,
    );
  }
  return pending.length;
}

export function startFileTextWorker() {
  if (runtime.flowplanFileTextTimer) return;
  const tick = () => leaderDuty("file-text", round);
  const round = async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (runtime.flowplanFileTextBusy) return;
    runtime.flowplanFileTextBusy = true;
    try {
      while (await extractPendingFileTexts()) {}
    } catch (error) {
      console.error("PDF text extraction failed", error);
    } finally {
      runtime.flowplanFileTextBusy = false;
    }
  };
  runtime.flowplanFileTextTimer = setInterval(() => void tick(), 10000);
  runtime.flowplanFileTextTimer.unref();
  void tick();
}
