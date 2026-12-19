"use client";
// Rows and their section titles (#1354, step 2): the one row of icon,
// title, count and actions that the sidebar, settings, inbox, menus and
// pickers draw, and the small-caps title above a group of them. Styles in
// app/ui-kit.css; UI text only through props.
import { CaretRight } from "@phosphor-icons/react";
import type { MouseEvent, ReactNode } from "react";
import { useT } from "../i18n";
import { CountBadge } from "./controls";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export type ListRowProps = {
  title: ReactNode;
  icon?: ReactNode;
  // A second, quieter line below the title.
  subtitle?: ReactNode;
  // A number (drawn as a quiet CountBadge) or a badge of its own.
  count?: number | ReactNode;
  // Buttons at the row's end, shown while the pointer is over the row or
  // it has the focus; always on touch screens.
  actions?: ReactNode;
  // The open place: a calm grey surface and aria-current.
  active?: boolean;
  // What aria-current says for the active row ("page" in navigation).
  current?: "page" | "true" | "location";
  // A link (an <a>) when given, else a button.
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  // The depth in a tree: one guide line per level before the row.
  level?: number;
  // A tree item with children: the caret to fold it (aria-expanded).
  expanded?: boolean;
  onToggle?: () => void;
  // A tree item without children: keeps the caret's room, so the titles of
  // a level line up.
  leaf?: boolean;
  // A dimmed row (an archived page, a day without content).
  muted?: boolean;
  disabled?: boolean;
  className?: string;
  // The tooltip of the row (a title that is cut short).
  tooltip?: string;
};

export function ListRow({
  title,
  icon,
  subtitle,
  count,
  actions,
  active = false,
  current = "page",
  href,
  onClick,
  level = 0,
  expanded,
  onToggle,
  leaf = false,
  muted = false,
  disabled = false,
  className,
  tooltip,
}: ListRowProps) {
  const t = useT();
  const body = (
    <>
      {icon && (
        <span className="ui-list-row-icon" aria-hidden>
          {icon}
        </span>
      )}
      <span className="ui-list-row-text">
        <span className="ui-list-row-title">{title}</span>
        {subtitle && <span className="ui-list-row-subtitle">{subtitle}</span>}
      </span>
      {typeof count === "number" ? <CountBadge count={count} /> : count}
    </>
  );
  const shared = {
    className: "ui-list-row-main",
    "aria-current": active ? current : undefined,
    title: tooltip,
    onClick,
  } as const;
  return (
    <div
      className={cx("ui-list-row", subtitle !== undefined && "ui-list-row-two-lines", className)}
      data-active={active || undefined}
      data-muted={muted || undefined}
    >
      {Array.from({ length: Math.max(0, level) }, (_, i) => (
        <span key={i} className="ui-list-row-guide" aria-hidden />
      ))}
      {onToggle ? (
        <button
          type="button"
          className="ui-list-row-toggle"
          aria-expanded={!!expanded}
          aria-label={expanded ? t("Einklappen", "Collapse") : t("Aufklappen", "Expand")}
          onClick={onToggle}
        >
          <CaretRight aria-hidden />
        </button>
      ) : (
        leaf && <span className="ui-list-row-toggle-space" aria-hidden />
      )}
      {href !== undefined && !disabled ? (
        <a {...shared} href={href}>
          {body}
        </a>
      ) : (
        <button {...shared} type="button" disabled={disabled}>
          {body}
        </button>
      )}
      {actions && <span className="ui-list-row-actions">{actions}</span>}
    </div>
  );
}

export type SectionHeaderProps = {
  label: ReactNode;
  // Buttons at the end ("+", "…"): IconButtons of size "sm".
  actions?: ReactNode;
  // With onToggle the label folds the section (aria-expanded).
  collapsed?: boolean;
  onToggle?: () => void;
  // The id of what the toggle folds (aria-controls).
  controls?: string;
  className?: string;
};

export function SectionHeader({ label, actions, collapsed = false, onToggle, controls, className }: SectionHeaderProps) {
  return (
    <div className={cx("ui-section-header", className)} data-collapsed={(onToggle && collapsed) || undefined}>
      {onToggle ? (
        <button type="button" className="ui-section-header-label" aria-expanded={!collapsed} aria-controls={controls} onClick={onToggle}>
          <span className="ui-section-header-text">{label}</span>
          <CaretRight className="ui-section-header-caret" aria-hidden />
        </button>
      ) : (
        <span className="ui-section-header-label">
          <span className="ui-section-header-text">{label}</span>
        </span>
      )}
      {actions && <span className="ui-section-header-actions">{actions}</span>}
    </div>
  );
}
