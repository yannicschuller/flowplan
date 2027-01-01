"use client";
// The shared controls (#1354, step 2): one button, icon button, chip and
// count badge, so the same element looks the same in every area. Styles in
// app/ui-kit.css; sizes and corners from the scale tokens. UI text only
// through props – the caller translates it.
import { CaretDown, CircleNotch, X } from "@phosphor-icons/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useKeyboardHints } from "@/lib/keyboard-hints";

export type ControlSize = "sm" | "md" | "lg";
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type NativeButton = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">;

export type ButtonProps = NativeButton & {
  variant?: ButtonVariant;
  size?: ControlSize;
  // An icon before the label (a Phosphor icon; the CSS sizes it).
  icon?: ReactNode;
  // A keyboard shortcut after the label ("⌘K"), hidden on touch screens
  // like every <kbd> (app/globals.css, data-keyboard-hints).
  shortcut?: string;
  // Busy: a spinner instead of the icon, not pressable, aria-busy.
  loading?: boolean;
  children?: ReactNode;
};

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  shortcut,
  loading = false,
  disabled,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx("ui-button", `ui-button-${variant}`, `ui-size-${size}`, className)}
    >
      {loading ? <CircleNotch className="spin" aria-hidden /> : icon}
      {children !== undefined && children !== null && <span className="ui-button-label">{children}</span>}
      {shortcut && <kbd className="ui-button-kbd">{shortcut}</kbd>}
    </button>
  );
}

export type IconButtonProps = Omit<NativeButton, "aria-label" | "title"> & {
  // Required: the button's name for screen readers and its tooltip.
  label: string;
  icon: ReactNode;
  size?: ControlSize;
  // A toggle (aria-pressed): true shows it pressed; leave it out for a
  // plain action.
  pressed?: boolean;
  // Marked without being a toggle (the open menu's "⋯", the current tool).
  active?: boolean;
  // Its key ("Mod+B", "R"): in the tooltip where there is a keyboard, never
  // in the name.
  shortcut?: string;
};

export function IconButton({ label, icon, size = "md", pressed, active = false, shortcut, type = "button", className, ...rest }: IconButtonProps) {
  const keyHints = useKeyboardHints();
  return (
    <button
      aria-keyshortcuts={shortcut && keyHints.aria(shortcut)}
      {...rest}
      type={type}
      aria-label={label}
      title={shortcut ? label + keyHints.suffix(shortcut) : label}
      aria-pressed={pressed}
      data-active={active || pressed || undefined}
      className={cx("ui-icon-button", `ui-size-${size}`, className)}
    >
      {icon}
    </button>
  );
}

type ChipBase = {
  children: ReactNode;
  icon?: ReactNode;
  // A caret after the label: the chip opens a menu or popover.
  caret?: boolean;
  // A filter or toggle that is on (aria-pressed when the chip is pressable).
  pressed?: boolean;
  onClick?: () => void;
  // The chip's open popover (aria-expanded on the chip's button).
  expanded?: boolean;
  title?: string;
  className?: string;
  disabled?: boolean;
};
// Removable chips name their × themselves ("Filter entfernen", "Remove tag
// Design"): the label is required with onRemove.
export type ChipProps = ChipBase & ({ onRemove?: undefined; removeLabel?: undefined } | { onRemove: () => void; removeLabel: string });

export function Chip({ children, icon, caret, pressed, onClick, expanded, title, className, disabled, onRemove, removeLabel }: ChipProps) {
  const content = (
    <>
      {icon}
      <span className="ui-chip-label">{children}</span>
      {caret && <CaretDown className="ui-chip-caret" aria-hidden />}
    </>
  );
  const on = pressed || undefined;
  const pressable = onClick !== undefined;
  // Without ×, the chip is one element: a button when it does something.
  if (!onRemove)
    return pressable ? (
      <button
        type="button"
        className={cx("ui-chip", className)}
        data-pressed={on}
        aria-pressed={caret ? undefined : pressed}
        aria-expanded={expanded}
        title={title}
        disabled={disabled}
        onClick={onClick}
      >
        {content}
      </button>
    ) : (
      <span className={cx("ui-chip", className)} data-pressed={on} title={title}>
        {content}
      </span>
    );
  // With ×: two buttons side by side in one pill (a button in a button is
  // not allowed).
  return (
    <span className={cx("ui-chip", "ui-chip-removable", className)} data-pressed={on}>
      {pressable ? (
        <button
          type="button"
          className="ui-chip-main"
          aria-pressed={caret ? undefined : pressed}
          aria-expanded={expanded}
          title={title}
          disabled={disabled}
          onClick={onClick}
        >
          {content}
        </button>
      ) : (
        <span className="ui-chip-main" title={title}>
          {content}
        </span>
      )}
      <button type="button" className="ui-chip-remove" aria-label={removeLabel} title={removeLabel} disabled={disabled} onClick={onRemove}>
        <X aria-hidden />
      </button>
    </span>
  );
}

export type CountBadgeProps = {
  count: number;
  // Calls for attention (unread in the inbox): a filled pill in the accent
  // instead of the quiet number.
  emphasis?: boolean;
  // Larger counts show as "99+".
  max?: number;
  // 0 shows nothing unless this is set.
  showZero?: boolean;
  // What the number counts, for the tooltip ("3 unread").
  title?: string;
  // What the number counts, read out instead of the bare number ("3
  // unread"): the number is hidden from screen readers then, the label is
  // read in its place (and is the tooltip unless `title` is given).
  label?: string;
  // The name of what it stands in says the number already (a row with an
  // aria-label): hidden from screen readers.
  named?: boolean;
  className?: string;
};

export function CountBadge({ count, emphasis = false, max = 99, showZero = false, title, label, named, className }: CountBadgeProps) {
  if (!count && !showZero) return null;
  const shown = count > max ? `${max}+` : count;
  return (
    <span className={cx("ui-count", emphasis && "ui-count-emphasis", className)} title={title ?? label} aria-hidden={named || undefined}>
      {label ? (
        <>
          <span aria-hidden>{shown}</span>
          <span className="sr-only">{label}</span>
        </>
      ) : (
        shown
      )}
    </span>
  );
}
