// The one page being opened in the main pane. Its request ends as soon as
// another page, a screen or another workspace is opened: clicked through
// quickly, every page before would keep loading to its end and share a slow
// connection (and, without HTTP/2, the browser's six connections) with the
// one that is wanted.

// A page opened again within this time (a double click, a tap that counted
// twice) waits for the request under way. Later it is asked for anew: who
// taps again after a while does so because nothing came.
export const TWICE_MS = 1000;

export type Opening = { signal: AbortSignal; done: () => void };
type Running = { place: string; at: number; abort: AbortController; finished: Promise<void> };

export function pageOpening(now: () => number = Date.now) {
  let running: Running | null = null;
  const stop = () => {
    running?.abort.abort();
    running = null;
  };
  return {
    // The request under way for this very place, asked for a moment ago.
    twice: (place: string) => (running?.place === place && now() - running.at < TWICE_MS ? running.finished : null),
    // Starts one; the one before ends. `done` belongs into a `finally`.
    begin(place: string): Opening {
      stop();
      let finish = () => {};
      const mine: Running = { place, at: now(), abort: new AbortController(), finished: new Promise((resolve) => (finish = resolve)) };
      running = mine;
      return {
        signal: mine.abort.signal,
        done: () => {
          if (running === mine) running = null;
          finish();
        },
      };
    },
    // Another workspace, a screen: nobody waits for the page any more.
    stop,
  };
}
