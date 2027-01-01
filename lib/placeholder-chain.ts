// The placeholders on screen (components/skeleton.tsx, page-skeleton.tsx),
// and whether one takes over from another that already showed: the page's
// from the one before the first paint, the editor's from the page's, a
// list's own from the one while its code loaded. The bars of a placeholder
// fade in only after a moment, so a quick answer shows none
// (app/page-loading.css); one that follows another is there at once instead
// of blinking.
import { useLayoutEffect, useState } from "react";

// As the delay in app/page-loading.css.
const DELAY_MS = 150;
// When each one on screen appeared.
const mounted = new Set<{ at: number }>();
// When the first of the placeholders that followed each other appeared.
let since = 0;

/** Whether a placeholder that appeared at `time` or later is on screen. */
export const placeholderShownSince = (time: number) => [...mounted].some(({ at }) => at >= time);

/** `data-follows` of a placeholder. `painted`: the server's HTML showed it
 *  before the app ran (components/route-pending.tsx). */
export function usePlaceholderFollows(painted = false): true | undefined {
  const [before] = useState(() => (mounted.size ? { since, following: performance.now() - since > DELAY_MS } : null));
  useLayoutEffect(() => {
    const own = { at: performance.now() };
    if (!mounted.size) since = before?.since ?? (painted ? -Infinity : own.at);
    mounted.add(own);
    return () => void mounted.delete(own);
  }, [before, painted]);
  return before?.following || undefined;
}
