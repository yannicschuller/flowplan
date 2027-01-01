"use client";
// A button of the toolbar with a menu, and what the menus have in common.
import type { ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { CaretDown, Check } from "@phosphor-icons/react";
import { MenuShortcut } from "../../context-menu";
import { MenuContent } from "../../menu-sheet";
import { safeCollisionPadding } from "../../safe-area";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import type { DocView } from "./view";

export type Run = (act: (view: DocView) => unknown, focus?: boolean) => void;

// The caret (and on phones the keyboard) stays where it is.
export const keepCaret = (event: { preventDefault: () => void }) => event.preventDefault();

// After a dialog; not on a phone, where it would bring up the keyboard.
export const backToText = (view: DocView) => (event: Event) => {
  event.preventDefault();
  if (!window.matchMedia("(pointer: coarse)").matches) view.core().view.focus();
};

export function Menu({ label, shortcut = "", icon, disabled, active, children, wide, open, onOpenChange }: { label: string; shortcut?: string; icon: ReactNode; disabled: boolean; active?: boolean; children: ReactNode; wide?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const keyHints = useKeyboardHints();
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <Dropdown.Trigger asChild disabled={disabled}>
        <button type="button" className="ui-icon-button ui-size-md office-doc-menu" aria-label={label} aria-keyshortcuts={keyHints.aria(shortcut) || undefined} title={label + keyHints.suffix(shortcut)} data-active={active || undefined}>
          {icon}
          <CaretDown className="office-doc-caret" aria-hidden />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        {/* The focus goes back to the text, not to the button (run()). */}
        <MenuContent className={`dropdown office-doc-dropdown${wide ? " office-doc-dropdown-wide" : ""}`} aria-label={label} align="start" sideOffset={4} collisionPadding={safeCollisionPadding()} onCloseAutoFocus={(event) => event.preventDefault()}>
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
// With `checked` (also false) one of several choices.
export const Item = ({ icon, children, checked, shortcut, disabled, danger, onSelect }: { icon?: ReactNode; children: ReactNode; checked?: boolean; shortcut?: string; disabled?: boolean; danger?: boolean; onSelect: () => void }) => (
  <Dropdown.Item className={`dropdown-item${danger ? " danger" : ""}`} {...(checked === undefined ? {} : { role: "menuitemradio", "aria-checked": checked })} disabled={disabled} onSelect={onSelect}>
    {icon}
    <span>{children}</span>
    {shortcut && <MenuShortcut combo={shortcut} />}
    {checked && <Check className="office-doc-check" data-state="checked" aria-hidden />}
  </Dropdown.Item>
);
