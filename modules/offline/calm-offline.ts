// When the top bar's offline icon shows (modules/offline/ui/offline-status.tsx,
// #1354): a connection that drops for a moment – a tunnel, a lift, a
// change between Wi-Fi and mobile data – flashes nothing. The icon (and its
// one announcement for screen readers) comes only once the device has been
// offline for OFFLINE_NOTICE_DELAY, and goes away without a sound as soon
// as the connection is back. A page that starts offline (opened without a
// connection, the app's stored copy of a server it cannot reach) shows it
// at once: that is no brief drop.

export const OFFLINE_NOTICE_DELAY = 3000;
// Offline reported this soon after the start counts as starting offline.
export const OFFLINE_START_GRACE = 1500;

// What `set` hands back for `clear`: the platform's timer, or a test clock's id.
export type TimerHandle = ReturnType<typeof setTimeout> | number;

type Timers = {
  now: () => number;
  set: (run: () => void, ms: number) => TimerHandle;
  clear: (handle: TimerHandle) => void;
};

const browserTimers: Timers = {
  now: () => Date.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle),
};

// `show` hears every change of whether the icon shows (never the same value
// twice in a row). `update` takes the connection as the page knows it.
export function calmOffline(show: (shown: boolean) => void, timers: Timers = browserTimers) {
  const startedAt = timers.now();
  let shown = false;
  let pending: TimerHandle | null = null;
  const set = (value: boolean) => {
    if (value === shown) return;
    shown = value;
    show(value);
  };
  const cancel = () => {
    if (pending === null) return;
    timers.clear(pending);
    pending = null;
  };
  return {
    update(online: boolean) {
      if (online) {
        cancel();
        set(false);
        return;
      }
      if (shown || pending !== null) return;
      if (timers.now() - startedAt < OFFLINE_START_GRACE) {
        set(true);
        return;
      }
      pending = timers.set(() => {
        pending = null;
        set(true);
      }, OFFLINE_NOTICE_DELAY);
    },
    stop: cancel,
  };
}
