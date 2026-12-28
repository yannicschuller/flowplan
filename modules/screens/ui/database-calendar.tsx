"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { isCellText } from "@/modules/database-model/empty-value";
import { databaseError, reportDatabaseError } from "@/modules/databases/ui/database-action";
import { DatePart } from "@/modules/ui/ui/date-part";
import { displayWeekdayDate, displayTimeZoneSnapshot, subscribeDisplayTimeZone } from "@/modules/shared/display-date";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { fieldWritable, scheduleEdge, scheduleWritable, type ScheduleEdge } from "@/modules/database-model/record-rights";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import {
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  CalendarBlank,
  CaretLeft,
  CaretRight,
  DotsSixVertical,
  Plus,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { Modal, PageIcon } from "@/modules/ui/ui/ui";
import { calendarLanes, type CalendarLanes } from "@/modules/database-model/calendar-lanes";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { dragCursor, usePointerDrag } from "@/modules/ui/ui/pointer-drag";
import { CalendarSubscribe } from "@/modules/calendar/ui/calendar-subscribe";
import { ChipPopover } from "@/modules/ui/ui/chip-popover";
import { ScheduleButton } from "@/modules/scheduling/ui/schedule-button";
import DateInput from "@/modules/ui/ui/date-input";
import {
  OCCURRENCE_SEPARATOR,
  localDay,
  occurrenceDates,
  occurrenceValue,
  parseRecurrence,
} from "@/modules/shared/recurrence";
import { cellText } from "@/modules/database-model/database";
import {
  calendarDays,
  calendarRange,
  calendarWeekStart,
  rangeOnDay,
  daySegments,
  calendarClock,
  type CalendarConfig,
  type CalendarChange,
  type CalendarDay,
  type CalendarSegment,
  isWeekend,
  weekdayLabels,
} from "@/modules/database-model/database-calendar";
import {
  Temporal,
  browserZone,
  dateInZone,
  validZone,
} from "@/modules/shared/date-values";
import { scheduleFields, dateDay } from "@/modules/database-model/database-timeline";
import { formatFieldDate } from "@/modules/database-model/field-format";
import { useClockVersion } from "@/modules/ui/use-clock";
import type { Field, Row, View } from "@/modules/shared/types";
import { serverMessage } from "@/modules/i18n/server-message";
import { cn } from "@/modules/ui/cn";

// An entry in its calendar's colour (.calendar-tinted, #1737) keeps it on the
// month's and all-day row's white cards, whose own background outranks it.
const TINTED_CARD = "[background:color-mix(in_srgb,var(--swatch)_18%,var(--bg))]";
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
type CalendarSchedule = {
  action: "row.schedule";
  viewId: string;
  version: number;
  rowId: string;
  rowVersion: number;
  change: CalendarChange | { operation: "clear" };
};

// The zones offered in the settings' time zone field; any other can be typed.
const CALENDAR_ZONES = ["UTC", "Europe/Berlin", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Tokyo", "Australia/Sydney"];

export default function DatabaseCalendar<CreateResult, ScheduleResult, ViewResult>({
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
  editDateRequest,
  openSetting,
  colorOf,
  overview,
}: {
  // "Termin bearbeiten" from the record's context menu: the date dialog of
  // that record opens (a new object each time it is asked for).
  editDateRequest?: { rowId: string };
  // "Einträge öffnen als" of the view, shown among the calendar's options.
  openSetting?: ReactNode;
  // "Alle Kalender" (#1738, modules/screens/ui/all-calendars.tsx): month and week
  // only, without the options of one database's view. The screen holds the
  // chosen day, whose month or week shows (it loads those days).
  overview?: { day: string; onDay: (day: string) => void };
  // An entry's own colour (a device calendar's, #1737); else the usual look.
  colorOf?: (row: Row) => string | undefined;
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
  onCreate: (cells: Row["cells"]) => Promise<CreateResult>;
  onSchedule: (input: CalendarSchedule) => Promise<ScheduleResult>;
  onView: (patch: Partial<View>) => Promise<ViewResult>;
}) {
  const t = useT();
  const locale = useLocale();
  // Times of properties without their own format follow the clock (#1276).
  useClockVersion();
  const displayZoneState = useSyncExternalStore(
    subscribeDisplayTimeZone,
    displayTimeZoneSnapshot,
    displayTimeZoneSnapshot,
  );
  const displayZoneManaged = displayZoneState.startsWith("managed|");
  const defaultZone = displayZoneState.slice(displayZoneState.indexOf("|") + 1);
  const calendarZone = displayZoneManaged
    ? defaultZone
    : view.calendar?.timeZone || defaultZone;
  const [local, setLocal] = useState<CalendarConfig>(),
    [ownAnchor, setOwnAnchor] = useState(() => dateInZone(calendarZone)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [zoneDraft, setZoneDraft] = useState(calendarZone),
    [drag, setDrag] = useState<Drag | null>(null),
    [draft, setDraft] = useState<{
      row: Row;
      version: number;
      start: string;
      end: string;
      zone: string;
    } | null>(null),
    zoneId = useId();
  const anchor = overview?.day ?? ownAnchor,
    setAnchor = overview?.onDay ?? setOwnAnchor;
  const config = local ||
      view.calendar || { mode: "month", timeZone: calendarZone },
    zone = displayZoneManaged ? defaultZone : config.timeZone || defaultZone,
    { start, end, invalidEnd, computed } = scheduleFields(fields, view),
    // Today in the calendar's zone: marked in the month and the week (#714).
    today = dateInZone(zone),
    // Placed by a formula (#1385): the dates are computed, so entries are
    // not dragged, resized, unscheduled or created on a day.
    rights = useMemo(() => ({ editable, readOnlyFields }), [editable, readOnlyFields]),
    // Entries can be placed at all: the start property is writable. Which
    // one may be moved: `movable`.
    canEdit = editable && !!start && !invalidEnd && !computed && fieldWritable(rights, start),
    weekends = config.showWeekends !== false,
    showIcons = config.showIcons !== false,
    wrapTitles = !!config.wrapTitles,
    // Phones: the month is seven narrow columns and the chosen day's
    // entries are listed below them (#346).
    phone = useMedia(PHONE_MEDIA),
    compact = phone && config.mode === "month",
    foreignZone = zone !== browserZone(),
    firstDay = calendarWeekStart(config, locale),
    days = useMemo(
      () =>
        calendarDays(anchor, config.mode, zone, firstDay).filter(
          (day) => weekends || config.mode === "day" || !isWeekend(day.date),
        ),
      [anchor, config.mode, zone, firstDay, weekends],
    );
  // Repeating entries appear as read-only occurrences within the shown days.
  const rows = useMemo(() => {
    if (!start || !days.length) return baseRows;
    const from = days[0].date,
      to = days[days.length - 1].date;
    return baseRows.flatMap((row) => {
      const rule = parseRecurrence(row.recurrence);
      const first = row.cells[start.id];
      if (!rule || !isCellText(first) || !first) return [row];
      const last = end ? row.cells[end.id] : undefined;
      // Occurrences are local days in the calendar's zone and keep their
      // local time across a clock change.
      const span =
        isCellText(last) && last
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
            ...(!!end && isCellText(last) && !!last && {
              [end.id]: occurrenceValue(last, first, date, zone),
            }),
          },
        })),
      ];
    });
  }, [baseRows, start, end, days, zone]);
  const occurrence = (id: string) => id.includes(OCCURRENCE_SEPARATOR);
  // A dated record loses its date (#970) – dragged into the list of records
  // without a date, or "Termin entfernen" – with the rights a change of
  // both date properties needs; not a repeating entry's occurrence.
  const placed = editable && !!start && !invalidEnd && !computed;
  const movable = (row: Row, edge: ScheduleEdge = "move") => placed && !occurrence(row.id) && scheduleWritable(rights, row, start, end, edge);
  const clearable = (row: Row) =>
    movable(row) &&
    [start, end].some((f) => !!f && isCellText(row.cells[f.id]) && row.cells[f.id] !== "");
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
    () =>
      new Map(
        rows.map((row) => [row.id, calendarRange(row, fields, view, zone)]),
      ),
    [rows, fields, view, zone],
  );
  // Whole-day entries are dragged with pointer events (modules/ui/ui/
  // pointer-drag.ts, #100): with the mouse by the entry, on touch devices by
  // its handle. The day under the pointer is the target (month cells and
  // all-day rows carry data-day).
  const [touchTarget, setTouchTarget] = useState<string | null>(null);
  const startDrag = usePointerDrag();
  const tinted = (row: Row) => (colorOf?.(row) ? " calendar-tinted" : "");
  const tint = (row: Row): (CSSProperties & { "--swatch": string }) | undefined => {
    const color = colorOf?.(row);
    return color ? { "--swatch": color } : undefined;
  };
  const dayAt = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]")?.dataset
      .day || null;
  const pending = useRef(false),
    dragging = useRef<Drag | null>(null),
    suppressed = useRef(false),
    scroller = useRef<HTMLDivElement>(null);
  const title = (row: Row) =>
    (titleText ? titleText(row) : cellText(row.cells[fields[0]?.id])) || t("Ohne Titel", "Untitled");
  // While an entry is dragged the cursor is the closed hand everywhere, and
  // Escape puts it back (#100).
  const dragged = drag !== null;
  const cancelDrag = useEffectEvent(cancel);
  useSubscription(() => {
    if (!dragged) return () => {};
    dragCursor(true);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      dragCursor(false);
      window.removeEventListener("keydown", key, true);
    };
  }, [dragged]);
  const [previousZone, setPreviousZone] = useState(zone);
  if (previousZone !== zone) {
    setPreviousZone(zone);
    setZoneDraft(zone);
    if (ownAnchor === dateInZone(previousZone)) setOwnAnchor(today);
  }
  useLayoutSync(() => {
    if (config.mode !== "month" && scroller.current) scroller.current.scrollTop = 8 * 60 * PX;
  }, [config.mode]);
  useLayoutSync(() => {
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
  }, [rows, version, canEdit, t]);
  async function configure(next: CalendarConfig) {
    if (pending.current) return;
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
        setError(e instanceof Error ? serverMessage(e.message) : databaseError(e));
      }
      pending.current = false;
      setBusy(false);
      setLocal(undefined);
    }
  }
  async function apply(
    row: Row,
    schemaVersion: number,
    // "clear": unscheduled (#970, modules/databases/row-schedule.ts).
    change: CalendarSchedule["change"],
    close = false,
  ) {
    if (pending.current || !movable(row, scheduleEdge(change.operation))) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await onSchedule({
        action: "row.schedule",
        viewId: view.id,
        version: schemaVersion,
        rowId: row.id,
        rowVersion: row.version,
        change,
      });
      if (close) setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? serverMessage(e.message) : databaseError(e));
    }
    pending.current = false;
    setBusy(false);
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
  // "Termin bearbeiten" asked for from the record's context menu.
  const [seenEditRequest, setSeenEditRequest] = useState(editDateRequest);
  if (editDateRequest !== seenEditRequest) {
    setSeenEditRequest(editDateRequest);
    const row = editDateRequest && baseRows.find((r) => r.id === editDateRequest.rowId);
    if (row && movable(row)) edit(row);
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
      apply(current.row, current.version, {
        operation: current.operation,
        at: Temporal.Instant.fromEpochMilliseconds(
          current.at - current.offset,
        ).toString(),
        timeZone: zone,
      }).catch(reportDatabaseError);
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
      apply(row, version, {
        operation,
        at: Temporal.Instant.fromEpochMilliseconds(
          (operation === "resize-time-end" ? range.endMs : range.startMs) +
            minutes * 60000,
        ).toString(),
        timeZone: zone,
      }).catch(reportDatabaseError);
  }
  // "Termin entfernen" (#970): start and end emptied in one command; the
  // workspace offers "Rückgängig" with the exact previous values
  // (modules/app-shell/undo.ts).
  function unschedule(row: Row, schemaVersion: number, close = false) {
    if (!clearable(row)) return;
    apply(row, schemaVersion, { operation: "clear" }, close).catch(reportDatabaseError);
  }
  function moveChip(row: Row, schemaVersion: number, from: string, to: string | null) {
    if (!to || to === from) return;
    apply(row, schemaVersion, {
      operation: "move-calendar",
      days: dateDay(to)! - dateDay(from)!,
      timeZone: zone,
    }).catch(reportDatabaseError);
  }
  function beginChipDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    row: Row,
    day: CalendarDay,
  ) {
    if (!movable(row) || busy) return;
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
  // day below a phone's month ("agenda", with handle and date button).
  // In a month cell, an entry of several days is one bar across its days
  // (`join`): squared and joined where it goes on, the title only where
  // the bar starts in its week row.
  function eventChip(
    row: Row,
    day: CalendarDay,
    variant: "grid" | "mini" | "agenda" = "grid",
    join?: ReturnType<CalendarLanes["joins"]>,
  ) {
    const range = ranges.get(row.id),
      tools = variant !== "mini" && movable(row),
      spans = variant === "grid" && !!join && (join.before || join.after);
    const style: CSSProperties & { "--calendar-span"?: number } = { ...tint(row), ...(spans && !join.rowBefore && { "--calendar-span": join.span }) };
    return (
      <div
        className={`${variant === "agenda" ? "calendar-agenda-item" : "calendar-chip"} ${occurrence(row.id) ? "occurrence" : ""}${spans ? " calendar-span" : ""}${spans && join.before ? " joins-before" : ""}${spans && join.after ? " joins-after" : ""}${spans && join.rowBefore ? " continues" : ""}${spans && join.rowAfter ? " goes-on" : ""}${wrapTitles && !spans ? " wrap" : ""}${tinted(row)}${tint(row) && variant === "grid" ? ` ${TINTED_CARD}` : ""}`}
        key={row.id}
        // The record's context menu (database-view.tsx) finds it by this.
        data-row-id={row.id.split(OCCURRENCE_SEPARATOR)[0]}
        // A repeating entry's later date: its menu offers no "Edit date …".
        data-occurrence={occurrence(row.id) ? "" : undefined}
        style={style}
      >
        <button
          className={
            variant === "agenda" ? "calendar-agenda-event self-stretch" : "calendar-event w-full"
          }
          title={
            range
              ? `${formatFieldDate(range.start, start, zone)} – ${formatFieldDate(range.end, end ?? start, zone)}`
              : title(row)
          }
          // By touch a month cell's entry is held and moved itself (#1569: no
          // handle, which left no room for the name); the day's list has one.
          onPointerDown={(e) => {
            if (e.pointerType !== "touch" || variant === "grid") beginChipDrag(e, row, day);
          }}
          onKeyDown={(e) => {
            // Alt + ←/→ moves the entry by a day, Alt + ↑/↓ by a week.
            if (!e.altKey || !movable(row) || busy) return;
            const days = {
              ArrowLeft: -1,
              ArrowRight: 1,
              ArrowUp: -7,
              ArrowDown: 7,
            }[e.key];
            if (!days) return;
            e.preventDefault();
            apply(row, version, {
              operation: "move-calendar",
              days,
              timeZone: zone,
            }).catch(reportDatabaseError);
          }}
          onClick={() => openRow(row.id)}
        >
          {range?.timed && variant !== "mini" && (
            <span className="calendar-event-time">
              {/* A later day of an entry over midnight: when it ends, not
                  the start again. */}
              {range.startMs >= day.start
                ? calendarClock(range.start, zone)
                : range.endMs <= day.end
                  ? t(`bis ${calendarClock(range.end, zone)}`, `until ${calendarClock(range.end, zone)}||time`)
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
          {showIcons && row.icon && variant !== "mini" && <PageIcon name={row.icon} size={14} className="row-icon calendar-event-icon" />}
          <span className="calendar-event-title">{title(row)}</span>
        </button>
        {tools && variant === "agenda" && (
          <button
            className="calendar-drag"
            aria-label={t(`${title(row)} verschieben`, `Move ${title(row)}`)}
            disabled={busy}
            data-no-edge-swipe=""
            onPointerDown={(e) => beginChipDrag(e, row, day)}
          >
            <DotsSixVertical size={13} />
          </button>
        )}
        {tools && (
          <button
            // Not in narrow days (#1569): the entry is its name alone, the date changes in the record.
            className={cn("calendar-edit shrink-0 display-grid place-items-center min-w-fixed-24 p-fixed-2", variant === "grid" && "@max-[760px]/calendar-month:hidden")}
            aria-label={t(
              `Termin für ${title(row)} bearbeiten`,
              `Edit date of ${title(row)}`,
            )}
            disabled={busy}
            onClick={() => edit(row)}
          >
            <CalendarBlank size={14} />
          </button>
        )}
      </div>
    );
  }
  const onDay = (day: CalendarDay) => {
    const shown = rows.filter((row) => {
      const range = ranges.get(row.id);
      return range && rangeOnDay(range, day);
    });
    // In "Alle Kalender" by time: what goes on from the day before after
    // the whole days and before what starts that day.
    if (!overview) return shown;
    const at = (row: Row) => {
      const range = ranges.get(row.id);
      return range?.timed ? Math.max(range.startMs, day.start) : 0;
    };
    return shown.sort((a, b) => at(a) - at(b));
  };
  const rowById = new Map(rows.map((row) => [row.id, row]));
  // Entries of several days as bars across each week row of the month.
  const monthLanes = calendarLanes(
    config.mode === "month" ? days.map((day) => onDay(day).map((row) => row.id)) : [],
    weekends ? 7 : 5,
  );
  // The chosen day of a phone's month is the anchor (or the next day shown
  // when weekends are hidden).
  const shownDay = compact
    ? days.find((d) => d.date === anchor) ||
      days.find((d) => d.date > anchor) ||
      days[days.length - 1]
    : undefined;
  const dayLabel = (date: string) => displayWeekdayDate(new Date(date), LOCALE_TAG, "long", "UTC");
  // A new month slides in from the side it comes from (not with reduced
  // motion, app/globals.css).
  const [slide, setSlide] = useState<"next" | "previous" | null>(null);
  function go(date: string) {
    if (date.slice(0, 7) !== anchor.slice(0, 7)) setSlide(date > anchor ? "next" : "previous");
    setAnchor(date);
  }
  function navigate(delta: number) {
    const date = Temporal.PlainDate.from(anchor).add(
      config.mode === "month"
        ? { months: delta }
        : { days: delta * (config.mode === "week" ? 7 : 1) },
    );
    if (date.year >= 1 && date.year <= 9999) go(date.toString());
  }
  const undated = rows.filter((r) => !ranges.get(r.id));
  const unscheduleTarget =
    chipDrag ??
    (drag?.operation === "move-time" && (drag.moved || drag.unschedule) && clearable(drag.row) ? { row: drag.row, over: !!drag.unschedule } : null);
  const monthStyle: CSSProperties & { "--calendar-weekdays": number } = { "--calendar-weekdays": weekends ? 7 : 5 };
  const hoursStyle: CSSProperties & { "--calendar-columns": number; "--calendar-minutes": number } = {
    "--calendar-columns": days.length,
    "--calendar-minutes": Math.max(...days.map((d) => d.minutes)),
  };
  const modeSelect = (
    <Select
      aria-label={t("Kalender: Ansicht", "Calendar: view")}
      disabled={busy}
      value={config.mode}
      onChange={(e) => {
        const mode = e.target.value;
        if (mode === "month" || mode === "week" || mode === "day") configure({ ...config, mode }).catch(reportDatabaseError);
      }}
    >
      <option value="month">{t("Monat", "Month")}</option>
      <option value="week">{t("Woche", "Week")}</option>
      {!overview && <option value="day">{t("Tag", "Day")}</option>}
    </Select>
  );
  return (
    <section className="calendar-view" aria-label={t("Kalender", "Calendar")}>
      {/* One row on every width: the period at the left; subscribing,
          ‹ Heute › and the options button at the right. The view (month,
          week, day), weekends and the other options sit behind the button,
          so the row never wraps (#346). */}
      <div className="calendar-controls flex items-center m-[theme(--spacing-fixed-12)_0_theme(--spacing-fixed-20)]">
        <h3 className="calendar-title mr-auto min-w-[0]">
          {Temporal.PlainDate.from(anchor).toLocaleString(LOCALE_TAG, {
            month: "long",
            year: "numeric",
          })}
        </h3>
        {!phone && !overview && <CalendarSubscribe pageId={pageId} viewId={view.id} />}
        <div className="calendar-nav flex items-center gap-fixed-4">
          <button
            className="icon-button"
            aria-label={t("Vorheriger Zeitraum", "Previous period")}
            onClick={() => navigate(-1)}
          >
            <CaretLeft />
          </button>
          <button
            className="button compact calendar-today-button"
            onClick={() => go(dateInZone(zone))}
          >
            {t("Heute", "Today")}
          </button>
          <button
            className="icon-button"
            aria-label={t("Nächster Zeitraum", "Next period")}
            onClick={() => navigate(1)}
          >
            <CaretRight />
          </button>
        </div>
        {/* Everything else behind one settings button: what the calendar
            shows (view, date property, weekends, icons, titles), how
            records open, week start, jump to a date, the time zone,
            planning and subscribing. "Alle Kalender" has the view alone,
            on wider screens in the row itself. */}
        {overview && !phone ? modeSelect : <ChipPopover
          iconOnly
          icon={<SlidersHorizontal />}
          label={t("Kalenderoptionen", "Calendar options")}
          panelLabel={t("Kalenderoptionen", "Calendar options")}
          panelClassName="calendar-settings"
        >
          {() => (
            <div className="calendar-options open">
              <label className="calendar-setting">
                <span>{t("Kalender anzeigen als", "Show calendar as")}</span>
                {modeSelect}
              </label>
              {!overview && <>
              <label className="calendar-setting">
                <span>{t("Kalender nach", "Show calendar by")}</span>
                <Select
                  aria-label={t("Kalender: Datumseigenschaft", "Calendar: date property")}
                  disabled={busy || !viewEditable}
                  value={view.dateField || ""}
                  onChange={(e) => onView({ dateField: e.target.value }).catch(reportDatabaseError)}
                >
                  <option value="">{t("Automatisch", "Automatic")}</option>
                  {fields
                    .filter((f) => f.type === "date")
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </Select>
              </label>
              {openSetting}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  aria-label={t(
                    "Kalender: Wochenenden anzeigen",
                    "Calendar: show weekends",
                  )}
                  disabled={busy}
                  checked={weekends}
                  onChange={(e) =>
                    configure({ ...config, showWeekends: e.target.checked })
                  }
                />
                {t("Wochenenden anzeigen", "Show weekends")}
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={showIcons}
                  onChange={(e) => configure({ ...config, showIcons: e.target.checked ? undefined : false })}
                />
                {t("Symbole der Einträge anzeigen", "Show record icons")}
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={wrapTitles}
                  onChange={(e) => configure({ ...config, wrapTitles: e.target.checked || undefined })}
                />
                {t("Titel umbrechen", "Wrap titles")}
              </label>
              <Select
                aria-label={t("Kalender: Wochenbeginn", "Calendar: week start")}
                disabled={busy}
                value={firstDay}
                onChange={(e) => {
                  const weekStart = e.target.value;
                  if (weekStart === "monday" || weekStart === "sunday") configure({ ...config, weekStart }).catch(reportDatabaseError);
                }}
              >
                <option value="monday">
                  {t("Woche ab Montag", "Week from Monday")}
                </option>
                <option value="sunday">
                  {t("Woche ab Sonntag", "Week from Sunday")}
                </option>
              </Select>
              <label className="calendar-setting">
                <span>{t("Gehe zu Datum", "Go to date")}</span>
                <DatePart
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
                      go(e.target.value);
                  }}
                />
              </label>
              {!displayZoneManaged && !foreignZone && (
                // The zone of the device unless set here: a field with the
                // usual zones to pick from (a zone that differs from the
                // device's keeps its own row below the controls).
                <form
                  className="calendar-setting calendar-zone-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    configure({ ...config, timeZone: zoneDraft }).catch(reportDatabaseError);
                  }}
                >
                  <span>{t("Zeitzone", "Time zone")}</span>
                  <span className="calendar-zone-field">
                    <input
                      aria-label={t("Kalender: Zeitzone", "Calendar: time zone")}
                      value={zoneDraft}
                      onChange={(e) => setZoneDraft(e.target.value)}
                      disabled={busy}
                      list={`${zoneId}-zones`}
                    />
                    <button className="button compact" disabled={busy || zoneDraft === zone}>
                      {t("Übernehmen", "Apply")}
                    </button>
                  </span>
                  <datalist id={`${zoneId}-zones`}>
                    {CALENDAR_ZONES.map((z) => (
                      <option key={z} value={z} />
                    ))}
                  </datalist>
                </form>
              )}
              <div className="calendar-options-actions">
                <ScheduleButton pageId={pageId} viewId={view.id} editable={canEdit} />
                {/* Phones have no room for it in the header row. */}
                {phone && <CalendarSubscribe pageId={pageId} viewId={view.id} />}
              </div>
              </>}
            </div>
          )}
        </ChipPopover>}
      </div>
      {/* The time zone matters when it is not the device's own: then its
          row stays; otherwise it opens from "Zeitzone" in the options. */}
      {!overview && !displayZoneManaged && foreignZone && (
        <form
          className="calendar-zone flex [align-items:end] flex-wrap gap-fixed-8 mb-fixed-12"
          onSubmit={(e) => {
            e.preventDefault();
            configure({ ...config, timeZone: zoneDraft }).catch(reportDatabaseError);
          }}
        >
          <label>
            {t("Zeitzone", "Time zone")}{" "}
            <input
              aria-label={t("Kalender: Zeitzone", "Calendar: time zone")}
              value={zoneDraft}
              onChange={(e) => setZoneDraft(e.target.value)}
              disabled={busy}
              list="calendar-timezones"
            />
          </label>
          <datalist id="calendar-timezones">
            {CALENDAR_ZONES.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <button
            className="button compact"
            disabled={busy || zoneDraft === zone}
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
        <p className="timeline-notice p-fixed-15 text-secondary-text [font-size:var(--text-md)]">
          {t(
            "In den Ansichtsoptionen gültige, unterschiedliche Datumsfelder für Beginn und Ende auswählen.",
            "Choose valid, different date fields for start and end in the view options.",
          )}
        </p>
      ) : (
        <>
          {computed && editable && (
            <p className="timeline-notice p-fixed-15 text-secondary-text [font-size:var(--text-md)]">
              {t(
                `Die Formel „${start.name}“ bestimmt die Daten: Einträge lassen sich hier nicht verschieben.`,
                `The formula “${start.name}” sets the dates: entries can't be moved here.`,
              )}
            </p>
          )}
          {config.mode === "month" ? (
            <>
              <div className="calendar-scroll overflow-x-auto [container:calendar-month/inline-size]">
                <div
                  key={anchor.slice(0, 7)}
                  className={`calendar-grid [display:grid]${compact ? " compact" : ""}${slide ? ` calendar-slide-${slide}` : ""}`}
                  style={monthStyle}
                >
                  {weekdayLabels(config, locale).map((d) => (
                    <div className="weekday" key={d}>
                      {d}
                    </div>
                  ))}
                  {days.map((day, index) => (
                    <div
                      key={day.date}
                      data-day={day.date}
                      className={`calendar-day ${day.date.slice(0, 7) !== anchor.slice(0, 7) ? "other-month" : ""} ${touchTarget === day.date ? "touch-target" : ""}${compact && day.date === shownDay?.date ? " selected" : ""}${isWeekend(day.date) ? " weekend" : ""}`}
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
                      {compact ? (
                        // A phone's day number picks the day.
                        <button
                          className={day.date === today ? "today calendar-today" : ""}
                          aria-current={day.date === today ? "date" : undefined}
                          aria-pressed={day.date === shownDay?.date}
                          onClick={() => setAnchor(day.date)}
                        >
                          {Number(day.date.slice(-2))}
                        </button>
                      ) : (
                        // Wider screens: the number is a label, "+" (on
                        // hover or focus) adds a record on that day.
                        <div className="calendar-day-head flex items-center">
                          {canEdit && (
                            <button
                              type="button"
                              className="calendar-day-add icon-button"
                              aria-label={t(`Neuer Eintrag am ${dayLabel(day.date)}`, `New record on ${dayLabel(day.date)}`)}
                              title={t("Neuer Eintrag", "New record")}
                              disabled={busy}
                              onClick={() => onCreate({ [start.id]: day.date })}
                            >
                              <Plus size={14} aria-hidden />
                            </button>
                          )}
                          <span
                            className={`calendar-day-number${day.date === today ? " today calendar-today" : ""}`}
                            aria-current={day.date === today ? "date" : undefined}
                          >
                            {Number(day.date.slice(-2))}
                          </span>
                        </div>
                      )}
                      {compact
                        ? onDay(day).map((row) => eventChip(row, day, "mini"))
                        : [
                            ...monthLanes.lanes[index].map((id, lane) => {
                              const row = id === null ? undefined : rowById.get(id);
                              return row ? eventChip(row, day, "grid", monthLanes.joins(index, row.id)) : <div key={`lane-${lane}`} className="calendar-chip-slot" aria-hidden="true" />;
                            }),
                            ...monthLanes.single[index].flatMap((id) => {
                              const row = rowById.get(id);
                              return row ? [eventChip(row, day, "grid")] : [];
                            }),
                          ]}
                    </div>
                  ))}
                </div>
              </div>
              {compact && shownDay && (
                <section
                  className="calendar-agenda display-grid gap-fixed-6 mt-fixed-14"
                  aria-label={t(
                    `Einträge am ${dayLabel(shownDay.date)}`,
                    `Records on ${dayLabel(shownDay.date)}`,
                  )}
                >
                  <div className="calendar-agenda-heading flex items-center justify-between gap-fixed-8">
                    <h4>{dayLabel(shownDay.date)}</h4>
                    {canEdit && (
                      <button
                        className="button compact"
                        aria-label={t(
                          `Neuer Eintrag am ${dayLabel(shownDay.date)}`,
                          `New record on ${dayLabel(shownDay.date)}`,
                        )}
                        onClick={() => onCreate({ [start.id]: shownDay.date })}
                      >
                        <Plus size={14} /> {t("Neu", "New")}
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
          ) : (
            <>
              {!overview && <details className="calendar-help m-[theme(--spacing-fixed-8)_0_theme(--spacing-fixed-12)] [font-size:var(--text-sm)] text-secondary-text">
                <summary>{t("Kalenderhilfe", "Calendar help")}</summary>
                <p className="timeline-help">
                  {t("Ziehen verschiebt Termine in 15-Minuten-Schritten, Randgriffe ändern Beginn und Ende. Alt + ↑/↓ verschiebt per Tastatur, Alt + ←/→ um einen Tag; zusätzlich Umschalt ändert das Ende. Ohne Enddatum wird eine Stunde angezeigt. Zeitumstellungen erscheinen mit ihrer tatsächlichen Tageslänge.", "Dragging moves events in 15-minute steps, the edge handles change start and end. Alt + ↑/↓ moves with the keyboard, Alt + ←/→ by one day; adding Shift changes the end. Without an end date one hour is shown. Clock changes appear with their real day length.")}
                </p>
              </details>}
              <div
                className={`calendar-hours-scroll overflow-auto overscroll-contain ${config.mode}`}
                ref={scroller}
              >
                <div
                  className="calendar-hours display-grid"
                  style={hoursStyle}
                >
                  {days.map((day) => (
                    <div key={day.date} className="calendar-hours-column min-w-[0] [border-right:theme(--spacing-fixed-1)_solid_var(--border)]">
                      <header
                        className={`calendar-hours-heading position-sticky top-[0] z-5 h-fixed-130 p-fixed-8 [background:var(--bg,_white)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-size:var(--text-fixed-sm)]${day.date === today ? " calendar-today" : ""}`}
                        aria-current={day.date === today ? "date" : undefined}
                      >
                        <strong>
                          {displayWeekdayDate(new Date(day.date), LOCALE_TAG, "short", "UTC")}
                        </strong>
                        <span>{day.minutes / 60} {t("Stunden", "Hours")}</span>
                        <div
                          className={`calendar-all-day mt-fixed-4 max-h-fixed-78 overflow-auto ${touchTarget === day.date ? "touch-target" : ""}`}
                          data-day={day.date}
                        >
                          <button
                            className="calendar-all-day-label p-[theme(--spacing-fixed-2)_0]"
                            disabled={!canEdit || busy}
                            onClick={() => onCreate({ [start.id]: day.date })}
                          >
                            {t("Ganztägig", "All day")}{canEdit ? " +" : ""}
                          </button>
                          {rows
                            .filter((r) => {
                              const range = calendarRange(
                                r,
                                fields,
                                view,
                                zone,
                              );
                              return (
                                range && !range.timed && rangeOnDay(range, day)
                              );
                            })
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
                              text = calendarClock(at, zone);
                            return (
                              <button
                                key={i}
                                className="calendar-hour"
                                style={{ top: i * 60 * PX }}
                                aria-label={t(`Termin am ${day.date} um ${text} UTC${label.offset} erstellen`, `Create event on ${day.date} at ${text} UTC${label.offset}`)}
                                disabled={!canEdit || busy}
                                onClick={() =>
                                  // A start property without time (#327):
                                  // a record on that day.
                                  onCreate(start.noTime ? { [start.id]: day.date } : {
                                    [start.id]: at.toString(),
                                    ...(!!end && fieldWritable(rights, end) && { [end.id]: at.add({ hours: 1 }).toString() }),
                                  })
                                }
                              >
                                {/* "8 AM", not "8:00 AM": events start 40px in. */}
                                <span>
                                  {text.replace(/:00(?= [AP]M$)/, "")}
                                  {day.minutes !== 1440 && (
                                    <small>{label.offset}</small>
                                  )}
                                </span>
                              </button>
                            );
                          },
                        )}
                        {daySegments(rows, fields, view, zone, day, ranges).map(
                          (segment) => {
                            const actual = rows.find(
                                (r) => r.id === segment.row.id,
                              )!,
                              original = calendarRange(
                                actual,
                                fields,
                                view,
                                zone,
                              )!,
                              name = title(actual),
                              label = t(
                                `${name}: ${formatFieldDate(segment.range.start, start, zone)} bis ${formatFieldDate(segment.range.end, end ?? start, zone)}`,
                                `${name}: ${formatFieldDate(segment.range.start, start, zone)} to ${formatFieldDate(segment.range.end, end ?? start, zone)}`,
                              ),
                              gesture = {
                                ...segment,
                                row: actual,
                                range: original,
                                start: Math.max(original.startMs, day.start),
                                end: Math.min(original.endMs, day.end),
                              },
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
                                className={`calendar-time-event${size} absolute${tint(actual) ? "" : " [background:var(--blue-light)]"} text-foreground ${drag?.row.id === actual.id ? "is-dragging" : ""}${tinted(actual)}`}
                                data-row-id={actual.id.split(OCCURRENCE_SEPARATOR)[0]}
                                data-occurrence={occurrence(actual.id) ? "" : undefined}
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
                                  className={cn(
                                    "calendar-time-body justify-start w-full h-full text-left flex overflow-hidden",
                                    // A short entry's one line is .calendar-time-event.short's (app/globals.css).
                                    !size && "items-start flex-col p-[theme(--spacing-fixed-9)_theme(--spacing-fixed-24)_theme(--spacing-fixed-6)_theme(--spacing-fixed-5)] gap-fixed-3",
                                  )}
                                  aria-label={label}
                                  aria-disabled={busy}
                                  title={label}
                                  style={{
                                    touchAction: movable(actual) ? "none" : "auto",
                                  }}
                                  onPointerDown={(e) =>
                                    begin(e, gesture, day, "move-time")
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
                                      busy ||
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
                                    if (
                                      e.key === "ArrowLeft" ||
                                      e.key === "ArrowRight"
                                    )
                                      apply(actual, version, {
                                        operation: "move-calendar",
                                        days: e.key === "ArrowLeft" ? -1 : 1,
                                        timeZone: zone,
                                      }).catch(reportDatabaseError);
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
                                  <strong>{name}</strong>
                                  <span>
                                    {calendarClock(segment.range.start, zone)}
                                    –
                                    {calendarClock(segment.range.end, zone)}
                                  </span>
                                </button>
                                {movable(actual) && (
                                  <button
                                    className="calendar-edit shrink-0 display-grid place-items-center min-w-fixed-24 p-fixed-2"
                                    disabled={busy}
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
                                          className={`calendar-time-resize absolute p-[0] touch-none z-3 ${edge}`}
                                          aria-label={edge === "start" ? t(`Beginn von ${name} ziehen`, `Drag start of ${name}`) : t(`Ende von ${name} ziehen`, `Drag end of ${name}`)}
                                          aria-disabled={busy}
                                          onPointerDown={(e) =>
                                            begin(
                                              e,
                                              gesture,
                                              day,
                                              edge === "start"
                                                ? "resize-time-start"
                                                : "resize-time-end",
                                            )
                                          }
                                          {...handlers}
                                          onKeyDown={(e) => {
                                            if (e.key === "Escape") cancel();
                                            if (
                                              !busy &&
                                              (e.key === "ArrowUp" ||
                                                e.key === "ArrowDown")
                                            ) {
                                              e.preventDefault();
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
              className={`undated${undated.length ? "" : " calendar-unschedule-zone min-h-fixed-56 flex items-center justify-center"}${unscheduleTarget ? " is-unschedule-target" : ""}${unscheduleTarget?.over ? " is-unschedule-over" : ""}`}
            >
              {undated.length > 0 && <strong>{t("Ohne gültigen Zeitraum", "Without a valid period")}</strong>}
              {unscheduleTarget && (
                <p className="calendar-unschedule-hint text-primary [font-weight:600]" role="status">
                  {t("Hier ablegen, um Termin zu entfernen", "Drop here to unschedule")}
                </p>
              )}
              {undated
                .map((r) => (
                  <div className="calendar-unscheduled flex items-center gap-fixed-12" key={r.id}>
                    <button onClick={() => openRow(r.id)}>{title(r)}</button>
                    {movable(r) && (
                      <button
                        className="button compact"
                        disabled={busy}
                        onClick={() => edit(r)}
                        aria-label={t(`Termin für ${title(r)} bearbeiten`, `Edit date of ${title(r)}`)}
                      >
                        {t("Termin festlegen", "Set date")}
                      </button>
                    )}
                  </div>
                ))}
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
              apply(
                draft.row,
                draft.version,
                {
                  operation: "set-range",
                  start: draft.start,
                  end: end ? draft.end : "",
                  timeZone: draft.zone,
                },
                true,
              ).catch(reportDatabaseError);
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
                {t("Für einen Zeitraum in den Ansichtsoptionen ein Enddatumsfeld auswählen.", "For a period, choose an end date field in the view options.")}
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
