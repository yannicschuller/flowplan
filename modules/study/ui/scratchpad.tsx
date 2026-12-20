"use client";
// "Notizzettel" in the focus mode of flashcards (#812, docs/specs/
// flashcards.md §6): a transparent sheet over the card to write on with a
// pen or a finger – Kanji, a calculation – as on AnkiMobile's whiteboard.
// Pen, eraser and "Leeren"; nothing is ever saved: the focus mode mounts it
// again for every card (its `key`), so the next card starts blank.
// The ink engine (modules/notebooks/ui/ink) loads with the first opening. Palm
// rejection and pen-only fingers are the engine's (modules/notebooks/stylus.ts): with an
// Apple Pencil the resting hand neither draws nor scrolls; on a phone a
// finger writes and the card does not move under it (touch-action: none,
// touches taken while drawing). Pointer events stay inside: writing never
// reveals, swipes or rates the card.
import { useEffectEvent, useRef, useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Eraser, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { InkLayer } from "@/modules/notebooks/ui/ink/ink-layer";
import { useInkEditor } from "@/modules/notebooks/ui/ink/use-ink-editor";
import { emptyInk } from "@/modules/shared/ink/model";
import type { PageSize } from "@/modules/shared/ink/coords";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

const SHEET = "scratch";
// Tailwind (unit U4+): study-scratchpad (tests/browser/study-handwriting.spec.ts)
// and study-scratchpad-bar (the style-snapshot states) stay as hooks.
const PRESSABLE = "icon-button aria-pressed:text-primary aria-pressed:[background:var(--blue-light)]";
// The pen in the card's text colour (legible on light and dark cards).
function textColor(el: Element) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(el).color);
  return m ? `#${m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : null;
}

export default function Scratchpad({ onClose }: { onClose: () => void }) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const editor = useInkEditor(emptyInk(), { active: true });
  const { setTool, setStyle } = editor;
  // One unit is one CSS pixel of the sheet as it is now.
  const [size, setSize] = useState<PageSize | null>(null);
  const measureSheet = (el: HTMLDivElement | null) => {
    root.current = el;
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.clientWidth),
        height = Math.round(el.clientHeight);
      if (width && height) setSize((now) => (now && now.width === width && now.height === height ? now : { width, height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  };
  const initializePen = useEffectEvent((color: string | null) => {
    setTool("pen");
    if (color) setStyle({ color });
  });
  // Once, when it opens.
  useLayoutSync(() => {
    initializePen(root.current ? textColor(root.current) : null);
  }, []);
  const empty = !editor.doc.pages[SHEET]?.length;
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      ref={measureSheet}
      className="study-scratchpad absolute inset-0 z-2 rounded-[inherit] [outline:0.125rem_dashed_color-mix(in_srgb,var(--blue)_45%,transparent)] [outline-offset:-0.375rem] touch-none select-none cursor-crosshair"
      data-tool={editor.tool}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onPointerCancel={stop}
      onClick={stop}
    >
      {size && <InkLayer page={SHEET} size={size} editor={editor} editing label={t("Notizzettel", "Scratchpad")} />}
      <div className="study-scratchpad-bar ink-ui absolute top-2 right-2 flex gap-0.5 p-0.75 border border-border rounded-md [background:color-mix(in_srgb,var(--surface)_92%,transparent)] shadow-raised cursor-default" role="toolbar" aria-label={t("Notizzettel", "Scratchpad")}>
        <button
          type="button"
          className={PRESSABLE}
          aria-pressed={editor.tool === "pen"}
          onClick={() => setTool("pen")}
          title={t("Stift", "Pen")}
          aria-label={t("Stift", "Pen")}
        >
          <PencilSimple size={18} />
        </button>
        <button
          type="button"
          className={PRESSABLE}
          aria-pressed={editor.tool === "eraser"}
          onClick={() => setTool("eraser")}
          title={t("Radierer", "Eraser")}
          aria-label={t("Radierer", "Eraser")}
        >
          <Eraser size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
          disabled={empty}
          onClick={() => editor.clearPage(SHEET)}
          title={t("Notizzettel leeren", "Clear scratchpad")}
          aria-label={t("Notizzettel leeren", "Clear scratchpad")}
        >
          <Trash size={18} />
        </button>
        <button type="button" className="icon-button" onClick={onClose} title={t("Notizzettel schließen", "Close scratchpad") + keyHints.suffix("Escape")} aria-label={t("Notizzettel schließen", "Close scratchpad")}>
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
