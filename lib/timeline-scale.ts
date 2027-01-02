// The time axis of the database timeline (#390): the window of days it
// shows as one continuous grid (a saved range, all records or – without
// either – the current period plus whatever the records need), the zoom in
// pixels per day, zooming around the cursor, the step of the arrows, ISO
// calendar weeks and the two rows of the axis. Pure, its only import the days and
// calendar weeks (lib/iso-week.ts), so
// the published timeline (components/public-timeline.tsx) can use it
// without the app's code; the tests call it directly.

import { DAY, epoch, isoWeek, parts } from "./iso-week";
export { DAY, epoch, isoWeek } from "./iso-week";

// The zoom steps of the scale menu (the main control); the zoom in
// between is continuous.
export const SCALES = ["day", "week", "twoWeeks", "month", "quarter", "year", "fiveYears"] as const;
export type Scale = (typeof SCALES)[number];
// Days since 1970-01-01; `end` is exclusive.
export type DayRange = { start: number; end: number };
export type SavedRange = { from: string; to: string } | "fit";

// Zoom in pixels per day. The scales are presets of it.
export const MIN_DAY_WIDTH = 0.5;
export const MAX_DAY_WIDTH = 120;
export const SCALE_DAY_WIDTH: Record<Scale, number> = {
  day: 120,
  week: 80,
  twoWeeks: 48,
  month: 32,
  quarter: 14,
  year: 5,
  fiveYears: 0.6,
};
// The longest window: 20 years (about 0.9 million pixels at the largest
// zoom, well below what browsers lay out).
export const MAX_WINDOW_DAYS = 7305;
export const FIRST_DAY = -719162; // 0001-01-01
export const LAST_END = 2932897; // the day after 9999-12-31

export const clampDayWidth = (value: number) =>
  Number.isFinite(value) ? Math.min(MAX_DAY_WIDTH, Math.max(MIN_DAY_WIDTH, value)) : SCALE_DAY_WIDTH.month;
// Two decimals are plenty for a stored zoom.
export const settleDayWidth = (value: number) => clampDayWidth(Math.round(value * 100) / 100);
// The preset a zoom matches, if any (for the scale menu).
export function scaleOf(dayWidth: number): Scale | null {
  for (const [scale, width] of Object.entries(SCALE_DAY_WIDTH)) if (Math.abs(width - dayWidth) < 0.01) return scale as Scale;
  return null;
}
// −/+ buttons and keys: a quarter more or less.
export const zoomStep = (dayWidth: number, direction: 1 | -1) => settleDayWidth(dayWidth * 1.25 ** direction);
// The slider runs logarithmically from the smallest to the largest zoom.
const SPAN = Math.log(MAX_DAY_WIDTH / MIN_DAY_WIDTH);
export const zoomToSlider = (dayWidth: number) => Math.round((Math.log(clampDayWidth(dayWidth) / MIN_DAY_WIDTH) / SPAN) * 100);
export const sliderToZoom = (value: number) =>
  settleDayWidth(MIN_DAY_WIDTH * Math.exp((Math.min(100, Math.max(0, value)) / 100) * SPAN));
// The zoom that shows `days` in `pixels`.
export const fitDayWidth = (days: number, pixels: number) => clampDayWidth(pixels / Math.max(1, days));

export function keyDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = Date.parse(value + "T00:00:00Z") / DAY;
  return Number.isFinite(day) && new Date(day * DAY).toISOString().slice(0, 10) === value ? day : null;
}
export const clampDay = (day: number) => Math.min(LAST_END - 1, Math.max(FIRST_DAY, day));

// The week, month, quarter or year containing `day`.
export function periodBounds(day: number, scale: Scale): DayRange {
  const { year, month, weekday } = parts(day);
  let start: number, end: number;
  if (scale === "day") {
    start = day;
    end = day + 1;
  } else if (scale === "week" || scale === "twoWeeks") {
    start = day - weekday;
    end = start + (scale === "week" ? 7 : 14);
  } else if (scale === "fiveYears") {
    start = epoch(year - (((year % 5) + 5) % 5), 0, 1);
    end = epoch(year - (((year % 5) + 5) % 5) + 5, 0, 1);
  } else if (scale === "month") {
    start = epoch(year, month, 1);
    end = epoch(year, month + 1, 1);
  } else if (scale === "quarter") {
    start = epoch(year, Math.floor(month / 3) * 3, 1);
    end = epoch(year, Math.floor(month / 3) * 3 + 3, 1);
  } else {
    start = epoch(year, 0, 1);
    end = epoch(year + 1, 0, 1);
  }
  return { start: Math.max(FIRST_DAY, start), end: Math.min(LAST_END, end) };
}

