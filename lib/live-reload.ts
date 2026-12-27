// A view that shows what changes elsewhere (the open trash, #1571) asks
// again on the workspace's live signal ("flowplan:workspace-changed",
// components/use-workspace-signals.ts): at once, but at most every `gap` ms
// while signals keep coming, and only while the tab is shown – a hidden tab
// asks when it is shown again. The last signal is never dropped.
export type LiveReloadEnv = {
  now: () => number;
  hidden: () => boolean;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
};

export function liveReload(run: () => void, gap: number, env: LiveReloadEnv) {
  let last = -Infinity,
    timer: unknown = null,
    waiting = false;
  const fire = () => {
    timer = null;
    // Hidden: kept until shown().
    if (!waiting || env.hidden()) return;
    waiting = false;
    last = env.now();
    run();
  };
  const plan = () => {
    if (timer === null) timer = env.setTimeout(fire, Math.max(0, last + gap - env.now()));
  };
  return {
    signal: () => {
      waiting = true;
      if (!env.hidden()) plan();
    },
    shown: () => {
      if (waiting && !env.hidden()) plan();
    },
    stop: () => {
      if (timer !== null) env.clearTimeout(timer);
      timer = null;
      waiting = false;
    },
  };
}

// Whether a signal concerns these pages. None named in the signal: any may
// have changed (after a lost connection). No pages asked for: every signal.
export function concernsPages(changed: readonly string[] | null | undefined, pages: readonly (string | undefined)[] | undefined) {
  return !pages || !changed?.length || pages.some((id) => !!id && changed.includes(id));
}
