// The upload of a backup for a restore (a workspace's archive, the whole
// instance), free of React: how much of it is there, cancelling, then the
// id of the job that checks and restores it. A file above 64 MB goes in
// parts (lib/chunked-upload-client.ts), as proxies refuse large bodies.
// Sent again after a lost connection, always with the same Idempotency-Key:
// it is restored once.
import { idempotencyHeaders } from "./idempotency-key";
import { readServerJson, unreachableText } from "./server-fetch";
import { explainFailure } from "./unreadable-file";
import { needsParts, UploadCancelled, type Progress } from "./upload-progress";
import { sendAgain } from "./upload-retry";

type T = (de: string, en: string) => string;

// A proxy's own 413 has no reason in it, only its page.
export const proxyTooLarge = (t: T) => t("Der Proxy vor Flowplan nimmt Dateien dieser Größe nicht an.", "The proxy in front of Flowplan refuses files of this size.");
async function answer<A extends object>(t: T, response: Response): Promise<A> {
  if (response.status === 413 && !(await response.clone().json().catch(() => null))?.error) throw new Error(proxyTooLarge(t));
  return await readServerJson<A>(t, response);
}

type Options = {
  // Where the restore is asked for, with its query; it takes `upload` (the
  // id of a file that came in parts) instead of the body.
  url: string;
  // The target of the parts (POST /api/uploads, purpose "import").
  fields: Record<string, string>;
  onProgress: (progress: Progress) => void;
  signal: AbortSignal;
};

function post(url: string, body: Blob | null, headers: Record<string, string>, { onProgress, signal }: Options) {
  return new Promise<Response>((resolve, reject) => {
    if (signal.aborted) return reject(new UploadCancelled());
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open("POST", url);
    for (const [name, value] of Object.entries({ "Content-Type": "application/octet-stream", ...headers })) request.setRequestHeader(name, value);
    if (body) request.upload.onprogress = (e) => onProgress({ loaded: e.loaded, total: e.lengthComputable && e.total ? e.total : body.size });
    request.onload = () => resolve(new Response(request.responseText || null, { status: request.status }));
    // A file that cannot be read fails like a lost connection (#799).
    request.onerror = () => void explainFailure(new TypeError("Failed to fetch"), body).then(reject);
    request.onabort = () => reject(new UploadCancelled());
    request.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    request.send(body);
  });
}

// Sends the file and answers with the job's id; rejects with
// UploadCancelled once `signal` is aborted, else with a sentence to show.
export async function startRestore(t: T, file: File, options: Options): Promise<string> {
  const { onProgress, signal } = options;
  let url = options.url;
  let body: Blob | null = file;
  onProgress({ loaded: 0, total: file.size });
  try {
    if (needsParts(file.size)) {
      const { uploadInParts } = await import("./chunked-upload-client");
      const sent = await uploadInParts(file, { purpose: "import", fields: options.fields, onProgress, signal });
      url += `&upload=${encodeURIComponent((await answer<{ upload: string }>(t, sent)).upload)}`;
      body = null;
    }
    const headers = idempotencyHeaders();
    const response = await sendAgain(() => post(url, body, headers, options), {
      again: (status) => status === 502 || status === 503 || status === 504,
      stopped: () => signal.aborted,
    });
    return (await answer<{ job: string }>(t, response)).job;
  } catch (error) {
    if (signal.aborted) throw new UploadCancelled();
    throw error instanceof TypeError ? new Error(unreachableText(t)) : error;
  }
}
