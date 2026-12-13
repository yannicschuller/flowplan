// Live streams of protected pages (#950, modules/page-locks/protected-pages.ts): a
// document's or record's changes, a board's cursors. They are opened while
// the session has the page's space unlocked and must end the moment that
// unlock does – "Sperren", a new protection password, or the 15 minutes
// running out – not at the stream's next keepalive check.
//
// - A lock (lockSpaceNow, setSpaceProtection) closes the session's streams
//   of the space at once, on this instance and – over the cluster bus –
//   on the others.
// - The stream knows until when the unlock lasts: a timer re-checks it
//   then, and every event sent after that moment waits for the re-check
//   (an unlock renewed meanwhile lets it through, in order; an expired one
//   closes the stream and drops it).
import { z } from "zod";
import { onBus, publish } from "@/modules/platform/cluster/bus";

type Watcher = { unlockKey: string; spaceId: string; revoke: () => void };
const hub: typeof globalThis & { flowplanUnlockStreams?: Set<Watcher>; flowplanUnlockBus?: boolean } = globalThis;
const watchers = (hub.flowplanUnlockStreams ??= new Set());

function closeHere(unlockKey: string | null, spaceId: string | null) {
  const snapshot = [...watchers];
  for (const w of snapshot)
    if ((unlockKey === null || w.unlockKey === unlockKey) && (spaceId === null || w.spaceId === spaceId)) {
      watchers.delete(w);
      try {
        w.revoke();
      } catch {}
    }
}
const unlockId = z.string().nullable().catch(null);
const unlockTarget = z.object({ unlockKey: unlockId, spaceId: unlockId });
if (!hub.flowplanUnlockBus) {
  hub.flowplanUnlockBus = true;
  onBus("unlock", (payload) => {
    if (payload == null) return;
    const target = unlockTarget.safeParse(payload).data;
    closeHere(target?.unlockKey ?? null, target?.spaceId ?? null);
  });
}

// The unlock of a session (`unlockKey`, or every session: null) for a space
// (or every space: null) ended: its live streams close.
export function closeUnlockedStreams(unlockKey: string | null, spaceId: string | null) {
  closeHere(unlockKey, spaceId);
  publish("unlock", { unlockKey, spaceId });
}

// Guards a stream of a page behind the space's protection. `until` is when
// the unlock ends as the stream opened; `recheck` reads it again (null:
// locked). Returns the `send` to use instead of the stream's own and the
// function that forgets the guard when the stream ends.
export function guardUnlockedStream(options: {
  unlockKey: string;
  spaceId: string;
  until: number;
  recheck: () => Promise<number | null>;
  send: (chunk: string) => void;
  revoke: () => void;
}) {
  let until = options.until;
  let pending: string[] | null = null;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watcher: Watcher = { unlockKey: options.unlockKey, spaceId: options.spaceId, revoke: () => end() };
  watchers.add(watcher);
  const forget = () => {
    done = true;
    pending = null;
    if (timer) clearTimeout(timer);
    watchers.delete(watcher);
  };
  const end = () => {
    if (done) return;
    forget();
    options.revoke();
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    // setTimeout holds at most about 24.8 days; an unlock lasts minutes.
    timer = setTimeout(recheck, Math.max(0, Math.min(until - Date.now(), 2_147_000_000)));
    timer.unref?.();
  };
  const check = async () => {
    if (done) return;
    pending ??= [];
    let next: number | null = null;
    try {
      next = await options.recheck();
    } catch {}
    if (done) return;
    if (next === null || next <= Date.now()) return end();
    until = next;
    const queued = pending;
    pending = null;
    try {
      for (const chunk of queued) options.send(chunk);
    } catch {
      return end();
    }
    schedule();
  };
  const recheck = () => {
    check().catch((error) => {
      forget();
      console.error("Protected stream check failed", error);
    });
  };
  schedule();
  const send = (chunk: string) => {
    if (done) return;
    if (pending) {
      pending.push(chunk);
      return;
    }
    if (Date.now() < until) return options.send(chunk);
    pending = [chunk];
    recheck();
  };
  return { send, forget };
}
