// A POST of a form with the upload's progress (#561): XMLHttpRequest, as
// fetch() cannot report how much of a request body has gone out yet. The
// answer is read as fetch() callers read it – JSON, a refusal as the
// server's message (modules/i18n/server-message.ts), no connection as fetch()'s
// TypeError – and the request can be cancelled. With an Idempotency-Key it is
// sent again a few times after a lost connection (modules/ui/upload-retry.ts): the
// file arrives once.
import { z } from "zod";
import { IDEMPOTENCY_HEADER } from "@/modules/platform/idempotency-key";
import { parsedJson } from "@/modules/shared/json-value";
import type { Progress } from "@/modules/ui/upload-types";
export type { Progress } from "@/modules/ui/upload-types";
import { serverMessage } from "@/modules/i18n/server-message";
import { explainFailure } from "./unreadable-file";
import { sendAgain, waitFor } from "./upload-retry";

// Cancelled by the person: not an error to report.
export class UploadCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "UploadCancelled";
  }
}
export const isCancelled = (cause: unknown) => cause instanceof UploadCancelled;

type Options = {
  headers?: Record<string, string>;
  // The size to report until the browser knows the whole body's.
  size?: number;
  onProgress?: (progress: Progress) => void;
  // Every answer's status (a 401 ends the session, modules/ui/ui/ui.tsx).
  onStatus?: (status: number) => void;
  // false: the caller sends it again itself (modules/folders/tree-upload.ts).
  retry?: boolean;
  // For tests: the request class, the pauses.
  Request?: typeof XMLHttpRequest;
  wait?: (ms: number) => Promise<void>;
};
// A proxy's answers while the server restarts.
const NOT_READY = [502, 503, 504];
const again = (status: number) => NOT_READY.includes(status);

// Files above 64 MB for POST /api/upload go in parts (#862,
// modules/ui/chunked-upload-client.ts, loaded only then): same answer, same
// progress, same cancel.
const CHUNKED_THRESHOLD = 64 * 1024 * 1024;
const partsHook = () => globalThis.__flowplanChunkedUpload;
export const needsParts = (size: number) => size > (partsHook()?.threshold ?? CHUNKED_THRESHOLD);
export function inParts(url: string, body: FormData) {
  const file = body.get("file");
  return url === "/api/upload" && file instanceof Blob && needsParts(file.size);
}

const uploadResponse = z.record(z.string(), parsedJson);
async function readAnswer(response: Response) {
  const data: unknown = await response.json();
  if (response.ok) return uploadResponse.parse(data);
  throw new Error(serverMessage(z.object({ error: z.string().optional() }).safeParse(data).data?.error));
}

export function sendWithProgress(url: string, body: FormData, options: Options = {}) {
  if (inParts(url, body) && !options.Request) {
    const controller = new AbortController();
    const done = (async () => {
      const { uploadInParts, partsOfForm } = await import("./chunked-upload-client");
      const { file, fields } = partsOfForm(body);
      try {
        return await readAnswer(
          await uploadInParts(file!, { purpose: "upload", fields, headers: options.headers, onProgress: options.onProgress, onStatus: options.onStatus, signal: controller.signal }),
        );
      } catch (error) {
        if (controller.signal.aborted) throw new UploadCancelled();
        throw error;
      }
    })();
    return { done, cancel: () => controller.abort() };
  }
  const Request = options.Request ?? XMLHttpRequest;
  const repeats = options.retry !== false && !!options.headers?.[IDEMPOTENCY_HEADER];
  let request: XMLHttpRequest | null = null;
  let cancelled = false;
  let stop = () => {};
  const stopped = new Promise<void>((done) => (stop = done));
  const wait = (ms: number) => Promise.race([(options.wait ?? waitFor)(ms), stopped]);
  const attempt = () =>
    new Promise<Response>((resolve, reject) => {
      const sent = new Request();
      request = sent;
      sent.open("POST", url);
      for (const [name, value] of Object.entries(options.headers ?? {})) sent.setRequestHeader(name, value);
      const size = options.size ?? 0;
      sent.upload.onprogress = (e) => options.onProgress?.({ loaded: e.loaded, total: e.lengthComputable && e.total ? e.total : Math.max(size, e.loaded) });
      sent.onload = () => {
        options.onStatus?.(sent.status);
        resolve(new Response(sent.responseText || null, { status: sent.status }));
      };
      // A file that cannot be read (a folder handed over as a file, #799)
      // fails the request like a lost connection: named as what it is.
      sent.onerror = async () => {
        reject(await explainFailure(new TypeError("Failed to fetch"), body.get("file")));
      };
      sent.ontimeout = () => reject(new TypeError("Failed to fetch"));
      sent.onabort = () => reject(cancelled ? new UploadCancelled() : new TypeError("Failed to fetch"));
      sent.send(body);
    });
  const done = (async () => {
    try {
      return await readAnswer(repeats ? await sendAgain(attempt, { again, stopped: () => cancelled, wait }) : await attempt());
    } catch (error) {
      throw cancelled ? new UploadCancelled() : error;
    }
  })();
  return {
    done,
    cancel() {
      cancelled = true;
      stop();
      request?.abort();
    },
  };
}

// fetch("/api/upload", { method: "POST", body: form }) for callers without
// progress: a file above the threshold goes in parts, with the same answer.
export async function postUpload(form: FormData, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
  if (!inParts("/api/upload", form)) {
    const attempt = () =>
      fetch("/api/upload", { method: "POST", body: form, headers: init.headers, signal: init.signal }).catch(async (error) => {
        throw init.signal?.aborted ? error : await explainFailure(error, form.get("file"));
      });
    return init.headers?.[IDEMPOTENCY_HEADER] ? await sendAgain(attempt, { again, stopped: () => !!init.signal?.aborted }) : await attempt();
  }
  const { uploadInParts, partsOfForm } = await import("./chunked-upload-client");
  const { file, fields } = partsOfForm(form);
  return await uploadInParts(file!, { purpose: "upload", fields, headers: init.headers, signal: init.signal });
}
