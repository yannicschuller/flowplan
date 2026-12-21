// The scheduling grid of the meeting dialogs (modules/scheduling/ui/
// scheduling-grid.tsx): one row per person over the hours of a day, busy
// times as blocks, the meeting as a frame to drag. The pure parts – minutes
// of the day, snapping, moving and resizing within the day, who the meeting
// overlaps – live here, without server imports (tests/scheduling-grid.test.ts).
export type Block = [number, number];
export type GridPerson = { id: string; name: string; shared: boolean; busy: Block[] };

export const DAY_MINUTES = 24 * 60;
export const SNAP = 15;
export const MIN_LENGTH = 15;
// The hours shown first (the rest scrolls into view).
export const FIRST_HOUR = 7;
export const LAST_HOUR = 20;

export const snap = (minutes: number, step = SNAP) => Math.round(minutes / step) * step;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// The meeting moved to start at `start` (minutes after midnight), its
// length kept, within the day and on the snap.
export function moveTo(start: number, length: number) {
  return clamp(snap(start), 0, Math.max(0, DAY_MINUTES - length));
}
// One edge dragged: the other stays; at least MIN_LENGTH, within the day.
export function resize(start: number, length: number, edge: "start" | "end", to: number) {
  const end = start + length;
  if (edge === "end") {
    const newEnd = clamp(snap(to), start + MIN_LENGTH, DAY_MINUTES);
    return { start, length: newEnd - start };
  }
  const newStart = clamp(snap(to), 0, end - MIN_LENGTH);
  return { start: newStart, length: end - newStart };
}
// The arrow keys: move by a step, or (with Shift) change the length.
export function nudge(start: number, length: number, by: number, changeLength: boolean) {
  if (changeLength) return { start, length: clamp(length + by, MIN_LENGTH, DAY_MINUTES - start) };
  return { start: clamp(start + by, 0, Math.max(0, DAY_MINUTES - length)), length };
}

// Who is busy during [start, end) (instants): the people sharing their
// times whose busy blocks overlap it, in their order.
export function conflicts(people: readonly GridPerson[], start: number, end: number) {
  return people.filter((p) => p.shared && p.busy.some(([s, e]) => s < end && e > start));
}

// Everyone's busy times together (the "All" row): overlapping and touching
// blocks as one, sorted.
export function combined(people: readonly GridPerson[]): Block[] {
  const all = people
    .filter((p) => p.shared)
    .flatMap((p) => p.busy)
    .map(([s, e]) => [s, e] as Block)
    .sort((a, b) => a[0] - b[0]);
  const out: Block[] = [];
  for (const b of all) {
    const last = out[out.length - 1];
    if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
    else out.push(b);
  }
  return out;
}

// An instant as minutes of `day` ("2026-12-10"), given its local date and
// time there ("2026-12-10T09:30", modules/scheduling/ui/meeting-format.ts
// localOf): before the day 0, after it the day's end.
export function minuteOf(local: string, day: string) {
  const date = local.slice(0, 10);
  if (date < day) return 0;
  if (date > day) return DAY_MINUTES;
  return Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
}
export const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
