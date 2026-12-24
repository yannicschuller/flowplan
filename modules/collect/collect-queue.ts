// The upload page of a link to collect files (#1661) in the browser: the
// visit, and each file in parts with its progress, tried again when the
// connection drops, and cancelled. No React here (modules/collect/ui/collect-client.tsx).
export class CollectError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
// Nothing came back: the line is down, not the server's answer.
export const isOffline = (e: unknown) => e instanceof CollectError && e.status === 0;

type Fetch = typeof fetch;
export function collectApi(token: string, options: { fetch?: Fetch; visit?: () => string | null } = {}) {
  const base = `/api/collect/${encodeURIComponent(token)}`;
  const headers = (more: Record<string, string> = {}) => {
    const visit = options.visit?.();
    return { ...(visit ? { "x-collect-visit": visit } : {}), ...more };
  };
  async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await (options.fetch ?? fetch)(`${base}/${path}`, {
        method,
        cache: "no-store",
        signal,
        headers: headers(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      throw new CollectError(0, "");
    }
    const data = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new CollectError(response.status, data.error || "");
    return data;
  }
  return { base, headers, call };
}
export type CollectApi = ReturnType<typeof collectApi>;

// One part with its progress: XMLHttpRequest, as fetch tells nothing about
// what has been sent.
export type SendPart = (url: string, headers: Record<string, string>, part: Blob, progress: (bytes: number) => void, signal: AbortSignal) => Promise<void>;
export const sendPart: SendPart = (url, headers, part, progress, signal) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const aborted = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return aborted();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (e) => progress(e.loaded);
    request.onabort = aborted;
    request.onerror = () => reject(new CollectError(0, ""));
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) return resolve();
      let message = "";
      try {
        message = (JSON.parse(request.responseText) as { error?: string }).error || "";
      } catch {}
      reject(new CollectError(request.status, message));
    };
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.send(part);
  });

export type SendOptions = {
  signal: AbortSignal;
  progress: (bytes: number) => void;
  // Between tries after a dropped connection.
  wait?: (tries: number) => Promise<void>;
  part?: SendPart;
};
const TRIES = 5;
const pause = (tries: number) => new Promise<void>((resolve) => setTimeout(resolve, 1000 * 2 ** (tries - 1)));

// The whole file; answers how it arrived. A cancelled or failed one gives
// its place back at once.
export async function sendFile(api: CollectApi, file: File, { signal, progress, wait = pause, part = sendPart }: SendOptions) {
  const again = async <T>(work: () => Promise<T>): Promise<T> => {
    for (let tries = 1; ; tries++)
      try {
        return await work();
      } catch (e) {
        if (!isOffline(e) || tries >= TRIES) throw e;
        await wait(tries);
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      }
  };
  const { id, partSize } = await api.call<{ id: string; partSize: number }>("POST", "files", { name: file.name, size: file.size, type: file.type }, signal);
  const path = `files/${id}`;
  try {
    for (let offset = 0; offset < file.size; offset += partSize)
      await again(() => part(`${api.base}/${path}?offset=${offset}`, api.headers({ "Content-Type": "application/octet-stream" }), file.slice(offset, offset + partSize), (sent) => progress(Math.min(file.size, offset + sent)), signal));
    progress(file.size);
    return await again(() => api.call<{ id: string; name: string; size: number }>("POST", path, {}, signal));
  } catch (e) {
    void api.call("DELETE", path).catch(() => {});
    throw e;
  }
}
