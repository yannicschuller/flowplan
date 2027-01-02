// A request that is sent again after the connection was lost for a moment
// (uploads: lib/upload-progress.ts, lib/chunked-upload-client.ts). Only for
// requests the server applies once however often they come: with an
// Idempotency-Key, or the end of an upload in parts.
import { IDEMPOTENCY_CODES, idempotencyHeaders, keyed, newIdempotencyKey } from "./idempotency-key";
import { fingerprint, forgetImport, unfinishedImport, type ImportPart } from "./unfinished-imports";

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

// An import that the page sends itself (#2081), in one part or several. A part
// that was answered is not sent again when the same import is started once more
// after it broke off. Whether one came in is not known once its answer is lost:
// it goes again under the same key, here and on the next try in this tab, so
// the server adds it once (lib/unfinished-imports.ts).
//
// No answer (components/ui.tsx api() throws): a lost connection, the device
// offline, a gateway's error page, or the server still at work on the first try.
const offline = (error: unknown) => (error as Error | null)?.name === "OfflineNotice";
const unanswered = (error: unknown) => {
  const e = error as { transient?: boolean; data?: { code?: string } | null } | null;
  return noConnection(error) || offline(error) || !!e?.transient || e?.data?.code === IDEMPOTENCY_CODES.processing;
};
// The server has the part and is not done with it: it says so, or the gateway
// did not wait for it any longer.
const stillAtIt = (error: unknown) => {
  const e = error as { status?: number; data?: { code?: string } | null } | null;
  return e?.status === 504 || e?.data?.code === IDEMPOTENCY_CODES.processing;
};
// Worth importing again as it is: no answer, the server failed, or it refused
// for now (signed out, too many requests). Anything else is refused again.
export const brokeOff = (error: unknown) => {
  const status = (error as { status?: number } | null)?.status ?? 0;
  return unanswered(error) || status >= 500 || status === 401 || status === 408 || status === 429;
};
type SendOptions<T> = {
  // Cancel: ends every wait. Only with it the import waits for the device to
  // be online again; without, nobody could end that.
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
  // A try got no answer, and the next one is waited for.
  onWait?: () => void;
  // Whether what an earlier try added is still there.
  still?: (answer: T) => boolean;
  // Whether the answer names something known to be deleted. To an earlier
  // try's key the server repeats its answer, whatever happened since: then
  // the part goes once more, under a new key. Not `!still`: what came in
  // without an answer may not be loaded yet.
  gone?: (answer: T) => boolean;
  // In since an earlier try: nothing is sent.
  onKnown?: () => void;
};
// Cancelled, the part under way may still come to its end, so that what is in
// can be told; the answer of a dead connection is not waited for. The server
// may still be at it then: `late` ends with its answer.
const LAST_MOMENT = 5000;
export class StillUnderWay extends Error {
  name = "AbortError";
  constructor(readonly late: Promise<unknown>) {
    super("Cancelled");
  }
}
async function untilCancelled<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    over = () => void (timer = setTimeout(() => reject(new StillUnderWay(work)), LAST_MOMENT));
    signal.addEventListener("abort", over);
  });
  try {
    return await Promise.race([work, cancelled]);
  } finally {
    signal.removeEventListener("abort", over);
    clearTimeout(timer);
  }
}
export function importRun(scope: string) {
  const known = unfinishedImport(scope);
  const { parts } = known;
  // The same content twice in one import is meant twice.
  const sent = new Map<string, number>();
  return {
    prepared: <T>() => known.prepared as T | undefined,
    prepare: (value: unknown) => void (known.prepared = value),
    async send<B extends object, T>(body: B, send: (body: B) => Promise<T>, { signal, wait, onWait, still, gone, onKnown }: SendOptions<T> = {}): Promise<T> {
      const content = fingerprint(JSON.stringify(body));
      const nth = (sent.get(content) ?? 0) + 1;
      sent.set(content, nth);
      const id = `${content}:${nth}`;
      const before = parts.get(id);
      // In by now, and not taken away again.
      if (before?.answer && (still?.(before.answer.value as T) ?? true)) {
        onKnown?.();
        return before.answer.value as T;
      }
      signal?.throwIfAborted();
      const next = wait ?? (signal ? (ms: number) => online(signal).then(() => pause(ms, signal)) : waitFor);
      let atIt = false;
      const under = (part: ImportPart) => {
        parts.set(id, part);
        keyed(body, part.key);
        return repeated(() => send(body), {
          signal,
          again: (error) => ((atIt = stillAtIt(error)), unanswered(error) && (!!signal || !offline(error))),
          wait: (ms) => (onWait?.(), next(ms)),
        }).then((value) => ((part.answer = { value }), value));
      };
      const anew = () => under({ key: newIdempotencyKey() });
      const work = before && !before.answer ? under(before).then((value) => (!signal?.aborted && gone?.(value) ? anew() : value)) : anew();
      try {
        return await (signal ? untilCancelled(work, signal) : work);
      } catch (error) {
        // Refused: the server knows nothing of it.
        if (!signal?.aborted && !unanswered(error)) parts.delete(id);
        // Cancelled between two tries: nobody hears its answer any more.
        if (signal?.aborted && atIt && !(error instanceof StillUnderWay)) throw new StillUnderWay(new Promise(() => {}));
        throw error;
      }
    },
    // Complete, or nothing came in: nothing to go on with.
    end(complete: boolean) {
      if (complete || !parts.size) forgetImport(scope);
    },
  };
}
// An import of one part.
export const onceScope = (what: string, body: object) => `${what}:${fingerprint(JSON.stringify(body))}`;
export async function sendOnce<B extends object, T>(what: string, body: B, send: (body: B) => Promise<T>, options?: SendOptions<T>): Promise<T> {
  const run = importRun(onceScope(what, body));
  let complete = false;
  try {
    const answer = await run.send(body, send, options);
    complete = true;
    return answer;
  } finally {
    run.end(complete);
  }
}
// A request with a form or JSON (`post` is fetch). `signal`: cancelled, it is
// not sent again; the one under way comes to its end. `gone` as above, asked
// with the answer's JSON.
const gatewayError = (status: number) => status === 502 || status === 503 || status === 504;
export function postScope(url: string, body: FormData | string) {
  const content = typeof body === "string" ? body : JSON.stringify([...body].map(([name, value]) => [name, typeof value === "string" ? value : [value.name, value.size, value.lastModified]]));
  return `${url}:${fingerprint(content)}`;
}
type PostOptions = { post?: typeof fetch; signal?: AbortSignal; wait?: (ms: number) => Promise<void>; gone?: (answer: Record<string, unknown>) => boolean };
export async function postOnce(url: string, body: FormData | string, options: PostOptions = {}): Promise<Response> {
  const { post = fetch, signal, wait = (ms) => pause(ms, signal), gone } = options;
  const scope = postScope(url, body);
  const { parts } = unfinishedImport(scope);
  const before = parts.get("");
  const part = before ?? { key: newIdempotencyKey() };
  parts.set("", part);
  const headers = { ...idempotencyHeaders(part.key), ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}) };
  const response = await sendAgain(() => post(url, { method: "POST", headers, body }), { again: gatewayError, wait, stopped: () => !!signal?.aborted });
  if (!response.ok) return response;
  forgetImport(scope);
  const answer = before && gone && !signal?.aborted ? await response.clone().json().catch(() => null) : null;
  return answer && gone!(answer) ? postOnce(url, body, options) : response;
}
