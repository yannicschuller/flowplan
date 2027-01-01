"use client";
// The line of a timeline under the pointer (#395). Only the axis (its days)
// and the arrows (its links in front) show it, so only those two are drawn
// again when the pointer moves on, not every line (components/database-timeline.tsx).
import { useState, useSyncExternalStore, type ComponentProps } from "react";
import { TimelineArrows, TimelineAxis } from "./timeline-frame";

function createHover() {
  let line: string | null = null;
  const told = new Set<() => void>();
  const set = (next: string | null) => {
    if (next === line) return;
    line = next;
    for (const tell of told) tell();
  };
  return {
    line: () => line,
    enter: (id: string) => set(id),
    // Not when the pointer is on the next line already.
    leave: (id: string) => set(line === id ? null : line),
    clear: () => set(null),
    subscribe: (tell: () => void) => {
      told.add(tell);
      return () => void told.delete(tell);
    },
  };
}
type Hover = ReturnType<typeof createHover>;
export const useTimelineHover = () => useState(createHover)[0];
const useLine = (hover: Hover) => useSyncExternalStore(hover.subscribe, hover.line, () => null);

// `days`: the days marked for a line (null: none under the pointer).
export function HoverAxis({ hover, days, ...axis }: Omit<ComponentProps<typeof TimelineAxis>, "highlight"> & { hover: Hover; days: (line: string | null) => { start: number; end: number } | null }) {
  return <TimelineAxis {...axis} highlight={days(useLine(hover))} />;
}
// `focus`: the line whose arrows are in front while none is under the pointer.
export function HoverArrows({ hover, focus, ...arrows }: ComponentProps<typeof TimelineArrows> & { hover: Hover }) {
  return <TimelineArrows {...arrows} focus={useLine(hover) ?? focus} />;
}
