// Work that must not run twice at the same time: what a dialog's button
// creates. A second click while the first request is on its way does nothing
// (on a slow connection "Seite erstellen" made two pages). Free of React,
// so the rule can be tested; components/use-once.ts shows the button busy.
export function createOnce(show: (busy: boolean) => void = () => {}) {
  let running = false;
  // Starts the work at once (an event is still being handled) and answers
  // when it ended; undefined for a click that was ignored.
  return async function run<T>(work: () => T | Promise<T>): Promise<T | undefined> {
    if (running) return undefined;
    running = true;
    show(true);
    try {
      return await work();
    } finally {
      running = false;
      show(false);
    }
  };
}
