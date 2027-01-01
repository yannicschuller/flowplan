"use client";
// The board's menus, panels and cards on a phone: the sheet of every dialog
// (components/ui.tsx), with their name as its title.
import type { ComponentProps, KeyboardEventHandler, ReactNode, Ref, SyntheticEvent } from "react";
import { usingKeyboard } from "../input-modality";
import { focusMenu } from "../menu-keys";
import { Modal, SHEET_MEDIA } from "../ui";
import { useMedia } from "../use-media";

export const useBoardSheet = () => useMedia(SHEET_MEDIA);

// Keys, pasted text and files in the sheet are not the board's: React hands
// them on to where the sheet was opened, and Delete would remove the selected
// element. Presses go on: the dialog needs them to close on one beside it.
const own = (event: SyntheticEvent) => event.stopPropagation();

export function BoardSheet(props: Omit<ComponentProps<typeof Modal>, "open">) {
  return (
    <span hidden onKeyDown={own} onKeyUp={own} onCopy={own} onPaste={own} onDrop={own} onDragOver={own}>
      <Modal open {...props} />
    </span>
  );
}

// The menu or popover of one of the style bar's buttons, hung from the bar.
// `panel`: its place and its keys there; `keepFocus`: a text is being edited,
// and the caret stays in it.
export function BarMenu({
  label,
  role = "dialog",
  className = "",
  panel,
  keepFocus = false,
  onClose,
  children,
}: {
  label: string;
  role?: "dialog" | "menu";
  className?: string;
  panel: { ref: Ref<HTMLElement>; onKeyDown: KeyboardEventHandler<HTMLElement> };
  keepFocus?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const sheet = useBoardSheet();
  const look = `wb-arrange-menu ${className}`.trim();
  const focus = (event: Event) => {
    const menu = role === "menu" && usingKeyboard();
    if (keepFocus || menu) event.preventDefault();
    // Its first entry, as in the floating menu: the arrow keys go on from there.
    if (menu) focusMenu(event.currentTarget as Element);
  };
  if (sheet)
    return (
      <BoardSheet title={label} onClose={onClose} className="wb-menu-sheet" onOpenAutoFocus={focus}>
        <div className={look} {...(role === "menu" ? { role, "aria-label": label, onKeyDown: panel.onKeyDown } : {})}>
          {children}
        </div>
      </BoardSheet>
    );
  return (
    <span {...panel} className={look} role={role} aria-label={label}>
      {children}
    </span>
  );
}

// A facilitation tool's setup: a panel beside the board, which stays open
// while people work on it. `heading` where it says less than the name.
export function BoardPanel({ label, heading = label, onClose, children }: { label: string; heading?: string; onClose: () => void; children: ReactNode }) {
  const sheet = useBoardSheet();
  if (sheet)
    return (
      <BoardSheet title={label} onClose={onClose} className="wb-panel-sheet">
        <div className="wb-panel">{children}</div>
      </BoardSheet>
    );
  return (
    <div className="wb-panel" role="dialog" aria-label={label} onPointerDown={(e) => e.stopPropagation()}>
      <strong>{heading}</strong>
      {children}
    </div>
  );
}
