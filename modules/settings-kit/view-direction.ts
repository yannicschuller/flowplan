// Which way the next page change goes (#1354, mobile track): "back" when
// the person steps back (the back arrow, the app's back gesture or button,
// the browser's history), else "forward". On phones the main pane then
// slides in from the right (forward) or from the left (back) instead of
// only fading (modules/app-shell/view-transition.ts, app/globals.css). A step is noted
// just before the change and counts for a moment only, so a later change
// of another kind starts from "forward" again.

export type ViewDirection = "forward" | "back";

/** How long a noted step waits for its page change. */
export const DIRECTION_MS = 800;

let noted: { direction: ViewDirection; at: number } | null = null;
const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/** Notes the direction of the change that comes next. */
export function noteViewDirection(direction: ViewDirection, at = now()) {
  noted = { direction, at };
}

/** The direction of a change happening now (and forgets the note). */
export function takeViewDirection(at = now()): ViewDirection {
  const note = noted;
  noted = null;
  return note && at - note.at <= DIRECTION_MS ? note.direction : "forward";
}

/** The direction of a history step from the entry indices (the Navigation
 *  API), null when it cannot tell. */
export function traverseDirection(from: number | undefined, to: number | undefined): ViewDirection | null {
  if (typeof from !== "number" || typeof to !== "number" || from === to) return null;
  return to < from ? "back" : "forward";
}

type NavigationLike = {
  currentEntry?: { index?: number } | null;
  addEventListener?: (type: string, listener: (event: Event) => void) => void;
};

let installed = false;
/** Watches the browser's history steps (back and forward buttons, swipes). */
export function watchHistoryDirection() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const navigation = (window as unknown as { navigation?: NavigationLike }).navigation;
  if (navigation?.addEventListener) {
    navigation.addEventListener("currententrychange", (event) => {
      const change = event as Event & { navigationType?: string; from?: { index?: number } };
      if (change.navigationType !== "traverse") return;
      const direction = traverseDirection(change.from?.index, navigation.currentEntry?.index ?? undefined);
      if (direction) noteViewDirection(direction);
    });
    return;
  }
  // Without the Navigation API a step through the history is taken for back.
  window.addEventListener("popstate", () => noteViewDirection("back"));
}
