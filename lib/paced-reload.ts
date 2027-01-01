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

export function pacedReload<T>(run: () => Promise<T>, now: () => number = Date.now) {
  let running: Promise<T> | null = null,
    next: Promise<T> | null = null,
    last = -Infinity;
  const start = () => {
    const turn: Promise<T> = run().finally(() => {
      last = now();
      if (running === turn) running = null;
    });
    running = turn;
    return turn;
  };
  return {
    ask(): Promise<T> {
      if (!running) return next ?? start();
      const begin = () => {
        next = null;
        return start();
      };
      return (next ??= running.then(begin, begin));
    },
    // By the timer: `pause` ms after the last load ended.
    tick(pause: number) {
      if (!running && !next && now() - last >= pause) void start().catch(() => {});
    },
  };
}
