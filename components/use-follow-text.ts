// A preview that grows while the AI writes into it: it stays at the newest
// text, as "Ask AI" does (components/ai-ask.tsx), until the person scrolls
// up to read. Finished, it stays where it is.
import { useLayoutEffect, useRef } from "react";

// So far from the end still counts as being there (a line of text).
const AT_END = 48;

// Whether the end is still followed after a scroll from `before`. Up, however
// slowly, leaves it, or the next words would pull the text back at once; down
// to about the end follows again.
export function followsEnd(el: HTMLElement, before: number) {
  const below = el.scrollHeight - el.scrollTop - el.clientHeight;
  return below <= 1 || (below < AT_END && el.scrollTop >= before);
}

export function useFollowText<T extends HTMLElement>(text: string, running: boolean) {
  const ref = useRef<T>(null);
  const follows = useRef(true);
  const top = useRef(0);
  useLayoutEffect(() => {
    // A new answer starts: followed again.
    if (!running || !text) follows.current = true;
    const el = ref.current;
    if (!el || !running || !follows.current) return;
    el.scrollTop = el.scrollHeight;
    top.current = el.scrollTop;
  }, [text, running]);
  return {
    ref,
    onScroll: () => {
      const el = ref.current;
      if (!el) return;
      follows.current = followsEnd(el, top.current);
      top.current = el.scrollTop;
    },
  };
}
