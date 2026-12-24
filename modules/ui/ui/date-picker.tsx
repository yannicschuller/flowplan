"use client";
// The shared date picker (#1137): the month grid (modules/ui/ui/calendar-grid.tsx)
// with an optional time row and "Heute" / "Leeren" at its foot, shown
// below a date field (inline) or floating beside a button (a popover).
// `DateField` puts it next to a native date field: the field stays for
// typing (and for the browser's own picker on phones), the calendar button
// opens the shared picker instead of the browser's – the same look,
// keyboard and week start everywhere. A field with a time
// (datetime-local) keeps its time when a day is picked.
import { useEffectEvent, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { useLayoutSync } from "./effects";
import { createPortal } from "react-dom";
import { CalendarBlank } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { CalendarGrid, type DayState } from "./calendar-grid";
import { escapeForLayer, layerHost } from "./layer-host";
import { DatePart } from "./date-part";
import { dayPart, isDay, pickRange, withDayPart, type DayRange } from "@/modules/shared/date-grid";
import { followScroll, stopFollowing } from "@/modules/ui/scroll-follow";

// Today on this device (YYYY-MM-DD).
export function deviceToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function DatePickerPanel({
  value,
  range,
  onPick,
  onRange,
  onClear,
  time,
  today = deviceToday(),
  min,
  max,
  dayState,
  onEscape,
  autoFocus,
  label,
  showToday = true,
  footer,
  className = "",
}: {
  // Single mode: the picked day.
  value?: string | null;
  // Range mode (with onRange): the picked range; the first click starts a
  // new one, the second completes it and calls onRange.
  range?: DayRange | null;
  onPick?: (day: string) => void;
  onRange?: (range: { from: string; to: string }) => void;
  // "Leeren": the field emptied.
  onClear?: () => void;
  // A time of day below the month (HH:MM).
  time?: { value: string; label: string; onChange: (time: string) => void } | null;
  today?: string;
  min?: string | null;
  max?: string | null;
  dayState?: (day: string) => DayState | undefined;
  onEscape?: () => void;
  autoFocus?: boolean;
  label?: string;
  showToday?: boolean;
  footer?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const ranged = !!onRange;
  // The range being picked: its start waits here for the second click.
  const [pending, setPending] = useState<DayRange | null>(range ?? null);
  // A new range from outside replaces the one being picked.
  const rangeKey = ranged ? `${range?.from ?? ""}|${range?.to ?? ""}` : null;
  const [seenRange, setSeenRange] = useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    if (ranged) setPending(range ?? null);
  }
  const shown = ranged ? pending : null;
  const pick = (day: string) => {
    if (!ranged) return onPick?.(day);
    const next = pickRange(pending, day);
    setPending(next);
    if (next.to) onRange!({ from: next.from, to: next.to });
  };
  const todayAllowed = (!min || today >= min) && (!max || today <= max) && !dayState?.(today)?.disabled;
  return (
    <div className={`date-picker${className ? ` ${className}` : ""}`}>
      <CalendarGrid
        selected={ranged ? undefined : isDay(value) ? value : null}
        range={shown}
        today={today}
        min={min}
        max={max}
        dayState={dayState}
        onSelect={pick}
        onEscape={onEscape}
        autoFocus={autoFocus}
        label={label}
      />
      {time && (
        <label className="date-picker-time">
          <span>{t("Uhrzeit", "Time")}</span>
          <input type="time" aria-label={time.label} value={time.value} onChange={(e) => e.target.value && time.onChange(e.target.value)} />
        </label>
      )}
      {(showToday || onClear || footer) && (
        <div className="date-picker-foot">
          {showToday && (
            <button type="button" className="text-button" disabled={!todayAllowed} onClick={() => pick(today)}>
              {t("Heute", "Today")}
            </button>
          )}
          {onClear && (
            <button type="button" className="text-button" onClick={onClear}>
              {t("Leeren", "Clear||date")}
            </button>
          )}
          {footer}
        </div>
      )}
    </div>
  );
}

// The picker floating beside its button: below it, or above when there is
// no room; within the window. Rendered into the dialog around the button
// (modules/ui/ui/layer-host.ts), so it takes clicks there and Escape closes
// the picker, not the dialog. A press elsewhere closes it; Escape gives the
// focus back to the button.
export function DatePickerPopover({
  id,
  anchor,
  label,
  onClose,
  children,
}: {
  id?: string;
  anchor: HTMLElement | null;
  label: string;
  onClose: (refocus: boolean) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const closeFromListener = useEffectEvent(onClose);
  useLayoutSync(() => {
    const el = box.current;
    if (!el || !anchor) return;
    const place = () => {
      const at = anchor.getBoundingClientRect();
      const width = el.offsetWidth,
        height = el.offsetHeight;
      const visible = Math.min(window.innerWidth, document.documentElement.clientWidth || Infinity);
      const room = window.visualViewport?.height ?? window.innerHeight;
      const left = Math.max(8, Math.min(at.left, visible - width - 8));
      const below = at.bottom + 4;
      const top = below + height <= room - 8 || at.top - height - 4 < 8 ? below : at.top - height - 4;
      el.style.setProperty("--date-picker-left", `${Math.round(left)}px`);
      el.style.setProperty("--date-picker-top", `${Math.round(Math.max(8, top))}px`);
      // From there it moves with its button while the page scrolls (#1189).
      followScroll(el, anchor);
    };
    place();
    const outside = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && (el.contains(target) || anchor.contains(target))) return;
      closeFromListener(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      stopFollowing(el);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [anchor]);
  if (!anchor) return null;
  return createPortal(
    <div
      ref={box}
      id={id}
      className="date-picker-popover"
      role="dialog"
      aria-label={label}
      data-layer=""
      onKeyDown={(e) => {
        // The page's and a table's keys stay out of the picker.
        e.stopPropagation();
        if (e.key !== "Escape" || (e.defaultPrevented && !escapeForLayer(e.nativeEvent))) return;
        e.preventDefault();
        onClose(true);
      }}
    >
      {children}
    </div>,
    layerHost(anchor),
  );
}

// The button that opens the picker next to a field.
export function CalendarButton({
  name,
  open,
  disabled,
  onToggle,
  buttonRef,
  controls,
}: {
  name: string;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  controls?: string;
}) {
  const t = useT();
  return (
    <button
      ref={buttonRef}
      type="button"
      className="icon-button date-picker-button"
      aria-label={t(`Kalender öffnen: ${name}`, `Open calendar: ${name}`)}
      title={t("Im Kalender wählen", "Pick in the calendar")}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      disabled={disabled}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <CalendarBlank size={15} aria-hidden="true" />
    </button>
  );
}

// A native date field (date or datetime-local) with the shared picker
// behind its calendar button. `range` makes it one end of a range ("von …
// bis"): the picker then shows and picks both ends.
export function DateField({
  label,
  value,
  onChange,
  type = "date",
  min,
  max,
  disabled,
  required,
  id,
  className = "",
  inputClassName,
  range,
  clearable = false,
  inline = false,
}: {
  // The field's accessible name.
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "date" | "datetime-local";
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  className?: string;
  inputClassName?: string;
  range?: { from: string; to: string; onChange: (from: string, to: string) => void } | null;
  clearable?: boolean;
  // Below the field instead of floating (inside panels that scroll).
  inline?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // The field and its button: where the picker opens.
  const [field, setField] = useState<HTMLSpanElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const day = dayPart(value);
  const timed = type === "datetime-local";
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus({ preventScroll: true });
  };
  const pickDay = (picked: string) => {
    // A new datetime keeps the field's time, or starts at 09:00.
    onChange(timed ? (value ? withDayPart(value, picked) : `${picked}T09:00`) : picked);
    if (!timed) close(true);
  };
  const panel = (
    <DatePickerPanel
      value={day}
      range={range ? { from: dayPart(range.from), to: dayPart(range.to) } : undefined}
      onPick={pickDay}
      onRange={
        range
          ? (r) => {
              range.onChange(r.from, r.to);
              close(true);
            }
          : undefined
      }
      onClear={
        clearable && value
          ? () => {
              onChange("");
              close(true);
            }
          : undefined
      }
      time={timed && day ? { value: value.slice(11, 16), label: t(`${label}: Uhrzeit`, `${label}: Time`), onChange: (time) => onChange(`${day}T${time}`) } : null}
      min={min ? dayPart(min) : undefined}
      max={max ? dayPart(max) : undefined}
      onEscape={() => close(true)}
      autoFocus
    />
  );
  return (
    <span ref={setField} className={`date-field${className ? ` ${className}` : ""}`}>
      {/* The fork's date display over the native field (modules/ui/ui/date-part.tsx). */}
      <DatePart
        ref={input}
        id={id}
        className={inputClassName}
        type={type}
        aria-label={label}
        value={value}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Alt+↓ opens the picker, as in a select.
          if (e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      />
      <CalendarButton name={label} open={open} disabled={disabled} buttonRef={button} controls={panelId} onToggle={() => setOpen((v) => !v)} />
      {open &&
        (inline ? (
          <div
            id={panelId}
            className="date-picker-inline"
            role="group"
            aria-label={t(`Kalender für ${label}`, `Calendar for ${label}`)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close(true);
              }
            }}
          >
            {panel}
          </div>
        ) : (
          <DatePickerPopover id={panelId} anchor={field} label={t(`Kalender für ${label}`, `Calendar for ${label}`)} onClose={close}>
            {panel}
          </DatePickerPopover>
        ))}
    </span>
  );
}

// A pill with a native date field laid invisibly over it ("+ Datum" of a
// task in My tasks): a click opens the shared picker below the pill (the
// browser's own only opened from its small icon, #863); typing in the
// field still works, Alt+↓ opens the picker too.
export function DatePill({
  className,
  inputClassName,
  label,
  value,
  disabled,
  onChange,
  children,
}: {
  className: string;
  inputClassName?: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pill, setPill] = useState<HTMLLabelElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) input.current?.focus({ preventScroll: true });
  };
  return (
    <label ref={setPill} className={className}>
      {children}
      <input
        ref={input}
        type="date"
        className={inputClassName}
        aria-label={label}
        aria-haspopup="dialog"
        value={value}
        disabled={disabled}
        onClick={(e) => {
          // Touch screens keep the system picker (a sheet on Android, a
          // wheel on iOS), opened from any spot of the pill (#863).
          if (typeof globalThis.matchMedia === "function" && matchMedia("(pointer: coarse)").matches) {
            try {
              e.currentTarget.showPicker();
            } catch {
              /* not allowed here (or no support): the browser's own behaviour */
            }
            return;
          }
          e.preventDefault();
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        onChange={(e) => onChange(e.target.value)}
      />
      {open && (
        <DatePickerPopover anchor={pill} label={t(`Kalender für ${label}`, `Calendar for ${label}`)} onClose={close}>
          <DatePickerPanel
            value={value || null}
            autoFocus
            onEscape={() => close(true)}
            onPick={(day) => {
              close(true);
              onChange(day);
            }}
            onClear={
              value
                ? () => {
                    close(true);
                    onChange("");
                  }
                : undefined
            }
          />
        </DatePickerPopover>
      )}
    </label>
  );
}
