"use client";
// Empty states and dialog headings (#1354, step 2). DialogHeader draws the
// markup of the shared Modal's heading (components/ui.tsx, .modal-heading
// in app/globals.css), so dialogs that build their own can switch to it
// without a visual change; the Modal itself passes Radix's Title and Close
// as `titleAs` and `closeAs`. UI text only through props.
import { X } from "@phosphor-icons/react";
import type { ElementType, ReactNode } from "react";
import { useT } from "../i18n";
import { SHEET_HANDLE } from "../sheet-drag";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export type EmptyStateProps = {
  // A Phosphor icon; drawn large and quiet, hidden from screen readers.
  icon?: ReactNode;
  title: ReactNode;
  // One line that says what to do.
  text?: ReactNode;
  // A Button (or two) below the text.
  action?: ReactNode;
  // "sm" in panels, popovers and the sidebar; "md" fills a page.
  size?: "sm" | "md";
  // "status" when it replaces content that was there (a deleted record).
  role?: "status" | "alert";
  className?: string;
};

export function EmptyState({ icon, title, text, action, size = "md", role, className }: EmptyStateProps) {
  return (
    <div className={cx("ui-empty-state", size === "sm" && "ui-empty-state-sm", className)} role={role}>
      {icon && (
        <span className="ui-empty-state-icon" aria-hidden>
          {icon}
        </span>
      )}
      <h2 className="ui-empty-state-title">{title}</h2>
      {text && <p className="ui-empty-state-text">{text}</p>}
      {action && <div className="ui-empty-state-action">{action}</div>}
    </div>
  );
}

export type DialogHeaderProps = {
  title: ReactNode;
  // Quieter words after the title ("Blatt 3"); the full text as tooltip.
  subtitle?: string;
  // Buttons before the close button (.modal-heading-actions).
  actions?: ReactNode;
  // Closes the dialog. With `closeAs` (Radix's Dialog.Close) the element
  // closes it itself.
  onClose?: () => void;
  // The close button's name (default "Schließen" / "Close").
  closeLabel?: string;
  // The content has scrolled under the sticky heading: a line below it.
  stuck?: boolean;
  // The title's element: "h2", or Radix's Dialog.Title.
  titleAs?: ElementType;
  // The close button's element: "button", or Radix's Dialog.Close.
  closeAs?: ElementType;
  className?: string;
};

export function DialogHeader({ title, subtitle, actions, onClose, closeLabel, stuck = false, titleAs: Title = "h2", closeAs, className }: DialogHeaderProps) {
  const t = useT();
  const Close = closeAs ?? "button";
  const label = closeLabel ?? t("Schließen", "Close");
  return (
    <div className={cx("modal-heading", className)} data-stuck={stuck || undefined}>
      <Title>
        {subtitle ? <span className="modal-title">{title}</span> : title}
        {subtitle && (
          <span className="modal-subtitle" title={subtitle}>
            {subtitle}
          </span>
        )}
      </Title>
      {(onClose || closeAs) && (
        <Close {...(closeAs ? {} : { type: "button" })} className="icon-button" aria-label={label} onClick={onClose}>
          <X size={20} />
        </Close>
      )}
      {/* After the close button in the DOM, so opening focuses that one
          first; CSS puts the actions in front of it (as in the Modal). */}
      {actions && <div className="modal-heading-actions">{actions}</div>}
    </div>
  );
}

// A bottom sheet's heading: the grab handle (components/sheet-drag.ts,
// shown up to 600 px in a .modal-sheet) above the dialog heading.
export function SheetHeader(props: DialogHeaderProps) {
  return (
    <>
      <div className={SHEET_HANDLE} aria-hidden />
      <DialogHeader {...props} />
    </>
  );
}
