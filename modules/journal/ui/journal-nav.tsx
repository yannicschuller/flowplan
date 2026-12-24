"use client";
// Getting around a journal without its days flooding the page tree (#49):
// the virtual items below a journal in the tree ("Heute", folders per year
// and month, "Alle Tage …") and, on a day page, the way to the previous and
// next entry, to today and to any day of a month. The logic lives in
// modules/shared/journal-nav.ts.
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode, useMemo } from "react";
import { CalendarBlank, CaretDown, CaretLeft, CaretRight, CalendarCheck } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Collapse } from "@/modules/ui/ui/motion";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { neighbourDays, type DayLike } from "@/modules/shared/journal-nav";
import { CalendarGrid, type DayState } from "@/modules/ui/ui/calendar-grid";

export const monthLabel = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" });
const longDate = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "long", "UTC");
const shortDate = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "short", "UTC");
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
  selected?: boolean;
  className?: string;
  rowProps?: HTMLAttributes<HTMLDivElement> & { "data-drop-space"?: string };
  tools?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  const style: React.CSSProperties & { "--sidebar-tree-level": number } = { "--sidebar-tree-level": level };
  const folder = open !== undefined && !!onToggle;
  const activate = () => (onOpen ? onOpen() : folder ? onToggle!(!open) : onActivate?.());
  const name =
    count === undefined || !folder ? label : count === 1 ? t(`${label}, 1 Tag`, `${label}, 1 day`) : t(`${label}, ${count} Tage`, `${label}, ${count} days`);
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
        style={style}
        {...rowProps}
      >
        {folder ? (
          <button
            className="tree-toggle"
            aria-expanded={open}
            tabIndex={-1}
            aria-label={open ? t(`${label} schließen`, `Collapse ${label}`) : t(`${label} öffnen`, `Expand ${label}`)}
            onClick={() => onToggle!(!open)}
          >
            <CaretRight size={12} className="nav-caret" style={{ transform: open ? "rotate(90deg)" : undefined }} />
          </button>
        ) : (
          <span className="tree-toggle" aria-hidden="true" />
        )}
        <button className="page-nav-title" tabIndex={-1} onClick={activate}>
          {icon}
          <span className="page-nav-label">{label}</span>
          {count !== undefined && <span className="nav-count flex-none pr-fixed-8 text-muted-foreground [font-size:var(--text-fixed-xs-plus)] [font-variant-numeric:tabular-nums]" aria-hidden="true">{count.toLocaleString(LOCALE_TAG)}</span>}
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
}) {
  const t = useT();
  const { previous, next } = neighbourDays(days, date);
  const [picker, setPicker] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <nav className="journal-daynav relative flex items-center justify-between gap-fixed-8 m-[0_0_theme(--spacing-fixed-14)] p-fixed-4 [background:var(--surface)] [font-size:var(--text-md)]" aria-label={t("Tage im Journal", "Days in the journal")}>
      <button
        type="button"
        className="journal-daynav-step"
        disabled={!previous}
        aria-label={previous ? t(`Vorheriger Tag: ${longDate(utc(previous.journal_date!))}`, `Previous day: ${longDate(utc(previous.journal_date!))}`) : t("Vorheriger Tag", "Previous day")}
        title={previous ? shortDate(utc(previous.journal_date!)) : undefined}
        onClick={() => previous && onOpen(previous.id)}
      >
        <CaretLeft size={15} />
        <span>{t("Vorheriger Tag", "Previous day")}</span>
      </button>
      <span className="journal-daynav-middle inline-flex items-center gap-fixed-4 min-w-[0]">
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
        aria-label={next ? t(`Nächster Tag: ${longDate(utc(next.journal_date!))}`, `Next day: ${longDate(utc(next.journal_date!))}`) : t("Nächster Tag", "Next day")}
        title={next ? shortDate(utc(next.journal_date!)) : undefined}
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
  );
}

// A month as a grid (the shared one of the date pickers,
// modules/ui/ui/calendar-grid.tsx, #1137): days with an entry can be chosen,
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
  useDocumentListener("pointerdown", ({ target }) => {
    if (target instanceof Element && !root.current?.contains(target) && !target.closest(".journal-daynav-month")) onClose();
  });
  const dayState = (cell: string): DayState => {
    const entry = byDate.get(cell);
    // Days after today stay locked.
    const creatable = !entry && !!onCreate && cell <= today;
    const name = longDate(utc(cell));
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
      className="journal-month-picker absolute z-30 top-[calc(100%+theme(--spacing-fixed-6))] left-[50%] [translate:-50%_0] w-[min(theme(--spacing-fixed-300),calc(100vw-theme(--spacing-fixed-32)))] p-fixed-10 [background:var(--bg)] shadow-raised"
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
