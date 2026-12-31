"use client";
// Getting around a journal without its days flooding the page tree (#49):
// the virtual items below a journal in the tree ("Heute", folders per year
// and month, "Alle Tage …") and, on a day page, the way to the previous and
// next entry, to today and to any day of a month. The logic lives in
// lib/journal-nav.ts.
import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { CalendarBlank, CaretDown, CaretLeft, CaretRight, CalendarCheck } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Collapse } from "./motion";
import { TreeGuides } from "./page-tree-row";
import { CountBadge } from "./ui-kit";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { neighbourDays, type DayLike } from "@/lib/journal-nav";
import { CalendarGrid, type DayState } from "./calendar-grid";
import { useBackLayer } from "./use-back-layer";
import dynamic from "next/dynamic";
import { loadView } from "./load-view";

// Loaded once somebody unfolds the days above a day page (#2015).
const JournalHeatmap = dynamic(() => loadView(() => import("./journal-heatmap").then((m) => m.JournalHeatmap), { quiet: true }), { ssr: false });

export const monthLabel = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export type TreeKeyItem = {
  children: boolean;
  closed: boolean;
  parentTree?: string | null;
  fold: (fold: boolean) => void;
  activate: () => void;
};

// A virtual entry of the page tree: a treeitem like a page row, but no page
// (no drag and drop, no drop target, no page menu). Also a sub-space's
// folder (#818): `onOpen` opens its overview from the title, `badge`
// follows the name (page count, lock), `selected` while it is open;
// `rowProps` (its menu, dragging among its siblings, #909) go on the row and
// `tools` (its "…") after the title.
export function JournalTreeItem({
  id,
  parentTree,
  level,
  stop,
  icon,
  label,
  count,
  open,
  muted,
  onToggle,
  onActivate,
  onFocus,
  onKey,
  onOpen,
  badge,
  badgeName,
  selected,
  className,
  rowProps,
  tools,
  children,
}: {
  id: string;
  parentTree: string;
  level: number;
  stop: string | null;
  icon: ReactNode;
  label: string;
  count?: number;
  // Folders only: whether it is unfolded.
  open?: boolean;
  muted?: boolean;
  onToggle?: (open: boolean) => void;
  onActivate?: () => void;
  onFocus: (id: string) => void;
  onKey: (e: KeyboardEvent<HTMLDivElement>, item: TreeKeyItem) => void;
  onOpen?: () => void;
  badge?: ReactNode;
  // What the badge says, for the row's name.
  badgeName?: string;
  selected?: boolean;
  className?: string;
  rowProps?: HTMLAttributes<HTMLDivElement>;
  tools?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  const folder = open !== undefined && !!onToggle;
  const activate = () => (onOpen ? onOpen() : folder ? onToggle!(!open) : onActivate?.());
  const name =
    count === undefined ? (badgeName ? `${label}, ${badgeName}` : label) : count === 1 ? t(`${label}, 1 Tag`, `${label}, 1 day`) : t(`${label}, ${count} Tage`, `${label}, ${count} days`);
  return (
    <div>
      <div
        className={`page-nav journal-tree-item${muted ? " muted" : ""}${selected ? " selected" : ""}${className ? ` ${className}` : ""}`}
        data-tree-id={id}
        role="treeitem"
        aria-level={level + 1}
        aria-label={name}
        aria-selected={!!selected}
        aria-expanded={folder ? open : undefined}
        tabIndex={stop === id ? 0 : -1}
        onFocus={() => onFocus(id)}
        onKeyDown={(e) =>
          onKey(e, {
            children: folder,
            closed: !open,
            parentTree,
            fold: (fold) => onToggle?.(!fold),
            activate,
          })
        }
        {...rowProps}
      >
        <TreeGuides level={level} />
        {folder ? (
          <button
            className="tree-toggle"
            tabIndex={-1}
            aria-label={open ? t(`${label} schließen`, `Collapse ${label}`) : t(`${label} öffnen`, `Expand ${label}`)}
            onClick={() => onToggle!(!open)}
          >
            <CaretRight size={12} className="nav-caret" />
          </button>
        ) : (
          <span className="tree-toggle" aria-hidden="true" />
        )}
        <button className="page-nav-title" tabIndex={-1} onClick={activate}>
          {icon}
          <span className="page-nav-label">{label}</span>{" "}
          {/* In the row's name already (aria-label above). */}
          {count !== undefined && (
            <span className="tree-count" aria-hidden="true">
              <CountBadge count={count} max={Infinity} showZero />
            </span>
          )}
          {badge}
        </button>
        {tools}
      </div>
      {folder && (
        <Collapse open={!!open} className="nav-children">
          {open ? <div role="group">{children}</div> : null}
        </Collapse>
      )}
    </div>
  );
}

// Above a day page: previous and next entry, today and a month picker.
export function JournalDayNav({
  date,
  today,
  days,
  onOpen,
  onToday,
  onCreate,
  overview = false,
}: {
  date: string;
  today: string;
  // The journal's day pages (any order).
  days: (DayLike & { journal_date?: string | null })[];
  onOpen: (id: string) => void;
  onToday: () => void;
  // People who may write in the journal: a past day without an entry gets
  // its page (#288). Without it such days cannot be chosen.
  onCreate?: (date: string) => void;
  // "Tagesleiste → Heatmap" in the journal's settings (#2015).
  overview?: boolean;
}) {
  const t = useT();
  const { previous, next } = useMemo(() => neighbourDays(days, date), [days, date]);
  const [picker, setPicker] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
    <nav className="journal-daynav" aria-label={t("Tage im Journal", "Days in the journal")}>
      <button
        type="button"
        className="journal-daynav-step"
        disabled={!previous}
        aria-label={previous ? t(`Vorheriger Tag: ${longDate.format(utc(previous.journal_date!))}`, `Previous day: ${longDate.format(utc(previous.journal_date!))}`) : t("Vorheriger Tag", "Previous day")}
        title={previous ? shortDate.format(utc(previous.journal_date!)) : undefined}
        onClick={() => previous && onOpen(previous.id)}
      >
        <CaretLeft size={15} />
        <span>{t("Vorheriger Tag", "Previous day")}</span>
      </button>
      <span className="journal-daynav-middle">
        <button
          type="button"
          className="journal-daynav-today"
          aria-current={date === today ? "date" : undefined}
          disabled={date === today}
          onClick={onToday}
        >
          <CalendarCheck size={15} />
          <span>{t("Heute", "Today")}</span>
        </button>
        <button
          ref={trigger}
          type="button"
          className="journal-daynav-month"
          aria-haspopup="dialog"
          aria-expanded={picker}
          aria-label={t(`Tag wählen, ${monthLabel.format(utc(date))}`, `Choose a day, ${monthLabel.format(utc(date))}`)}
          onClick={() => setPicker((v) => !v)}
        >
          <CalendarBlank size={15} />
          <span>{monthLabel.format(utc(date))}</span>
          <CaretDown size={12} />
        </button>
      </span>
      <button
        type="button"
        className="journal-daynav-step next"
        disabled={!next}
        aria-label={next ? t(`Nächster Tag: ${longDate.format(utc(next.journal_date!))}`, `Next day: ${longDate.format(utc(next.journal_date!))}`) : t("Nächster Tag", "Next day")}
        title={next ? shortDate.format(utc(next.journal_date!)) : undefined}
        onClick={() => next && onOpen(next.id)}
      >
        <span>{t("Nächster Tag", "Next day")}</span>
        <CaretRight size={15} />
      </button>
      {picker && (
        <MonthPicker
          date={date}
          today={today}
          days={days}
          onPick={(id) => {
            setPicker(false);
            onOpen(id);
          }}
          onCreate={
            onCreate &&
            ((day) => {
              setPicker(false);
              if (day === today) onToday();
              else onCreate(day);
            })
          }
          onClose={() => {
            setPicker(false);
            trigger.current?.focus();
          }}
        />
      )}
    </nav>
    {overview && <DayOverview date={date} today={today} days={days} onOpen={onOpen} onCreate={onCreate && ((day) => (day === today ? onToday() : onCreate(day)))} />}
    </>
  );
}

