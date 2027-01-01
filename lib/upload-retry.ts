// A request that is sent again after the connection was lost for a moment
// (uploads: lib/upload-progress.ts, lib/chunked-upload-client.ts). Only for
// requests the server applies once however often they come: with an
// Idempotency-Key, or the end of an upload in parts.
import { IDEMPOTENCY_CODES, draftKey, draftSent, idempotencyHeaders, keyed } from "./idempotency-key";

export const RETRIES = 4;
// 1, 2, 4 and 8 seconds.
export const retryPause = (failures: number) => 1000 * 2 ** (failures - 1);
export const waitFor = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
// Ends early when `signal` says so.
export const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal?.aborted) return done();
    const over = () => (clearTimeout(timer), signal?.removeEventListener("abort", over), done());
    const timer = setTimeout(over, ms);
    signal?.addEventListener("abort", over);
  });
// Without a connection no try can work: until the browser has one again, or
// `signal` ends it. A browser may not notice (a dead Wi-Fi): the tries count.
export const online = (signal?: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal?.aborted || typeof navigator === "undefined" || navigator.onLine !== false) return done();
    const over = () => (window.removeEventListener("online", over), signal?.removeEventListener("abort", over), done());
    window.addEventListener("online", over);
    signal?.addEventListener("abort", over);
  });
// The first request is still at work on the server (its answer was lost):
// asked again after 2, 4, 8 and then every 10 seconds, `busyTries` times.
const busyPause = (tries: number) => Math.min(10_000, 1000 * 2 ** tries);

async function stillBusy(response: Response) {
  if (response.status !== 409) return false;
  const data = (await response.clone().json().catch(() => null)) as { code?: string } | null;
  return data?.code === IDEMPOTENCY_CODES.processing;
}

// The answer, or the last error. `again`: the statuses worth another try;
// `stopped`: cancelled meanwhile, nothing more is sent.
export async function sendAgain(
  attempt: () => Promise<Response>,
  { again, stopped, wait = waitFor, busyTries = 10 }: { again: (status: number) => boolean; busyTries?: number; stopped?: () => boolean; wait?: (ms: number) => Promise<void> },
): Promise<Response> {
  let refused: Response | null = null;
  for (let failures = 0, busy = 0; ; ) {
    let response: Response | null = null;
    let lost: unknown;
    try {
      response = await attempt();
    } catch (error) {
      // fetch()'s own error: no connection. Anything else is an answer.
      if (!(error instanceof TypeError) || stopped?.()) throw error;
      lost = error;
    }
    if (response && (await stillBusy(response))) {
      if (++busy > busyTries) return response;
      await wait(busyPause(busy));
    } else {
      if (response && !again(response.status))
        // Failed on the server, which then knows nothing of it any more: the
        // failure is the answer.
        return response.status === 404 && refused ? refused : response;
      refused = response ?? refused;
      if (++failures > RETRIES) {
        if (response) return response;
        throw lost;
      }
      await wait(retryPause(failures));
    }
    if (stopped?.()) throw lost ?? new TypeError("Failed to fetch");
  }
}

// The same for work that fails by itself: once more after a lost connection
// (`again` says which errors that are). `work` must be repeatable (a read, a
// command whose body keeps its key).
const noConnection = (error: unknown) => error instanceof TypeError;
export async function repeated<T>(
  work: () => Promise<T>,
  { signal, wait = waitFor, again = noConnection }: { signal?: AbortSignal; wait?: (ms: number) => Promise<void>; again?: (error: unknown) => boolean } = {},
): Promise<T> {
  for (let failures = 1; ; failures++) {
    try {
      return await work();
    } catch (error) {
      if (!again(error) || failures > RETRIES) throw error;
    }
    signal?.throwIfAborted();
    await wait(retryPause(failures));
    signal?.throwIfAborted();
  }
}

// Parts of an import that the page sends itself (#2081). Whether one came in
// is not known once its answer is lost: it is sent again under the same key,
// here and when the person starts the same one again in this tab, so the
// server adds it once. `scope` names what is imported, the key belongs to
// the content; only an answer forgets it.
//
// A command (components/ui.tsx api() throws): no answer, a gateway's error
// page, or the server still at work on the first try.
const unanswered = (error: unknown) => {
  const e = error as { transient?: boolean; data?: { code?: string } | null } | null;
  return noConnection(error) || !!e?.transient || e?.data?.code === IDEMPOTENCY_CODES.processing;
};
export async function sendOnce<B extends object, T>(scope: string, body: B, send: (body: B) => Promise<T>, { signal, wait }: { signal?: AbortSignal; wait?: (ms: number) => Promise<void> } = {}): Promise<T> {
  keyed(body, draftKey(scope, JSON.stringify(body)));
  const result = await repeated(() => send(body), { signal, again: unanswered, wait: wait ?? ((ms) => online(signal).then(() => pause(ms, signal))) });
  draftSent(scope);
  return result;
}
// A request with a form or JSON (`post` is fetch).
const gatewayError = (status: number) => status === 502 || status === 503 || status === 504;
export async function postOnce(url: string, body: FormData | string, { post = fetch, wait }: { post?: typeof fetch; wait?: (ms: number) => Promise<void> } = {}): Promise<Response> {
  const content = typeof body === "string" ? body : JSON.stringify([...body].map(([name, value]) => [name, typeof value === "string" ? value : [value.name, value.size, value.lastModified]]));
  const headers = { ...idempotencyHeaders(draftKey(url, content)), ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}) };
  const response = await sendAgain(() => post(url, { method: "POST", headers, body }), { again: gatewayError, wait });
  if (response.ok) draftSent(url);
  return response;
}
