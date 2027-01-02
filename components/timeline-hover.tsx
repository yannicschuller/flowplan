"use client";
// The line of a timeline under the pointer (#395). Only the axis (its days)
// and the arrows (its links in front) show it, so only those two are drawn
// again when the pointer moves on, not every line (components/database-timeline.tsx).
// The same goes for the arrows' places: a long timeline that draws other
// lines while it scrolls draws only its arrows anew with them.
import { useLayoutEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { TimelineArrows, TimelineAxis, type ArrowObstacle, type MeasuredLink } from "./timeline-frame";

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

type Measured = { links: MeasuredLink[]; obstacles: ArrowObstacle[] };
function createMeasured() {
  let value: Measured = { links: [], obstacles: [] };
  let tell: ((next: Measured) => void) | null = null;
  return {
    get: () => value,
    set: (next: Measured) => {
      if (JSON.stringify(value.links) === JSON.stringify(next.links) && JSON.stringify(value.obstacles) === JSON.stringify(next.obstacles)) return;
      value = next;
      tell?.(next);
    },
    // (One: the timeline's arrows.)
    listen: (to: (next: Measured) => void) => {
      tell = to;
      return () => void (tell = null);
    },
  };
}
/** Where the bars are that the arrows join, as the timeline measured them. */
export const useMeasuredArrows = () => useState(createMeasured)[0];
// `focus`: the line whose arrows are in front while none is under the pointer.
export function HoverArrows({
  hover,
  focus,
  measured,
  ...arrows
}: Omit<ComponentProps<typeof TimelineArrows>, "links" | "obstacles"> & { hover: Hover; measured: ReturnType<typeof createMeasured> }) {
  const [{ links, obstacles }, setMeasured] = useState(measured.get);
  // Before the timeline measures (its layout effects follow those in it), so
  // the arrows are painted together with their bars.
  useLayoutEffect(() => measured.listen(setMeasured), [measured]);
  return <TimelineArrows {...arrows} links={links} obstacles={obstacles} focus={useLine(hover) ?? focus} />;
}
