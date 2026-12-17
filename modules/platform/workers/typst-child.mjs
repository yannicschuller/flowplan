// A short-lived child process that turns Typst into a PDF (#1205, started by
// modules/import-export/typst-pdf.ts): the Typst compiler (typst.ts, WebAssembly) with the
// fonts Flowplan ships, nothing else. It reads no file and no address of
// its own accord: the document and its pictures come in memory with the
// job, and the compiler's file access ends there (a Typst `read` or
// `image` of anything else is refused), Typst packages are not available.
// The server ends this process when a job takes too long or the process
// grows beyond its memory limit, and it ends by itself IDLE_MS after its
// last job; what the compiler took goes back to the system then.
//
// One job at a time over the IPC channel (advanced serialisation):
//   { id, main, files: [[path, bytes], …], images: [path, …] }
//     → { id, value: { pdf, pages, warnings, broken } }
// `images`: the pictures to check first – one Typst cannot read (a damaged
// file) would stop the whole document, so each is tried on its own and the
// ones that fail are named in the document's `#let fp-broken = ()` line,
// which shows them as placeholders.
//   { id, error: { message, diagnostics } } when it does not compile.
// Plain JavaScript that Node.js runs as it is (copied into the standalone
// build with modules/platform/workers/*.mjs, next.config.ts).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const IDLE_MS = 60_000;
// The fonts (lib/typst-fonts.ts says which families they are): Typst's own
// text, math and code fonts and Liberation Sans (the metrics of Helvetica
// and Arial) from pdf.js.
const FONTS = [
  ["@typst-wasm", "fonts", "dist", "files", "LibertinusSerif-Regular.otf"],
  ["@typst-wasm", "fonts", "dist", "files", "LibertinusSerif-Bold.otf"],
  ["@typst-wasm", "fonts", "dist", "files", "LibertinusSerif-Italic.otf"],
  ["@typst-wasm", "fonts", "dist", "files", "LibertinusSerif-BoldItalic.otf"],
  ["@typst-wasm", "fonts", "dist", "files", "NewCMMath-Regular.otf"],
  ["@typst-wasm", "fonts", "dist", "files", "DejaVuSansMono.ttf"],
  ["@typst-wasm", "fonts", "dist", "files", "DejaVuSansMono-Bold.ttf"],
  ["pdfjs-dist", "standard_fonts", "LiberationSans-Regular.ttf"],
  ["pdfjs-dist", "standard_fonts", "LiberationSans-Bold.ttf"],
  ["pdfjs-dist", "standard_fonts", "LiberationSans-Italic.ttf"],
  ["pdfjs-dist", "standard_fonts", "LiberationSans-BoldItalic.ttf"],
];
// Noto Sans CJK SC and TC, Regular and Bold (#1207): Chinese text, and
// Japanese kana (no Korean Hangul in these subsets). The Docker image ships them in vendor/fonts/
// noto-cjk (Dockerfile, stage "cjkfonts"); elsewhere (local development,
// tests) they are left out when missing, or taken from
// FLOWPLAN_CJK_FONT_DIR.
const CJK_FONTS = ["NotoSansSC-Regular.otf", "NotoSansSC-Bold.otf", "NotoSansTC-Regular.otf", "NotoSansTC-Bold.otf"];
const cjkDir = process.env.FLOWPLAN_CJK_FONT_DIR || join(process.cwd(), "vendor", "fonts", "noto-cjk");
const cjkFonts = () => CJK_FONTS.map((name) => join(cjkDir, name)).filter((path) => existsSync(path));
// Noto Sans Devanagari, Regular and Bold (#1251): Hindi (and the other
// languages in Devanagari). The Docker image ships them in vendor/fonts/
// noto-devanagari (Dockerfile, stage "devanagarifonts"); elsewhere they are
// left out when missing, or taken from FLOWPLAN_DEVANAGARI_FONT_DIR.
const DEVANAGARI_FONTS = ["NotoSansDevanagari-Regular.otf", "NotoSansDevanagari-Bold.otf"];
const devanagariDir = process.env.FLOWPLAN_DEVANAGARI_FONT_DIR || join(process.cwd(), "vendor", "fonts", "noto-devanagari");
const devanagariFonts = () => DEVANAGARI_FONTS.map((name) => join(devanagariDir, name)).filter((path) => existsSync(path));
// The packages, from the working directory (the server's, as for the
// other worker scripts, modules/files/pdf-text.ts workerDir).
const modules = join(process.cwd(), "node_modules");

