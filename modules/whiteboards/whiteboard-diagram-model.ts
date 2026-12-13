// Data of the diagramming features on whiteboards (shape libraries,
// connector ends, prototype links, timelines). Like every other property of
// a board item they are plain JSON values inside the item's Y.Map, so they
// travel with collaboration, copies and archives. Boards come from clients:
// everything here is validated with zod before it is drawn or exported, and
// invalid parts are dropped instead of breaking the board.
import { markerKinds, timelineScales, day, timelineLaneSchema, timelineBarSchema, timelineSourceSchema, type TimelineData } from "@/modules/document-model/whiteboard-diagram-model-types";
export { markerKinds, type MarkerKind, timelineScales, timelineLaneSchema, timelineBarSchema, timelineSourceSchema, timelineSchema, type TimelineData } from "@/modules/document-model/whiteboard-diagram-model-types";
import { z } from "zod";
import type { WhiteboardItem } from "@/modules/document-model/whiteboard-model-types";

export function diagramEntry<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return table[key];
}

export const markerSchema = z.enum(markerKinds);

// ---- shape libraries ----

// "<set>:<shape>", e.g. "flow:decision" (modules/whiteboards/whiteboard-shapes-library.ts).
export const libraryIdSchema = z.string().max(60).regex(/^[a-z]+:[a-z0-9-]+$/);

// ---- prototype links ----

// "frame:<id>" (go to that frame) or "back" (previous frame).
export const linkSchema = z.string().max(120).regex(/^(back|frame:[\w-]{1,100})$/);
export const linkTarget = (link: Parameters<typeof linkSchema.safeParse>[0]): { frame: string } | { back: true } | null => {
  const parsed = linkSchema.safeParse(link);
  if (!parsed.success) return null;
  return parsed.data === "back" ? { back: true } : { frame: parsed.data.slice(6) };
};

export type TimelineScale = (typeof timelineScales)[number];
export type TimelineLane = z.infer<typeof timelineLaneSchema>;
export type TimelineBar = z.infer<typeof timelineBarSchema>;
export type TimelineSource = z.infer<typeof timelineSourceSchema>;

const timelineFields = z.custom<{
  scale?: unknown;
  start?: unknown;
  end?: unknown;
  lanes?: unknown;
  bars?: unknown;
  today?: unknown;
  source?: unknown;
}>((value) => z.util.isObject(value) || Array.isArray(value));
const MAX_TIMELINE_DAYS = 3 * 366;
// The timeline of an item, with invalid lanes and bars left out; null when
// nothing usable is there.
export function parseTimeline(raw: Parameters<typeof timelineFields.safeParse>[0]): TimelineData | null {
  const { data: value } = timelineFields.safeParse(raw);
  if (!value) return null;
  const scale = z.enum(timelineScales).safeParse(value.scale);
  const start = day.safeParse(value.start),
    end = day.safeParse(value.end);
  if (!start.success || !end.success) return null;
  let a = start.data,
    b = end.data;
  if (b < a) [a, b] = [b, a];
  // At most about three years on one board element.
  const span = (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
  if (span > MAX_TIMELINE_DAYS) b = new Date(Date.parse(`${a}T00:00:00Z`) + MAX_TIMELINE_DAYS * 86400000).toISOString().slice(0, 10);
  const list = <T,>(key: "lanes" | "bars", schema: z.ZodType<T>, max: number) => {
    const input = value[key];
    return (Array.isArray(input) ? input : [])
      .slice(0, max)
      .map((entry) => schema.safeParse(entry))
      .filter((r) => r.success)
      .map((r) => r.data);
  };
  const lanes = list("lanes", timelineLaneSchema, 40);
  const bars = list("bars", timelineBarSchema, 400).map((bar) =>
    bar.end < bar.start ? { ...bar, start: bar.end, end: bar.start } : bar,
  );
  const source = timelineSourceSchema.safeParse(value.source);
  return {
    scale: scale.success ? scale.data : "month",
    start: a,
    end: b,
    lanes,
    bars,
    ...(value.today === false && { today: false }),
    ...(source.success && { source: source.data }),
  };
}

// What a timeline shows to anyone who can read the board: a timeline bound
// to a database shows its records only live, for those who may read them
// (modules/whiteboards/ui/timeline-item.tsx), so exports and search leave
// its bars and lanes out.
export function publicTimeline(raw: Parameters<typeof timelineFields.safeParse>[0]): TimelineData | null {
  const timeline = parseTimeline(raw);
  return timeline?.source ? { ...timeline, lanes: [], bars: [] } : timeline;
}

// ---- the item as a whole ----

// The diagram properties of an item, validated: what is not valid is gone.
export function cleanDiagramFields<T extends Partial<WhiteboardItem>>(item: T): T {
  const out = { ...item };
  if (out.lib !== undefined && !libraryIdSchema.safeParse(out.lib).success) delete out.lib;
  for (const key of ["startMarker", "endMarker"] as const)
    if (out[key] !== undefined && !markerSchema.safeParse(out[key]).success) delete out[key];
  if (out.proto !== undefined && !linkSchema.safeParse(out.proto).success) delete out.proto;
  if (out.timeline !== undefined) {
    const timeline = parseTimeline(out.timeline);
    if (timeline) out.timeline = timeline;
    else delete out.timeline;
  }
  return out;
}

// Copies get new ids: links to frames that were copied along point to the
// copies, links to other frames stay as they are.
export function remapLink<T extends Partial<WhiteboardItem>>(item: T, ids: Map<string, string>): T {
  const target = linkTarget(item.proto);
  if (!target || !("frame" in target)) return item;
  const next = ids.get(target.frame);
  return next ? { ...item, proto: `frame:${next}` } : item;
}

// Words of the diagram properties for search and previews.
export function diagramText(item: Partial<WhiteboardItem>): string[] {
  if (item.type !== "timeline") return [];
  const timeline = publicTimeline(item.timeline);
  if (!timeline) return [];
  return [...timeline.lanes.map((l) => l.name), ...timeline.bars.map((b) => b.title)].filter(Boolean);
}
