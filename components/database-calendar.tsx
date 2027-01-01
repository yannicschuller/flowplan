"use client";
import { dayText, LOCALE_TAG } from "@/lib/locale-tag";
import { fieldWritable, scheduleEdge, scheduleWritable, type ScheduleEdge } from "@/lib/record-rights";
import { useLocale, useT } from "./i18n";
import { Select } from "./select";
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  CalendarBlank,
  CaretLeft,
  CaretRight,
  DotsSixVertical,
  Globe,
  Plus,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { Modal } from "./ui";
import { useMedia } from "./use-media";
import { barColor, timelineColorField } from "@/lib/timeline-groups";
import { tagByName, useTagOptions } from "./tag-options-context";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { nextHourSlot, type HourSlot } from "@/lib/menu-keys";
import { dragCursor, usePointerDrag } from "./pointer-drag";
import { CalendarSubscribe } from "./calendar-subscribe";
import { CalendarOverview } from "./calendar-overview";
import { ScheduleButton } from "./scheduling/schedule-button";
import DateInput from "./date-input";
import {
  OCCURRENCE_SEPARATOR,
  localDay,
  occurrenceDates,
  occurrenceValue,
  parseRecurrence,
} from "@/lib/recurrence";
import { cellText } from "@/lib/database";
import {
  calendarDays,
  calendarLayout,
  calendarPatch,
  calendarRanges,
  calendarWeekStart,
  daySegments,
  calendarClock,
  type CalendarConfig,
  type CalendarChange,
  type CalendarDay,
  type CalendarLayout,
  type CalendarSegment,
  isWeekend,
  overviewDays,
  weekdayLabels,
  withLayout,
} from "@/lib/database-calendar";
import {
  Temporal,
  browserZone,
  dateInZone,
  validZone,
} from "@/lib/date-values";
import { scheduleFields, schedulePatch, dateDay } from "@/lib/database-timeline";
import { entriesByDay, usePeriodTexts } from "./calendar-entries";
import { useLandings } from "./landings";
import { formatFieldDate } from "@/lib/field-format";
import { addDays } from "@/lib/date-grid";
import { weekNumber } from "@/lib/calendar-week";
import { datesChanged } from "@/lib/row-patch";
import type { Field, Row, View } from "@/lib/types";
import { serverMessage } from "@/lib/server-message";
import { announce } from "@/lib/announce";
import { opensKeyboard } from "./dialog-focus";
import { firstField, focusSoon } from "./focus-after";

