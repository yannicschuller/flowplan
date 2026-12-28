// The connection is back after the top bar showed the offline icon
// (lib/calm-offline.ts): messages about it go at once, and once nothing
// waits on this device any more it is said, once. Something the server
// refuses keeps its own note (components/unsent-note.tsx), so then nothing
// is claimed here.
export const BACK_ONLINE_CHECK_MS = 700;
export const BACK_ONLINE_GIVE_UP_MS = 60_000;

type Timers = { now: () => number; set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const browserTimers: Timers = {
  now: () => Date.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function backOnline({ waiting, onSent }: { waiting: () => boolean; onSent: () => void }, timers: Timers = browserTimers) {
  let timer: unknown = null;
  const stop = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  return {
    stop,
    // The connection returned. Asked twice in a row: an editor marks what
    // it still holds a moment later.
    back() {
      stop();
      const until = timers.now() + BACK_ONLINE_GIVE_UP_MS;
      let clear = 0;
      const look = () => {
        timer = null;
        clear = waiting() ? 0 : clear + 1;
        if (clear >= 2) return onSent();
        if (timers.now() < until) timer = timers.set(look, BACK_ONLINE_CHECK_MS);
      };
      timer = timers.set(look, BACK_ONLINE_CHECK_MS);
    },
  };
}