// The compiler's own console lines (a refused file, the old init
// signature) are no news for the server's log.
const quiet = /deprecated parameters for the initialization function|AccessModel|read_all failure/;
for (const level of ["log", "warn", "error", "info"]) {
  const original = console[level];
  console[level] = (...args) => {
    if (!args.some((arg) => quiet.test(String(arg)))) original(...args);
  };
}

let idle = null;
let busy = 0;
function arm() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    if (!busy) process.exit(0);
  }, IDLE_MS);
}
process.on("disconnect", () => process.exit(0));

let compiler = null;
function load() {
  compiler ??= (async () => {
    const { createTypstCompiler } = await import("@myriaddreamin/typst.ts/compiler");
    const { loadFonts } = await import("@myriaddreamin/typst.ts/options.init");
    const fonts = [...FONTS.map((parts) => join(modules, ...parts)), ...cjkFonts(), ...devanagariFonts()].map((path) => new Uint8Array(readFileSync(path)));
    const instance = createTypstCompiler();
    await instance.init({
      getModule: () => readFileSync(join(modules, "@myriaddreamin", "typst-ts-web-compiler", "pkg", "typst_ts_web_compiler_bg.wasm")),
      // Only these fonts: no font download, no system fonts.
      beforeBuild: [loadFonts(fonts, { assets: false })],
    });
    return instance;
  })();
  return compiler.catch((error) => {
    compiler = null;
    throw error;
  });
}

// "/Count n" of the page tree: the number of pages.
function pageCount(pdf) {
  const text = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString("latin1");
  const match = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/.exec(text);
  return match ? Number(match[1] || match[2]) : 0;
}
const short = (diagnostics) =>
  (Array.isArray(diagnostics) ? diagnostics : []).slice(0, 20).map((d) => ({ severity: String(d.severity || ""), message: String(d.message || "").slice(0, 500), range: String(d.range || ""), path: String(d.path || "") }));

const BROKEN = "#let fp-broken = ()";
async function compile({ main, files, images }) {
  const typst = await load();
  typst.resetShadow();
  try {
    for (const [path, bytes] of files || []) typst.mapShadow(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    // The line may also be in a library the document imports (a PDF
    // template's /flowplan.typ, #1206).
    const library = (files || []).find(([path, bytes]) => path.endsWith(".typ") && Buffer.from(bytes).includes(BROKEN));
    const broken = [];
    if (Array.isArray(images) && (main.includes(BROKEN) || library))
      for (const path of images) {
        typst.addSource("/check.typ", `#image(${JSON.stringify(String(path))})`);
        // An image Typst cannot read fails the check: it is listed as broken.
        const check = await typst.compile({ mainFilePath: "/check.typ", format: 1, diagnostics: "full" }).catch((error) => ({ result: null, error }));
        if (!check?.result) broken.push(String(path));
      }
    if (broken.length) {
      const list = `#let fp-broken = (${broken.map((path) => JSON.stringify(path)).join(", ")},)`;
      main = main.replace(BROKEN, list);
      if (library) typst.mapShadow(library[0], new TextEncoder().encode(Buffer.from(library[1]).toString("utf8").replace(BROKEN, list)));
    }
    typst.addSource("/main.typ", main);
    // 1: CompileFormatEnum.pdf.
    const result = await typst.compile({ mainFilePath: "/main.typ", format: 1, diagnostics: "full" });
    const diagnostics = short(result.diagnostics);
    if (!result.result) {
      const error = new Error(diagnostics.find((d) => d.severity === "error")?.message || "Typst");
      error.diagnostics = diagnostics;
      throw error;
    }
    return { pdf: result.result, pages: pageCount(result.result), warnings: diagnostics.filter((d) => d.severity !== "error").length, broken };
  } finally {
    // Nothing of this document stays for the next one: its files and the
    // compiler's caches.
    typst.resetShadow();
    await typst.reset().catch((error) => console.warn("Typst: reset failed", error));
  }
}

process.on("message", async (job) => {
  if (!job || !Number.isInteger(job.id)) return;
  busy++;
  if (idle) clearTimeout(idle);
  let answer;
  try {
    answer = { id: job.id, value: await compile(job) };
  } catch (error) {
    answer = { id: job.id, error: { message: error instanceof Error ? error.message : String(error), diagnostics: error?.diagnostics || [] } };
  }
  busy--;
  try {
    process.send(answer);
  } catch {}
  arm();
});
process.send({ ready: true, pid: process.pid });
arm();
