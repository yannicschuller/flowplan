"use client";
// How many view tabs fit beside the toolbar: as many as the strip's width
// takes, the rest under "Weitere (n)" (modules/databases/view-toolbar.ts,
// visibleViewTabs). The tabs' widths come from a hidden copy of their
// labels (`measure`), so tabs folded away count too.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useState } from "react";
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

// Returns the ref for the hidden copy and the number of tabs that fit. The
// copy is watched for size and content (a renamed or added view).
export function useViewTabFit() {
  const [measure, setMeasure] = useState<HTMLElement | null>(null);
  const [fit, setFit] = useState(MAX_VIEW_TABS);
  useSubscription(() => {
    const strip = measure?.parentElement;
    if (!measure || !strip) return () => {};
    const update = () => {
      const widths = [...measure.children].map((child) => child.getBoundingClientRect().width);
      // The "+" for a new view sits in the strip as well.
      const next = tabsThatFit(widths, strip.clientWidth - 40);
      setFit((current) => (current === next ? current : next));
    };
    const sizes = new ResizeObserver(update);
    sizes.observe(strip);
    sizes.observe(measure);
    const content = new MutationObserver(update);
    content.observe(measure, { childList: true, subtree: true, characterData: true });
    update();
    return () => {
      sizes.disconnect();
      content.disconnect();
    };
  }, [measure]);
  return [setMeasure, fit] as const;
}
