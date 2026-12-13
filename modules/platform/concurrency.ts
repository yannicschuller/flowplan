// Parallel AI answers per person (AI_LIMITS.concurrent, modules/ai/run.ts), and
// other slots shared across instances (takeSlot: the transcription queue).
//
// A single container counts in memory. In cluster mode a person's requests
// reach different instances, so the count is shared through Redis: one
// sorted set per person, an entry per running answer with the time it
// lapses as its score. Taking a slot is one Lua script (drop lapsed
// entries, refuse when full, add) and so atomic across instances; giving it
// back removes the entry. An entry lapses after SLOT_TTL_MS unless the
// instance running the answer renews it (every RENEW_MS while it streams) –
// so an instance that crashed mid-answer frees its slots by itself instead
// of blocking the person (a plain INCR/DECR counter would stay up).
//
// Redis away (or failing, or slower than ANSWER_MS): each instance counts
// on its own, as a single container does (fail open, logged once until
// Redis answers again) and asks Redis again after DOWN_MS – a request never
// waits for an absent Redis longer than ANSWER_MS.
//
// Several processes on one host (FLOWPLAN_PROCESSES, without cluster mode):
// the supervisor (scripts/processes.mjs) keeps the slots instead of Redis,
// with the same expiry and renewal; the slots of a process that ended go
// back at once. No answer within ANSWER_MS: this process counts on its own.
import { randomUUID } from "node:crypto";
import { clusterMode, redisPrefix } from "@/modules/platform/cluster/config";
import { redis } from "@/modules/platform/cluster/bus";
import { callIpc, multiProcess } from "@/modules/platform/cluster/processes";
import { errorText } from "./error-message";

export const SLOT_TTL_MS = 120_000;
const RENEW_MS = 30_000;
const ANSWER_MS = 1_000;
const DOWN_MS = 15_000;

const TAKE = `-- ai-slot take
local key, now, ttl, max = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
if redis.call('ZCARD', key) >= max then return 0 end
redis.call('ZADD', key, now + ttl, ARGV[4])
redis.call('PEXPIRE', key, ttl)
return 1`;
const RENEW = `-- ai-slot renew
if redis.call('ZSCORE', KEYS[1], ARGV[2]) then
  redis.call('ZADD', KEYS[1], ARGV[1], ARGV[2])
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[3]))
end
return 1`;

type State = { local: Map<string, number>; redisDown: boolean; downAt: number };
const holder: typeof globalThis & { flowplanAiSlots?: State } = globalThis;
const state = (): State => (holder.flowplanAiSlots ??= { local: new Map(), redisDown: false, downAt: 0 });
const keyOf = (name: string) => `${redisPrefix()}${name}`;

function takeLocal(userId: string, max: number): (() => void) | null {
  const s = state();
  const count = s.local.get(userId) || 0;
  if (count >= max) return null;
  s.local.set(userId, count + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (s.local.get(userId) || 1) - 1;
    if (left > 0) s.local.set(userId, left);
    else s.local.delete(userId);
  };
}

function redisFailed(cause: unknown) {
  const s = state();
  s.downAt = Date.now();
  if (s.redisDown) return;
  s.redisDown = true;
  console.error("AI: Redis unavailable, parallel AI answers are counted per instance", errorText(cause));
}

// A slot for one answer of the person, or null when `max` run already.
// The function returned gives it back (call it once the answer ended;
// further calls do nothing).
export async function takeAiSlot(userId: string, max: number, now = Date.now()): Promise<(() => void) | null> {
  return await takeSlot(`ai-running:${userId}`, max, now);
}
// The same for any named set of slots (the instance-wide transcription
// queue, modules/transcription/transcribe.ts WHISPER_CONCURRENCY): `userId` is then its name.
export async function takeSlot(userId: string, max: number, now = Date.now()): Promise<(() => void) | null> {
  if (!clusterMode()) return multiProcess() ? await takeShared(userId, max) : takeLocal(userId, max);
  const s = state();
  if (s.redisDown && Date.now() - s.downAt < DOWN_MS) return takeLocal(userId, max);
  const key = keyOf(userId);
  const slot = randomUUID();
  let taken: boolean;
  try {
    const asked = redis().eval(TAKE, [key], [now, SLOT_TTL_MS, max, slot]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${ANSWER_MS} ms`)), ANSWER_MS);
    });
    try {
      taken = Number(await Promise.race([asked, late])) === 1;
    } catch (error) {
      // A slot taken after all, too late: given back.
      asked.then((answer) => (Number(answer) === 1 ? redis().command("ZREM", key, slot) : null)).catch(() => console.error("Failed to release late Redis slot"));
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (state().redisDown) {
      state().redisDown = false;
      console.log("AI: Redis answers again, parallel AI answers are counted across instances");
    }
  } catch (error) {
    redisFailed(error);
    return takeLocal(userId, max);
  }
  if (!taken) return null;
  const renew = setInterval(() => {
    redis()
      .eval(RENEW, [key], [Date.now() + SLOT_TTL_MS, slot, SLOT_TTL_MS])
      .catch(() => console.error("Failed to renew Redis slot"));
  }, RENEW_MS);
  renew.unref?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    clearInterval(renew);
    // If this fails, the entry lapses after SLOT_TTL_MS.
    redis()
      .command("ZREM", key, slot)
      .catch(() => console.error("Failed to release Redis slot"));
  };
}

// The supervisor's slots (several processes on one host).
async function takeShared(userId: string, max: number): Promise<(() => void) | null> {
  const key = keyOf(userId);
  const slot = randomUUID();
  let taken: boolean;
  try {
    taken = Number(await callIpc<number>("ai-take", { key, max, ttl: SLOT_TTL_MS, slot }, ANSWER_MS)) === 1;
  } catch {
    return takeLocal(userId, max);
  }
  if (!taken) return null;
  const renew = setInterval(() => {
    callIpc("ai-renew", { key, slot, ttl: SLOT_TTL_MS }, ANSWER_MS).catch(() => console.error("Failed to renew supervisor slot"));
  }, RENEW_MS);
  renew.unref?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    clearInterval(renew);
    callIpc("ai-release", { key, slot }, ANSWER_MS).catch(() => console.error("Failed to release supervisor slot"));
  };
}