export function clipRange(start: number, end: number, period: { start: number; end: number; dayWidth: number }) {
  const a = Math.max(start, period.start),
    b = Math.min(end + 1, period.end);
  return b > a
    ? {
        left: (a - period.start) * period.dayWidth,
        width: (b - a) * period.dayWidth,
        clippedStart: start < period.start,
        clippedEnd: end >= period.end,
      }
    : null;
}

// From the first start to the day after the last end of the records
// (ranges with inclusive ends, as rowRange gives them).
export function dataRange(ranges: Iterable<{ start: number; end: number } | null | undefined>): DayRange | null {
  let start = Infinity,
    end = -Infinity;
  for (const r of ranges)
    if (r) {
      start = Math.min(start, r.start);
      end = Math.max(end, r.end + 1);
    }
  return start < end ? { start, end } : null;
}
// "Alle Einträge": a little room on both sides (4 %, at least two days).
export const fitMargin = (days: number) => Math.max(2, Math.ceil(days * 0.04));
function clampWindow(range: DayRange, keep: number): DayRange {
  let { start, end } = range;
  start = Math.max(FIRST_DAY, Math.floor(start));
  end = Math.min(LAST_END, Math.ceil(end));
  if (end <= start) end = Math.min(LAST_END, start + 1);
  if (end - start > MAX_WINDOW_DAYS) {
    // Too long: the part around `keep` (today, or the saved start).
    const from = Math.min(Math.max(start, keep - Math.floor(MAX_WINDOW_DAYS / 2)), end - MAX_WINDOW_DAYS);
    start = from;
    end = from + MAX_WINDOW_DAYS;
  }
  return { start, end };
}
// The days the grid spans.
export function timelineWindow({
  range,
  data,
  today,
  scale,
}: {
  range?: SavedRange;
  data: DayRange | null;
  today: number;
  scale: Scale;
}): DayRange {
  const period = periodBounds(today, scale);
  if (range === "fit") {
    if (!data) return period;
    const m = fitMargin(data.end - data.start);
    return clampWindow({ start: data.start - m, end: data.end + m }, data.start);
  }
  if (range) {
    const from = keyDay(range.from),
      to = keyDay(range.to);
    if (from !== null && to !== null && to >= from) return clampWindow({ start: from, end: to + 1 }, from);
  }
  // Without a saved range: today's period and the records, with room to
  // scroll on (it grows while scrolling, see extendWindow).
  const pad = Math.max(14, period.end - period.start);
  const start = Math.min(period.start, data?.start ?? Infinity) - pad,
    end = Math.max(period.end, data?.end ?? -Infinity) + pad;
  return clampWindow({ start, end }, today);
}
// The window grown to include `extra` (a day to jump to, room to scroll).
export function extendWindow(window: DayRange, extra: DayRange | null): DayRange {
  if (!extra) return window;
  const start = Math.max(FIRST_DAY, Math.min(window.start, extra.start)),
    end = Math.min(LAST_END, Math.max(window.end, extra.end));
  return end - start > MAX_WINDOW_DAYS ? window : { start, end };
}
// What "Einpassen" shows: the saved range, else the records with their
// margin, else today's period.
export function fitTarget(range: SavedRange | undefined, data: DayRange | null, today: number, scale: Scale): DayRange {
  if (range) return timelineWindow({ range, data, today, scale });
  if (data) {
    const m = fitMargin(data.end - data.start);
    return clampWindow({ start: data.start - m, end: data.end + m }, data.start);
  }
  return periodBounds(today, scale);
}

// Positions: `px` is a distance from the left edge of the visible lanes
// (right of the sticky title column).
export const dayAt = (windowStart: number, scrollLeft: number, px: number, dayWidth: number) =>
  windowStart + (scrollLeft + px) / dayWidth;
