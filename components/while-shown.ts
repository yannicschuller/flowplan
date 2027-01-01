// A tab nobody looks at gives its live streams back. Browsers allow six
// connections per server over HTTP/1.1, for all tabs together (an address
// like http://server:3000, a proxy without HTTP/2): with a few tabs open in
// the background every further request – saving, opening a page – would wait
// without an end and without an error.
//
// `pause` runs once the tab was hidden for a minute (a quick look at another
// tab changes nothing), `resume` as soon as it is shown again.
export const HIDDEN_MS = 60_000;

export type ShownEnv = {
  hidden: () => boolean;
  // Tells when the tab is hidden or shown; answers how to stop.
  watch: (changed: () => void) => () => void;
};
export const shownEnv: ShownEnv = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  watch: (changed) => {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  },
};

// `paused`: nothing was opened yet, because the tab began in the background.
export function whileShown({ pause, resume, paused = false }: { pause: () => void; resume: () => void; paused?: boolean }, env: ShownEnv = shownEnv): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    if (env.hidden()) {
      if (!paused)
        timer = setTimeout(() => {
          paused = true;
          pause();
        }, HIDDEN_MS);
    } else if (paused) {
      paused = false;
      resume();
    }
  };
  const unwatch = env.watch(changed);
  if (env.hidden()) changed();
  return () => {
    clearTimeout(timer);
    unwatch();
  };
}
