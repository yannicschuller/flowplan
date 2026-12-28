// The browser's side of uploads in parts (#862, modules/files/chunked-upload.ts): a
// file above the threshold goes up in parts of the size the server names
// (50 MB), each with its own request, so a proxy's body limit (Cloudflare:
// 100 MB) no longer stops it. A part that fails is sent again a few times,
// with growing pauses, from where the server says it is (GET); the upload's
// id is kept on this device while it runs, so choosing the same file again
// after a reload continues it. The completion is repeated like the parts: the
// server answers a repeated one with what the first one made. The answer is the completion's Response –
// for an upload the same as POST /api/upload's – so callers read it as
// they read fetch()'s. Loaded only when a file is that large.
import type { Progress } from "@/modules/ui/upload-types";
import { ensureReadable } from "./unreadable-file";
import { RETRIES, retryPause, sendAgain, waitFor } from "./upload-retry";
import { z } from "zod";
import { anyNumber } from "@/modules/shared/stored-object";

const uploadStatus = z.object({ size: z.number(), received: anyNumber, partSize: z.number() });

// Which files go in parts: needsParts (modules/ui/upload-progress.ts, 64 MB). The
// browser specs make small files go in small parts through this global
// (Playwright's addInitScript): { threshold, partSize } in bytes.
declare global { var __flowplanChunkedUpload: TestHook | undefined }
type TestHook = { threshold?: number; partSize?: number };
const hook = () => globalThis.__flowplanChunkedUpload;

export type PartsOptions = {
  purpose: "upload" | "import";
  // The target's fields (those of the form for POST /api/upload).
  fields: Record<string, string>;
  // Sent with the completion (an Idempotency-Key).
  headers?: Record<string, string>;
  onProgress?: (progress: Progress) => void;
  // Every answer's status (a 401 ends the session).
  onStatus?: (status: number) => void;
  signal?: AbortSignal;
  // For tests.
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
};

const RETRY_STATUS = [408, 429];
const KEPT = "flowplan-upload:";
const json = { "Content-Type": "application/json" };

function deviceStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
const safely = <T>(work: () => T) => {
  try {
    return work();
  } catch {
    return null;
  }
};

// Sends `file` in parts and returns the completion's answer. A refusal at
// the start (too large, no rights) is that answer too, as with one request;
// no connection after the retries rejects like fetch() (TypeError). A file
// that cannot be read (#799) rejects with UnreadableFile before anything is
// sent – not after the retries as a lost connection.
export async function uploadInParts(file: Blob & { name?: string; lastModified?: number }, options: PartsOptions): Promise<Response> {
  await ensureReadable(file);
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const wait = options.wait ?? waitFor;
  const storage = options.storage === undefined ? deviceStorage() : options.storage;
  const signal = options.signal;
  const name = file.name || "datei";
  const total = file.size;
  const key = `${KEPT}${options.purpose}|${name}|${total}|${file.lastModified ?? 0}|${JSON.stringify(options.fields)}`;
  const answer = async (url: string, init: RequestInit = {}) => {
    const response = await send(url, { ...init, signal, cache: "no-store" });
    options.onStatus?.(response.status);
    return response;
  };
  const probe = async (url: string) => {
    try {
      return await answer(url);
    } catch {
      return null;
    }
  };
  const progress = (loaded: number) => options.onProgress?.({ loaded, total });

  const complete = (id: string) =>
    sendAgain(() => answer(`/api/uploads/${encodeURIComponent(id)}/complete`, { method: "POST", headers: { ...json, ...options.headers }, body: JSON.stringify({ size: total }) }), {
      again: (status) => status >= 500 || RETRY_STATUS.includes(status),
      // Storing a large file takes its time.
      busyTries: 40,
      stopped: () => !!signal?.aborted,
      wait,
    });
  // The same file, started earlier on this device: continue it.
  let id: string | null = null;
  let partSize = 0;
  let received = 0;
  const earlier = safely(() => storage?.getItem(key) ?? null);
  if (earlier) {
    const status = await probe(`/api/uploads/${encodeURIComponent(earlier)}`);
    const [metadata] = status?.ok ? await Promise.allSettled([status.json()]) : [];
    const data = metadata?.status === "fulfilled" ? uploadStatus.safeParse(metadata.value).data : undefined;
    if (data?.size === total && data.partSize) {
      id = earlier;
      partSize = data.partSize;
      received = data.received;
    } else {
      // Gone because it had arrived, only the answer was lost: here it is.
      const [done] = status?.status === 404 ? await Promise.allSettled([complete(earlier)]) : [];
      if (done?.status === "fulfilled" && done.value.ok) {
        safely(() => storage?.removeItem(key));
        progress(total);
        return done.value;
      }
      if (status) safely(() => storage?.removeItem(key));
    }
  }
  if (!id) {
    const started = await answer("/api/uploads", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ purpose: options.purpose, name, size: total, type: file.type || "", fields: options.fields, ...(!!hook()?.partSize && { partSize: hook()!.partSize }) }),
    });
    if (!started.ok) return started;
    const data = z.object({ id: z.string(), partSize: z.number(), received: z.number() }).parse(await started.json());
    id = data.id;
    partSize = data.partSize;
    received = data.received;
    safely(() => storage?.setItem(key, data.id));
  }
  const at = `/api/uploads/${encodeURIComponent(id)}`;
  const forget = () => safely(() => storage?.removeItem(key));
  // Cancelled: the server drops what it has.
  const cancelled = () => {
    forget();
    send(at, { method: "DELETE", cache: "no-store" }).catch(() => console.debug("Upload cancellation cleanup failed"));
  };
  signal?.addEventListener("abort", cancelled, { once: true });
  try {
    progress(received);
    let failures = 0;
    while (received < total) {
      signal?.throwIfAborted();
      let response: Response | null = null;
      try {
        response = await answer(`${at}?offset=${received}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: file.slice(received, Math.min(total, received + partSize)),
        });
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      if (response?.ok) {
        received = (z.object({ received: z.number() }).parse(await response.json())).received;
        failures = 0;
        progress(received);
        continue;
      }
      // Gone, too large, no rights …: the refusal is the answer.
      if (response && response.status < 500 && ![400, 408, 409, 429].includes(response.status)) {
        forget();
        return response;
      }
      if (++failures > RETRIES) {
        if (response) return response;
        throw new TypeError("Failed to fetch");
      }
      await wait(retryPause(failures));
      // Where the server is now (the part may have arrived after all).
      const status = await probe(at);
      if (status?.ok) received = (z.object({ received: z.number() }).parse(await status.json())).received;
      else if (status && status.status < 500) {
        forget();
        return status;
      }
    }
    signal?.throwIfAborted();
    const done = await complete(id);
    if (done.status < 500) forget();
    return done;
  } finally {
    signal?.removeEventListener("abort", cancelled);
  }
}

// A form for POST /api/upload with its file sent in parts: the other
// fields name the target.
export function partsOfForm(form: FormData) {
  const file = form.get("file");
  const fields: Record<string, string> = {};
  for (const [name, value] of form.entries()) if (name !== "file" && !(value instanceof Blob)) fields[name] = value;
  return { file: file instanceof Blob ? file : null, fields };
}