export const scrollFor = (windowStart: number, day: number, px: number, dayWidth: number) =>
  Math.max(0, (day - windowStart) * dayWidth - px);
// Zooming from `from` to `to` px/day keeps the day under the cursor (`px`)
// where it is.
export const zoomScroll = (scrollLeft: number, px: number, from: number, to: number) =>
  Math.max(0, ((scrollLeft + px) * to) / from - px);
// ‹ and › move by about 80 % of what is visible.
export const arrowStep = (visible: number) => Math.max(40, Math.round(visible * 0.8));
// "Heute": today at 15 % of the visible width.
export const todayLeft = (today: number, visible: number, dayWidth: number) => today - (visible * 0.15) / dayWidth;
// Lanes narrower than this (a phone) show about a week of a month.
const NARROW_LANES = 480;
// Where a view opens without a remembered position: the start of a saved
// range, else the start of today's period (as before #390). On a phone that
// left today out of sight for most of a month (#1610): there today shows as
// "Heute" shows it, unless it is in view from the start anyway.
export function initialLeft({ window, ranged, today, scale, visible, dayWidth }: { window: DayRange; ranged: boolean; today: number; scale: Scale; visible: number; dayWidth: number }) {
  const start = ranged ? window.start : periodBounds(today, scale).start;
  if (visible >= NARROW_LANES || today < window.start || today >= window.end || (today + 1 - start) * dayWidth <= visible) return start;
  return Math.max(window.start, todayLeft(today, visible, dayWidth));
}
// Until #1610 the opening position itself was remembered, so phones kept
// opening at the start of the period: such a day is no place someone chose.
export const chosenLeft = (stored: number | null, visible: number, scale: Scale) =>
  stored !== null && visible < NARROW_LANES && periodBounds(stored, scale).start === stored ? null : stored;

export type AxisUnit = "year" | "quarter" | "month" | "week" | "day";
export type AxisSegment = {
  unit: AxisUnit;
  // Where the unit starts and ends (exclusive), cut to the window.
  start: number;
  end: number;
  year: number;
  // Month 0–11, quarter 1–4, ISO week, day of the month – by unit.
  value: number;
};
// The two rows of the axis for a zoom: from ISO weeks at 10 px a day,
// single days from 24 px; years and quarters below 1.5 px.
export function axisUnits(dayWidth: number): [AxisUnit, AxisUnit] {
  return dayWidth >= 24
    ? ["month", "day"]
    : dayWidth >= 10
      ? ["month", "week"]
      : dayWidth >= 4
        ? ["quarter", "month"]
        : dayWidth >= 1.5
          ? ["year", "month"]
          : ["year", "quarter"];
}
function unitStart(day: number, unit: AxisUnit) {
  if (unit === "day") return day;
  if (unit === "week") return day - parts(day).weekday;
  const { year, month } = parts(day);
  return unit === "month" ? epoch(year, month, 1) : unit === "quarter" ? epoch(year, Math.floor(month / 3) * 3, 1) : epoch(year, 0, 1);
}
function unitNext(start: number, unit: AxisUnit) {
  if (unit === "day") return start + 1;
  if (unit === "week") return start + 7;
  const { year, month } = parts(start);
  return epoch(year, month + (unit === "month" ? 1 : unit === "quarter" ? 3 : 12), 1);
}
// The segments of one unit that touch [from, to), cut to the window –
// only the visible part is built, however long the window is.
export function unitSegments(unit: AxisUnit, window: DayRange, from: number, to: number): AxisSegment[] {
  const a = Math.max(window.start, Math.floor(from)),
    b = Math.min(window.end, Math.ceil(to));
  const out: AxisSegment[] = [];
  for (let s = unitStart(a, unit); s < b && out.length < 2000; s = unitNext(s, unit)) {
    const e = unitNext(s, unit),
      p = parts(s);
    const w = unit === "week" ? isoWeek(s) : null;
    out.push({
      unit,
      start: Math.max(s, window.start),
      end: Math.min(e, window.end),
      year: w ? w.year : p.year,
      value: unit === "day" ? p.date : unit === "week" ? w!.week : unit === "quarter" ? Math.floor(p.month / 3) + 1 : unit === "month" ? p.month : p.year,
    });
  }
  return out;
}
export function axisSegments(window: DayRange, dayWidth: number, from: number, to: number) {
  const [top, bottom] = axisUnits(dayWidth);
  return { top: unitSegments(top, window, from, to), bottom: unitSegments(bottom, window, from, to) };
}
// Scheduling a record without dates by pointer (#869): the slot under the
// pointer is one unit of the axis's lower row – a day from 24 px a day
// (the day, week, two-week and month scales), else the week, month or
// quarter the grid shows –, its last day included.
export function scheduleSlot(day: number, dayWidth: number): DayRange {
  const unit = axisUnits(dayWidth)[1],
    from = unitStart(clampDay(Math.floor(day)), unit);
  return { start: Math.max(FIRST_DAY, from), end: Math.min(LAST_END - 1, unitNext(from, unit) - 1) };
}
// The period a gesture sets: from the slot it began on (`anchor`, the drop
// slot itself for a record dropped from the outline) to the slot under the
// pointer, whichever way it went. Without an end property only the start
// counts: the slot under the pointer, one day.
export function scheduleSpan(anchor: number, day: number, dayWidth: number, ranged: boolean): DayRange {
  if (!ranged) {
    const at = scheduleSlot(day, dayWidth).start;
    return { start: at, end: at };
  }
  const a = scheduleSlot(Math.min(anchor, day), dayWidth),
    b = scheduleSlot(Math.max(anchor, day), dayWidth);
  return { start: a.start, end: b.end };
}
// A label of the axis stays readable while its segment is scrolled half
// away: how far into the segment it starts, at the left edge of the visible
// part. null where it does not fit there: no label rather than the end of
// one ("26" of September 2026).
export function axisLabelOffset(segment: { left: number; width: number }, visibleLeft: number, labelWidth: number): number | null {
  const hidden = visibleLeft - segment.left;
  // Up to the label's own space before the first letter.
  if (hidden <= 4) return 0;
  return segment.width - hidden >= labelWidth ? hidden : null;
}

