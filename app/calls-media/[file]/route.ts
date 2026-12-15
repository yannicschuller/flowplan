// The camera effects and the stronger noise suppression of calls, in the
// browser (modules/calls/ui/segmenter.ts, modules/calls/ui/noise.ts): their
// WebAssembly and loaders, served unchanged from their packages – from
// Flowplan's own origin, never from a CDN, and only when someone switches
// an effect or the noise suppression on.
//   MediaPipe Tasks Vision (@mediapipe/tasks-vision, Apache-2.0): the
//     person segmentation's runtime (about 15 MB, 4 MB compressed);
//   RNNoise (@sapphi-red/web-noise-suppressor, MIT; RNNoise BSD-3-Clause):
//     the AudioWorklet's module and its WebAssembly (with and without SIMD).
// The model itself is in public/call-effects. Not part of the offline copy
// (modules/offline/offline-assets-server.ts lists the build's files only). The Content
// Security Policy needs nothing new: same-origin scripts the page adds and
// 'wasm-unsafe-eval' (proxy.ts).
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
const JS = "text/javascript; charset=utf-8";
const WASM = "application/wasm";
const FILES = {
  "vision_wasm_internal.js": { path: ["@mediapipe", "tasks-vision", "wasm", "vision_wasm_internal.js"], type: JS },
  "vision_wasm_internal.wasm": { path: ["@mediapipe", "tasks-vision", "wasm", "vision_wasm_internal.wasm"], type: WASM },
  "rnnoise-worklet.js": { path: ["@sapphi-red", "web-noise-suppressor", "dist", "rnnoise", "workletProcessor.js"], type: JS },
  "rnnoise.wasm": { path: ["@sapphi-red", "web-noise-suppressor", "dist", "rnnoise.wasm"], type: WASM },
  "rnnoise_simd.wasm": { path: ["@sapphi-red", "web-noise-suppressor", "dist", "rnnoise_simd.wasm"], type: WASM },
};
const isServedFile = (name: string): name is keyof typeof FILES => Object.hasOwn(FILES, name);

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const entry = isServedFile(file) ? FILES[file] : null;
  if (!entry) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(join(process.cwd(), "node_modules", ...entry.path));
    return new Response(body, {
      headers: { "Content-Type": entry.type, "Cache-Control": "public, max-age=604800", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
