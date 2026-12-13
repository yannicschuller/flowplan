"use client";
// A property of an opened record, compact (#519): the value as text or
// chips – muted „Leer“ when there is none – on a button named „Stage:
// InProgress, ändern“. A click, Enter or Space opens the editor that used
// to stand open in the record: a panel below the value (a bottom sheet on
// phones, modules/ui/ui/meeting-popover.tsx). Escape closes it and returns the
// focus to the value; a click elsewhere or Tab past its last control
// closes it as well (in the panel's own dialog: the sheet, its ✕). Plain fields save as they did, on leaving them.
// Links (a web address, a file) stay links beside the button.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { CaretRight, PencilSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { AnchoredPopover } from "@/modules/ui/ui/meeting-popover";

// The field to type in comes first; else any control.
const FIELD = 'input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="file"]), textarea:not([disabled]), [contenteditable="true"]';
const FOCUSABLE =
  'input:not([disabled]):not([type="hidden"]), [contenteditable="true"], textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function RecordPropertyValue({
  name,
  text,
  display,
  links,
  wide = false,
  emptyText,
  editor,
  autoOpen = false,
}: {
  // Opens its panel as soon as it is shown: a row just added from another
  // property's panel (the recurrence from the date's, #521).
  autoOpen?: boolean;
  // What an empty value says (default „Leer“).
  emptyText?: string;
  // The property's name: the panel's title and the start of the button's.
  name: string;
  // The value as words for the button's name ("" when empty).
  text: string;
  // The value as shown (chips, text); null when empty.
  display: ReactNode;
  // Links that open (a web address, files): beside the button, which then
  // only shows a pencil.
  links?: ReactNode;
  // A wider panel (relations, files, formatted text).
  wide?: boolean;
  // The editor; `done` closes the panel and returns the focus, `leave`
  // closes it for a panel that opens next.
  editor: (done: () => void, leave: () => void) => ReactNode;
}) {
  const t = useT();
  const [panel, setPanel] = useState<{ anchor: HTMLSpanElement; trigger: HTMLButtonElement } | null>(null);
  const open = !!panel;
  const button = useRef<HTMLButtonElement>(null);
  const [initiallyOpen] = useState(autoOpen);
  const mount = useCallback((anchor: HTMLSpanElement | null) => {
    if (initiallyOpen && anchor && button.current) setPanel({ anchor, trigger: button.current });
  }, [initiallyOpen]);
  // On phones the panel becomes a sheet
  // after its first render, with a new element.
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  // Fields that save when they lose the focus save before the panel goes.
  const close = useCallback((refocus: boolean) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && bodyEl?.contains(active)) active.blur();
    setPanel(null);
    if (refocus) requestAnimationFrame(() => {
      if (panel?.trigger.isConnected) panel.trigger.focus({ preventScroll: true });
    });
  }, [bodyEl, panel]);
  // Opening: a field of the editor takes the focus at once, so typing
  // right after the click lands there (a search that focuses itself keeps
  // it) – once more after a frame, should the sheet's dialog have taken it.
  // A control that goes away (a removed file's ✕) leaves the focus in the
  // panel, so Escape still closes only the panel.
  useSubscription(() => {
    if (!open || !bodyEl) return () => {};
    // A field marked data-no-autofocus (an option search on a touch screen,
    // #625: the keyboard would cover its list) waits for a tap; the panel
    // itself holds the focus meanwhile.
    const focus = () => {
      const el = bodyEl;
      const active = document.activeElement;
      if (!el || (el.contains(active) && !active?.hasAttribute("data-no-autofocus"))) return;
      const field = el.querySelector<HTMLElement>(FIELD);
      (field?.hasAttribute("data-no-autofocus") ? el : field || el.querySelector<HTMLElement>(FOCUSABLE) || el).focus({ preventScroll: true });
    };
    focus();
    const frame = requestAnimationFrame(focus);
    const el = bodyEl;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      // Gone to the page, or to the record's dialog (its focus trap catches
      // a removed or disabled control).
      if (!active || active === document.body || (active.getAttribute("role") === "dialog" && active.contains(el) && active !== el.closest('[role="dialog"]')))
        el.focus({ preventScroll: true });
    });
    observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    // Escape with the focus lost to the page or the record's dialog all the
    // same (a control disabled while it saves): the panel closes, not the
    // record. Heard on the window, before the dialogs on the document.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const active = document.activeElement;
      const lost = !active || active === document.body || (active.getAttribute("role") === "dialog" && active.contains(el) && active !== el.closest('[role="dialog"]'));
      if (!lost) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    window.addEventListener("keydown", key, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("keydown", key, true);
    };
  }, [open, bodyEl, close]);
  const empty = !text;
  const shown = text || emptyText || t("leer", "empty");
  const label = t(`${name}: ${shown}, ändern`, `${name}: ${shown}, change`);
  return (
    <span ref={mount} className={`record-value-wrap${links && !empty ? " with-links" : ""}`} data-wide={wide || undefined}>
      {!empty && links}
      <button
        ref={button}
        type="button"
        className={`record-value box-border m-[0] [line-height:1.5]${links && !empty ? " record-value-pencil" : ""}`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          if (open) close(false);
          else if (event.currentTarget.parentElement) setPanel({ anchor: event.currentTarget.parentElement, trigger: event.currentTarget });
        }}
      >
        {links && !empty ? (
          <PencilSimple size={13} aria-hidden />
        ) : empty ? (
          <span className="record-value-empty">{emptyText || t("Leer", "Empty")}</span>
        ) : (
          display
        )}
        {/* Only the full-screen record on phones shows it (#992,
            app/database-phone.css): the row opens a sheet. */}
        <CaretRight size={14} className="record-value-chevron" aria-hidden />
      </button>
      {panel && (
        <AnchoredPopover
          anchor={panel.anchor}
          focusBack={panel.trigger}
          label={t(`${name} ändern`, `Change ${name}`)}
          className={`record-value-popover${wide ? " wide" : ""}`}
          onClose={(reason) => close(reason === "escape")}
        >
          <div
            ref={setBodyEl}
            className="record-value-editor"
            tabIndex={-1}
            // Tab past the last control (or Shift+Tab before the first):
            // the panel closes; lists of its fields count as inside.
            onBlur={(e) => {
              const to = e.relatedTarget;
              const dialog = e.currentTarget.closest('[role="dialog"]');
              if (!(to instanceof Element) || dialog?.contains(to) || to.closest(".fp-select-list")) return;
              if (to === panel.trigger) return;
              close(false);
            }}
          >
            {editor(
              () => close(true),
              () => close(false),
            )}
          </div>
        </AnchoredPopover>
      )}
    </span>
  );
}