// Where a bar's title goes: inside when it fits, else beside the bar where
// there is room for it (estimated at 11 px text, about 6.3 px a letter),
// with the gap that keeps it clear of the arrows (--timeline-label-gap).
export const BESIDE_GAP = 17;
type Bar = { left: number; width: number };
// The part of the lanes in view after the last zoom, jump or "Fit"
// (components/timeline-frame.tsx): a bar in it has its title on the side
// where that is in view as well, not cut off at the edge.
export type SeenPart = { left: number; right: number };
const textWidth = (name: string) => Math.min(name.length * 6.3, 220);
function sideWithRoom(bar: Bar, name: string, from: number, to: number): "right" | "left" | null {
  const room = textWidth(name) + BESIDE_GAP + 6;
  return to - bar.left - bar.width >= room ? "right" : bar.left - from >= room ? "left" : null;
}
function seenSide(bar: Bar, name: string, seen?: SeenPart | null) {
  return seen && bar.left >= seen.left && bar.left + bar.width <= seen.right ? sideWithRoom(bar, name, seen.left, seen.right) : null;
}
export function outsideLabel(bar: Bar, name: string, lane: number, seen?: SeenPart | null): "right" | "left" | null {
  if (bar.width >= textWidth(name) + 26) return null;
  return seenSide(bar, name, seen) ?? sideWithRoom(bar, name, 0, lane);
}
// A summary bar's or milestone's title is always beside it: on the right, or
// on the left where the window ends.
export function besideLabel(bar: Bar, name: string, lane: number, seen?: SeenPart | null): "right" | "left" {
  return seenSide(bar, name, seen) ?? (lane - bar.left - bar.width >= 120 || bar.left < 120 ? "right" : "left");
}
// Arrows end in the middle of a bar's linked side: a title beside the bar on
// that side stands next to their line, not on it. Below the line where one
// comes from an earlier line, as most do, else above, so neither an angled
// nor a curved arrow crosses it. `line` and `sources`: where the bar and
// those it waits for stand in the outline. null: no arrow ends on that side.
export function labelBesideArrows(side: "left" | "right" | null, type: LinkType, line: number, sources: readonly number[]): "below" | "above" | null {
  if (!sources.length || side !== (type === "fs" || type === "ss" ? "left" : "right")) return null;
  return sources.some((source) => source < line) ? "below" : "above";
}

