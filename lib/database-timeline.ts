import { tr } from "./locale-tag";
import { z } from "zod";
import type { Field, Row, View } from "./types";
import { isFormulaDate } from "./cell-links";
import { clipRange, periodBounds, SCALE_DAY_WIDTH } from "./timeline-scale";
export { clipRange };
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const timelineSchema = z.object({
  // Zoom presets (#390); day, two weeks and five years since 0.11.0.
  scale: z.enum(["day", "week", "twoWeeks", "month", "quarter", "year", "fiveYears"]),
  // The window (#390): a saved range or "fit" (all shown records). Without
  // it the grid starts with today's period and grows while scrolling.
  range: z
    .union([
      z.literal("fit"),
      z.object({ from: dateKey, to: dateKey }).refine((r) => r.from <= r.to, "Das Ende darf nicht vor dem Beginn liegen."),
    ])
    .optional(),
  // Zoom in pixels per day; without it the scale's preset (or, with a
  // range, the zoom that fits it).
  dayWidth: z.number().min(0.5).max(120).optional(),
  // A checkbox property that turns records into milestones (◆); records
  // of one day are milestones anyway.
  milestoneField: z.string().max(200).optional(),
  // Properties shown in muted text after a bar's title.
  labelFields: z.array(z.string().max(200)).max(4).optional(),
  showWeekends: z.boolean(),
  // Self-relation whose values are the predecessors of a row.
  dependencyField: z.string().max(200).optional(),
  // Which ends of predecessor and successor are linked (default finish-start).
  dependencyType: z.enum(["fs", "ss", "ff", "sf"]).optional(),
  // "Nachfolger mitverschieben" before 0.11.0: moving a record moves
  // everything that waits for it by the same number of days. Read as
  // shiftMode "keep" (true) or "off" (lib/timeline-plan.ts shiftModeOf);
  // saving the settings writes shiftMode instead.
  moveSuccessors: z.boolean().optional(),
  // What a moved record does to the records waiting for it (#395):
  // "overlap" moves them only as far as a link needs (slack stays),
  // "keep" moves them by the same days (the gaps stay), "off" leaves them.
  shiftMode: z.enum(["overlap", "keep", "off"]).optional(),
  // Records moved along never start or end on a Saturday or Sunday.
  avoidWeekends: z.boolean().optional(),
  // Highlights the records without slack (critical path).
  criticalPath: z.boolean().optional(),
  // Arrows (#395): which are drawn (the dependencies and the critical path
  // stay either way), how they cross bars they do not link, their shape.
  // Unset: all, opaque, curved – as before; new views start transparent
  // and orthogonal (NEW_TIMELINE).
  arrowVisibility: z.enum(["all", "critical", "selected", "hidden"]).optional(),
  arrowOverlap: z.enum(["opaque", "transparent", "behind"]).optional(),
  arrowRouting: z.enum(["curved", "orthogonal"]).optional(),
  // Hierarchy (#394): a self-relation holding each record's parent. Parents
  // get a summary bar from the earliest start to the latest end below them.
  hierarchyField: z.string().max(200).optional(),
  // The parent's own stored dates as a faint line under its summary bar
  // when they differ.
  summaryBaseline: z.boolean().optional(),
  // A select or multi-select whose option colours fill the bars.
  colorField: z.string().max(200).optional(),
  // "Eintägige Einträge als Balken" (#823): one-day records are bars with
  // edge handles, only the milestone property makes milestones.
  milestoneOnlyField: z.boolean().optional(),
});
// What a timeline view created from 0.11.0 on starts with (#395).
export const NEW_TIMELINE: TimelineConfig = {
  scale: "month",
  showWeekends: true,
  arrowOverlap: "transparent",
  arrowRouting: "orthogonal",
};
export type DependencyType = NonNullable<TimelineConfig["dependencyType"]>;
export const dependencyTypes: { id: DependencyType; label: () => string }[] = [
  { id: "fs", label: () => tr("Ende → Anfang", "End → start") },
  { id: "ss", label: () => tr("Anfang → Anfang", "Start → start") },
  { id: "ff", label: () => tr("Ende → Ende", "End → end") },
  { id: "sf", label: () => tr("Anfang → Ende", "Start → end") },
];
type Range = { start: number; end: number };
// Days between what the link requires and where the successor is; negative
// when the successor is too early.
export function linkGap(type: DependencyType, before: Range, after: Range) {
  return -(type === "fs"
    ? before.end + 1 - after.start
    : type === "ss"
      ? before.start - after.start
      : type === "ff"
        ? before.end - after.end
        : before.start - after.end);
}
// Days the successor must move (keeping its length) to satisfy the link.
export function requiredShift(
  type: DependencyType,
  before: Range,
  after: Range,
) {
  return Math.max(0, -linkGap(type, before, after));
}
// Wording for conflict hints, e.g. "beginnt vor dem Ende von".
export function dependencyConflict(type: DependencyType) {
  return {
    fs: tr("beginnt vor dem Ende von", "starts before the end of"),
    ss: tr("beginnt vor dem Anfang von", "starts before the start of"),
    ff: tr("endet vor dem Ende von", "ends before the end of"),
    sf: tr("endet vor dem Anfang von", "ends before the start of"),
  }[type];
}
export type TimelineConfig = z.infer<typeof timelineSchema>;
export const defaultTimeline: TimelineConfig = {
  scale: "month",
  showWeekends: true,
};
export const DAY = 86400000;
export function dateDay(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(
      value,
    )
  )
    return null;
  const day = value.slice(0, 10),
    time = Date.parse(day + "T00:00:00Z");
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== day ||
    day < "0001-01-01" ||
    !Number.isFinite(Date.parse(value))
  )
    return null;
  return time / DAY;
}
export function dayKey(day: number) {
  const value = new Date(day * DAY).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01")
    throw new Error("Datum liegt außerhalb des unterstützten Bereichs.");
  return value;
}
export function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
// A calendar view may place its records by a formula with the format
// "Datum" (#1385), chosen as its date field (never automatically). Such
// entries are `computed`: the formula sets their date, so they can't be
// moved, resized, unscheduled or created on a day – in the app, through
// CalDAV or a synced calendar.
export const placeableBy = (f: Field, view: Pick<View, "type">) =>
  f.type === "date" || (view.type === "calendar" && isFormulaDate(f));
