// A request that is sent again after the connection was lost for a moment
// (uploads: modules/ui/upload-progress.ts, modules/ui/chunked-upload-client.ts). Only for
// requests the server applies once however often they come: with an
// Idempotency-Key, or the end of an upload in parts.
import { z } from "zod";
import { IDEMPOTENCY_CODES } from "@/modules/platform/idempotency-key";

const coded = z.object({ code: z.string() });

export const RETRIES = 4;
// 1, 2, 4 and 8 seconds.
export const retryPause = (failures: number) => 1000 * 2 ** (failures - 1);
export const waitFor = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
// The first request is still at work on the server (its answer was lost):
// asked again after 2, 4, 8 and then every 10 seconds, `busyTries` times.
const busyPause = (tries: number) => Math.min(10_000, 1000 * 2 ** tries);

async function stillBusy(response: Response) {
  if (response.status !== 409) return false;
  const [body] = await Promise.allSettled([response.clone().json()]);
  return body.status === "fulfilled" && coded.safeParse(body.value).data?.code === IDEMPOTENCY_CODES.processing;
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

// The same for work that fails by itself: once more after a lost connection.
// `work` must be repeatable (a read, a command whose body keeps its key).
export async function repeated<T>(work: () => Promise<T>, { signal, wait = waitFor }: { signal?: AbortSignal; wait?: (ms: number) => Promise<void> } = {}): Promise<T> {
  for (let failures = 1; ; failures++) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof TypeError) || failures > RETRIES) throw error;
    }
    signal?.throwIfAborted();
    await wait(retryPause(failures));
    signal?.throwIfAborted();
  }
}