// Bars at least this wide get their edge handles (narrower ones only move,
// the edges then change by keyboard or in the date dialog): a one-day bar
// from the month scale on.
export const RESIZE_MIN_WIDTH = 28;
// A record shown as a milestone (◆): one day long, or marked by the
// view's checkbox property (then on its last day).
export const MILESTONE_SIZE = 18;
// With `onlyFlagged` (the view's "Eintägige Einträge als Balken", #394,
// #823) one-day records stay bars.
export function milestoneDay(range: { start: number; end: number }, flagged: boolean, onlyFlagged = false) {
  return flagged ? range.end : !onlyFlagged && range.start === range.end ? range.start : null;
}
// The diamond's box, centred on its day; null outside the window.
export function milestoneBox(day: number, period: { start: number; end: number; dayWidth: number }) {
  if (day < period.start || day >= period.end) return null;
  return {
    left: (day - period.start) * period.dayWidth + period.dayWidth / 2 - MILESTONE_SIZE / 2,
    width: MILESTONE_SIZE,
    clippedStart: false,
    clippedEnd: false,
  };
}

export type ArrowBox = { left: number; right: number; top: number; height: number };
export type LinkType = "fs" | "ss" | "ff" | "sf";
// A dependency arrow from the linked end of one bar to the other's.
export function arrowPath(a: ArrowBox, b: ArrowBox, type: LinkType) {
  const fromEnd = type === "fs" || type === "ff",
    toStart = type === "fs" || type === "ss";
  const x1 = fromEnd ? a.right : a.left,
    y1 = a.top + a.height / 2,
    x2 = toStart ? b.left : b.right,
    y2 = b.top + b.height / 2,
    bend = Math.max(12, Math.min(40, Math.abs(x2 - x1) / 2)),
    out = fromEnd ? bend : -bend,
    into = toStart ? -bend : bend;
  return `M ${x1} ${y1} C ${x1 + out} ${y1}, ${x2 + into} ${y2}, ${x2 + (toStart ? -6 : 6)} ${y2}`;
}

