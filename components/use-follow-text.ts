// A preview that grows while the AI writes into it: it stays at the newest
// text, as "Ask AI" does (components/ai-ask.tsx), until the person scrolls
// up to read. Finished, it stays where it is.
import { useLayoutEffect, useRef } from "react";

// So far from the end still counts as being there (a line of text).
const AT_END = 48;

export function useFollowText<T extends HTMLElement>(text: string, running: boolean) {
  const ref = useRef<T>(null);
  const follows = useRef(true);
  useLayoutEffect(() => {
    // A new answer starts: followed again.
    if (!running || !text) follows.current = true;
    const el = ref.current;
    if (el && running && follows.current) el.scrollTop = el.scrollHeight;
  }, [text, running]);
  return {
    ref,
    onScroll: () => {
      const el = ref.current;
      if (el) follows.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_END;
    },
  };
}
