// Whether a placeholder takes over from one that already showed: the page's
// from the one before the first paint, the editor's from the page's, a
// list's own from the one while its code loaded. The bars of a placeholder
// fade in only after a moment, so a quick answer shows none
// (app/page-loading.css); one that follows another is there at once instead
// of blinking.
import { useLayoutEffect, useState } from "react";

// As the delay in app/page-loading.css.
const DELAY_MS = 150;
let mounted = 0;
// When the first of the placeholders that followed each other appeared.
let since = 0;

/** `data-follows` of a placeholder. `painted`: the server's HTML showed it
 *  before the app ran (components/route-pending.tsx). */
export function usePlaceholderFollows(painted = false): true | undefined {
  const [before] = useState(() => (mounted ? { since, following: performance.now() - since > DELAY_MS } : null));
  useLayoutEffect(() => {
    if (!mounted) since = before?.since ?? (painted ? -Infinity : performance.now());
    mounted++;
    return () => void mounted--;
  }, [before, painted]);
  return before?.following || undefined;
}
