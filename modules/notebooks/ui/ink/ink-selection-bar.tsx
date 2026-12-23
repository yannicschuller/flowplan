"use client";
// The bar over a lasso selection (modules/notebooks/ui/ink/ink-layer.tsx): colour
// (palette, own colours lately used, colour picker) and width, "Text
// bearbeiten" (one text box), cut, copy,
// duplicate, to the front or back, "In Text umwandeln" or "Mit KI auswerten"
// (ai-convert.tsx), "Als Überschrift
// ins Inhaltsverzeichnis" (text in the selection, notebooks), "Als Sticker
// speichern" (notebooks) and delete; with text in the selection a second
// row for its look (modules/notebooks/ui/ink/text-style-bar.tsx). Every
// button is one undo step. Kept inside the page surface's width.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { swatchStyle } from "./panel-parts";
import { useRef, useState } from "react";
import {
  Copy,
  CopySimple,
  PencilSimpleLine,
  Scissors,
  SelectionBackground,
  SelectionForeground,
  Sparkle,
  Sticker,
  TextAa,
  TextHOne,
  Trash,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { Box } from "@/modules/notebooks/ink/geometry";
import type { InkItem } from "@/modules/shared/ink/model";
import { PEN_COLORS } from "@/modules/notebooks/ink/presets";
import { sharedWidthStep, WIDTH_STEPS } from "@/modules/notebooks/ink/selection";
import { sharedTextLook } from "@/modules/notebooks/ink/text-style";
import { TextStyleBar } from "./text-style-bar";
import { MenuAvoid } from "./menu-placement";
import { useAiAvailability, useAiBlockedHint } from "@/modules/ui/ui/ai-context";
import { ColorPicker } from "./color-picker";
import { InkPopover } from "./ink-style-picker";
import type { InkAiInsert } from "./ai-convert";
import type { InkEditor } from "./use-ink-editor";

// Loaded when opened.
const AiConvertDialog = dynamic(() => import("./ai-convert").then((m) => m.AiConvertDialog), { ssr: false });

export function InkSelectionBar({
  editor,
  page,
  size,
  box,
  items,
  onConvert,
  aiPageId,
  aiInsert,
  imageSrc,
  onOutline,
  onSticker,
  onEditText,
}: {
  editor: InkEditor;
  page: string;
  size: PageSize;
  box: Box;
  items: InkItem[];
  // The device's recognition (modules/notebooks/ink/recognition.ts), used when the
  // instance's AI is not available here.
  onConvert?: () => void;
  aiPageId?: string;
  // Where the surface puts an answer of the AI besides its own text boxes.
  aiInsert?: InkAiInsert;
  // The address of a picture's file.
  imageSrc: (file: string) => string;
  // Notebooks: the selection's typed text becomes a heading of the contents
  // (modules/notebooks/ui/outline-api.ts), at the top of the selection.
  onOutline?: (title: string, y: number) => void;
  // Notebooks: "Als Sticker speichern" (modules/notebooks/ui/notebook-media.ts).
  onSticker?: (items: InkItem[]) => void;
  // One text box chosen: type in it again (the text tool's field).
  onEditText?: (id: string) => void;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const bar = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; count: number; hasText: boolean } | null>(null);
  const [converting, setConverting] = useState(false);
  const handwritingAi = useAiAvailability("handwriting", aiPageId || null);
  const imagesAi = useAiAvailability("images", aiPageId || null);
  const blockedHint = useAiBlockedHint();
  // Handwriting only: shapes are never converted to text.
  const pens = items.some((i) => i.type === "pen" && !i.shape);
  // With "KI für Bilder" (#1536) any selection has the AI's dialog – its
  // text or an own instruction; without it only handwriting, to text.
  const askAi = !!aiPageId && imagesAi !== "hidden";
  const aiShown = askAi || (pens && !!aiPageId && handwritingAi !== "hidden");
  const aiBlocked = (askAi ? imagesAi : handwritingAi) === "blocked";
  const aiLabel = askAi ? t("Mit KI auswerten", "Use AI on this") : t("In Text umwandeln", "Convert to text");
  // The typed text, top to bottom and left to right, on one line.
  const heading = items
    .flatMap((i) => (i.type === "text" ? [i] : []))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((i) => i.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const colored = items.filter((i) => i.type !== "highlighter");
  const colors = new Set(colored.map((i) => i.color));
  const color = colors.size === 1 ? [...colors][0] : null;
  const [draft, setDraft] = useState<string | null>(null);
  const step = sharedWidthStep(items);
  // Text in the selection: its look in a second row (text-style-bar.tsx).
  const look = sharedTextLook(items);
  const onlyText = items.length === 1 && items[0].type === "text" ? items[0] : null;

  // Its menus open where they leave the selection in view.
  const avoid = () => {
    const layer = bar.current?.parentElement;
    if (!layer) return null;
    const r = layer.getBoundingClientRect();
    const k = r.width / (size.width || 1);
    return { left: r.left + box.x * k, top: r.top + box.y * k, right: r.left + (box.x + box.w) * k, bottom: r.top + (box.y + box.h) * k };
  };

  // Above the box and its rotation handle, else below it; inside the page.
  const hasText = !!look;
  useLayoutSync(() => {
    const el = bar.current;
    const layer = el?.parentElement;
    if (!el || !layer) return;
    const k = layer.clientWidth / (size.width || 1);
    const width = el.offsetWidth,
      height = el.offsetHeight;
    const left = Math.max(4, Math.min(box.x * k, layer.clientWidth - width - 4));
    const above = box.y * k - 44 - height;
    const top = above >= 4 ? above : (box.y + box.h) * k + 14;
    const count = items.length;
    setPlace((now) => (now && now.count === count && now.hasText === hasText && Math.abs(now.left - left) < 0.5 && Math.abs(now.top - top) < 0.5 ? now : { left, top, count, hasText }));
  }, [box.x, box.y, box.h, size.width, items.length, hasText]);

  const button = (label: string, icon: React.ReactNode, onClick: () => void, shortcut = "", extra: Partial<React.ButtonHTMLAttributes<HTMLButtonElement>> = {}) => (
    <button type="button" aria-label={label} title={label + (shortcut ? keyHints.suffix(shortcut) : "")} onClick={onClick} {...extra}>
      {icon}
    </button>
  );
  const widthLabels = [t("Fein", "Fine||pen width"), t("Mittel", "Medium"), t("Breit", "Bold||pen width")];
  return (
    <div
      ref={bar}
      className={`ink-ui ink-selection-bar${look ? " has-text" : ""}`}
      role="toolbar"
      aria-label={t("Auswahl", "Selection")}
      style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <MenuAvoid.Provider value={avoid}>
        <div className="ink-selection-row">
        <InkPopover
          label={t("Farbe und Stärke", "Colour and width")}
          className="ink-selection-style"
          button={<span className="ink-selection-dot block w-fixed-18 h-fixed-18 rounded-[50%] [background:var(--swatch)] [box-shadow:theme(--ink-swatch-ring-shadow)]" style={swatchStyle(draft || color || "#868e96")} />}
        >
          <div className="ink-selection-colors flex flex-wrap gap-fixed-6" role="group" aria-label={t("Farbe", "Colour")}>
            {[...PEN_COLORS, ...editor.recentColors.filter((c) => !PEN_COLORS.includes(c))].map((c) => (
              <button
                key={c}
                type="button"
                className={`ink-swatch${color === c ? " active" : ""}`}
                style={swatchStyle(c)}
                aria-label={t(`Farbe ${c}`, `Colour ${c}`)}
                aria-pressed={color === c}
                onClick={() => editor.recolorSelection(c)}
              />
            ))}
          </div>
          <ColorPicker
            value={draft || color || PEN_COLORS[0]}
            onChange={setDraft}
            onCommit={(c) => {
              setDraft(null);
              editor.recolorSelection(c);
              editor.rememberCustomColor(c);
            }}
            recent={[]}
          />
          <div className="ink-selection-widths flex gap-fixed-6" role="group" aria-label={t("Strichstärke", "Line width")}>
            {Array.from({ length: WIDTH_STEPS }, (_, i) => (
              <button key={i} type="button" aria-label={widthLabels[i]} title={widthLabels[i]} aria-pressed={step === i} className={step === i ? "active" : ""} onClick={() => editor.setSelectionWidth(i)}>
                <span className="ink-width block rounded-(--radius-xs) [background:currentColor]" style={{ height: 2 + i * 2.5 }} />
              </button>
            ))}
          </div>
        </InkPopover>
        {onlyText && onEditText && button(t("Text bearbeiten", "Edit text"), <PencilSimpleLine size={17} />, () => onEditText(onlyText.id), "", { className: "ink-edit-text" })}
        {button(t("Ausschneiden", "Cut"), <Scissors size={17} />, () => editor.cutSelection(), "Mod+X")}
        {button(t("Kopieren", "Copy"), <Copy size={17} />, () => editor.copySelection(), "Mod+C")}
        {button(t("Duplizieren", "Duplicate"), <CopySimple size={17} />, () => editor.duplicateSelection(), "Mod+D")}
        {button(t("Nach vorne", "Bring to front"), <SelectionForeground size={17} />, () => editor.reorderSelection("front"), "Mod+]")}
        {button(t("Nach hinten", "Send to back"), <SelectionBackground size={17} />, () => editor.reorderSelection("back"), "Mod+[")}
        {aiShown
          ? button(
              aiLabel,
              askAi ? <Sparkle size={17} /> : <TextAa size={17} />,
              () => setConverting(true),
              "",
              aiBlocked ? { disabled: true, title: blockedHint, className: "ink-convert" } : { className: "ink-convert" },
            )
          : pens && onConvert && button(t("In Text umwandeln", "Convert to text"), <TextAa size={17} />, onConvert, "", { className: "ink-convert" })}
        {onOutline && heading && button(t("Als Überschrift ins Inhaltsverzeichnis", "Add to the contents as a heading"), <TextHOne size={17} />, () => onOutline(heading, Math.max(0, box.y)), "", { className: "ink-outline" })}
        {onSticker && button(t("Als Sticker speichern", "Save as sticker"), <Sticker size={17} />, () => onSticker(items), "", { className: "ink-sticker" })}
        {button(t("Auswahl löschen", "Delete selection"), <Trash size={17} />, () => editor.deleteSelection(), "Delete")}
      </div>
      {look && <TextStyleBar className="ink-selection-row" look={look} onChange={(patch, merge) => editor.styleSelectionText(patch, merge)} />}
      {converting && aiPageId && (
        <AiConvertDialog
          editor={editor}
          page={page}
          size={size}
          pageId={aiPageId}
          items={items}
          usable={{ handwriting: handwritingAi === "ok", images: imagesAi === "ok" }}
          imageSrc={imageSrc}
          insert={aiInsert}
          onClose={() => setConverting(false)}
        />
      )}
      </MenuAvoid.Provider>
    </div>
  );
}
