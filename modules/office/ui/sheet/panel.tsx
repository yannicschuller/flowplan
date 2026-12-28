"use client";
// A panel beside the grid (on phones: over its lower half) for things that
// take more than a menu. The grid stays usable, e.g. to choose cells.
import { cloneElement, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { areaName, areaOf, LAST_COLUMN, LAST_ROW, type Area } from "./refs";
import type { SheetView } from "./view";

export type Shown = "rules" | "list" | "database" | "chart";

export function Panel({ title, back, close, children, foot }: { title: string; back?: () => void; close: () => void; children: ReactNode; foot?: ReactNode }) {
  const t = useT(),
    head = useRef<HTMLHeadingElement>(null);
  // Whoever opens it, or goes on to its next page, reads on from here.
  useEffect(() => head.current?.focus({ preventScroll: true }), [title]);
  return (
    <aside
      className="sheet-panel"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        (back ?? close)();
      }}
    >
      <header>
        {back && <IconButton size="sm" icon={<ArrowLeft />} label={t("Zurück", "Back")} onClick={back} />}
        <h2 ref={head} tabIndex={-1}>
          {title}
        </h2>
        <IconButton size="sm" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      <div className="sheet-panel-body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </aside>
  );
}
export function Field({ label, hint, wrong, children }: { label: string; hint?: string; wrong?: string | false; children: ReactElement<{ "aria-describedby"?: string; "aria-invalid"?: boolean }> }) {
  const id = useId(),
    more = wrong || hint;
  return (
    <div className="sheet-field">
      <label>
        <span>{label}</span>
        {cloneElement(children, { "aria-describedby": more ? id : undefined, "aria-invalid": wrong ? true : undefined })}
      </label>
      {more && (
        <small id={id} data-wrong={wrong ? "" : undefined} role={wrong ? "alert" : undefined}>
          {more}
        </small>
      )}
    </div>
  );
}
// After an attempt to save: to the first field that is not right.
export const showWrong = (form: HTMLElement | null) =>
  requestAnimationFrame(() => {
    form?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    form?.querySelector("small[data-wrong]")?.scrollIntoView({ block: "nearest" });
  });
export function Tick({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="sheet-tick">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// "B:B", "3:5" as people write whole columns and rows.
export const shortName = (a: Area) => areaName(a).replace(/^([A-Z]+)1:([A-Z]+)1048576$/, "$1:$2").replace(/^A(\d+):XFD(\d+)$/, "$1:$2");
export const shortNames = (areas: Area[]) => areas.map(shortName).join(", ");
export function areasOf(text: string): Area[] | null {
  const out: Area[] = [];
  for (const one of text.trim().split(/[\s,;]+/)) {
    const a = areaOf(one);
    if (!a || a[2] > LAST_ROW || a[3] > LAST_COLUMN) return null;
    out.push(a);
  }
  return out.length ? out : null;
}
// The cells something is for: those selected, until somebody types others.
export function useAreas(view: SheetView, fixed?: Area[]) {
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const [text, setText] = useState(fixed ? shortNames(fixed) : null);
  const shown = text ?? shortName(view.selection().a);
  return { text: shown, setText, areas: areasOf(shown), chosen: () => setText(shortName(view.selection().a)) };
}