// Orthogonal arrows (#395), as in most planning tools: out of the linked
// end, along a short stub, down (or up) to the other row and into the
// linked end of the other bar. When the other bar's end lies on the wrong
// side of the stub (a successor starting before its predecessor ends), the
// line turns in the gap above (or below) the other bar and comes back: an
// elbow. Corners are rounded a little.
export const ARROW_STUB = 10;
type Point = { x: number; y: number };
export function orthogonalPoints(a: ArrowBox, b: ArrowBox, type: LinkType, stub = ARROW_STUB): Point[] {
  const fromEnd = type === "fs" || type === "ff",
    toStart = type === "fs" || type === "ss";
  const out = fromEnd ? 1 : -1,
    into = toStart ? 1 : -1;
  const x1 = fromEnd ? a.right : a.left,
    y1 = a.top + a.height / 2,
    x2 = toStart ? b.left : b.right,
    y2 = b.top + b.height / 2;
  // The arrowhead takes the last 6 px.
  const tip = { x: x2 - into * 6, y: y2 };
  const sx = x1 + out * stub,
    ex = x2 - into * stub;
  if (Math.abs(y2 - y1) < 1) return [{ x: x1, y: y1 }, tip];
  // Room for a horizontal entry: down at the stub, then into the end.
  if (into * (tip.x - sx) >= 4) return [{ x: x1, y: y1 }, { x: sx, y: y1 }, { x: sx, y: y2 }, tip];
  const down = y2 > y1 ? 1 : -1;
  // The other bar starts right where this one ends (the usual end → start
  // link a day later): straight down onto it, just inside its linked end.
  if (out === into && into * (x2 - x1) >= -1) {
    const vx = into > 0 ? Math.max(sx, x2 + 6) : Math.min(sx, x2 - 6);
    if (vx >= b.left + 2 && vx <= b.right - 2) {
      const edge = down > 0 ? b.top : b.top + b.height;
      return [{ x: x1, y: y1 }, { x: vx, y: y1 }, { x: vx, y: edge - down * 6 }];
    }
  }
  const ym = y2 - down * (b.height / 2 + Math.max(4, Math.min(9, Math.abs(y2 - y1) / 2 - b.height / 2)));
  return [{ x: x1, y: y1 }, { x: sx, y: y1 }, { x: sx, y: ym }, { x: ex, y: ym }, { x: ex, y: y2 }, tip];
}
// A polyline with corners rounded by up to `radius` px.
export function roundedPath(points: Point[], radius = 4) {
  if (!points.length) return "";
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${f(points[0].x)} ${f(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      prev = points[i - 1],
      next = points[i + 1];
    if (!next) {
      d += ` L ${f(p.x)} ${f(p.y)}`;
      break;
    }
    const inLen = Math.hypot(p.x - prev.x, p.y - prev.y),
      outLen = Math.hypot(next.x - p.x, next.y - p.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 0.5) {
      d += ` L ${f(p.x)} ${f(p.y)}`;
      continue;
    }
    const a = { x: p.x - ((p.x - prev.x) / inLen) * r, y: p.y - ((p.y - prev.y) / inLen) * r },
      b = { x: p.x + ((next.x - p.x) / outLen) * r, y: p.y + ((next.y - p.y) / outLen) * r };
    d += ` L ${f(a.x)} ${f(a.y)} Q ${f(p.x)} ${f(p.y)} ${f(b.x)} ${f(b.y)}`;
  }
  return d;
}
// The arrow between two bars, for a routing; `view` is the visible part of
// the lanes (grid coordinates). When one end lies outside it (scrolled
// away, or the bar outside the window: null), only a short stub with the
// arrowhead is drawn at the end that is in sight – into the successor, or
// out of the predecessor towards the edge (#395); both ends out of sight:
// nothing.
export const STUB_LENGTH = 22;
export function arrowGeometry(
  a: ArrowBox | null,
  b: ArrowBox | null,
  type: LinkType,
  routing: "curved" | "orthogonal",
  view?: { left: number; right: number },
): { d: string; stub: boolean } | null {
  const fromEnd = type === "fs" || type === "ff",
    toStart = type === "fs" || type === "ss";
  const port = (box: ArrowBox | null, end: boolean) => (box ? (end ? box.right : box.left) : null);
  const x1 = port(a, fromEnd),
    x2 = port(b, !toStart);
  const inside = (x: number | null) => x !== null && (!view || (x >= view.left - 2 && x <= view.right + 2));
  const aIn = inside(x1),
    bIn = inside(x2);
  if (!aIn && !bIn) return null;
  if (aIn && bIn) return { d: routing === "orthogonal" ? roundedPath(orthogonalPoints(a!, b!, type)) : arrowPath(a!, b!, type), stub: false };
  const clamp = (x: number) => (view ? Math.min(view.right, Math.max(view.left, x)) : x);
  if (bIn) {
    // The predecessor is out of sight: a stub into the successor.
    const into = toStart ? 1 : -1,
      y = b!.top + b!.height / 2;
    return { d: `M ${clamp(x2! - into * STUB_LENGTH)} ${y} L ${x2! - into * 6} ${y}`, stub: true };
  }
  // The successor is out of sight: a stub out of the predecessor towards it.
  const y = a!.top + a!.height / 2,
    out = fromEnd ? 1 : -1;
  return { d: `M ${x1} ${y} L ${clamp(x1! + out * STUB_LENGTH)} ${y}`, stub: true };
}

// The scroll position of a view, remembered on this device: the first
// visible day (survives zooming). Storage may be missing or throw.
type Store = Pick<Storage, "getItem" | "setItem"> | undefined | null;
export const scrollKey = (id: string) => `flowplan:timeline-scroll:${id}`;
export function readScrollDay(store: Store, id: string): number | null {
  try {
    const value = JSON.parse(store?.getItem(scrollKey(id)) || "null");
    return typeof value?.day === "number" && Number.isFinite(value.day) && value.day >= FIRST_DAY && value.day < LAST_END ? value.day : null;
  } catch {
    return null;
  }
}
export function writeScrollDay(store: Store, id: string, day: number) {
  try {
    store?.setItem(scrollKey(id), JSON.stringify({ day: Math.round(day * 100) / 100 }));
  } catch {}
}