// The journal's heatmap below the way from day to day: one quiet row until
// it is unfolded; the device remembers which.
const OVERVIEW_KEY = "flowplan:journal-day-overview";
function DayOverview({ date, today, days, onOpen, onCreate }: { date: string; today: string; days: DayLike[]; onOpen: (id: string) => void; onCreate?: (date: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OVERVIEW_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(OVERVIEW_KEY, open ? "0" : "1");
    } catch {}
  };
  return (
    <div className="journal-day-overview">
      <button type="button" className="journal-day-overview-toggle" aria-expanded={open} onClick={toggle}>
        <CaretRight size={12} aria-hidden="true" />
        {t("Heatmap", "Heatmap")}
      </button>
      {open && <JournalHeatmap days={days} today={today} current={date} onOpen={onOpen} onCreate={onCreate} />}
    </div>
  );
}

// A month as a grid (the shared one of the date pickers,
// components/calendar-grid.tsx, #1137): days with an entry can be chosen,
// with `onCreate` also today and earlier days without one (#288). Arrow
// keys move by a day or a week (across months), Page Up/Down by a month,
// Home/End to the start and end of the week, Escape closes.
function MonthPicker({
  date,
  today,
  days,
  onPick,
  onCreate,
  onClose,
}: {
  date: string;
  today: string;
  days: (DayLike & { journal_date?: string | null })[];
  onPick: (id: string) => void;
  onCreate?: (date: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const byDate = useMemo(() => new Map(days.filter((d) => d.journal_date).map((d) => [d.journal_date!, d])), [days]);
  const [month, setMonth] = useState(date.slice(0, 7));
  const count = useMemo(() => [...byDate.keys()].filter((d) => d.startsWith(month)).length, [byDate, month]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      if (!root.current?.contains(target) && !target.closest(".journal-daynav-month")) onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onClose]);
  useBackLayer(true, onClose);
  const dayState = (cell: string): DayState => {
    const entry = byDate.get(cell);
    // Days after today stay locked.
    const creatable = !entry && !!onCreate && cell <= today;
    const name = longDate.format(utc(cell));
    return {
      className: entry ? "has-entry" : creatable ? "can-create" : undefined,
      disabled: !entry && !creatable,
      label: entry ? name : creatable ? t(`Eintrag für ${name} erstellen`, `Create an entry for ${name}`) : t(`${name}, kein Eintrag`, `${name}, no entry`),
      title: creatable ? t("Eintrag erstellen", "Create entry") : undefined,
    };
  };
  return (
    <div
      ref={root}
      className="journal-month-picker"
      role="dialog"
      aria-modal="false"
      aria-label={t("Tag im Journal wählen", "Choose a day in the journal")}
      onKeyDown={(e) => {
        // Escape anywhere in it (the month buttons too) closes it.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <CalendarGrid
        selected={date}
        today={today}
        outsideDays="hide"
        autoFocus
        dayState={dayState}
        onEscape={onClose}
        onMonthChange={setMonth}
        headerExtra={<small>{count === 1 ? t("1 Eintrag", "1 entry") : t(`${count} Einträge`, `${count} entries`)}</small>}
        onSelect={(cell) => {
          const entry = byDate.get(cell);
          if (entry) onPick(entry.id);
          else if (onCreate && cell <= today) onCreate(cell);
        }}
      />
    </div>
  );
}
