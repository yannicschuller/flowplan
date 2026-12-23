"use client";
// The scheduling grid of the meeting dialogs, as in Outlook: one row per
// person (and "Alle" for everyone together) over the hours of the meeting's
// day, busy times as grey blocks without titles (GET
// /api/scheduling/freebusy, modules/scheduling/freebusy.ts), people who keep
// their times to themselves striped ("Keine Angabe"). The meeting is a
// frame over all rows: drag it to move it, drag its edges to change the
// length (15-minute steps); with the keyboard the arrows move it and
// Shift + arrows change the length. Where someone is busy the frame turns
// red and the names show below. ← → and the date change the day; "Nächste
// freie Zeit" jumps to the next time everyone is free (weekdays 8–18, as
// the suggestions). The frame and the dialog's start and length are one:
// a change on either side shows on the other. On phones the rows scroll
// sideways and are 44 px high; the frame takes the finger (the rest of the
// grid scrolls). The pure parts are modules/scheduling/grid.ts.
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { CaretLeft, CaretRight, FastForward } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatClockTime } from "@/modules/ui/clock";
import {
  DAY_MINUTES,
  FIRST_HOUR,
  LAST_HOUR,
  SNAP,
  clockOf,
  combined,
  conflicts,
  minuteOf,
  moveTo,
  nudge,
  resize,
  type Block,
  type GridPerson,
} from "@/modules/scheduling/grid";
import { localOf, zonedMs } from "@/modules/ui/ui/meeting-format";

type FreeBusy = { people: GridPerson[]; slots: number[] };
type Drag = { mode: "move" | "start" | "end"; x0: number; start: number; length: number; moved: boolean };

