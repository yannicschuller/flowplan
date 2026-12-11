// Tesseract's worker thread (the `workerPath` of lib/ocr.ts and
// file-text-child.mjs): tesseract.js's own Node.js worker script
// (tesseract.js/src/worker-script/node/index.js) with one change, the core
// it loads. tesseract.js 7's Node.js getCore takes the "LSTM only" flag it
// is given for an OEM number, so it always loaded a core with the legacy
// engine (tesseract-core-relaxedsimd etc.), whatever the OEM: 3.4 MB more
// WebAssembly per worker, and not in the standalone build at all
// (next.config.ts ships only the LSTM cores) – "Cannot find module
// 'tesseract.js-core/tesseract-core-relaxedsimd'". Here the flag picks the
// core: the LSTM one for OEM 1 (all Flowplan asks for).
// Plain JavaScript that Node.js runs as it is (copied into the standalone
// build with lib/workers/*.mjs, next.config.ts).
import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";

const require = createRequire(import.meta.url);
const worker = require("tesseract.js/src/worker-script");
const gunzip = require("tesseract.js/src/worker-script/node/gunzip");
const cache = require("tesseract.js/src/worker-script/node/cache");
const { relaxedSimd, simd } = require("wasm-feature-detect");

// The core's file name: tesseract-core[-relaxedsimd|-simd][-lstm].
export async function coreName(lstmOnly) {
  const variant = (await relaxedSimd()) ? "-relaxedsimd" : (await simd()) ? "-simd" : "";
  return `tesseract.js-core/tesseract-core${variant}${lstmOnly ? "-lstm" : ""}`;
}

// The language data (4.0.0) also holds the legacy engine's settings, which
// the LSTM core does not know: one "Warning: Parameter not found: …" per
// setting and language at every start. Those are left out of the log.
const printErr = (line) => {
  if (!String(line).startsWith("Warning: Parameter not found:")) console.error(line);
};

let core = null;
async function getCore(lstmOnly, _corePath, res) {
  if (!core) {
    res.progress({ status: "loading tesseract core", progress: 0 });
    const factory = require(await coreName(lstmOnly !== false));
    core = (options) => factory({ printErr, ...options });
    res.progress({ status: "loading tesseract core", progress: 1 });
  }
  return core;
}

if (parentPort) {
  parentPort.on("message", (packet) => {
    worker.dispatchHandlers(packet, (message) => parentPort.postMessage(message));
  });
  worker.setAdapter({ getCore, gunzip, fetch: globalThis.fetch, ...cache });
}
