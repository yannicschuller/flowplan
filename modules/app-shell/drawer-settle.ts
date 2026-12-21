// Runs `run` once the navigation drawer has slid in (#1314 follow-up): the
// app's state for the open drawer – the page beside it inert, the focus in
// the drawer, "back" closing it – re-renders the whole shell and makes the
// browser restyle the page (inert on a large document). Done while the
// drawer slides, that work landed in the slide's first frames on phones:
// it started late and stuttered. The slide itself only moves the drawer's
// layer (transform) and fades the scrim (opacity), both on the compositor,
// and the scrim takes every tap meanwhile, so nothing is missed.
//
// When: the drawer's transform transition ends; without one (reduce
// motion, no transition) after the next two frames, once the open drawer
// has been painted; at the latest after its duration and a margin, in case
// the transition never ends (cut short, a hidden tab). Returns a cancel.
import { z } from "zod";

const transitionProperty = z.object({ propertyName: z.string() });

export type SettleTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;
export type SettleEnv = {
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  frame: (fn: () => void) => number;
  cancelFrame: (id: number) => void;
};

const browserEnv = (): SettleEnv => ({
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  frame: (fn) => requestAnimationFrame(fn),
  cancelFrame: (id) => cancelAnimationFrame(id),
});

// A CSS time list ("0.28s, 0s", "280ms") as milliseconds: the longest.
export function longestDurationMs(value: string): number {
  let longest = 0;
  for (const part of value.split(",")) {
    const text = part.trim();
    const n = parseFloat(text);
    if (!Number.isFinite(n)) continue;
    longest = Math.max(longest, text.endsWith("ms") ? n : n * 1000);
  }
  return longest;
}

export const SETTLE_MARGIN_MS = 120;

export function afterDrawerSlide(target: SettleTarget | null, durationMs: number, run: () => void, env: SettleEnv = browserEnv()): () => void {
  let done = false;
  let timer: number | null = null;
  let frames: number[] = [];
  const finish = () => {
    if (done) return;
    done = true;
    cancel();
    run();
  };
  const ended = (e: Event) => {
    if (e.target !== target) return;
    const name = transitionProperty.safeParse(e).data?.propertyName;
    if (!name || name === "transform") finish();
  };
  const cancel = () => {
    target?.removeEventListener("transitionend", ended);
    target?.removeEventListener("transitioncancel", ended);
    if (timer !== null) env.clearTimeout(timer);
    for (const id of frames) env.cancelFrame(id);
    frames = [];
  };
  if (!target || durationMs <= 0) {
    // Painted open first, then the rest.
    frames.push(env.frame(() => frames.push(env.frame(finish))));
  } else {
    target.addEventListener("transitionend", ended);
    target.addEventListener("transitioncancel", ended);
    timer = env.setTimeout(finish, durationMs + SETTLE_MARGIN_MS);
  }
  return () => {
    done = true;
    cancel();
  };
}
