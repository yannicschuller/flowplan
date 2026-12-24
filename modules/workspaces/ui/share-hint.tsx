"use client";
// A small (i) beside a label in the share dialog: the longer explanation
// shows as a tooltip on hover, focus or tap and is the button's accessible
// description all the time, so screen readers read it with the label.
import { Info } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useT } from "@/modules/i18n/ui/i18n";

export function Hint({ text }: { text: string }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  // Escape closes the tooltip first, the dialog only after that: this
  // listener on the window runs before the dialog's own on the document.
  useEventListener(open ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  }, true);
  return (
    <>
      <button
        type="button"
        className="sh-hint relative inline-flex items-center justify-center w-fixed-22 h-fixed-22 p-[0]"
        aria-label={t("Erklärung", "Explanation")}
        aria-describedby={id}
        aria-expanded={open}
        data-open={open || undefined}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        <Info aria-hidden />
      </button>
      <span role="tooltip" id={id} className="sh-tip absolute z-30 top-[calc(100%+theme(--spacing-fixed-4))] [inset-inline-start:0] w-[min(theme(--spacing-fixed-320),100%)] p-[theme(--spacing-fixed-9)_theme(--spacing-fixed-11)] rounded-[theme(--spacing-fixed-8)] [background:var(--text)] text-background [font-size:var(--text-sm)] [font-weight:450] [line-height:1.45] text-start whitespace-normal shadow-raised pointer-events-none" hidden={!open}>
        {text}
      </span>
    </>
  );
}
