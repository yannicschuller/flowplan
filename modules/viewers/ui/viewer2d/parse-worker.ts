// Reads a DXF or DWG drawing in a Web Worker so the page stays responsive
// (#384): DXF with dxf-parser (MIT, modules/viewers/drawing-dxf.ts), DWG with
// LibreDWG compiled to WebAssembly (@mlightcad/libredwg-web, GPL-3.0,
// modules/viewers/drawing-dwg.ts). LibreDWG is not bundled: its files are served from
// Flowplan's own origin (app/libredwg) and imported only when the first
// DWG file is opened. Both end in the scene of modules/viewers/drawing-scene.ts.
import { errorText } from "@/modules/platform/error-message";
import { buildScene, sceneTransferables } from "@/modules/viewers/drawing-scene";
import { decodeDxf, isBinaryDxf, readDxf } from "@/modules/viewers/drawing-dxf";
import { readDwgDatabase } from "@/modules/viewers/drawing-dwg";
import type { Drawing } from "@/modules/viewers/drawing-model";
import type { DrawingError, DrawingJob, DrawingResult } from "./drawing-data";
import { answer } from "@/modules/viewers/model-load";

type LibreDwg = {
  FS: { writeFile(name: string, data: Uint8Array): void; unlink(name: string): void };
  dwg_read_file(name: string): { error: number; data: number } | null;
  convert(data: number): Parameters<typeof readDwgDatabase>[0];
  dwg_free(data: number): void;
};
class Failure extends Error {
  constructor(
    readonly kind: DrawingError,
    message: string,
  ) {
    super(message);
  }
}

let reader: Promise<LibreDwg> | null = null;
function dwgReader(url: string) {
  reader ??= import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)
    .then((module: { LibreDwg: { create(path?: string): Promise<LibreDwg> } }) => module.LibreDwg.create())
    .catch((error) => {
      reader = null;
      throw new Failure("reader", errorText(error));
    });
  return reader;
}

// LibreDWG's error bits from 128 on (classes, sections, pages not found,
// internal error, not a DWG file, I/O, memory) mean nothing usable came out.
const CRITICAL = ~127;

async function readDwg(job: DrawingJob): Promise<Drawing> {
  const lib = await dwgReader(job.readerUrl);
  const name = "drawing.dwg";
  let result: { error: number; data: number } | null;
  try {
    lib.FS.writeFile(name, new Uint8Array(job.buffer));
    result = lib.dwg_read_file(name);
  } catch (error) {
    // A crash inside WebAssembly leaves the module unusable.
    reader = null;
    throw new Failure(/memory/i.test(String(error)) ? "memory" : "dwg", errorText(error));
  } finally {
    try {
      lib.FS.unlink(name);
    } catch {}
  }
  if (!result || !result.data || result.error & CRITICAL) {
    try {
      if (result?.data) lib.dwg_free(result.data);
    } catch {}
    throw new Failure(result && result.error & 8192 ? "memory" : "dwg", `LibreDWG error ${result?.error}`);
  }
  try {
    return readDwgDatabase(lib.convert(result.data));
  } catch (error) {
    reader = null;
    throw new Failure("dwg", errorText(error));
  } finally {
    try {
      lib.dwg_free(result.data);
    } catch {}
  }
}

async function read(job: DrawingJob): Promise<Drawing> {
  if (job.format === "dwg") return readDwg(job);
  if (isBinaryDxf(new Uint8Array(job.buffer, 0, Math.min(32, job.buffer.byteLength)))) throw new Failure("binary", "Binary DXF.");
  try {
    return readDxf(decodeDxf(job.buffer));
  } catch (error) {
    throw new Failure(error instanceof RangeError ? "memory" : "parse", errorText(error));
  }
}

self.addEventListener("message", (event: MessageEvent<DrawingJob>) => {
  read(event.data)
    .then((drawing) => {
      const scene = buildScene(drawing);
      if (!scene.bounds) answer<DrawingResult>({ ok: false, error: "empty", message: "Nothing to draw." });
      else answer<DrawingResult>({ ok: true, scene }, sceneTransferables(scene));
    })
    .catch((error) => answer<DrawingResult>({ ok: false, error: error instanceof Failure ? error.kind : "parse", message: errorText(error) }));
});
