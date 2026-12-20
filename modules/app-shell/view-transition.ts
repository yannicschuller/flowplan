// View transitions of the app shell (View Transitions API): opening a page
// or another screen. The old view is captured, React draws the new one at
// once (flushSync) and the browser fades the new main pane in – opacity
// only, about 100 ms; the old one goes at once, so two pages never show
// through each other (#1354, app/globals.css). Nothing travels: no title, icon or
// card flies to its place, everything appears where it ends (#260). Off
// when the browser cannot, with "Animationen: Aus" or the system's reduced
// motion (modules/ui/motion.ts), or when the tab is hidden.
//
// Nothing waits for an animation: a tap or key during one ends it at once
// (the page below stays clickable, app/globals.css), and a change that
// comes while a transition is still running – or right after the last one,
// as when someone clicks through pages quickly – happens without one.
// A change still waiting for its old picture to be taken is applied first,
// so changes never overtake each other.
//
// On phones a page change also slides a little (#1354, mobile track): in
// from the right when going forward, from the left when going back
// (modules/settings-kit/view-direction.ts; data-view-direction on <html>, app/globals.css)
// – only with "Animationen: Normal" and no reduced motion.
import { flushSync } from "react-dom";
import { motionLevel } from "@/modules/ui/motion";
import { takeViewDirection, watchHistoryDirection, type ViewDirection } from "@/modules/settings-kit/view-direction";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";

export type ViewKind = "page";

/** Changes closer together than this go without a transition. */
export const RAPID_MS = 350;

type Transition = { finished: Promise<void>; ready?: Promise<void>; skipTransition: () => void };
type StartViewTransition = (update: () => void) => Transition;

type TransitionState = { active: Transition | null; pending: { run: () => void; done: boolean } | null; last: number; installed: boolean; off: number };
const state: TransitionState = {
  active: null,
  pending: null,
  last: -Infinity,
  installed: false,
  off: 0,
};

function start(): StartViewTransition | null {
  if (typeof document === "undefined") return null;
  const doc = document;
  return typeof doc.startViewTransition === "function" ? doc.startViewTransition.bind(doc) : null;
}

/** Whether a transition would run now (support, motion settings, tab). */
export function viewTransitionsEnabled() {
  return !!start() && motionLevel() !== "off" && document.visibilityState === "visible";
}

/** How long the fallback's fade-in of the new view lasts (app/globals.css,
 *  html[data-view-fade]). */
export const FADE_MS = 120;

/** Whether the fallback fade may run: the motion settings allow a short
 *  fade (as for a transition) and the tab is visible. */
function fadeFallbackEnabled() {
  return typeof document !== "undefined" && motionLevel() !== "off" && document.visibilityState === "visible";
}

let fadeTimer: ReturnType<typeof setTimeout> | undefined;
// Browsers without the View Transitions API: the main pane fades in once
// the update is applied – data-view-fade on <html> starts a short CSS
// animation, taken off again after it.
function fadeIn(kind: ViewKind, direction: ViewDirection) {
  const root = document.documentElement;
  clearTimeout(fadeTimer);
  root.dataset.viewFade = kind;
  if (slides()) root.dataset.viewDirection = direction;
  fadeTimer = setTimeout(() => {
    delete root.dataset.viewFade;
    if (!state.active) delete root.dataset.viewDirection;
  }, FADE_MS + 40);
}

/** Runs `fn` with changes applied at once (e.g. what the app shows when it
 *  starts: there is no view before it to come from). */
export function withoutViewTransition<T>(fn: () => T): T {
  state.off++;
  try {
    return fn();
  } finally {
    state.off--;
  }
}

/** Keeps transitions off until the returned release is called (once; more
 *  calls do nothing). On phones the navigation drawer holds them while it is
 *  open and while it slides (modules/app-shell/ui/workspace-app.tsx): WebKit (iOS, the
 *  app's web view) loses track of the drawer's own sliding transform when a
 *  view transition captures the page meanwhile – the next "Navigation"
 *  showed the dimmed page with the drawer still painted off screen. A
 *  transition that is running when the hold begins ends at once. */
export function holdViewTransitions(): () => void {
  state.off++;
  state.active?.skipTransition();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    state.off--;
  };
}

/** Whether a page change slides (phones, full motion). */
function slides() {
  try {
    return motionLevel() === "normal" && window.matchMedia(PHONE_MEDIA).matches;
  } catch {
    return false;
  }
}

/** Whether a transition is animating. */
export function viewTransitionRunning() {
  return !!state.active;
}

function install() {
  if (state.installed || typeof window === "undefined") return;
  state.installed = true;
  watchHistoryDirection();
  // A tap or a key ends a running transition: the new view is there at once.
  const skip = () => state.active?.skipTransition();
  window.addEventListener("pointerdown", skip, true);
  window.addEventListener("keydown", skip, true);
}

function settlePending() {
  const job = state.pending;
  if (!job || job.done) return;
  job.done = true;
  state.pending = null;
  flushSync(job.run);
}

/**
 * Applies `update` (React state changes) with a view transition when one
 * fits; otherwise at once. Returns `flush()`, which applies the update now
 * if it is still waiting (call it before anything that depends on it).
 */
export function transitionView(update: () => void, { kind }: { kind: ViewKind }) {
  install();
  settlePending();
  const direction = takeViewDirection();
  const now = performance.now();
  const rapid = now - state.last < RAPID_MS || !!state.active;
  state.last = now;
  const begin = start();
  if (!begin || rapid || state.off || !viewTransitionsEnabled()) {
    state.active?.skipTransition();
    update();
    // Without the API (iOS before 18) the new view fades in briefly
    // instead of a hard cut (#777) – under the same conditions a
    // transition would have run.
    if (!begin && !rapid && !state.off && fadeFallbackEnabled()) fadeIn(kind, direction);
    return { flush: () => {}, transition: null };
  }
  const job = { run: update, done: false };
  state.pending = job;
  const root = document.documentElement;
  root.dataset.viewTransition = kind;
  if (slides()) root.dataset.viewDirection = direction;
  else delete root.dataset.viewDirection;
  let transition: Transition;
  try {
    transition = begin(() => {
      if (!job.done) {
        job.done = true;
        if (state.pending === job) state.pending = null;
        flushSync(update);
      }
    });
  } catch {
    delete root.dataset.viewTransition;
    settlePending();
    return { flush: () => {}, transition: null };
  }
  state.active = transition;
  // A transition skipped before its animation began (a tap, a key, a quick
  // next change) rejects `ready` – "Transition was skipped" – which nobody
  // waits for: unhandled, the page reported it as an error. The skip is
  // intended; only `finished` matters here.
  transition.ready?.catch((error) => {
    if (error?.name !== "AbortError" && error?.name !== "InvalidStateError") console.debug("View transition could not start");
  });
  const clearActiveTransition = () => {
    if (state.active === transition) {
      state.active = null;
      delete root.dataset.viewTransition;
      delete root.dataset.viewDirection;
    }
  };
  transition.finished.then(clearActiveTransition, clearActiveTransition);
  return {
    flush: () => {
      if (state.pending === job) settlePending();
    },
    transition,
  };
}
