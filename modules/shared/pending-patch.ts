// A setting saved a moment after it was changed – the colour picker while
// it is dragged – as a patch of only the fields that changed (#945). The
// changes made meanwhile are put together; `flush` sends what waits at
// once: when the dialog closes, the component goes or the page is left.
// Before, closing within the wait dropped the save – the colour showed but
// was never stored. Pure: no React, no DOM (tests drive it with their own
// timers).
export type PendingPatch<P extends object> = {
  // Notes the change and sends everything waiting after `wait` ms (0: at
  // the next turn), unless another change comes first.
  change(patch: P, wait?: number): void;
  // Sends what waits now (nothing when nothing does).
  flush(): void;
  // Whether a change waits to be sent.
  waiting(): boolean;
};
type TimerHandle = ReturnType<typeof setTimeout> | number;
type Timers = { set: (fn: () => void, ms: number) => TimerHandle; clear: (timer: TimerHandle) => void };
const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export function pendingPatch<P extends object>(send: (patch: P) => void, timers: Timers = realTimers): PendingPatch<P> {
  let waiting: P | null = null;
  let timer: TimerHandle | null = null;
  const flush = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    if (!waiting) return;
    const patch = waiting;
    waiting = null;
    send(patch);
  };
  return {
    change(patch, wait = 0) {
      waiting = { ...waiting, ...patch };
      if (timer !== null) timers.clear(timer);
      timer = timers.set(flush, wait);
    },
    flush,
    waiting: () => waiting !== null,
  };
}
