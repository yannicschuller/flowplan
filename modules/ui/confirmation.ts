// The state behind a button that confirms its own click (#1844,
// modules/ui/ui/confirm-button.tsx): idle, busy while its work runs, done for
// two seconds once the work succeeded, then idle again. Free of React, so
// the rules can be tested:
//   - Only `true` confirms. Work that throws, or ends with anything else
//     (many handlers catch their error and show it themselves), goes back
//     to idle.
//   - A click while the work runs does nothing; one during "done" starts
//     again, and the confirmation plays from the beginning.
//   - "busy" only shows after a moment, so a copy does not flash a spinner.
export type ConfirmState = "idle" | "busy" | "done";
export const DONE_MS = 2000;
export const BUSY_AFTER_MS = 150;

export function createConfirmation(show: (state: ConfirmState) => void) {
  let running = false;
  let mounted = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (state: ConfirmState) => {
    if (mounted) show(state);
  };
  return {
    // Runs the work and says whether it succeeded; an error reaches the caller.
    async run<T>(work: () => T | Promise<T>): Promise<boolean> {
      if (running) return false;
      running = true;
      clearTimeout(timer);
      set("idle");
      timer = setTimeout(() => set("busy"), BUSY_AFTER_MS);
      let worked = false;
      try {
        worked = (await work()) === true;
        return worked;
      } finally {
        running = false;
        clearTimeout(timer);
        set(worked ? "done" : "idle");
        if (worked && mounted) timer = setTimeout(() => set("idle"), DONE_MS);
      }
    },
    mount() {
      mounted = true;
    },
    unmount() {
      mounted = false;
      clearTimeout(timer);
    },
  };
}