// The grid's parts. Hooks kept for tests: sg-hour (an hour's width),
// sg-row with hidden-times (times not shared), sg-status, and clash on the
// frame and the status line.
const BAR_BUTTON = cn("icon-button meeting-touch:min-h-fixed-44 meeting-touch:min-w-fixed-44");
const DATE_FIELD = cn("input w-auto min-h-fixed-28 py-fixed-2 meeting-touch:min-h-fixed-44 meeting-touch:min-w-fixed-44");
const NEXT_FREE = cn("button compact ms-auto meeting-touch:ms-0 meeting-touch:min-h-fixed-44 meeting-touch:min-w-fixed-44");
const NAME = cn("flex h-fixed-32 items-center truncate border-b border-border px-fixed-8 text-sm text-foreground last:border-b-0 meeting-touch:h-fixed-44");
const HOUR = cn("sg-hour w-(--sg-hour) flex-none overflow-hidden whitespace-nowrap border-s border-border ps-fixed-4 text-xs leading-7 text-muted-foreground");
const ROW = cn("sg-row h-fixed-32 border-b border-border last:border-b-0 meeting-touch:h-fixed-44");
const BUSY = cn("absolute inset-y-fixed-5 rounded-(--radius-xs) bg-muted-foreground");
const NO_INFORMATION = cn("position-sticky start-0 inline-block px-fixed-8 text-xs leading-8 text-secondary-text meeting-touch:leading-11");
const MEETING = cn("absolute top-[calc(var(--control-sm)+0.0625rem)] bottom-0 flex min-w-fixed-6 touch-none select-none items-start justify-center rounded-(--radius-xs) border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary");
const MEETING_FREE = cn("border-primary [background:color-mix(in_srgb,var(--blue)_10%,transparent)] hover:[background:color-mix(in_srgb,var(--blue)_16%,transparent)]");
const MEETING_CLASH = cn("clash border-danger [background:color-mix(in_srgb,var(--danger)_10%,transparent)] hover:[background:color-mix(in_srgb,var(--danger)_16%,transparent)]");
const EDGE = cn("absolute inset-y-0 w-fixed-10 cursor-ew-resize touch-none meeting-touch:w-fixed-44");

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function SchedulingGrid({
  workspaceId,
  people,
  names,
  start,
  duration,
  zone,
  except,
  onChange,
}: {
  workspaceId: string;
  // Whose times: oneself first, then the invited members.
  people: readonly string[];
  // Names for the rows until the answer comes.
  names: (id: string) => string;
  // "2026-12-10T10:00" in `zone`, and the length in minutes.
  start: string;
  duration: number;
  zone: string;
  // A meeting being changed: its own time is not busy.
  except?: string;
  onChange: (start: string, duration: number) => void;
}) {
  const t = useT();
  const id = useId();
  const day = start.slice(0, 10);
  const startMin = minuteOf(start, day);
  const length = Math.max(SNAP, Math.min(duration, DAY_MINUTES - startMin));
  const [data, setData] = useState<{ key: string; people: GridPerson[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [noneFree, setNoneFree] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hourWidth, setHourWidth] = useState(48);
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef("");
  const dayStart = zonedMs(`${day}T00:00`, zone);
  const dayEnd = zonedMs(`${addDays(day, 1)}T00:00`, zone);
  const users = people.join(",");
  const key = `${workspaceId}|${users}|${day}|${zone}|${except ?? ""}`;

  // The day's busy times (again when the day, the people or the zone change).
  const loadBusy = useCallback(
    async (signal: AbortSignal) => {
      if (!Number.isFinite(dayStart) || !Number.isFinite(dayEnd) || !users) return null;
      const q = new URLSearchParams({ workspace: workspaceId, users, from: String(dayStart), to: String(dayEnd), zone });
      if (except) q.set("except", except);
      const answer = await api<FreeBusy>(`/api/scheduling/freebusy?${q}`, undefined, {}, signal);
      return { key, people: answer.people };
    },
    [key, workspaceId, users, dayStart, dayEnd, zone, except],
  );
  useAbortableTask(loadBusy, {
    onSuccess: (busy) => {
      if (busy) setData(busy);
    },
    onError: reportError,
  });

  // The hours 7–20 fill the visible width (at least 40 px an hour).
  useLayoutSync(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setHourWidth(Math.max(40, Math.floor(el.clientWidth / (LAST_HOUR - FIRST_HOUR))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Scrolled to the morning – or to the meeting, when it is outside – once
  // per day shown.
  useLayoutSync(() => {
    const el = scroller.current;
    if (!el || scrolledFor.current === `${day}|${hourWidth}`) return;
    scrolledFor.current = `${day}|${hourWidth}`;
    const perMin = hourWidth / 60;
    const visible = el.clientWidth / perMin;
    const first = startMin < FIRST_HOUR * 60 || startMin + length > FIRST_HOUR * 60 + visible ? Math.max(0, startMin - 60) : FIRST_HOUR * 60;
    el.scrollLeft = first * perMin;
  }, [day, hourWidth, startMin, length]);

  const loaded = data?.key === key ? data.people : null;
  const rows: GridPerson[] = useMemo(
    () => people.map((p) => loaded?.find((x) => x.id === p) ?? { id: p, name: names(p), shared: true, busy: [] }).filter((p) => !loaded || loaded.some((x) => x.id === p.id)),
    [people, loaded, names],
  );
  const meetingStart = zonedMs(`${day}T${clockOf(startMin)}`, zone);
  const clash = loaded ? conflicts(loaded, meetingStart, meetingStart + length * 60_000) : [];
  const perMin = hourWidth / 60;
  const time = (m: number) => formatClockTime(clockOf(m % DAY_MINUTES === 0 && m ? 0 : m), LOCALE_TAG);
  const span = (a: number, b: number) => `${time(a)}–${b >= DAY_MINUTES ? formatClockTime("23:59", LOCALE_TAG) : time(b)}`;
  const toMinutes = ([s, e]: Block): [number, number] | null => {
    const a = minuteOf(localOf(s, zone), day);
    const b = e >= dayEnd ? DAY_MINUTES : minuteOf(localOf(e, zone), day);
    return b > a ? [a, b] : null;
  };
  const set = (s: number, l: number) => {
    setNoneFree(false);
    onChange(`${day}T${clockOf(s)}`, l);
  };
  const changeDay = (to: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return;
    setNoneFree(false);
    onChange(`${to}T${clockOf(startMin)}`, duration);
  };
  async function nextFree() {
    setSearching(true);
    setNoneFree(false);
    try {
      const from = Math.max(Date.now(), meetingStart + 60_000);
      const q = new URLSearchParams({ workspace: workspaceId, users, from: String(from), to: String(from + 28 * 86_400_000), duration: String(duration), zone });
      if (except) q.set("except", except);
      const answer = await api<FreeBusy>(`/api/scheduling/freebusy?${q}`);
      const next = answer.slots[0];
      if (next === undefined) setNoneFree(true);
      else onChange(localOf(next, zone), duration);
    } catch (e) {
      reportError(e);
    } finally {
      setSearching(false);
    }
  }

  // Dragging: the frame (move) or an edge (length). A tap on the free grid
  // moves the meeting there.
  const minuteAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    return box ? (clientX - box.left) / perMin : 0;
  };
  const begin = (mode: Drag["mode"]) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ mode, x0: e.clientX, start: startMin, length, moved: false });
  };
  const follow = (e: ReactPointerEvent) => {
    if (!drag) return;
    const by = (e.clientX - drag.x0) / perMin;
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < 3) return;
    if (drag.mode === "move") {
      // Moving keeps the meeting's own length (one past midnight too).
      const s = moveTo(drag.start + by, drag.length);
      if (s !== startMin) set(s, duration);
    } else {
      const next = resize(drag.start, drag.length, drag.mode, drag.mode === "end" ? drag.start + drag.length + by : drag.start + by);
      if (next.start !== startMin || next.length !== length) set(next.start, next.length);
    }
    if (!drag.moved) setDrag({ ...drag, moved: true });
  };
  const end = () => setDrag(null);
  const tap = (e: ReactPointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (drag) return;
    // On touch the grid scrolls: only a short tap places the meeting.
    const x0 = e.clientX,
      y0 = e.clientY,
      at = minuteAt(e.clientX);
    const up = (u: PointerEvent) => {
      window.removeEventListener("pointerup", up);
      if (Math.abs(u.clientX - x0) > 8 || Math.abs(u.clientY - y0) > 8) return;
      set(moveTo(at - length / 2, length), duration);
    };
    window.addEventListener("pointerup", up);
  };
  const keys = (e: ReactKeyboardEvent) => {
    const by = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -SNAP : e.key === "ArrowRight" || e.key === "ArrowDown" ? SNAP : 0;
    if (by) {
      e.preventDefault();
      const next = nudge(startMin, length, by, e.shiftKey);
      set(next.start, e.shiftKey ? next.length : duration);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      set(e.key === "Home" ? 0 : DAY_MINUTES - length, duration);
    }
  };

  const words = (p: GridPerson) => {
    if (!p.shared) return t(`${p.name}: keine Angabe`, `${p.name}: no information`);
    const busy = p.busy.map(toMinutes).filter((b): b is [number, number] => !!b);
    if (!busy.length) return loaded ? t(`${p.name}: frei`, `${p.name}: free`) : p.name;
    return t(`${p.name}: belegt ${busy.map(([a, b]) => span(a, b)).join(", ")}`, `${p.name}: busy ${busy.map(([a, b]) => span(a, b)).join(", ")}`);
  };
  const allRow: GridPerson = { id: "", name: t("Alle", "All"), shared: true, busy: loaded ? combined(loaded) : [] };
  const meetingText = span(startMin, startMin + length);
  const hours = Array.from({ length: 24 }, (_, h) => h);
  // "07" or "7 AM", in the person's clock.
  const hourLabel = (h: number) => formatClockTime(clockOf(h * 60), LOCALE_TAG).replace(":00", "");

  return (
    <div className="flex w-full min-w-0 flex-col gap-fixed-8" data-sheet-no-drag="" style={{ "--sg-hour": `${hourWidth}px` }}>
      <div className="flex flex-wrap items-center gap-fixed-4">
        <button type="button" className={BAR_BUTTON} aria-label={t("Vorheriger Tag", "Previous day")} title={t("Vorheriger Tag", "Previous day")} onClick={() => changeDay(addDays(day, -1))}>
          <CaretLeft size={16} aria-hidden="true" />
        </button>
        <input className={DATE_FIELD} type="date" value={day} aria-label={t("Tag", "Day")} onChange={(e) => changeDay(e.target.value)} />
        <button type="button" className={BAR_BUTTON} aria-label={t("Nächster Tag", "Next day")} title={t("Nächster Tag", "Next day")} onClick={() => changeDay(addDays(day, 1))}>
          <CaretRight size={16} aria-hidden="true" />
        </button>
        <button type="button" className={NEXT_FREE} disabled={searching} onClick={() => { nextFree().catch(reportError); }}>
          <FastForward size={14} aria-hidden="true" /> {t("Nächste freie Zeit", "Next free time")}
        </button>
      </div>
      <div className="flex overflow-hidden rounded-(--radius-md) border border-border bg-background">
        <div className="w-33 flex-none border-e border-border bg-surface meeting-touch:w-fixed-96" aria-hidden="true">
          <div className="h-fixed-28 border-b border-border" />
          {[allRow, ...rows].map((p) => (
            <div key={p.id || "all"} className={cn(NAME, !p.id && "font-semibold")} title={p.name}>
              {p.name}
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain" ref={scroller}>
          <div className="relative w-[calc(var(--sg-hour)*24)]" ref={track} onPointerMove={follow} onPointerUp={end} onPointerCancel={end}>
            <div className="flex h-fixed-28 border-b border-border" aria-hidden="true">
              {hours.map((h) => (
                <span key={h} className={HOUR}>
                  {hourLabel(h)}
                </span>
              ))}
            </div>
            <div role="grid" aria-label={t(`Belegte Zeiten am ${day}`, `Busy times on ${day}`)} aria-rowcount={rows.length + 1} className="[background:linear-gradient(to_right,var(--border)_0.0625rem,transparent_0.0625rem)_0_0/var(--sg-hour)_100%]" onPointerDown={tap}>
              {[allRow, ...rows].map((p, i) => (
                <div role="row" key={p.id || "all"} aria-rowindex={i + 1} className={cn(ROW, !p.shared && "hidden-times")}>
                  <div role="gridcell" className={cn("relative h-full", !p.shared && "[background:repeating-linear-gradient(135deg,var(--hover)_0_0.375rem,transparent_0.375rem_0.75rem)]")} aria-label={words(p)}>
                    {p.shared ? (
                      p.busy.map((b) => {
                        const m = toMinutes(b);
                        return m ? <span key={`${b[0]}-${b[1]}`} className={cn(BUSY, p.id ? "opacity-55" : "opacity-80")} style={{ insetInlineStart: m[0] * perMin, width: Math.max(2, (m[1] - m[0]) * perMin) }} /> : null;
                      })
                    ) : (
                      <span className={NO_INFORMATION}>{t("Keine Angabe", "No information")}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div
              role="slider"
              tabIndex={0}
              aria-label={t("Meetingzeit", "Meeting time")}
              aria-valuemin={0}
              aria-valuemax={DAY_MINUTES - length}
              aria-valuenow={startMin}
              aria-valuetext={clash.length ? t(`${meetingText}, belegt: ${clash.map((p) => p.name).join(", ")}`, `${meetingText}, busy: ${clash.map((p) => p.name).join(", ")}`) : meetingText}
              aria-describedby={`${id}-keys`}
              className={cn(MEETING, clash.length ? MEETING_CLASH : MEETING_FREE, drag ? "cursor-grabbing" : "cursor-grab")}
              style={{ insetInlineStart: startMin * perMin, width: length * perMin }}
              onPointerDown={begin("move")}
              onKeyDown={keys}
            >
              <span className={cn(EDGE, "-inset-s-fixed-6 meeting-touch:-inset-s-fixed-22")} onPointerDown={begin("start")} aria-hidden="true" />
              {length * perMin >= 72 && (
                <span className="pointer-events-none overflow-hidden whitespace-nowrap px-fixed-2 text-xs text-foreground" aria-hidden="true">
                  {meetingText}
                </span>
              )}
              <span className={cn(EDGE, "-inset-e-fixed-6 meeting-touch:-inset-e-fixed-22")} onPointerDown={begin("end")} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
      <p id={`${id}-keys`} className="sr-only">
        {t("Pfeiltasten verschieben um 15 Minuten, mit Umschalt ändern sie die Dauer.", "Arrow keys move by 15 minutes; with Shift they change the length.")}
      </p>
      <p className={cn("sg-status m-0 min-h-body-line text-sm", clash.length ? "clash text-danger" : "text-secondary-text")} role="status">
        {noneFree
          ? t("In den nächsten vier Wochen gibt es keine gemeinsame freie Zeit.", "There is no common free time in the next four weeks.")
          : clash.length
            ? t(`Überschneidung mit: ${clash.map((p) => p.name).join(", ")}`, `Overlaps with: ${clash.map((p) => p.name).join(", ")}`)
            : loaded
              ? loaded.some((p) => !p.shared)
                ? t("Alle mit Angaben sind frei.", "Everyone with information is free.")
                : t("Alle sind frei.", "Everyone is free.")
              : ""}
      </p>
    </div>
  );
}
