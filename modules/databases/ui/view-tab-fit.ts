"use client";
// How many view tabs fit beside the toolbar: as many as the strip's width
// takes, the rest under "Weitere (n)" (modules/databases/view-toolbar.ts,
// visibleViewTabs). The tabs' widths come from a hidden copy of their
// labels (`measure`), so tabs folded away count too.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useState, type RefObject } from "react";
import { MAX_VIEW_TABS } from "@/modules/databases/view-toolbar";

// Room kept for "Weitere (n)" and "+" when not every tab fits.
const MORE_ROOM = 132;
const GAP = 2;

export function tabsThatFit(widths: number[], available: number) {
  const total = widths.reduce((sum, w) => sum + w + GAP, 0);
  if (total <= available) return widths.length;
  let used = 0,
    n = 0;
  for (const w of widths) {
    if (used + w + GAP > available - MORE_ROOM) break;
    used += w + GAP;
    n++;
  }
  return Math.max(1, n);
}

export function useViewTabFit(measure: RefObject<HTMLElement | null>, key: string) {
  const [fit, setFit] = useState(MAX_VIEW_TABS);
  useSubscription(() => {
    const el = measure.current,
      strip = el?.parentElement;
    if (!el || !strip) return () => {};
    const update = () => {
      const widths = [...el.children].map((child) => child.getBoundingClientRect().width);
      // The "+" for a new view sits in the strip as well.
      const next = tabsThatFit(widths, strip.clientWidth - 40);
      setFit((current) => (current === next ? current : next));
    };
    const sizes = new ResizeObserver(update);
    sizes.observe(strip);
    sizes.observe(el);
    update();
    return () => sizes.disconnect();
  }, [key]);
  return fit;
}
