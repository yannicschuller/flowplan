"use client";
// "Notizzettel" in the focus mode of flashcards (#812, docs/specs/
// flashcards.md §6): a transparent sheet over the card to write on with a
// pen or a finger – Kanji, a calculation – as on AnkiMobile's whiteboard.
// Pen, eraser and "Leeren"; nothing is ever saved: the focus mode mounts it
// again for every card (its `key`), so the next card starts blank.
// The ink engine (components/ink) loads with the first opening. Palm
// rejection and pen-only fingers are the engine's (lib/stylus.ts): with an
// Apple Pencil the resting hand neither draws nor scrolls; on a phone a
// finger writes and the card does not move under it (touch-action: none,
// touches taken while drawing). Pointer events stay inside: writing never
// reveals, swipes or rates the card.
import { useEffect, useRef, useState } from "react";
import { Eraser, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { InkLayer } from "../ink/ink-layer";
import { useInkEditor } from "../ink/use-ink-editor";
import { emptyInk } from "@/lib/ink/model";
import type { PageSize } from "@/lib/ink/coords";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { useToolbarKeys } from "../toolbar-keys";

const SHEET = "scratch";
// The pen in the card's text colour (legible on light and dark cards).
function textColor(el: Element) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(el).color);
  return m ? `#${m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : null;
}

export default function Scratchpad({ onClose }: { onClose: () => void }) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const editor = useInkEditor(emptyInk(), { active: true });
  const { setTool, setStyle } = editor;
  // One unit is one CSS pixel of the sheet as it is now.
  const [size, setSize] = useState<PageSize | null>(null);
  useEffect(() => {
    const el = root.current;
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
  }, []);
  useEffect(() => {
    setTool("pen");
    const color = root.current ? textColor(root.current) : null;
    if (color) setStyle({ color });
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const empty = !editor.doc.pages[SHEET]?.length;
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      ref={root}
      className="study-scratchpad"
      data-tool={editor.tool}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onPointerCancel={stop}
      onClick={stop}
    >
      {size && <InkLayer page={SHEET} size={size} editor={editor} editing label={t("Notizzettel", "Scratchpad")} />}
      <div ref={toolbarKeys} className="study-scratchpad-bar ink-ui" role="toolbar" aria-label={t("Notizzettel", "Scratchpad")}>
        <button
          type="button"
          className="icon-button"
          aria-pressed={editor.tool === "pen"}
          onClick={() => setTool("pen")}
          title={t("Stift", "Pen")}
          aria-label={t("Stift", "Pen")}
        >
          <PencilSimple size={18} />
        </button>
        <button
          type="button"
          className="icon-button"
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
