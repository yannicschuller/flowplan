"use client";
// A panel beside the grid (on phones: over its lower half) for things that
// take more than a menu. The grid stays usable, e.g. to choose cells.
import { cloneElement, useId, useMemo, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { areaName, areaOf, LAST_COLUMN, LAST_ROW, type Area } from "./refs";
import { Terms } from "./terms";
import type { SheetView } from "./view";

export type Shown = "rules" | "list" | "database" | "chart";

// What every form in a panel is made of: its fields are as high as each
// other, inputs and Selects alike, and take their text from around them.
const CAPTION = "text-sm font-medium text-secondary-text",
  ROW_TEXT = "text-md font-normal text-foreground tasks-field-touch:text-field";
export const FORM = "display-grid gap-3",
  CONTROL = "h-(--control-md) py-0 tasks-field-touch:h-11";

// Whoever opens it, or goes on to its next page, reads on from here.
const arrive = (head: HTMLHeadingElement | null) => head?.focus({ preventScroll: true });
export function Panel({ title, back, close, children, foot }: { title: string; back?: () => void; close: () => void; children: ReactNode; foot?: ReactNode }) {
  const t = useT();
  return (
    <aside
      className="flex min-h-0 w-80 flex-none flex-col border-s border-border bg-background text-md max-phone:absolute max-phone:inset-x-0 max-phone:bottom-0 max-phone:z-4 max-phone:max-h-3/5 max-phone:w-auto max-phone:rounded-t-(--radius-lg) max-phone:border-s-0 max-phone:border-t max-phone:shadow-raised"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        (back ?? close)();
      }}
    >
      <header className={`flex flex-none items-center gap-1 py-2 pe-2 ${back ? "ps-2" : "ps-4"}`}>
        {back && <IconButton size="sm" className="tasks-field-touch:size-11" icon={<ArrowLeft />} label={t("Zurück", "Back")} onClick={back} />}
        <h2 key={title} ref={arrive} tabIndex={-1} className="m-0 flex-1 text-base font-semibold outline-none">
          {title}
        </h2>
        <IconButton size="sm" className="tasks-field-touch:size-11" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">{children}</div>
      {foot && <footer className="flex flex-none justify-end gap-2 border-t border-border px-4 py-3 tasks-field-touch:*:h-11">{foot}</footer>}
    </aside>
  );
}
export const Note = ({ children }: { children: ReactNode }) => <p className="m-0 mb-3 text-secondary-text">{children}</p>;
export function Field({ label, hint, wrong, children }: { label: string; hint?: string; wrong?: string | false; children: ReactElement<{ className?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }> }) {
  const id = useId(),
    more = wrong || hint;
  return (
    <div className="display-grid min-w-0 gap-1">
      <label className={`m-0 display-grid min-w-0 gap-1 ${ROW_TEXT}`}>
        <span className={CAPTION}>{label}</span>
        {cloneElement(children, { className: children.type === "textarea" ? undefined : CONTROL, "aria-describedby": more ? id : undefined, "aria-invalid": wrong ? true : undefined })}
      </label>
      {more && (
        <small id={id} className="data-wrong:text-danger" data-wrong={wrong ? "" : undefined} role={wrong ? "alert" : undefined}>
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
    <label className="m-0 flex flex-row items-start gap-2 leading-snug font-normal tasks-field-touch:min-h-11 tasks-field-touch:items-center">
      <input type="checkbox" className="m-0 mt-0.5 tasks-field-touch:mt-0" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// Several fields under one name.
export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 display-grid min-w-0 gap-3 border-0 p-0">
      <legend className={`mb-1 p-0 ${CAPTION}`}>{label}</legend>
      {children}
    </fieldset>
  );
}
// Fields side by side; `label` says what they are together.
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`flex items-center gap-2 ${ROW_TEXT}`}>
      {children}
    </div>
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
// What a Select says was chosen, as one of what it offers.
export const chosenOf = <T extends string>(offered: readonly T[], value: string, otherwise: T): T => offered.find((one) => one === value) ?? otherwise;
// The formulas of a form, for as long as it is open.
export function useTerms(view: SheetView): Terms {
  const terms = useMemo(() => new Terms(view), [view]);
  useSubscription(() => terms.lend(), [terms]);
  return terms;
}
// The cells something is for: those selected, until somebody types others.
export function useAreas(view: SheetView, fixed?: Area[]) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const [text, setText] = useState(fixed ? shortNames(fixed) : null);
  const shown = text ?? shortName(view.selection().a);
  return { text: shown, setText, areas: areasOf(shown), chosen: () => setText(shortName(view.selection().a)) };
}
