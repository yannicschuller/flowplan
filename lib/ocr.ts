import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { PLAIN_VIEW } from "./image-view";
import { drawImageView, turnedJpeg } from "./image-view-render";
import { workerDir } from "./pdf-text";

// Text recognition for scanned PDFs and images. The language data ships
// with the app and is never downloaded at runtime: German, English, French,
// Simplified Chinese and Korean. FLOWPLAN_OCR_LANGS chooses the languages that are
// loaded, e.g. "fra,eng" or "chi_sim,eng"; the first one is the main
// language. Every extra language costs memory and time per page (Chinese
// most: about 100 MB more), so the default stays German and English.
export const OCR_LANGUAGES = ["deu", "eng", "fra", "chi_sim", "kor"] as const;
type Language = (typeof OCR_LANGUAGES)[number];
const DEFAULT_LANGUAGES: Language[] = ["deu", "eng"];
const isLanguage = (value: string): value is Language =>
  (OCR_LANGUAGES as readonly string[]).includes(value);
// Unknown codes are ignored (they also name files); nothing valid left
// means the default.
export function ocrLanguages(setting = process.env.FLOWPLAN_OCR_LANGS): Language[] {
  const chosen = [
    ...new Set(
      (setting || "")
        .split(/[,+\s]+/)
        .map((code) => code.trim().toLowerCase())
        .filter(isLanguage),
    ),
  ];
  return chosen.length ? chosen : DEFAULT_LANGUAGES;
}
type Worker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;
const runtime = globalThis as typeof globalThis & {
  flowplanOcr?: Promise<Worker>;
  flowplanOcrIdle?: ReturnType<typeof setTimeout>;
  flowplanOcrBusy?: number;
};
// Tesseract's WebAssembly memory grows to the largest picture it read and
// never shrinks (#1054: +600 MB after a 37-megapixel photo, for as long as
// the worker lived). The file texts recognise in a child process
// (lib/file-text-child.ts); here, where the worker runs in the server
// process, it ends this long after its last recognition.
export const OCR_IDLE_MS = 30_000;
function languageDir(languages: Language[]) {
  const dir = resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data", "ocr");
  mkdirSync(dir, { recursive: true });
  // Bundlers rewrite require.resolve, so the packages are found through the
  // app's node_modules (the same layout in development and standalone).
  // Not traced from here (the tracing would take the packages' folders
  // whole, the unused 4.0.0_best_int models too): next.config.ts lists
  // the files.
  for (const lang of languages) {
    const target = join(dir, `${lang}.traineddata.gz`);
    if (existsSync(target)) continue;
    copyFileSync(
      join(
        /*turbopackIgnore: true*/ process.cwd(),
        "node_modules",
        "@tesseract.js-data",
        lang,
        "4.0.0",
        `${lang}.traineddata.gz`,
      ),
      target,
    );
  }
  return dir;
}
async function worker() {
  runtime.flowplanOcr ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    const languages = ocrLanguages();
    const dir = languageDir(languages);
    const workerScript = join(workerDir(), "tesseract-worker.mjs");
    const ocr = await createWorker(languages, 1, {
      langPath: dir,
      cachePath: dir,
      gzip: true,
      // Its worker thread loads the LSTM core: tesseract.js's own loads the
      // legacy one, missing in the standalone build (tesseract-worker.mjs).
      ...(existsSync(workerScript) ? { workerPath: workerScript } : {}),
      logger: () => undefined,
      errorHandler: () => undefined,
    });
    // Tesseract treats every Chinese character as a word and puts a space
    // between them ("发 票 编 号"), and splits Korean words ("서 울 특별시",
    // "2026 년"); with this setting spaces only stand where
    // the page has a gap. Latin text is unchanged (ocrImage collapses runs
    // of spaces), but the default languages keep Tesseract's own behaviour.
    if (languages.includes("chi_sim") || languages.includes("kor"))
      await ocr.setParameters({ preserve_interword_spaces: "1" });
    return ocr;
  })();
  try {
    return await runtime.flowplanOcr;
  } catch (error) {
    runtime.flowplanOcr = undefined;
    throw error;
  }
}
// A phone photo is read upright (#804): Tesseract ignores the EXIF
// orientation, so a turned JPEG is drawn upright first.
export async function uprightImage(image: Buffer) {
  if (!turnedJpeg(image)) return image;
  return (await drawImageView(image, "image/jpeg", PLAIN_VIEW))?.bytes ?? image;
}
export async function ocrImage(image: Buffer) {
  if (runtime.flowplanOcrIdle) clearTimeout(runtime.flowplanOcrIdle);
  runtime.flowplanOcrBusy = (runtime.flowplanOcrBusy ?? 0) + 1;
  try {
    const { data } = await (await worker()).recognize(await uprightImage(image));
    return data.text
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } finally {
    runtime.flowplanOcrBusy = (runtime.flowplanOcrBusy ?? 1) - 1;
    if (!runtime.flowplanOcrBusy) {
      runtime.flowplanOcrIdle = setTimeout(() => {
        if (!runtime.flowplanOcrBusy) void stopOcrWorker().catch(() => {});
      }, OCR_IDLE_MS);
      runtime.flowplanOcrIdle.unref?.();
    }
  }
}
// Whether a Tesseract worker runs in this process (tests).
export const ocrWorkerRunning = () => !!runtime.flowplanOcr;
async function stopOcrWorker() {
  if (runtime.flowplanOcrIdle) clearTimeout(runtime.flowplanOcrIdle);
  const current = runtime.flowplanOcr;
  runtime.flowplanOcr = undefined;
  if (current) await (await current).terminate();
}
// Ends the recognition here and in the file texts' child process.
export async function stopOcr() {
  (await import("./file-text-child")).stopFileTextChild();
  await stopOcrWorker();
}
// What the child process needs to recognise as this process would: the
// languages and the folder of their data (copied there on first use).
export function ocrSetup(): { languages: string[]; dir: string } {
  const languages = ocrLanguages();
  return { languages, dir: languageDir(languages) };
}
