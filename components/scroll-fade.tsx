"use client";
// A horizontal scroller (table, board, view tabs) in a wrapper that shows a
// fade at the right edge while more content lies beyond it, so clipped
// columns and tabs are never mistaken for the end.
import { useEffect, useRef, type HTMLAttributes, type ReactNode } from "react";

// Says whether content lies beyond the right edge of `el`, now and after
// every change. Returns how to stop.
function watchEnd(el: HTMLElement, show: (more: boolean) => void) {
  const update = () => show(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
  const watch = () => {
    sizes?.disconnect();
    sizes?.observe(el);
    for (const child of el.children) sizes?.observe(child);
    update();
  };
  const children = new MutationObserver(watch);
  children.observe(el, { childList: true });
  el.addEventListener("scroll", update, { passive: true });
  watch();
  return () => {
    el.removeEventListener("scroll", update);
    sizes?.disconnect();
    children.disconnect();
  };
}

// The same fade for a bar of buttons, without a wrapper: a ref callback that
// marks the bar itself (app/globals.css, [data-more-end]).
export function fadeAtEnd(bar: HTMLElement | null) {
  if (bar) return watchEnd(bar, (more) => void bar.toggleAttribute("data-more-end", more));
}

// `after`: beside the scroller, inside the wrapper (a table's stuck
// scrollbar, components/sticky-table-foot.ts).
export function ScrollFade({ children, after, ...rest }: HTMLAttributes<HTMLDivElement> & { after?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watchEnd(el, (more) => void el.parentElement?.classList.toggle("scroll-more", more));
  }, []);
  return (
    <div className="scroll-fade">
      <div ref={ref} {...rest}>
        {children}
      </div>
      {after}
    </div>
  );
}
