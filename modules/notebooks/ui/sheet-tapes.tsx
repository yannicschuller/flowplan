"use client";
// Tape on a sheet (#814, modules/notebooks/notebook-organize-model.ts NotebookTape):
// strips that cover parts of the handwriting. A tap on one reveals what is
// under it (the strip turns see-through), another tap covers it again –
// each viewer's own state, never saved. Strips take taps while no writing
// tool is in hand (`active`: who only reads, the lasso, the laser pointer)
// and always with the tape tool.
// With the tape tool (`taping`, editors): drag over the sheet to stick a
// new strip, tap one to select it, Delete (or its ×) peels it off. Places
// and sizes are CSS custom properties set from script (strict CSP), in
// percent of the sheet.
import { useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { PageSize } from "@/modules/shared/ink/coords";
import { MIN_TAPE, tapeId, type NotebookTape, type TapeColor } from "@/modules/notebooks/notebook-organize-model";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

type Box = { x: number; y: number; w: number; h: number };
type Draft = { pointer: number; x: number; y: number; box: Box | null };

// The strip's box on its sheet, in percent.
function place(el: HTMLElement | null, box: Box, size: PageSize) {
  if (!el) return;
  el.style.setProperty("--tape-x", `${(box.x / (size.width || 1)) * 100}%`);
  el.style.setProperty("--tape-y", `${(box.y / (size.height || 1)) * 100}%`);
  el.style.setProperty("--tape-w", `${(box.w / (size.width || 1)) * 100}%`);
  el.style.setProperty("--tape-h", `${(box.h / (size.height || 1)) * 100}%`);
}

export function SheetTapes({
  tapes,
  size,
  revealed,
  active,
  taping,
  color,
  sheetNumber,
  onToggle,
  onChange,
}: {
  tapes: NotebookTape[];
  size: PageSize;
  revealed: ReadonlySet<string>;
  active: boolean;
  taping: boolean;
  color: TapeColor;
  sheetNumber: number;
  onToggle: (id: string) => void;
  onChange?: (tapes: NotebookTape[]) => void;
}) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  if (!tapes.length && !taping) return null;
  // A point of the pointer in the sheet's points.
  const at = (event: React.PointerEvent) => {
    const rect = root.current!.getBoundingClientRect();
    const scale = rect.width / (size.width || 1);
    return { x: Math.max(0, Math.min(size.width, (event.clientX - rect.left) / scale)), y: Math.max(0, Math.min(size.height, (event.clientY - rect.top) / scale)) };
  };
  const down = (event: React.PointerEvent) => {
    if (!taping || !onChange || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (event.target instanceof Element && event.target.closest(".notebook-tape")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const p = at(event);
    setSelected(null);
    setDraft({ pointer: event.pointerId, x: p.x, y: p.y, box: null });
  };
  const move = (event: React.PointerEvent) => {
    if (!draft || draft.pointer !== event.pointerId) return;
    const p = at(event);
    setDraft({ ...draft, box: { x: Math.min(draft.x, p.x), y: Math.min(draft.y, p.y), w: Math.abs(p.x - draft.x), h: Math.abs(p.y - draft.y) } });
  };
  const up = (event: React.PointerEvent) => {
    if (!draft || draft.pointer !== event.pointerId) return;
    const box = draft.box;
    setDraft(null);
    if (!box || box.w < MIN_TAPE || box.h < MIN_TAPE || !onChange) return;
    const tape: NotebookTape = { id: tapeId(), ...box, ...(color !== "blue" && { color }) };
    onChange([...tapes, tape]);
  };
  const remove = (id: string) => {
    setSelected(null);
    onChange?.(tapes.filter((tape) => tape.id !== id));
  };
  const takes = active || taping;
  return (
    <div
      ref={root}
      className={`notebook-tapes absolute inset-[0] ink-ui${taping ? " is-taping" : ""}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDraft(null)}
      aria-label={taping ? t(`Klebeband auf Blatt ${sheetNumber}: ziehen, um einen Streifen aufzukleben`, `Tape on sheet ${sheetNumber}: drag to stick a strip`) : undefined}
      role={taping ? "group" : undefined}
    >
      {tapes.map((tape, i) => {
        const open = revealed.has(tape.id);
        const label = open ? t(`Klebeband ${i + 1} verdecken`, `Cover tape ${i + 1}`) : t(`Klebeband ${i + 1} aufdecken`, `Reveal tape ${i + 1}`);
        return (
          <span key={tape.id} className={`notebook-tape-slot absolute left-(--tape-x) top-(--tape-y) w-(--tape-w) h-[var(--tape-h)]${selected === tape.id && taping ? " is-selected" : ""}`} ref={(el) => place(el, tape, size)}>
            <button
              type="button"
              className={`notebook-tape tape-${tape.color || "blue"}${open ? " is-revealed" : ""}${takes ? " is-active" : ""}`}
              aria-pressed={open}
              aria-label={taping ? t(`Klebeband ${i + 1} auswählen`, `Select tape ${i + 1}`) : label}
              title={taping ? undefined : label}
              tabIndex={takes ? 0 : -1}
              onClick={() => (taping ? setSelected(selected === tape.id ? null : tape.id) : onToggle(tape.id))}
              onKeyDown={(e) => {
                if (taping && (e.key === "Delete" || e.key === "Backspace")) {
                  e.preventDefault();
                  e.stopPropagation();
                  remove(tape.id);
                }
              }}
            />
            {taping && selected === tape.id && (
              <button type="button" className="notebook-tape-remove absolute -top-fixed-11 -right-fixed-11 flex items-center justify-center w-fixed-22 h-fixed-22 pointer-events-auto" aria-label={t(`Klebeband ${i + 1} abziehen`, `Peel off tape ${i + 1}`)} title={t("Abziehen", "Peel off") + keyHints.suffix("Delete")} onClick={() => remove(tape.id)}>
                <X size={13} weight="bold" />
              </button>
            )}
          </span>
        );
      })}
      {draft?.box && <span className={`notebook-tape-slot absolute left-(--tape-x) top-(--tape-y) w-(--tape-w) h-(--tape-h) is-draft`} ref={(el) => place(el, draft.box!, size)}><span className={`notebook-tape tape-${color}`} /></span>}
    </div>
  );
}