// Records without a date drawn at once; more follow with a button.
const UNDATED_STEP = 100;
const PX = 1; // One elapsed minute per pixel; DST days have 23/24/25 real hours.
type Drag = {
  row: Row;
  version: number;
  operation: "move-time" | "resize-time-start" | "resize-time-end";
  x: number;
  y: number;
  width: number;
  day: CalendarDay;
  base: number;
  offset: number;
  at: number;
  dx: number;
  dy: number;
  pointer: number;
  moved: boolean;
  // Over the list of records without a date: let go, the record loses its
  // date (#970).
  unschedule?: boolean;
};
export default function DatabaseCalendar({
  rows: baseRows,
  fields,
  view,
  version,
  pageId,
  editable,
  viewEditable,
  onOpen,
  onCreate,
  onSchedule,
  onView,
  titleText,
  readOnlyFields,
  colorOf,
  check,
  overview,
}: {
  // "Alle Kalender" (#1738, components/all-calendars.tsx): no single day,
  // and without the options of one database's view. Opens on `day` and
  // tells which days it shows (first, last, the chosen one). `onPlan`
  // (#1901): plans a meeting on a day, from `start` (ms) or the whole day;
  // none for who may not.
  overview?: { day?: string; onShow: (first: string, last: string, day: string) => void; onPlan?: (day: string, start?: number) => void };
  // An entry's own colour (a device calendar's, #1737); else the usual look.
  colorOf?: (row: Row) => string | undefined;
  // A box to tick an entry off with, in front of its name (#1924: tasks in
  // "Alle Kalender"); not in a phone's narrow month cell, whose day has a list.
  check?: (row: Row) => { done: boolean; box: ReactNode } | undefined;
  // The title as text (a person or date title by name or formatted, #529).
  titleText?: (row: Row) => string;
  // Properties this person may not change (field-level permissions, #488).
  readOnlyFields?: string[];
  rows: Row[];
  fields: Field[];
  view: View;
  version: number;
  pageId: string;
  editable: boolean;
  viewEditable: boolean;
  onOpen: (id: string, occurrence?: string, zone?: string) => void;
  onCreate: (cells: Record<string, unknown>) => Promise<unknown>;
  onSchedule: (input: Record<string, unknown>) => Promise<unknown>;
  onView: (patch: Partial<View>) => Promise<unknown>;
}) {
  const t = useT();
  const locale = useLocale();
  const [local, setLocal] = useState<CalendarConfig>(),
    [anchor, setAnchor] = useState(() => overview?.day ??
      dateInZone(view.calendar?.timeZone || browserZone()),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [zoneDraft, setZoneDraft] = useState(
      view.calendar?.timeZone || browserZone(),
    ),
    [drag, setDrag] = useState<Drag | null>(null),
    [draft, setDraft] = useState<{
      row: Row;
      version: number;
      start: string;
      end: string;
      zone: string;
      // The dates were changed meanwhile, and the dialog has said so.
      warned?: boolean;
    } | null>(null),
    [optionsOpen, setOptionsOpen] = useState(false),
    [zoneOpen, setZoneOpen] = useState(false);
  const optionsId = useId(),
    zoneId = useId();
  const config = local ||
      view.calendar || { mode: "month", timeZone: browserZone() },
    layout = calendarLayout(config),
    zone = config.timeZone,
    { start, end, invalidEnd, computed } = scheduleFields(fields, view),
    // Today in the calendar's zone: marked in the month and the week (#714).
    today = dateInZone(zone),
    // Placed by a formula (#1385): the dates are computed, so entries are
    // not dragged, resized, unscheduled or created on a day.
    rights = { editable, readOnlyFields },
    // Entries can be placed at all: the start property is writable. Which
    // one may be moved: `movable`.
    canEdit = editable && !!start && !invalidEnd && !computed && fieldWritable(rights, start),
    weekends = config.showWeekends !== false,
    // Phones: the month is seven narrow columns and the chosen day's
    // entries are listed below them (#346).
    phone = useMedia(PHONE_MEDIA),
    compact = phone && config.mode === "month",
    foreignZone = zone !== browserZone(),
    firstDay = calendarWeekStart(config, locale),
    days = useMemo(
      () =>
        layout === "overview"
          ? overviewDays(anchor, zone, firstDay, { weekends, next: phone })
          : calendarDays(anchor, layout, zone, firstDay).filter(
              (day) => weekends || layout === "day" || !isWeekend(day.date),
            ),
      [anchor, layout, zone, firstDay, weekends, phone],
    ),
    // Calendar weeks (#1904), where the view switched them on.
    weeks = !!config.weekNumbers && layout !== "day",
    weekOf = (day: string) => weekNumber(day, firstDay).week,
    perRow = weekends ? 7 : 5;
  // A meeting may be planned on this day ("Alle Kalender", #1901): not
  // further back than the server takes it.
  const plan = overview?.onPlan,
    planOn = (day: string) => !!plan && day >= addDays(today, -1);
  const shows = useRef(overview?.onShow);
  shows.current = overview?.onShow;
  const firstShown = days[0]?.date,
    lastShown = days[days.length - 1]?.date;
  useEffect(() => {
    if (firstShown && lastShown) shows.current?.(firstShown, lastShown, anchor);
  }, [firstShown, lastShown, anchor]);
  // An entry that was moved stands where it was let go until the saved dates
  // arrive, instead of jumping back first; it can be moved on after that.
  const landings = useLandings(baseRows);
  const landed = landings.rows;
  // The view's settings wait for a move that is being saved, and a record
  // for its own.
  const waiting = busy || landings.saving;
  const held = (row: Row) => busy || landings.has(row.id);
  // Repeating entries appear as read-only occurrences within the shown days.
  const rows = useMemo(() => {
    if (!start || !days.length) return landed;
    const from = days[0].date,
      to = days[days.length - 1].date;
    return landed.flatMap((row) => {
      const rule = parseRecurrence(row.recurrence);
      const first = row.cells[start.id];
      if (!rule || typeof first !== "string" || !first) return [row];
      const last = end ? row.cells[end.id] : undefined;
      // Occurrences are local days in the calendar's zone and keep their
      // local time across a clock change.
      const span =
        typeof last === "string" && last
          ? Temporal.PlainDate.from(localDay(first, zone)).until(
              Temporal.PlainDate.from(localDay(last, zone)),
            ).days
          : 0;
      return [
        row,
        ...occurrenceDates(
          first,
          rule,
          Temporal.PlainDate.from(from).subtract({ days: span }).toString(),
          to,
          400,
          zone,
        ).map((date) => ({
          ...row,
          id: `${row.id}${OCCURRENCE_SEPARATOR}${date}`,
          cells: {
            ...row.cells,
            [start.id]: occurrenceValue(first, first, date, zone),
            ...(end && typeof last === "string" && last
              ? { [end.id]: occurrenceValue(last, first, date, zone) }
              : {}),
          },
        })),
      ];
    });
  }, [landed, start, end, days, zone]);
  const occurrence = (id: string) => id.includes(OCCURRENCE_SEPARATOR);
  // A dated record loses its date (#970) – dragged into the list of records
  // without a date, or "Termin entfernen" – with the rights a change of
  // both date properties needs; not a repeating entry's occurrence.
  const placed = editable && !!start && !invalidEnd && !computed;
  const movable = (row: Row, edge: ScheduleEdge = "move") => placed && !occurrence(row.id) && scheduleWritable(rights, row, start, end, edge);
  const clearable = (row: Row) =>
    movable(row) &&
    [start, end].some((f) => !!f && typeof row.cells[f.id] === "string" && row.cells[f.id] !== "");
  // The list of records without a date (or, without one, a drop zone in
  // its place) while a dated entry is dragged; `over`: the pointer is on it.
  const [chipDrag, setChipDrag] = useState<{ row: Row; over: boolean } | null>(null);
  const unscheduleZone = useRef<HTMLDivElement>(null);
  const overZone = (x: number, y: number) => {
    const box = unscheduleZone.current?.getBoundingClientRect();
    return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };
  const openRow = (id: string) => {
    const [rowId, date] = id.split(OCCURRENCE_SEPARATOR);
    onOpen(rowId, date, zone);
  };
  const ranges = useMemo(
    () => calendarRanges(rows, fields, view, zone),
    [rows, fields, view, zone],
  );
  const byDay = useMemo(() => entriesByDay(rows, ranges, days), [rows, ranges, days]);
  const texts = usePeriodTexts(start, end, zone);
  // Whole-day entries are dragged with pointer events (components/
  // pointer-drag.ts, #100): with the mouse by the entry, on touch devices by
  // its handle. The day under the pointer is the target (month cells and
  // all-day rows carry data-day).
  const [touchTarget, setTouchTarget] = useState<string | null>(null);
  const startDrag = usePointerDrag();
  // "Farbe nach" (#2093): the option's colour, as on its chip; else the
  // entry's own colour.
  const colorField = timelineColorField(fields, view.calendar?.colorField);
  const { tags } = useTagOptions();
  const optionTint = (row: Row) => barColor(colorField, row, (name) => tagByName(tags, name).color);
  // Its name in the tooltip: the colour alone says nothing to some.
  const optionName = (row: Row) => {
    const text = colorField && cellText(row.cells[colorField.id]);
    return text ? ` · ${colorField.name}: ${text}` : "";
  };
  const tinted = (row: Row) => {
    const option = optionTint(row);
    return option ? ` calendar-option opt-${option}` : colorOf?.(row) ? " calendar-tinted" : "";
  };
  const tint = (row: Row) => {
    const color = optionTint(row) ? undefined : colorOf?.(row);
    return color ? ({ "--swatch": color } as CSSProperties) : undefined;
  };
  const dayAt = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]")?.dataset
      .day || null;
  const pending = useRef(false),
    dragging = useRef<Drag | null>(null),
    suppressed = useRef(false),
    scroller = useRef<HTMLDivElement>(null);
  // The hour Tab reaches in the week and day views: one stop, the arrow keys
  // move from there.
  const [hourAt, setHourAt] = useState<{ date: string; hour: number } | null>(null);
  const title = (row: Row) =>
    (titleText ? titleText(row) : cellText(row.cells[fields[0]?.id])) || t("Ohne Titel", "Untitled");
  // While an entry is dragged the cursor is the closed hand everywhere, and
  // Escape puts it back (#100).
  const dragged = drag !== null;
  useEffect(() => {
    if (!dragged) return;
    dragCursor(true);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      dragCursor(false);
      window.removeEventListener("keydown", key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragged]);
  useEffect(() => {
    setZoneDraft(zone);
  }, [zone]);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 8 * 60 * PX;
  }, [layout]);
  useEffect(() => {
    const current = dragging.current;
    if (
      current &&
      (!canEdit ||
        version !== current.version ||
        rows.find((r) => r.id === current.row.id)?.version !==
          current.row.version)
    ) {
      dragging.current = null;
      setDrag(null);
      suppressed.current = true;
      setError(
        t("Die Daten wurden während des Ziehens geändert. Bitte erneut versuchen.", "The data changed while dragging. Please try again."),
      );
    }
  }, [rows, version, canEdit]);
  async function configure(next: CalendarConfig) {
    if (pending.current || landings.saving) return;
    if (!validZone(next.timeZone)) {
      setError(
        t("Bitte eine gültige IANA-Zeitzone eingeben, zum Beispiel Europe/Berlin.", "Please enter a valid IANA time zone, for example Europe/Berlin."),
      );
      return;
    }
    setLocal(next);
    setError("");
    if (viewEditable) {
      pending.current = true;
      setBusy(true);
      try {
        await onView({ calendar: next });
      } catch (e) {
        setError(serverMessage((e as Error).message));
      } finally {
        pending.current = false;
        setBusy(false);
        setLocal(undefined);
      }
    }
  }
  async function apply(
    row: Row,
    schemaVersion: number,
    // "clear": unscheduled (#970, lib/row-schedule.ts).
    change: CalendarChange | { operation: "clear" },
    close = false,
  ) {
    if (pending.current || landings.has(row.id) || !movable(row, scheduleEdge(change.operation))) return;
    // Somebody else moved the record while its dialog was open: said once,
    // with the dates as they are now. Saved again, the draft counts.
    const now = close && !draft?.warned ? rows.find((r) => r.id === row.id) : undefined;
    if (now && datesChanged(now.cells, row.cells, [start, end])) {
      const dates = [start, end].flatMap((f) => (f && now.cells[f.id] ? [formatFieldDate(now.cells[f.id], f, zone)] : [])).join(" – ") || t("ohne Datum", "without a date");
      setDraft((d) => d && { ...d, row: now, warned: true });
      setError(t(`Der Eintrag wurde inzwischen geändert (jetzt ${dates}). Wiederhole den Schritt, um das zu ersetzen.`, `The record was changed in the meantime (now ${dates}). Repeat the step to replace this.`));
      return;
    }
    setError("");
    // The dialog waits for the answer; an entry that was dragged does not
    // keep the others from being moved.
    if (close) {
      pending.current = true;
      setBusy(true);
    }
    const save = () =>
      onSchedule({
        action: "row.schedule",
        viewId: view.id,
        version: schemaVersion,
        rowId: row.id,
        rowVersion: row.version,
        change,
      });
    try {
      const cells = landing(row, change);
      await (cells ? landings.land(row, cells, save) : save());
      if (close) setDraft(null);
    } catch (e) {
      // It goes back to where it was.
      follow(row);
      // The server noticed it first: that was the warning.
      if (close && (e as { status?: number }).status === 409) setDraft((d) => d && { ...d, warned: true });
      setError(serverMessage((e as Error).message));
    } finally {
      if (close) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  // An entry moved to another day is drawn there anew: the focus it had goes
  // along.
  const section = useRef<HTMLElement>(null);
  function follow(row: Row) {
    const had = document.activeElement;
    focusSoon(
      () => (had?.isConnected ? had : section.current?.querySelector(`[data-entry="${CSS.escape(row.id)}"] :is(.calendar-event, .calendar-agenda-event, .calendar-time-body)`)),
      had,
    );
  }
  // The dates as the server will store them (lib/row-schedule.ts); nothing
  // for a change it is going to refuse.
  function landing(row: Row, change: CalendarChange | { operation: "clear" }): Record<string, unknown> | null {
    try {
      return change.operation === "clear" ? schedulePatch(row, fields, view, change) : calendarPatch(row, fields, view, change);
    } catch {
      return null;
    }
  }
  function edit(row: Row) {
    setError("");
    setDraft({
      row,
      version,
      start: cellText(row.cells[start?.id || ""]),
      end: cellText(row.cells[end?.id || ""]),
      zone,
    });
  }
  function begin(
    event: ReactPointerEvent<HTMLButtonElement>,
    segment: CalendarSegment,
    day: CalendarDay,
    operation: Drag["operation"],
  ) {
    if (
      !movable(segment.row, scheduleEdge(operation)) ||
      pending.current ||
      landings.has(segment.row.id) ||
      event.button !== 0
    )
      return;
    const column = event.currentTarget.closest(".calendar-hours-day")!;
    event.currentTarget.setPointerCapture(event.pointerId);
    suppressed.current = false;
    setError("");
    const base =
      operation === "resize-time-end"
        ? segment.range.endMs
        : operation === "resize-time-start"
          ? segment.range.startMs
          : segment.start;
    const next: Drag = {
      row: segment.row,
      version,
      operation,
      x: event.clientX,
      y: event.clientY,
      width: column.getBoundingClientRect().width,
      day,
      base,
      offset:
        operation === "move-time" ? segment.start - segment.range.startMs : 0,
      at: base,
      dx: 0,
      dy: 0,
      pointer: event.pointerId,
      moved: false,
    };
    dragging.current = next;
    setDrag(next);
  }
  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragging.current;
    if (!current || current.pointer !== event.pointerId) return;
    // Over the list of records without a date the entry stays where it was.
    if (current.operation === "move-time" && clearable(current.row) && overZone(event.clientX, event.clientY)) {
      if (!current.unschedule) {
        const next = { ...current, at: current.base, moved: false, dx: 0, dy: 0, unschedule: true };
        dragging.current = next;
        setDrag(next);
      }
      suppressed.current = true;
      return;
    }
    const columnDelta =
        config.mode === "day"
          ? 0
          : Math.round((event.clientX - current.x) / current.width),
      minutes = Math.round((event.clientY - current.y) / PX / 15) * 15;
    // Columns may skip hidden weekends, so move by visible columns.
    const index = days.findIndex((d) => d.date === current.day.date);
    const column =
      index >= 0
        ? days[Math.max(0, Math.min(days.length - 1, index + columnDelta))]
        : undefined;
    const dayDelta = column
      ? Temporal.PlainDate.from(current.day.date).until(
          Temporal.PlainDate.from(column.date),
        ).days
      : columnDelta;
    try {
      const targetDay = calendarDays(
          Temporal.PlainDate.from(current.day.date)
            .add({ days: dayDelta })
            .toString(),
          "day",
          zone,
        )[0],
        at =
          targetDay.start +
          (current.base - current.day.start) +
          minutes * 60000,
        moved = dayDelta !== 0 || minutes !== 0;
      const next = {
        ...current,
        at,
        moved,
        dx: dayDelta * current.width,
        dy: minutes * PX,
        unschedule: false,
      };
      dragging.current = next;
      setDrag(next);
      if (moved) suppressed.current = true;
    } catch {
      cancel();
    }
  }
  function finish(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragging.current;
    if (!current || current.pointer !== event.pointerId) return;
    dragging.current = null;
    setDrag(null);
    if (current.unschedule) unschedule(current.row, current.version);
    else if (current.moved)
      void apply(current.row, current.version, {
        operation: current.operation,
        at: Temporal.Instant.fromEpochMilliseconds(
          current.at - current.offset,
        ).toString(),
        timeZone: zone,
      });
  }
  function cancel() {
    dragging.current = null;
    setDrag(null);
    suppressed.current = true;
  }
  const handlers = {
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: cancel,
    onLostPointerCapture: () => {
      if (dragging.current) cancel();
    },
  };
  function shift(row: Row, operation: Drag["operation"], minutes: number) {
    const range = ranges.get(row.id);
    if (range?.timed)
      void apply(row, version, {
        operation,
        at: Temporal.Instant.fromEpochMilliseconds(
          (operation === "resize-time-end" ? range.endMs : range.startMs) +
            minutes * 60000,
        ).toString(),
        timeZone: zone,
      });
  }
  // "Termin entfernen" (#970): start and end emptied in one command; the
  // workspace offers "Rückgängig" with the exact previous values
  // (lib/undo.ts).
  function unschedule(row: Row, schemaVersion: number, close = false) {
    if (!clearable(row)) return;
    void apply(row, schemaVersion, { operation: "clear" }, close);
  }
  function moveChip(row: Row, schemaVersion: number, from: string, to: string | null) {
    if (!to || to === from) return;
    void apply(row, schemaVersion, {
      operation: "move-calendar",
      days: dateDay(to)! - dateDay(from)!,
      timeZone: zone,
    });
  }
  function beginChipDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    row: Row,
    day: CalendarDay,
  ) {
    if (!movable(row) || held(row)) return;
    const chip = event.currentTarget.closest<HTMLElement>(
      ".calendar-chip, .calendar-agenda-item",
    );
    // The row and versions as they were when the drag began.
    const schemaVersion = version;
    startDrag(event, {
      touch: "hold",
      preview: chip,
      source: chip,
      onStart: () => {
        if (clearable(row)) setChipDrag({ row, over: false });
      },
      onMove: (point) => {
        const over = clearable(row) && overZone(point.x, point.y);
        setTouchTarget(over ? null : dayAt(point.x, point.y));
        if (clearable(row)) setChipDrag((d) => (d?.row.id === row.id && d.over === over ? d : { row, over }));
      },
      onDrop: (point) => {
        setTouchTarget(null);
        setChipDrag(null);
        if (clearable(row) && overZone(point.x, point.y)) unschedule(row, schemaVersion);
        else moveChip(row, schemaVersion, day.date, dayAt(point.x, point.y));
      },
      onCancel: () => {
        setTouchTarget(null);
        setChipDrag(null);
      },
    });
  }
  // An entry in a month cell ("grid"), in a phone's narrow month cell
  // ("mini": the title alone, opened by a tap) or in the list of the chosen
  // day below a phone's month ("agenda", with handle and date button), or
  // in the week overview ("cell": whole days and times look different).
  function eventChip(
    row: Row,
    day: CalendarDay,
    variant: "grid" | "mini" | "agenda" | "cell" = "grid",
  ) {
    const range = ranges.get(row.id),
      tools = variant !== "mini" && movable(row);
    const task = variant === "mini" ? undefined : check?.(row);
    return (
      <div
        className={`${variant === "agenda" ? "calendar-agenda-item" : "calendar-chip"} ${occurrence(row.id) ? "occurrence" : ""}${variant === "cell" ? (range?.timed ? " timed" : " whole-day") : ""}${task ? ` checkable${task.done ? " checked" : ""}` : ""}${tinted(row)}`}
        style={tint(row)}
        key={row.id}
        data-entry={row.id}
      >
        {task?.box}
        <button
          className={
            variant === "agenda" ? "calendar-agenda-event" : "calendar-event"
          }
          title={
            range
              ? `${texts.from(range)} – ${texts.to(range)}${optionName(row)}`
              : title(row)
          }
          // By touch a month cell's entry is held and moved itself (#1569: no
          // handle, which left no room for the name); the day's list has one.
          onPointerDown={(e) => {
            if (e.pointerType !== "touch" || variant === "grid" || variant === "cell") beginChipDrag(e, row, day);
          }}
          onKeyDown={(e) => {
            // Alt + ←/→ moves the entry by a day, Alt + ↑/↓ by a week.
            if (!e.altKey || !movable(row)) return;
            const days = {
              ArrowLeft: -1,
              ArrowRight: 1,
              ArrowUp: -7,
              ArrowDown: 7,
            }[e.key];
            if (!days) return;
            // Also while its last move is saved: Alt + ← would leave the page.
            e.preventDefault();
            if (held(row)) return;
            follow(row);
            void apply(row, version, {
              operation: "move-calendar",
              days,
              timeZone: zone,
            });
          }}
          onClick={() => openRow(row.id)}
        >
          {range?.timed && variant !== "mini" && (
            <span className="calendar-event-time">
              {/* A later day of an entry over midnight: when it ends, not
                  the start again. */}
              {range.startMs >= day.start
                ? texts.fromTime(range)
                : range.endMs <= day.end
                  ? t(`bis ${texts.toTime(range)}`, `until ${texts.toTime(range)}||time`)
                  : "…"}{" "}
            </span>
          )}
          {parseRecurrence(row.recurrence) && (
            <span
              aria-label={t("Wiederholung", "Recurrence")}
              title={t("Wiederkehrender Eintrag", "Recurring record")}
            >
              ↻{" "}
            </span>
          )}
          {title(row)}
        </button>
        {tools && variant === "agenda" && (
          <button
            className="calendar-drag"
            aria-label={t(`${title(row)} verschieben`, `Move ${title(row)}`)}
            disabled={held(row)}
            data-no-edge-swipe=""
            onPointerDown={(e) => beginChipDrag(e, row, day)}
          >
            <DotsSixVertical size={13} />
          </button>
        )}
        {tools && (
          <button
            className="calendar-edit"
            aria-label={t(
              `Termin für ${title(row)} bearbeiten`,
              `Edit date of ${title(row)}`,
            )}
            disabled={held(row)}
            onClick={() => edit(row)}
          >
            <CalendarBlank size={14} />
          </button>
        )}
      </div>
    );
  }
  const onDay = (day: CalendarDay, sorted = !!overview) => {
    const shown = byDay.get(day.date) ?? [];
    // In "Alle Kalender" and the week overview by time: what goes on from the day before after
    // the whole days and before what starts that day.
    if (!sorted) return shown;
    const at = (row: Row) => {
      const range = ranges.get(row.id)!;
      return range.timed ? Math.max(range.startMs, day.start) : -Infinity;
    };
    return [...shown].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  };
  // The chosen day of a phone's month is the anchor (or the next day shown
  // when weekends are hidden).
  const shownDay = compact
    ? days.find((d) => d.date === anchor) ||
      days.find((d) => d.date > anchor) ||
      days[days.length - 1]
    : undefined;
  const dayLabel = (date: string) =>
    dayText(date, LOCALE_TAG, {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  // How many hours of each day can be chosen: 0 where nothing can be made.
  const hoursOf = days.map((day) => (canEdit || planOn(day.date) ? Math.ceil(day.minutes / 60) : 0));
  const hourStop = (() => {
    const at = (date?: string) => days.findIndex((day, i) => day.date === date && hoursOf[i] > 0);
    const known = at(hourAt?.date),
      day = [known, at(today)].find((i) => i >= 0) ?? hoursOf.findIndex(Boolean);
    // Eight o'clock, where the view starts, until another one was chosen.
    return { day, hour: Math.min(known >= 0 ? hourAt!.hour : 8, (hoursOf[day] ?? 1) - 1) };
  })();
  const moveHour = (e: ReactKeyboardEvent<HTMLElement>, at: HourSlot) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const next = nextHourSlot(e.key, at, hoursOf);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    scroller.current?.querySelector<HTMLElement>(`.calendar-hours-day[data-day="${days[next.day].date}"] [data-hour="${next.hour}"]`)?.focus();
  };
  const newOn = (day: string) => t(`Neuer Eintrag am ${dayLabel(day)}`, `New record on ${dayLabel(day)}`);
  // What adds something to a day: a record, or a meeting in "Alle Kalender".
  const addTo = (day: string) =>
    planOn(day)
      ? { label: t(`Meeting am ${dayLabel(day)} planen`, `Plan a meeting on ${dayLabel(day)}`), run: () => plan!(day) }
      : canEdit
        ? { label: newOn(day), run: () => void onCreate({ [start!.id]: day }) }
        : undefined;
  function navigate(delta: number) {
    const date = Temporal.PlainDate.from(anchor).add(
      config.mode === "month"
        ? { months: delta }
        : { days: delta * (config.mode === "week" ? 7 : 1) },
    );
    if (date.year >= 1 && date.year <= 9999) show(date.toString());
  }
  // The arrows and "Heute": the period is said as well, as nothing but the
  // grid changes (within a month not even its heading).
  function show(date: string) {
    setAnchor(date);
    const month = dayText(date, LOCALE_TAG, { month: "long", year: "numeric" });
    announce(config.mode === "month" ? month : config.mode === "week" ? `${t("Kalenderwoche", "Calendar week")} ${weekOf(date)}, ${month}` : dayLabel(date));
  }
  const undated = useMemo(() => rows.filter((r) => !ranges.get(r.id)), [rows, ranges]);
  const [undatedLimit, setUndatedLimit] = useState(UNDATED_STEP);
  const unscheduleTarget =
    chipDrag ??
    (drag?.operation === "move-time" && (drag.moved || drag.unschedule) && clearable(drag.row) ? { row: drag.row, over: !!drag.unschedule } : null);
  return (
    <section className="calendar-view" aria-label={t("Kalender", "Calendar")} ref={section}>
      {/* One row on every width: ‹ Heute › and the period. The options
          follow on wide screens; on phones (and narrow panes) they fold
          behind the sliders button, so the row never wraps (#346). */}
      <div className="calendar-controls">
        <div className="calendar-nav">
          <button
            className="icon-button"
            aria-label={t("Vorheriger Zeitraum", "Previous period")}
            title={t("Vorheriger Zeitraum", "Previous period")}
            onClick={() => navigate(-1)}
          >
            <CaretLeft />
          </button>
          <button
            className="button compact"
            onClick={() => show(dateInZone(zone))}
          >
            {t("Heute", "Today")}
          </button>
          <button
            className="icon-button"
            aria-label={t("Nächster Zeitraum", "Next period")}
            title={t("Nächster Zeitraum", "Next period")}
            onClick={() => navigate(1)}
          >
            <CaretRight />
          </button>
          <h2>
            {dayText(anchor, LOCALE_TAG, {
              month: "long",
              year: "numeric",
            })}
          </h2>
          {weeks && layout !== "month" && (
            <span className="calendar-week-label" title={t("Kalenderwoche", "Calendar week")}>
              {t("KW", "W||calendar week")} {weekOf(anchor)}
            </span>
          )}
        </div>
        <button
          className={`icon-button calendar-options-toggle${optionsOpen ? " active" : ""}`}
          aria-label={t("Kalenderoptionen", "Calendar options")}
          title={t("Kalenderoptionen", "Calendar options")}
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={() => setOptionsOpen((open) => !open)}
        >
          <SlidersHorizontal />
        </button>
        <div
          id={optionsId}
          className={`calendar-options${optionsOpen ? " open" : ""}`}
        >
          <Select
            aria-label={t("Kalender: Ansicht", "Calendar: view")}
            disabled={waiting}
            value={layout}
            onChange={(e) =>
              void configure(withLayout(config, e.target.value as CalendarLayout))
            }
          >
            <option value="month">{t("Monat", "Month")}</option>
            <option value="week">{t("Woche", "Week")}</option>
            <option value="overview">{t("Wochenübersicht", "Week overview")}</option>
            {!overview && <option value="day">{t("Tag", "Day")}</option>}
          </Select>
          {layout !== "day" && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                aria-label={t("Kalender: Kalenderwochen anzeigen", "Calendar: show week numbers")}
                disabled={waiting}
                checked={!!config.weekNumbers}
                onChange={(e) => {
                  const { weekNumbers: _, ...rest } = config;
                  void configure(e.target.checked ? { ...rest, weekNumbers: true } : rest);
                }}
              />
              {t("Kalenderwochen", "Week numbers")}
            </label>
          )}
          {!overview && <>
          <Select
            aria-label={t("Kalender: Wochenbeginn", "Calendar: week start")}
            disabled={waiting}
            value={firstDay}
            onChange={(e) =>
              void configure({
                ...config,
                weekStart: e.target.value as CalendarConfig["weekStart"],
              })
            }
          >
            <option value="monday">
              {t("Woche ab Montag", "Week from Monday")}
            </option>
            <option value="sunday">
              {t("Woche ab Sonntag", "Week from Sunday")}
            </option>
          </Select>
          <label className="checkbox-label">
            <input
              type="checkbox"
              aria-label={t(
                "Kalender: Wochenenden anzeigen",
                "Calendar: show weekends",
              )}
              disabled={waiting}
              checked={weekends}
              onChange={(e) =>
                void configure({ ...config, showWeekends: e.target.checked })
              }
            />
            {t("Wochenenden", "Weekends")}
          </label>
          <input
            aria-label={t("Kalender: Datum", "Calendar: date")}
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={anchor}
            onChange={(e) => {
              if (
                /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) &&
                dateDay(e.target.value) !== null
              )
                setAnchor(e.target.value);
            }}
          />
          {!foreignZone && (
            <button
              className={`button compact calendar-zone-toggle${zoneOpen ? " active" : ""}`}
              aria-expanded={zoneOpen}
              aria-controls={zoneId}
              title={t(`Zeitzone: ${zone}`, `Time zone: ${zone}`)}
              onClick={() => setZoneOpen((open) => !open)}
            >
              <Globe size={15} /> {t("Zeitzone", "Time zone")}
            </button>
          )}
          <ScheduleButton pageId={pageId} viewId={view.id} editable={canEdit} />
          <CalendarSubscribe pageId={pageId} viewId={view.id} />
          </>}
        </div>
      </div>
      {/* The time zone matters when it is not the device's own: then its
          row stays; otherwise it opens from "Zeitzone" in the options. */}
      {(zoneOpen || foreignZone) && (
        <form
          id={zoneId}
          className="calendar-zone"
          onSubmit={(e) => {
            e.preventDefault();
            // The button is disabled once the zone is saved, and the row gone
            // when it is the device's own again.
            const form = e.currentTarget;
            const area = form.parentElement;
            void configure({ ...config, timeZone: zoneDraft }).then(() =>
              focusSoon(() => {
                if (!form.isConnected) return area?.querySelector(".calendar-zone-toggle");
                const field = firstField(form);
                return field && !opensKeyboard(field) ? field : null;
              }, document.body),
            );
          }}
        >
          <label>
            {t("Zeitzone", "Time zone")}{" "}
            <input
              aria-label={t("Kalender: Zeitzone", "Calendar: time zone")}
              value={zoneDraft}
              onChange={(e) => setZoneDraft(e.target.value)}
              disabled={waiting}
              list="calendar-timezones"
            />
          </label>
          <datalist id="calendar-timezones">
            {[
              "UTC",
              "Europe/Berlin",
              "Europe/London",
              "America/New_York",
              "America/Los_Angeles",
              "Asia/Tokyo",
              "Australia/Sydney",
            ].map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <button
            className="button"
            disabled={waiting || zoneDraft === zone}
          >
            {t("Übernehmen", "Apply")}
          </button>
          {!viewEditable && (
            <small>{t("Ansicht nur für dich", "View only for you")}</small>
          )}
        </form>
      )}
      {error && !draft && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!start || invalidEnd ? (
        <p className="timeline-notice">
          {t(
            "In den Kalenderoptionen gültige, unterschiedliche Datumsfelder für Beginn und Ende auswählen.",
            "Choose valid, different date fields for start and end in the calendar options.",
          )}
        </p>
      ) : (
        <>
          {computed && editable && (
            <p className="timeline-notice">
              {t(
                `Die Formel „${start.name}“ bestimmt die Daten: Einträge lassen sich hier nicht verschieben.`,
                `The formula “${start.name}” sets the dates: records can't be moved here.`,
              )}
            </p>
          )}
          {config.mode === "month" ? (
            <>
              <div className="calendar-scroll">
                <div
                  className={`calendar-grid${compact ? " compact" : ""}${weeks ? " with-weeks" : ""}`}
                  style={
                    { "--calendar-weekdays": perRow } as CSSProperties
                  }
                >
                  {weeks && (
                    <div className="calendar-week-number" title={t("Kalenderwoche", "Calendar week")}>
                      {t("KW", "W||calendar week")}
                    </div>
                  )}
                  {weekdayLabels(config, locale).map((d) => (
                    <div className="weekday" key={d}>
                      {d}
                    </div>
                  ))}
                  {days.map((day, i) => (
                    <Fragment key={day.date}>
                    {weeks && i % perRow === 0 && (
                      <div className="calendar-week-number" title={t("Kalenderwoche", "Calendar week")}>
                        <span className="sr-only">{t("Kalenderwoche", "Calendar week")} </span>
                        {weekOf(day.date)}
                      </div>
                    )}
                    <div
                      data-day={day.date}
                      className={`calendar-day ${day.date.slice(0, 7) !== anchor.slice(0, 7) ? "other-month" : ""} ${touchTarget === day.date ? "touch-target" : ""}${compact && day.date === shownDay?.date ? " selected" : ""}${!compact && planOn(day.date) ? " can-plan" : ""}`}
                      // A tap beside the entries picks the day on a phone.
                      onClick={
                        compact
                          ? (e) => {
                              if (e.target === e.currentTarget)
                                setAnchor(day.date);
                            }
                          : undefined
                      }
                    >
                      {compact || canEdit ? (
                        <button
                          className={day.date === today ? "today calendar-today" : ""}
                          aria-current={day.date === today ? "date" : undefined}
                          aria-pressed={
                            compact ? day.date === shownDay?.date : undefined
                          }
                          aria-label={compact ? undefined : newOn(day.date)}
                          title={compact ? undefined : newOn(day.date)}
                          onClick={() =>
                            compact
                              ? setAnchor(day.date)
                              : onCreate({ [start.id]: day.date })
                          }
                        >
                          {Number(day.date.slice(-2))}
                        </button>
                      ) : (
                        <span className={`calendar-day-number${day.date === today ? " today calendar-today" : ""}`} aria-current={day.date === today ? "date" : undefined}>
                          {Number(day.date.slice(-2))}
                        </span>
                      )}
                      {!compact && planOn(day.date) && (
                        <button type="button" className="calendar-add" aria-label={addTo(day.date)!.label} title={addTo(day.date)!.label} onClick={addTo(day.date)!.run}>
                          <Plus size={16} aria-hidden />
                        </button>
                      )}
                      {onDay(day).map((row) =>
                        eventChip(row, day, compact ? "mini" : "grid"),
                      )}
                    </div>
                    </Fragment>
                  ))}
                </div>
              </div>
              {compact && shownDay && (
                <section
                  className="calendar-agenda"
                  aria-label={t(
                    `Einträge am ${dayLabel(shownDay.date)}`,
                    `Records on ${dayLabel(shownDay.date)}`,
                  )}
                >
                  <div className="calendar-agenda-heading">
                    <h3>{dayLabel(shownDay.date)}</h3>
                    {addTo(shownDay.date) && (
                      <button
                        className="button compact"
                        aria-label={addTo(shownDay.date)!.label}
                        onClick={addTo(shownDay.date)!.run}
                      >
                        <Plus size={14} /> {plan ? t("Meeting", "Meeting") : t("Neu", "New")}
                      </button>
                    )}
                  </div>
                  {onDay(shownDay).length ? (
                    onDay(shownDay).map((row) =>
                      eventChip(row, shownDay, "agenda"),
                    )
                  ) : (
                    <p className="muted">
                      {t(
                        "Keine Einträge an diesem Tag.",
                        "No records on this day.",
                      )}
                    </p>
                  )}
                </section>
              )}
            </>
          ) : layout === "overview" ? (
            <CalendarOverview
              days={days}
              next={phone ? days[days.length - 1]?.date : undefined}
              today={today}
              target={touchTarget}
              week={weeks && phone && days.length ? weekOf(days[days.length - 1].date) : undefined}
              entries={(day) => onDay(day, true).map((row) => eventChip(row, day, "cell"))}
              add={addTo}
            />
          ) : (
            <>
              {!overview && <details className="calendar-help">
                <summary className="fold-summary">{t("Kalenderhilfe", "Calendar help")}</summary>
                <p className="timeline-help">
                  {t("Ziehen verschiebt Termine in 15-Minuten-Schritten, Randgriffe ändern Beginn und Ende. Alt + ↑/↓ verschiebt per Tastatur, Alt + ←/→ um einen Tag; zusätzlich Umschalt ändert das Ende. Ohne Enddatum wird eine Stunde angezeigt. Zeitumstellungen erscheinen mit ihrer tatsächlichen Tageslänge.", "Dragging moves events in 15-minute steps, the edge handles change start and end. Alt + ↑/↓ moves with the keyboard, Alt + ←/→ by one day; adding Shift changes the end. Without an end date one hour is shown. Clock changes appear with their real day length.")}
                </p>
              </details>}
              <div
                className={`calendar-hours-scroll ${config.mode}${plan ? " plannable" : ""}`}
                ref={scroller}
              >
                <div
                  className="calendar-hours"
                  style={
                    {
                      "--calendar-columns": days.length,
                      "--calendar-minutes": Math.max(
                        ...days.map((d) => d.minutes),
                      ),
                    } as CSSProperties
                  }
                >
                  {days.map((day, dayIndex) => (
                    <div key={day.date} className="calendar-hours-column">
                      <header
                        className={`calendar-hours-heading${day.date === today ? " calendar-today" : ""}`}
                        aria-current={day.date === today ? "date" : undefined}
                      >
                        <strong>
                          {dayText(
                            day.date,
                            LOCALE_TAG,
                            {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                            },
                          )}
                        </strong>
                        {/* Only the days on which the clocks change are longer or shorter. */}
                        {day.minutes !== 1440 && <span>{t(`${day.minutes / 60} Stunden`, `${day.minutes / 60} hours`)}</span>}
                        <div
                          className={`calendar-all-day ${touchTarget === day.date ? "touch-target" : ""}`}
                          data-day={day.date}
                        >
                          <button
                            className="calendar-all-day-label"
                            aria-label={planOn(day.date) ? `${t("Ganztägig", "All day")}: ${addTo(day.date)!.label}` : undefined}
                            disabled={(!canEdit && !planOn(day.date)) || busy}
                            onClick={addTo(day.date)?.run}
                          >
                            {t("Ganztägig", "All day")}{(canEdit || planOn(day.date)) && <span aria-hidden> +</span>}
                          </button>
                          {onDay(day, false)
                            .filter((r) => !ranges.get(r.id)?.timed)
                            .map((r) => eventChip(r, day))}
                        </div>
                      </header>
                      <div
                        className="calendar-hours-day"
                        data-day={day.date}
                        style={{ height: day.minutes * PX }}
                      >
                        {Array.from(
                          { length: Math.ceil(day.minutes / 60) },
                          (_, i) => {
                            const at = Temporal.Instant.fromEpochMilliseconds(
                                day.start + i * 3600000,
                              ),
                              label = at.toZonedDateTimeISO(zone),
                              // "8 AM", not "8:00 AM": events start 40px in.
                              text = calendarClock(at, zone, start?.timeFormat).replace(/:00(?= [AP]M$)/, ""),
                              // The hour that comes twice when the clocks go back says which one it is.
                              twice = [-1, 1].some((step) => at.add({ hours: step }).toZonedDateTimeISO(zone).hour === label.hour),
                              hourName = twice ? `${text} (UTC${label.offset})` : text;
                            return (
                              <button
                                key={i}
                                className="calendar-hour"
                                data-hour={i}
                                tabIndex={dayIndex === hourStop.day && i === hourStop.hour ? 0 : -1}
                                onFocus={() => setHourAt({ date: day.date, hour: i })}
                                onKeyDown={(e) => moveHour(e, { day: dayIndex, hour: i })}
                                style={{ top: i * 60 * PX }}
                                aria-label={plan ? t(`Meeting am ${dayLabel(day.date)} um ${hourName} planen`, `Plan a meeting on ${dayLabel(day.date)} at ${hourName}`) : t(`Termin am ${dayLabel(day.date)} um ${hourName} erstellen`, `Create event on ${dayLabel(day.date)} at ${hourName}`)}
                                title={planOn(day.date) ? t("Doppelklick: Meeting planen", "Double-click to plan a meeting") : undefined}
                                disabled={(!canEdit && !planOn(day.date)) || busy}
                                // "Alle Kalender" (#1901): a double-click plans
                                // from the half hour it is on; the keyboard at
                                // the hour. A single click does nothing.
                                onDoubleClick={
                                  plan && ((e) => {
                                    const box = e.currentTarget.getBoundingClientRect();
                                    plan(day.date, day.start + (i + (e.clientY - box.top >= box.height / 2 ? 0.5 : 0)) * 3600000);
                                  })
                                }
                                onClick={(e) => {
                                  if (plan) {
                                    if (e.detail === 0) plan(day.date, day.start + i * 3600000);
                                    return;
                                  }
                                  // A start property without time (#327):
                                  // a record on that day.
                                  onCreate(start.noTime ? { [start.id]: day.date } : {
                                    [start.id]: at.toString(),
                                    ...(end && fieldWritable(rights, end)
                                      ? {
                                          [end.id]: at
                                            .add({ hours: 1 })
                                            .toString(),
                                        }
                                      : {}),
                                  });
                                }}
                              >
                                <span>
                                  {text}
                                  {day.minutes !== 1440 && (
                                    <small>{label.offset}</small>
                                  )}
                                </span>
                              </button>
                            );
                          },
                        )}
                        {daySegments(onDay(day, false), fields, view, zone, day, ranges).map(
                          (segment) => {
                            const actual = segment.row,
                              name = title(actual),
                              label = t(
                                `${name}: ${texts.from(segment.range)} bis ${texts.to(segment.range)}`,
                                `${name}: ${texts.from(segment.range)} to ${texts.to(segment.range)}`,
                              ),
                              active =
                                drag?.row.id === actual.id &&
                                drag.day.date === day.date
                                  ? drag
                                  : null,
                              shiftY =
                                active?.operation === "resize-time-start"
                                  ? active.dy
                                  : 0,
                              heightDelta =
                                active?.operation === "resize-time-end"
                                  ? active.dy
                                  : -shiftY,
                              height = Math.max(
                                20,
                                ((segment.end - segment.start) / 60000) * PX +
                                  heightDelta,
                              ),
                              // Short entries (#1293) put title and time on
                              // one line, so the title stays readable; the
                              // shortest ones lose the vertical padding too.
                              size =
                                height < 26 ? " short tiny" : height < 45 ? " short" : "";
                            return (
                              <div
                                key={actual.id}
                                className={`calendar-time-event${size} ${drag?.row.id === actual.id ? "is-dragging" : ""}${tinted(actual)}`}
                                data-row-id={actual.id}
                                data-entry={actual.id}
                                style={{
                                  ...tint(actual),
                                  top:
                                    ((segment.start - day.start) / 60000) * PX +
                                    shiftY,
                                  height,
                                  transform:
                                    active?.operation === "move-time"
                                      ? `translate(${active.dx}px, ${active.dy}px)`
                                      : undefined,
                                  left: `calc(40px + (100% - 42px) * ${segment.column / segment.columns})`,
                                  width: `calc((100% - 42px) / ${segment.columns} - 2px)`,
                                }}
                              >
                                <button
                                  className="calendar-time-body"
                                  aria-disabled={held(actual)}
                                  title={label + optionName(actual)}
                                  style={{
                                    touchAction: movable(actual) ? "none" : "auto",
                                  }}
                                  onPointerDown={(e) =>
                                    begin(e, segment, day, "move-time")
                                  }
                                  {...handlers}
                                  onClick={(e) => {
                                    if (
                                      !busy &&
                                      (e.detail === 0 || !suppressed.current)
                                    )
                                      openRow(actual.id);
                                    suppressed.current = false;
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      cancel();
                                      return;
                                    }
                                    if (
                                      !movable(actual) ||
                                      !e.altKey ||
                                      ![
                                        "ArrowUp",
                                        "ArrowDown",
                                        "ArrowLeft",
                                        "ArrowRight",
                                      ].includes(e.key)
                                    )
                                      return;
                                    e.preventDefault();
                                    if (held(actual)) return;
                                    follow(actual);
                                    if (
                                      e.key === "ArrowLeft" ||
                                      e.key === "ArrowRight"
                                    )
                                      void apply(actual, version, {
                                        operation: "move-calendar",
                                        days: e.key === "ArrowLeft" ? -1 : 1,
                                        timeZone: zone,
                                      });
                                    else
                                      shift(
                                        actual,
                                        e.shiftKey && end
                                          ? "resize-time-end"
                                          : "move-time",
                                        e.key === "ArrowUp" ? -15 : 15,
                                      );
                                  }}
                                >
                                  <strong>{name}</strong>{" "}
                                  <span>
                                    {texts.fromTime(segment.range)}
                                    –
                                    {texts.toTime(segment.range)}
                                  </span>
                                </button>
                                {movable(actual) && (
                                  <button
                                    className="calendar-edit"
                                    disabled={held(actual)}
                                    aria-label={t(`Termin für ${name} bearbeiten`, `Edit date of ${name}`)}
                                    onClick={() => edit(actual)}
                                  >
                                    <CalendarBlank size={14} />
                                  </button>
                                )}
                                {end &&
                                  (["start", "end"] as const).map(
                                    (edge) =>
                                      movable(actual, edge) &&
                                      (edge === "start"
                                        ? segment.start ===
                                          segment.range.startMs
                                        : segment.end ===
                                          segment.range.endMs) && (
                                        <button
                                          key={edge}
                                          className={`calendar-time-resize ${edge}`}
                                          aria-label={edge === "start" ? t(`Beginn von ${name} ziehen`, `Drag start of ${name}`) : t(`Ende von ${name} ziehen`, `Drag end of ${name}`)}
                                          aria-disabled={held(actual)}
                                          onPointerDown={(e) =>
                                            begin(
                                              e,
                                              segment,
                                              day,
                                              edge === "start"
                                                ? "resize-time-start"
                                                : "resize-time-end",
                                            )
                                          }
                                          {...handlers}
                                          onKeyDown={(e) => {
                                            if (e.key === "Escape") cancel();
                                            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                                              e.preventDefault();
                                              if (held(actual)) return;
                                              shift(
                                                actual,
                                                edge === "start"
                                                  ? "resize-time-start"
                                                  : "resize-time-end",
                                                e.key === "ArrowUp" ? -15 : 15,
                                              );
                                            }
                                          }}
                                        />
                                      ),
                                  )}
                              </div>
                            );
                          },
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
          {(undated.length > 0 || unscheduleTarget) && (
            // While a dated entry is dragged, the list is where it loses its
            // date (#970); without records in it, a drop zone in its place.
            <div
              ref={unscheduleZone}
              className={`undated${undated.length ? "" : " calendar-unschedule-zone"}${unscheduleTarget ? " is-unschedule-target" : ""}${unscheduleTarget?.over ? " is-unschedule-over" : ""}`}
            >
              {undated.length > 0 && <strong>{t("Ohne gültigen Zeitraum", "Without a valid period")}</strong>}
              {unscheduleTarget && (
                <p className="calendar-unschedule-hint" role="status">
                  {t("Hier ablegen, um Termin zu entfernen", "Drop here to unschedule")}
                </p>
              )}
              {undated
                .slice(0, undatedLimit)
                .map((r) => (
                  <div className="calendar-unscheduled" key={r.id}>
                    <button onClick={() => openRow(r.id)}>{title(r)}</button>
                    {movable(r) && (
                      <button
                        className="button compact"
                        disabled={held(r)}
                        onClick={() => edit(r)}
                        aria-label={t(`Termin für ${title(r)} bearbeiten`, `Edit date of ${title(r)}`)}
                      >
                        {t("Termin festlegen", "Set date")}
                      </button>
                    )}
                  </div>
                ))}
              {undated.length > undatedLimit && (
                <button
                  type="button"
                  className="text-button more-rows"
                  onClick={() => {
                    // On with the first one that was not there before.
                    const zone = unscheduleZone.current;
                    setUndatedLimit(undatedLimit + UNDATED_STEP);
                    focusSoon(() => zone?.querySelectorAll(".calendar-unscheduled")[undatedLimit]?.querySelector("button"));
                  }}
                >
                  {t(`Weitere ${Math.min(undated.length - undatedLimit, UNDATED_STEP)} von ${undated.length - undatedLimit} anzeigen`, `Show ${Math.min(undated.length - undatedLimit, UNDATED_STEP)} more of ${undated.length - undatedLimit}`)}
                </button>
              )}
            </div>
          )}
        </>
      )}
      <Modal sheet
        open={!!draft}
        onClose={() => !busy && setDraft(null)}
        title={t("Termin bearbeiten", "Edit date")}
      >
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apply(
                draft.row,
                draft.version,
                {
                  operation: "set-range",
                  start: draft.start,
                  end: end ? draft.end : "",
                  timeZone: draft.zone,
                },
                true,
              );
            }}
          >
            <p>
              {title(draft.row)} · {draft.zone}
            </p>
            <label>
              {t("Beginn", "Start")}
              <DateInput
                name={t("Beginn", "Start")}
                value={draft.start}
                timeZone={draft.zone}
                commit="change"
                disabled={busy || !canEdit}
                allowTime={!start?.noTime}
                onChange={(start) => setDraft({ ...draft, start })}
              />
            </label>
            {end ? (
              <label>
                {t("Ende", "End")}
                <DateInput
                  name={t("Ende", "End")}
                  value={draft.end}
                  timeZone={draft.zone}
                  commit="change"
                  disabled={busy || !fieldWritable(rights, end)}
                  allowTime={!end.noTime}
                  onChange={(end) => setDraft({ ...draft, end })}
                />
              </label>
            ) : (
              <p>
                {t("Für einen Zeitraum in den Kalenderoptionen ein Enddatumsfeld auswählen.", "For a period, choose an end date field in the calendar options.")}
              </p>
            )}
            <p className="muted">
              {t("Beginn und Ende gemeinsam speichern. Ein leeres Enddatum bedeutet einen Tag beziehungsweise eine Stunde.", "Save start and end together. An empty end date means one day or one hour.")}
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="dialog-actions">
              {clearable(draft.row) && (
                <button type="button" className="button schedule-clear" disabled={busy} onClick={() => unschedule(draft.row, draft.version, true)}>
                  {t("Termin entfernen", "Unschedule")}
                </button>
              )}
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                {t("Abbrechen", "Cancel")}
              </button>
              <button
                className="button primary"
                disabled={busy || !canEdit || !draft.start}
              >
                {busy ? t("Wird gespeichert …", "Saving …") : t("Termin speichern", "Save date")}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
