// fetch() that says how much of its body has gone out (#561): an
// XMLHttpRequest underneath, as fetch() itself cannot report it. Answers and
// failures are fetch()'s: a Response whatever the status, a TypeError without
// a connection. `signal` ends the request and rejects with UploadCancelled.
import { tr } from "./locale-tag";

export type Progress = { loaded: number; total: number };
// What a sender takes: its way to report and the one to be stopped.
export type Watch = { signal: AbortSignal; onProgress: (progress: Progress) => void };
// Cancelled by the person: not an error to report.
export class UploadCancelled extends Error {
  constructor() {
    super(tr("Abgebrochen", "Cancelled"));
    this.name = "UploadCancelled";
  }
}
export const isCancelled = (error: unknown) => error instanceof UploadCancelled;

type Init = { method?: string; headers?: Record<string, string>; body?: XMLHttpRequestBodyInit | null; signal?: AbortSignal | null };

// `total` is 0 until the browser knows the body's size.
export function progressFetch(url: string, init: Init, onProgress: (progress: Progress) => void, Request: typeof XMLHttpRequest = XMLHttpRequest): Promise<Response> {
  const { signal } = init;
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) return reject(new UploadCancelled());
    const sent = new Request();
    const stop = () => sent.abort();
    const over = () => signal?.removeEventListener("abort", stop);
    const lost = () => (over(), reject(signal?.aborted ? new UploadCancelled() : new TypeError("Failed to fetch")));
    sent.open(init.method ?? "GET", url);
    for (const [name, value] of Object.entries(init.headers ?? {})) sent.setRequestHeader(name, value);
    sent.upload.onprogress = (e) => onProgress({ loaded: e.loaded, total: e.lengthComputable ? e.total : 0 });
    sent.onload = () => {
      over();
      resolve(new Response(sent.responseText || null, { status: sent.status, statusText: sent.statusText }));
    };
    sent.onerror = sent.ontimeout = sent.onabort = lost;
    signal?.addEventListener("abort", stop, { once: true });
    sent.send(init.body ?? null);
  });
}

// Whole percents only: what is drawn from it needs no more.
export function wholePercents(report: (progress: Progress) => void) {
  let last = -1;
  return ({ loaded, total }: Progress) => {
    const now = total > 0 ? Math.floor((loaded / total) * 100) : 0;
    if (now === last) return;
    last = now;
    report({ loaded, total });
  };
}
