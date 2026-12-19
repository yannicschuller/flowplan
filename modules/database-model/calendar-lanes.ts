// A month grid's entries that cover several days, as one bar per week row:
// each such entry keeps one lane (the same height in every day it covers),
// the title only where the bar starts in the row. `days[i]` holds the ids
// on the i-th shown day in order; rows have `perRow` days.
export type CalendarLanes = {
  // Per day: the lane of each spanning entry (null: an empty slot, so the
  // bar to its right stays level), then the day's other entries.
  lanes: (string | null)[][];
  single: string[][];
  // Where an entry's chip on a day joins its neighbours.
  joins: (day: number, id: string) => { before: boolean; after: boolean; rowBefore: boolean; rowAfter: boolean; span: number };
};

export function calendarLanes(days: string[][], perRow: number): CalendarLanes {
  const on = days.map((ids) => new Set(ids));
  const has = (day: number, id: string) => day >= 0 && day < days.length && on[day].has(id);
  const spanning = (day: number, id: string) => has(day - 1, id) || has(day + 1, id);
  const lanes: (string | null)[][] = days.map(() => []);
  const single: string[][] = days.map((ids, day) => ids.filter((id) => !spanning(day, id)));
  for (let row = 0; row * perRow < days.length; row++) {
    const from = row * perRow,
      to = Math.min(days.length, from + perRow);
    // Each spanning entry's first and last column in this row.
    const segments = new Map<string, { start: number; end: number; order: number }>();
    for (let day = from; day < to; day++)
      days[day].forEach((id, order) => {
        if (!spanning(day, id)) return;
        const seg = segments.get(id);
        if (seg) seg.end = day;
        else segments.set(id, { start: day, end: day, order });
      });
    const sorted = [...segments.entries()].sort(
      ([, a], [, b]) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.order - b.order,
    );
    // Lanes taken, per column of the row.
    const taken: boolean[][] = Array.from({ length: to - from }, () => []);
    for (const [id, seg] of sorted) {
      const free = (lane: number) => {
        for (let day = seg.start; day <= seg.end; day++) if (taken[day - from][lane]) return false;
        return true;
      };
      let lane = 0;
      while (!free(lane)) lane++;
      for (let day = seg.start; day <= seg.end; day++) {
        taken[day - from][lane] = true;
        const list = lanes[day];
        while (list.length < lane) list.push(null);
        list[lane] = id;
      }
    }
    for (let day = from; day < to; day++) lanes[day] = Array.from(lanes[day], (id) => id ?? null);
  }
  const rowOf = (day: number) => Math.floor(day / perRow);
  return {
    lanes,
    single,
    joins(day, id) {
      const before = has(day - 1, id),
        after = has(day + 1, id),
        rowBefore = before && rowOf(day - 1) === rowOf(day),
        rowAfter = after && rowOf(day + 1) === rowOf(day);
      let span = 1;
      while (has(day + span, id) && rowOf(day + span) === rowOf(day)) span++;
      return { before, after, rowBefore, rowAfter, span };
    },
  };
}
