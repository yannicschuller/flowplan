"use client";
// A horizontal scroller (table, board, view tabs) in a wrapper that shows a
// fade at the right edge while more content lies beyond it, so clipped
// columns and tabs are never mistaken for the end.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useRef, type HTMLAttributes, type ReactNode } from "react";

// `after`: beside the scroller, inside the wrapper (a table's stuck
// scrollbar, modules/databases/ui/sticky-table-foot.ts).
export function ScrollFade({ children, after, ...rest }: HTMLAttributes<HTMLDivElement> & { after?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useSubscription(() => {
    const el = ref.current;
    if (!el) return () => {};
    const update = () =>
      el.parentElement?.classList.toggle("scroll-more", el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    const sizes = new ResizeObserver(update);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const child of el.children) sizes.observe(child);
      update();
    };
    const children = new MutationObserver(watch);
    children.observe(el, { childList: true });
    el.addEventListener("scroll", update, { passive: true });
    watch();
    return () => {
      el.removeEventListener("scroll", update);
      sizes.disconnect();
      children.disconnect();
    };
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
