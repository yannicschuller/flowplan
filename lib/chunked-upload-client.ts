// The browser's side of uploads in parts (#862, lib/chunked-upload.ts): a
// file above the threshold goes up in parts of the size the server names
// (50 MB), each with its own request, so a proxy's body limit (Cloudflare:
// 100 MB) no longer stops it. A part that fails is sent again a few times,
// with growing pauses, from where the server says it is (GET); the upload's
// id is kept on this device while it runs, so choosing the same file again
// after a reload continues it. The completion is repeated like the parts: the
// server answers a repeated one with what the first one made. The answer is the completion's Response –
// for an upload the same as POST /api/upload's – so callers read it as
// they read fetch()'s. Loaded only when a file is that large.
import { progressFetch, type Progress } from "./progress-fetch";
import { ensureReadable } from "./unreadable-file";
import { pause, RETRIES, retryPause, sendAgain } from "./upload-retry";

// Which files go in parts: needsParts (lib/upload-progress.ts, 64 MB). The
// browser specs make small files go in small parts through this global
// (Playwright's addInitScript): { threshold, partSize } in bytes.
type TestHook = { threshold?: number; partSize?: number };
const hook = () => (globalThis as unknown as { __flowplanChunkedUpload?: TestHook }).__flowplanChunkedUpload;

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
  Request?: typeof XMLHttpRequest;
  wait?: (ms: number) => Promise<void>;
  storage?: DeviceStorage | null;
};
type DeviceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> & Partial<Pick<Storage, "length" | "key">>;

// The uploads of this page that are on their way, and those of other tabs
// (a lock for each, where the browser has them: only with HTTPS).
const running = new Set<string>();
const locks = () => (globalThis.navigator as Navigator | undefined)?.locks;
function hold(id: string) {
  running.add(id);
  let over = () => {};
  void locks()?.request(`${KEPT}${id}`, () => new Promise<void>((done) => (over = done))).catch(() => {});
  return () => {
    running.delete(id);
    over();
  };
}
// Uploads this device gave up (the connection was lost, the page closed), by
// id with their place in the storage: the server keeps them for six hours, to
// go on with the same file, and takes only so many. Dropped when a new one is
// refused for them.
const gaveUp = new Map<string, string>();
async function dropAbandoned(storage: DeviceStorage | null, send: typeof fetch) {
  const kept = new Map(gaveUp);
  safely(() => {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage!.key!(i);
      const id = key?.startsWith(KEPT) && storage!.getItem(key);
      if (id) kept.set(id, key!);
    }
  });
  const held = await locks()
    ?.query()
    .then((all) => new Set((all.held ?? []).map((lock) => lock.name)))
    .catch(() => null);
  let dropped = 0;
  for (const [id, key] of kept) {
    // Without locks another tab may be sending it.
    if (running.has(id) || (!gaveUp.has(id) && (!held || held.has(`${KEPT}${id}`)))) continue;
    const response = await send(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE", cache: "no-store" }).catch(() => null);
    if (!response || response.status >= 500) continue;
    gaveUp.delete(id);
    safely(() => storage?.getItem(key) === id && storage.removeItem(key));
    dropped++;
  }
  return dropped > 0;
}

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
  const signal = options.signal;
  // Cancelled during a pause: over at once, the next file can go.
  const wait = options.wait ?? ((ms: number) => pause(ms, signal));
  const storage = options.storage === undefined ? deviceStorage() : options.storage;
  const name = file.name || "datei";
  const total = file.size;
  const key = `${KEPT}${options.purpose}|${name}|${total}|${file.lastModified ?? 0}|${JSON.stringify(options.fields)}`;
  const answer = async (url: string, init: RequestInit = {}) => {
    const response = await send(url, { ...init, signal, cache: "no-store" });
    options.onStatus?.(response.status);
    return response;
  };
  // Only forward: a part that is sent again goes over bytes already counted.
  let shown = -1;
  const progress = (loaded: number) => {
    if (loaded <= shown) return;
    shown = loaded;
    options.onProgress?.({ loaded, total });
  };
  // A part counts while it goes out: on a slow line one takes most of a minute.
  // The file is there only with the server's answer, not with its last byte.
  const sendPart = async (url: string, from: number, body: Blob) => {
    const init = { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body };
    if (options.fetch && !options.Request) return await answer(url, init);
    const response = await progressFetch(url, { ...init, signal }, ({ loaded }) => progress(Math.min(total - 1, from + Math.min(loaded, body.size))), options.Request);
    options.onStatus?.(response.status);
    return response;
  };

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
    const status = await answer(`/api/uploads/${encodeURIComponent(earlier)}`).catch(() => null);
    const data = status?.ok ? ((await status.json().catch(() => null)) as { size?: number; received?: number; partSize?: number } | null) : null;
    if (data?.size === total && typeof data.received === "number" && data.partSize) {
      id = earlier;
      partSize = data.partSize;
      received = data.received;
    } else {
      // Gone because it had arrived, only the answer was lost: here it is.
      const done = status?.status === 404 ? await complete(earlier).catch(() => null) : null;
      if (done?.ok) {
        safely(() => storage?.removeItem(key));
        progress(total);
        return done;
      }
      if (status) safely(() => storage?.removeItem(key));
    }
  }
  if (!id) {
    const start = () =>
      answer("/api/uploads", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ purpose: options.purpose, name, size: total, type: file.type || "", fields: options.fields, ...(hook()?.partSize ? { partSize: hook()!.partSize } : {}) }),
      });
    let started = await start();
    // Too many unfinished ones.
    if (started.status === 429 && (await dropAbandoned(storage, send))) started = await start();
    if (!started.ok) return started;
    const data = (await started.json()) as { id: string; partSize: number; received: number };
    id = data.id;
    partSize = data.partSize;
    received = data.received;
    safely(() => storage?.setItem(key, data.id));
  }
  const at = `/api/uploads/${encodeURIComponent(id)}`;
  const sent = id;
  const letGo = hold(sent);
  gaveUp.set(sent, key);
  const forget = () => {
    gaveUp.delete(sent);
    safely(() => storage?.removeItem(key));
  };
  // Cancelled: the server drops what it has.
  const cancelled = () => {
    forget();
    void send(at, { method: "DELETE", cache: "no-store" }).catch(() => {});
  };
  signal?.addEventListener("abort", cancelled, { once: true });
  try {
    progress(received);
    let failures = 0;
    while (received < total) {
      signal?.throwIfAborted();
      let response: Response | null = null;
      try {
        response = await sendPart(`${at}?offset=${received}`, received, file.slice(received, Math.min(total, received + partSize)));
      } catch (error) {
        if (signal?.aborted) throw error;
      }
      if (response?.ok) {
        received = ((await response.json()) as { received: number }).received;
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
      const status = await answer(at).catch(() => null);
      if (status?.ok) received = ((await status.json()) as { received: number }).received;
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
    letGo();
  }
}

// A form for POST /api/upload with its file sent in parts: the other
// fields name the target.
export function partsOfForm(form: FormData) {
  const file = form.get("file");
  const fields: Record<string, string> = {};
  for (const [name, value] of form.entries()) if (name !== "file" && typeof value === "string") fields[name] = value;
  return { file: file instanceof Blob ? (file as File) : null, fields };
}
