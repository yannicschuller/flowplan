// A view that loads its data itself and again and again (an embedded
// database, a dashboard tile, a record of another database): one load at a
// time. Asked for while one is under way – it may have read the state from
// before – one more follows it, shared by everyone who asked meanwhile. The
// timer never adds to a load under way: on a slow line the next tick made
// each answer outdated before it was there.

// The timer looks this often whether a load is due …
export const TICK_MS = 2_500;
// … which it is this long after the last one: with the workspace's live
// signal only as a safety net (and to stay among those who have the page
// open, lib/page-presence.ts), without it as the main frame's.
export const LIVE_PAUSE_MS = 30_000;
export const POLL_PAUSE_MS = 10_000;
// A load without an answer for this long (the network changed, the device
// slept) holds nobody up any more.
export const HANGS_MS = 30_000;

export function pacedReload<T>(run: () => Promise<T>, now: () => number = Date.now) {
  let running: object | null = null,
    next: { promise: Promise<T>; take: (load: Promise<T>) => void } | null = null,
    last = -Infinity;
  const ended = (load: object) => {
    if (running !== load) return null;
    running = null;
    last = now();
    const waiting = next;
    next = null;
    waiting?.take(start());
    return waiting;
  };
  // Who waits for a load that hangs gets the answer of the one after it;
  // `again`: this is that one.
  const start = (again = false): Promise<T> => {
    const load = (running = {});
    return new Promise<T>((done, fail) => {
      const timer = setTimeout(() => {
        const waiting = ended(load);
        if (waiting) done(waiting.promise);
        else if (!again) done(start(true));
      }, HANGS_MS);
      // Node (the tests) does not stay up for it.
      (timer as { unref?: () => void }).unref?.();
      run()
        .finally(() => {
          clearTimeout(timer);
          ended(load);
        })
        .then(done, fail);
    });
  };
  return {
    ask(): Promise<T> {
      if (!running) return start();
      if (!next) {
        let take!: (load: Promise<T>) => void;
        next = { promise: new Promise<T>((done) => (take = done)), take };
      }
      return next.promise;
    },
    // By the timer: `pause` ms after the last load ended.
    tick(pause: number) {
      if (!running && now() - last >= pause) void start().catch(() => {});
    },
  };
}