export function scheduleFields(fields: Field[], view: View) {
  const start = view.dateField
    ? fields.find((f) => f.id === view.dateField && placeableBy(f, view))
    : fields.find((f) => f.type === "date");
  const end = view.endDateField
    ? fields.find((f) => f.id === view.endDateField && f.type === "date")
    : undefined;
  return {
    start,
    end: end?.id === start?.id ? undefined : end,
    invalidEnd: !!view.endDateField && (!end || end.id === start?.id),
    computed: start?.type === "formula",
  };
}
export const COMPUTED_SCHEDULE_MESSAGE = "Eine Formel bestimmt das Datum dieser Einträge; es lässt sich hier nicht ändern.";
export function rowRange(row: Pick<Row, "cells">, start?: Field, end?: Field) {
  const a = dateDay(row.cells[start?.id || ""]),
    rawEnd = row.cells[end?.id || ""],
    b = rawEnd ? dateDay(rawEnd) : a;
  return a !== null && b !== null && b >= a ? { start: a, end: b } : null;
}
export type ScheduleChange =
  | { operation: "move" | "resize-start" | "resize-end"; days: number }
  | { operation: "set"; start: string; end: string }
  // Unscheduled (#970): the start and end properties emptied.
  | { operation: "clear" };
// Days a drag or arrow key moves a bar's edge, held so the bar keeps at
// least one day: an end dragged past the start stops on the start's day
// (and a start past the end on the end's), so the bar ends as a one-day
// range with start and end on the same day. Moves are not limited.
export function clampScheduleDays(
  range: { start: number; end: number } | null,
  operation: "move" | "resize-start" | "resize-end",
  days: number,
) {
  if (!range || operation === "move") return days;
  return operation === "resize-end"
    ? Math.max(days, range.start - range.end)
    : Math.min(days, range.end - range.start);
}
export function schedulePatch(
  row: Pick<Row, "cells">,
  fields: Field[],
  view: View,
  change: ScheduleChange,
) {
  const { start, end, invalidEnd, computed } = scheduleFields(fields, view);
  if (!start || invalidEnd)
    throw new Error(
      "Gültige, unterschiedliche Datumsfelder für Beginn und Ende auswählen.",
    );
  if (computed) throw new Error(COMPUTED_SCHEDULE_MESSAGE);
  const keepTime = (field: Field, day: number) => {
    const previous = row.cells[field.id];
    return (
      dayKey(day) +
      (dateDay(previous) !== null && typeof previous === "string"
        ? previous.slice(10)
        : "")
    );
  };
  // Unscheduled (#970): a bar dragged back into the title column, or
  // "Termin entfernen" – both properties of a range, or the one date.
  if (change.operation === "clear")
    return { [start.id]: "", ...(end ? { [end.id]: "" } : {}) };
  if (change.operation === "set") {
    const a = dateDay(change.start),
      b = change.end ? dateDay(change.end) : a;
    if (a === null || b === null || b < a)
      throw new Error("Das Ende darf nicht vor dem Beginn liegen.");
    if (!end && change.end && a !== b)
      throw new Error(
        "Für einen Zeitraum ein separates Enddatumsfeld auswählen.",
      );
    return {
      [start.id]: keepTime(start, a),
      ...(end ? { [end.id]: change.end ? keepTime(end, b) : "" } : {}),
    };
  }
  const range = rowRange(row, start, end);
  if (!range) throw new Error("Zuerst einen gültigen Zeitraum festlegen.");
  if (!Number.isInteger(change.days) || Math.abs(change.days) > 366000)
    throw new Error("Ungültige Datumsverschiebung.");
  if (change.operation !== "move" && !end)
    throw new Error("Für Größenänderungen ein Enddatumsfeld auswählen.");
  const a = range.start + (change.operation !== "resize-end" ? change.days : 0),
    b = range.end + (change.operation !== "resize-start" ? change.days : 0);
  if (b < a) throw new Error("Das Ende darf nicht vor dem Beginn liegen.");
  return {
    [start.id]: keepTime(start, a),
    ...(end
      ? {
          [end.id]:
            change.operation === "move" && !row.cells[end.id]
              ? ""
              : keepTime(end, b),
        }
      : {}),
  };
}
export function timelinePeriod(anchor: string, scale: TimelineConfig["scale"]) {
  const { start, end } = periodBounds(dateDay(anchor) ?? dateDay(todayKey())!, scale);
  return { start, end, days: end - start, dayWidth: SCALE_DAY_WIDTH[scale] };
}

