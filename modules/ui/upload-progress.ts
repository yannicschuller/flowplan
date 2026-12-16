// A POST of a form with the upload's progress (#561): XMLHttpRequest, as
// fetch() cannot report how much of a request body has gone out yet. The
// answer is read as fetch() callers read it – JSON, a refusal as the
// server's message (modules/i18n/server-message.ts), no connection as fetch()'s
// TypeError – and the request can be cancelled.
import { z } from "zod";
import { parsedJson } from "@/modules/shared/json-value";
import type { Progress } from "@/modules/ui/upload-types";
export type { Progress } from "@/modules/ui/upload-types";
import { serverMessage } from "@/modules/i18n/server-message";
import { explainFailure } from "./unreadable-file";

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
  // For tests: the request class.
  Request?: typeof XMLHttpRequest;
};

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
  const request = new Request();
  let cancelled = false;
  const done = new Promise<z.infer<typeof uploadResponse>>((resolve, reject) => {
    request.open("POST", url);
    for (const [name, value] of Object.entries(options.headers ?? {})) request.setRequestHeader(name, value);
    const size = options.size ?? 0;
    request.upload.onprogress = (e) => options.onProgress?.({ loaded: e.loaded, total: e.lengthComputable && e.total ? e.total : Math.max(size, e.loaded) });
    request.onload = () => {
      options.onStatus?.(request.status);
      let data: unknown;
      try {
        data = JSON.parse(request.responseText);
      } catch (error) {
        return reject(error);
      }
      if (request.status >= 200 && request.status < 300) {
        const answer = uploadResponse.safeParse(data);
        if (answer.success) resolve(answer.data);
        else reject(answer.error);
      } else reject(new Error(serverMessage(z.object({ error: z.string().optional() }).safeParse(data).data?.error)));
    };
    // A file that cannot be read (a folder handed over as a file, #799)
    // fails the request like a lost connection: named as what it is.
    request.onerror = async () => {
      reject(await explainFailure(new TypeError("Failed to fetch"), body.get("file")));
    };
    request.ontimeout = () => reject(new TypeError("Failed to fetch"));
    request.onabort = () => reject(cancelled ? new UploadCancelled() : new TypeError("Failed to fetch"));
    request.send(body);
  });
  return {
    done,
    cancel() {
      cancelled = true;
      request.abort();
    },
  };
}

// fetch("/api/upload", { method: "POST", body: form }) for callers without
// progress: a file above the threshold goes in parts, with the same answer.
export async function postUpload(form: FormData, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Response> {
  if (!inParts("/api/upload", form))
    return await fetch("/api/upload", { method: "POST", body: form, headers: init.headers, signal: init.signal }).catch(async (error) => {
      throw init.signal?.aborted ? error : await explainFailure(error, form.get("file"));
    });
  const { uploadInParts, partsOfForm } = await import("./chunked-upload-client");
  const { file, fields } = partsOfForm(form);
  return await uploadInParts(file!, { purpose: "upload", fields, headers: init.headers, signal: init.signal });
}
