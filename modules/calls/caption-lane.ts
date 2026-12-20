// The live captions' own lane to the speech recognition (#1316): captions
// never wait behind recordings, meeting transcripts or voice notes in the
// instance-wide queue (modules/transcription/transcribe.ts withTranscriptionSlot), and a
// caption that comes too late is not shown at all.
//
//   Slots     CALLS_CAPTION_CONCURRENCY requests at a time across every
//             process and instance (default 2; 0 = no limit), through the
//             shared slots of modules/platform/concurrency.ts – apart from the
//             transcripts' WHISPER_CONCURRENCY.
//   Too old   a chunk whose speech ended more than
//             CALLS_CAPTION_MAX_AGE_SECONDS ago (default 8) when its turn
//             comes is dropped: not transcribed, not counted against
//             anyone's minutes.
//   Newest    per speaker only the newest waiting chunk is kept: a newer
//             one makes an older one that still waits give up (in this
//             process – a speaker's chunks usually reach the same one).
import { takeSlot } from "@/modules/platform/concurrency";

type Env = Record<string, string | undefined>;
export function captionConcurrency(env: Env = process.env) {
  const raw = env.CALLS_CAPTION_CONCURRENCY?.trim();
  if (!raw) return 2;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 100) : 2;
}
export function captionMaxAgeMs(env: Env = process.env) {
  const n = Number(env.CALLS_CAPTION_MAX_AGE_SECONDS);
  return (Number.isFinite(n) && n > 0 ? Math.min(n, 120) : 8) * 1000;
}
// When the chunk's speech ended, from how old the browser says it was when
// sending (milliseconds; relative, so a wrong clock in the browser does not
// matter): never in the future, never older than a minute.
export const captionRecordedAt = (age: number | undefined, now = Date.now()) => now - Math.min(60_000, Math.max(0, Math.floor(age ?? 0) || 0));

export type LaneOutcome<T> = { done: true; value: T } | { done: false; dropped: "stale" | "superseded" };
export type LaneOptions = {
  now?: () => number;
  max?: number;
  maxAgeMs?: number;
  take?: (max: number) => Promise<(() => void) | null>;
  sleep?: (ms: number) => Promise<void>;
};

const runtime = globalThis as typeof globalThis & { flowplanCaptionLane?: { waiting: Map<string, number>; tickets: number } };
const lane = () => (runtime.flowplanCaptionLane ??= { waiting: new Map(), tickets: 0 });

// Runs `work` in the caption lane for `key` (call and speaker), or drops it.
export async function inCaptionLane<T>(key: string, recordedAt: number, work: () => Promise<T>, o: LaneOptions = {}): Promise<LaneOutcome<T>> {
  const now = o.now ?? Date.now;
  const max = o.max ?? captionConcurrency();
  const maxAge = o.maxAgeMs ?? captionMaxAgeMs();
  const take = o.take ?? ((n: number) => takeSlot("caption-running", n));
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const state = lane();
  const ticket = ++state.tickets;
  state.waiting.set(key, ticket);
  const newest = () => state.waiting.get(key) === ticket;
  try {
    let wait = 25;
    for (;;) {
      if (!newest()) return { done: false, dropped: "superseded" };
      if (now() - recordedAt > maxAge) return { done: false, dropped: "stale" };
      const release = max ? await take(max) : () => {};
      if (release) {
        // A newer chunk came while this one took its slot.
        if (!newest()) {
          release();
          return { done: false, dropped: "superseded" };
        }
        state.waiting.delete(key);
        try {
          return { done: true, value: await work() };
        } finally {
          release();
        }
      }
      await sleep(wait);
      wait = Math.min(200, wait * 2);
    }
  } finally {
    if (newest()) state.waiting.delete(key);
  }
}