export function dependencyFields(fields: Field[], pageId: string) {
  return fields.filter(
    (f) => f.type === "relation" && f.relationPage === pageId,
  );
}
export type TimelineDependency = {
  from: string;
  to: string;
  // Days the successor must move to satisfy the dependency type.
  shift: number;
};
// Dependencies between the given rows. Links to rows that are not given
// (filtered, deleted) or without a valid range carry no shift.
export function timelineDependencies(
  rows: Pick<Row, "id" | "cells">[],
  field: Field | undefined,
  start?: Field,
  end?: Field,
  type: DependencyType = "fs",
) {
  const links: TimelineDependency[] = [],
    cyclic = new Set<string>();
  if (!field) return { links, cyclic };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const predecessors = new Map<string, string[]>();
  for (const row of rows) {
    const raw = row.cells[field.id];
    const ids = [
      ...new Set(
        (Array.isArray(raw) ? raw : []).filter(
          (v): v is string =>
            typeof v === "string" && v !== row.id && byId.has(v),
        ),
      ),
    ];
    predecessors.set(row.id, ids);
    const range = rowRange(row, start, end);
    for (const from of ids) {
      const before = rowRange(byId.get(from)!, start, end);
      links.push({
        from,
        to: row.id,
        shift: range && before ? requiredShift(type, before, range) : 0,
      });
    }
  }
  // Iterative DFS keeps deep chains from exhausting the call stack.
  const state = new Map<string, 1 | 2>();
  for (const root of rows) {
    if (state.has(root.id)) continue;
    const stack: { id: string; next: number }[] = [{ id: root.id, next: 0 }];
    state.set(root.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1],
        list = predecessors.get(top.id) || [];
      if (top.next >= list.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const child = list[top.next++];
      if (state.get(child) === 1) {
        for (let i = stack.length - 1; i >= 0; i--) {
          cyclic.add(stack[i].id);
          if (stack[i].id === child) break;
        }
      } else if (!state.has(child)) {
        state.set(child, 1);
        stack.push({ id: child, next: 0 });
      }
    }
  }
  return { links, cyclic };
}

