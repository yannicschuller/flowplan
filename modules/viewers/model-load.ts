// What the loaders of the 3D and drawing viewers share (#384): the file
// fetched with the size limits of modules/files/model-formats.ts checked
// from the answer's length before it is downloaded (and once more after),
// and a job read in the worker the loader started, with its answer.
import { modelTooLarge, type ModelFormat } from "@/modules/files/model-formats";

export class LoadError<P extends { kind: string }> extends Error {
  constructor(readonly problem: P) {
    super(problem.kind);
  }
}

type FetchProblem = { kind: "too-large"; limitMb: number } | { kind: "download" };

export async function fetchModel(src: string, format: ModelFormat, signal: AbortSignal, fail: (problem: FetchProblem) => Error): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(src, { credentials: "same-origin", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw fail({ kind: "download" });
  }
  if (!response.ok) throw fail({ kind: "download" });
  const early = modelTooLarge(format, Number(response.headers.get("content-length") || NaN));
  if (early) {
    response.body?.cancel().catch(() => console.debug("Could not cancel oversized model download"));
    throw fail({ kind: "too-large", limitMb: early });
  }
  const buffer = await response.arrayBuffer();
  const late = modelTooLarge(format, buffer.byteLength);
  if (late) throw fail({ kind: "too-large", limitMb: late });
  return buffer;
}

// A worker's answer: what it read, or why it could not.
export type WorkerAnswer<T, E extends string> = (T & { ok: true }) | { ok: false; error: E; message: string };

// The job's file is transferred, not copied. Null: the worker failed with
// an error it did not catch. Closing the viewer (`signal`) ends the worker.
// The loader starts the worker: the bundler needs its URL there.
export function runWorker<A>(worker: Worker, job: { buffer: ArrayBuffer }, signal: AbortSignal): Promise<A | null> {
  return new Promise((resolve, reject) => {
    const done = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      done();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", abort);
    worker.onmessage = (event: MessageEvent<A>) => {
      done();
      resolve(event.data);
    };
    worker.onerror = () => {
      done();
      resolve(null);
    };
    worker.postMessage(job, [job.buffer]);
  });
}

declare const self: Pick<Worker, "postMessage">;

// In the worker: the answer, its typed arrays transferred.
export function answer<A>(message: A, transfer: ArrayBuffer[] = []) {
  self.postMessage(message, transfer);
}