// Days each record must move so that every successor satisfies all links to
// its predecessors. Moved predecessors push their chains. Returns null for
// cyclic dependencies.
export function cascadeShifts(
  rows: Pick<Row, "id" | "cells">[],
  field: Field | undefined,
  start?: Field,
  end?: Field,
  type: DependencyType = "fs",
): Map<string, number> | null {
  const shifts = new Map<string, number>();
  if (!field) return shifts;
  const { links, cyclic } = timelineDependencies(rows, field, start, end, type);
  if (cyclic.size) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const incoming = new Map<string, string[]>(),
    outgoing = new Map<string, string[]>();
  for (const l of links) {
    incoming.set(l.to, [...(incoming.get(l.to) || []), l.from]);
    outgoing.set(l.from, [...(outgoing.get(l.from) || []), l.to]);
  }
  // Kahn's algorithm keeps predecessors before successors.
  const pending = new Map(
    rows.map((r) => [r.id, incoming.get(r.id)?.length || 0]),
  );
  const queue = rows.filter((r) => !pending.get(r.id)).map((r) => r.id);
  const range = (rid: string) => {
    const base = rowRange(byId.get(rid)!, start, end);
    const moved = shifts.get(rid) || 0;
    return base && { start: base.start + moved, end: base.end + moved };
  };
  while (queue.length) {
    const rid = queue.shift()!;
    const own = range(rid);
    if (own) {
      const required = Math.max(
        0,
        ...(incoming.get(rid) || [])
          .map((p) => range(p))
          .filter(Boolean)
          .map((r) => requiredShift(type, r!, own)),
      );
      if (required) shifts.set(rid, (shifts.get(rid) || 0) + required);
    }
    for (const next of outgoing.get(rid) || []) {
      pending.set(next, pending.get(next)! - 1);
      if (!pending.get(next)) queue.push(next);
    }
  }
  return shifts;
}

// Predecessors of every row (existing rows only, no self-links).
function predecessorMap(rows: Pick<Row, "id" | "cells">[], field: Field) {
  const ids = new Set(rows.map((r) => r.id));
  return new Map(
    rows.map((row) => {
      const raw = row.cells[field.id];
      return [
        row.id,
        [...new Set((Array.isArray(raw) ? raw : []).filter((v): v is string => typeof v === "string" && v !== row.id && ids.has(v)))],
      ];
    }),
  );
}
// Everything that waits for the row, directly or through others, nearest
// first. `cyclic` when the row waits for itself on the way.
export function successorsOf(
  rows: Pick<Row, "id" | "cells">[],
  field: Field | undefined,
  rowId: string,
) {
  const ids: string[] = [];
  if (!field) return { ids, cyclic: false };
  const successors = new Map<string, string[]>();
  for (const [row, predecessors] of predecessorMap(rows, field))
    for (const p of predecessors) successors.set(p, [...(successors.get(p) || []), row]);
  const seen = new Set<string>([rowId]);
  let cyclic = false;
  const queue = [...(successors.get(rowId) || [])];
  while (queue.length) {
    const next = queue.shift()!;
    if (next === rowId) cyclic = true;
    if (seen.has(next)) continue;
    seen.add(next);
    ids.push(next);
    queue.push(...(successors.get(next) || []));
  }
  return { ids, cyclic };
}
// Whether "to waits for from" would close a circle.
export function createsCycle(
  rows: Pick<Row, "id" | "cells">[],
  field: Field,
  from: string,
  to: string,
) {
  return from === to || successorsOf(rows, field, to).ids.includes(from);
}
// "Nachfolger mitverschieben": the days every successor with a valid period
// moves when a record moves by `days`. Null when the dependencies are
// circular.
export function successorShifts(
  rows: Pick<Row, "id" | "cells">[],
  field: Field | undefined,
  start: Field | undefined,
  end: Field | undefined,
  rowId: string,
  days: number,
): Map<string, number> | null {
  const shifts = new Map<string, number>();
  if (!field || !days) return shifts;
  const { ids, cyclic } = successorsOf(rows, field, rowId);
  if (cyclic) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of ids) if (rowRange(byId.get(id)!, start, end)) shifts.set(id, days);
  return shifts;
}
// Records without slack: delaying one of them by a day delays the end of
// the whole plan (critical path, from the scheduled dates). Empty for
// circular dependencies.
export function criticalPath(
  rows: Pick<Row, "id" | "cells">[],
  field: Field | undefined,
  start?: Field,
  end?: Field,
  type: DependencyType = "fs",
) {
  const critical = new Set<string>();
  if (!field) return critical;
  const ranges = new Map<string, Range>();
  for (const row of rows) {
    const range = rowRange(row, start, end);
    if (range) ranges.set(row.id, range);
  }
  const predecessors = predecessorMap(rows, field);
  const successors = new Map<string, string[]>();
  let linked = false;
  for (const [row, list] of predecessors)
    for (const p of list)
      if (ranges.has(row) && ranges.has(p)) {
        successors.set(p, [...(successors.get(p) || []), row]);
        linked = true;
      }
  if (!linked || timelineDependencies(rows, field, start, end, type).cyclic.size) return critical;
  let finish = -Infinity;
  for (const r of ranges.values()) finish = Math.max(finish, r.end);
  // Kahn's order (predecessors first); slack is then summed up backwards.
  const incoming = new Map([...ranges.keys()].map((id) => [id, 0]));
  for (const list of successors.values()) for (const s of list) incoming.set(s, incoming.get(s)! + 1);
  const order = [...ranges.keys()].filter((id) => !incoming.get(id));
  for (let i = 0; i < order.length; i++)
    for (const s of successors.get(order[i]) || []) {
      incoming.set(s, incoming.get(s)! - 1);
      if (!incoming.get(s)) order.push(s);
    }
  const slack = new Map<string, number>();
  for (const id of order.reverse()) {
    const own = ranges.get(id)!,
      next = successors.get(id) || [];
    slack.set(
      id,
      next.length ? Math.min(...next.map((s) => linkGap(type, own, ranges.get(s)!) + slack.get(s)!)) : finish - own.end,
    );
  }
  for (const [id, value] of slack) {
    // Only records that take part in a dependency are highlighted.
    const takesPart = successors.has(id) || (predecessors.get(id) || []).some((p) => ranges.has(p));
    if (takesPart && value <= 0) critical.add(id);
  }
  return critical;
}
