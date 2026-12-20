"use client";
// Property settings of a select or multi-select (#242): every option as its
// chip; a click opens the colours. "Assign colours automatically" colours
// all options in turn; "Undo" beside it puts the colours back (a toast
// would sit behind the dialog). Nothing is stored before "Save".
// The options' order (#1105) – the board's columns and sorting follow it:
// drag an option by its handle (a mouse at once, a finger after a long
// press), Alt + arrow key on the handle or the chip, or "Move earlier" /
// "Move later" in its menu.
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowLeft, ArrowRight, CaretDown, DotsSixVertical, Palette } from "@phosphor-icons/react";
import { dropIndex, moveOption } from "@/modules/database-model/option-order";
import { useT } from "@/modules/i18n/ui/i18n";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { OPTION_COLORS, autoColors, choiceChipClass, isOptionColor, type OptionColor } from "@/modules/database-model/option-colors";

export function OptionColorList({
  options,
  colors,
  disabled,
  onChange,
  onReplace,
  onReorder,
}: {
  options: string[];
  // The colours as they will be stored (new options with their coming one).
  colors: Record<string, OptionColor> | undefined;
  disabled?: boolean;
  onChange: (option: string, color: OptionColor) => void;
  onReplace: (colors: Record<string, OptionColor>) => void;
  // The options in a new order; without it they cannot be moved.
  onReorder?: (options: string[]) => void;
}) {
  const t = useT();
  const [undo, setUndo] = useState<Record<string, OptionColor> | null>(null);
  const [dragging, setDragging] = useState<number | null>(null),
    [drop, setDrop] = useState<{ index: number; place: "before" | "after" } | null>(null),
    [status, setStatus] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const gesture = useRef<{
    pointer: number;
    index: number;
    x: number;
    y: number;
    touch: boolean;
    active: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    item: HTMLElement;
    drop: { index: number; place: "before" | "after" } | null;
  } | null>(null);
  if (!options.length) return null;
  const field = { type: "select" as const, optionColors: colors };
  const movable = !!onReorder && !disabled && options.length > 1;

  // Moves the option at `from` to `to`; the focus stays with it.
  function move(from: number, to: number, focus: "handle" | "chip" | null) {
    const next = moveOption(options, from, to);
    if (!next || !onReorder) return;
    const option = options[from];
    onReorder(next);
    const at = next.indexOf(option);
    setStatus(t(`„${option}“ ist jetzt an Position ${at + 1} von ${next.length}.`, `“${option}” is now at position ${at + 1} of ${next.length}.`));
    if (focus)
      requestAnimationFrame(() =>
        list.current
          ?.querySelector<HTMLElement>(`li[data-option-index="${at}"] ${focus === "handle" ? ".option-drag-handle" : ".option-color-button"}`)
          ?.focus(),
      );
  }
  // Alt + arrow key on the handle or the chip: one place on.
  function keyMove(e: KeyboardEvent<HTMLElement>, index: number, focus: "handle" | "chip") {
    if (!movable || !e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    move(index, index + step, focus);
  }

  // Dragging by the handle: the option follows the pointer (CSS custom
  // properties, no style attribute: strict CSP), the drop mark shows where
  // it lands.
  const setOffset = (item: HTMLElement, x: number, y: number) => {
    item.style.setProperty("--option-drag-x", `${Math.round(x)}px`);
    item.style.setProperty("--option-drag-y", `${Math.round(y)}px`);
  };
  function endGesture() {
    const g = gesture.current;
    if (g?.timer) clearTimeout(g.timer);
    if (g) {
      g.item.style.removeProperty("--option-drag-x");
      g.item.style.removeProperty("--option-drag-y");
    }
    gesture.current = null;
    setDragging(null);
    setDrop(null);
  }
  function activate(e: { clientX: number; clientY: number }) {
    const g = gesture.current;
    if (!g) return;
    g.active = true;
    setDragging(g.index);
    setOffset(g.item, e.clientX - g.x, e.clientY - g.y);
  }
  // The option under the pointer and the side it is on.
  function target(x: number, y: number) {
    const g = gesture.current;
    if (!g || !list.current) return null;
    let best: { index: number; place: "before" | "after"; distance: number } | null = null;
    for (const li of list.current.querySelectorAll<HTMLElement>("li[data-option-index]")) {
      const index = Number(li.dataset.optionIndex);
      if (index === g.index) continue;
      const box = li.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      // Rows first (the list wraps), then the distance along the row.
      const distance = (y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0) * 1000 + Math.abs(x - cx);
      if (!best || distance < best.distance) best = { index, place: x < cx || y < box.top ? "before" : "after", distance };
    }
    return best && { index: best.index, place: best.place };
  }
  function pointerDown(e: PointerEvent<HTMLButtonElement>, index: number) {
    if (!movable || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    const item = e.currentTarget.closest("li");
    if (!item) return;
    endGesture();
    const touch = e.pointerType === "touch";
    gesture.current = { pointer: e.pointerId, index, x: e.clientX, y: e.clientY, touch, active: false, timer: null, item, drop: null };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // A finger: a long press first, as the other lists on touch screens.
    if (touch) {
      const at = { clientX: e.clientX, clientY: e.clientY };
      gesture.current.timer = setTimeout(() => activate(at), LONG_PRESS_MS);
    }
  }
  function pointerMove(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (!g.active) {
      const moved = Math.hypot(e.clientX - g.x, e.clientY - g.y);
      // A finger that moves before the long press: no drag.
      if (g.touch) {
        if (moved > 8) endGesture();
        return;
      }
      if (moved < 4) return;
      activate(e);
    }
    e.preventDefault();
    setOffset(g.item, e.clientX - g.x, e.clientY - g.y);
    const next = target(e.clientX, e.clientY);
    g.drop = next;
    setDrop((d) => (d?.index === next?.index && d?.place === next?.place ? d : next));
  }
  function pointerUp(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const { active, drop: over, index } = g;
    endGesture();
    if (active && over) move(index, dropIndex(index, over.index, over.place), "handle");
  }

  return (
    <div className="option-colors" role="group" aria-labelledby="option-colors-label">
      <div className="option-colors-head flex flex-wrap items-center justify-between gap-fixed-8 [font-size:var(--text-md)]">
        <span id="option-colors-label">{t("Farben der Optionen", "Option colours")}</span>
        <span className="option-colors-actions inline-flex gap-fixed-12">
          {undo && (
            <button
              type="button"
              className="text-button"
              disabled={disabled}
              onClick={() => {
                onReplace(undo);
                setUndo(null);
              }}
            >
              {t("Rückgängig", "Undo")}
            </button>
          )}
          <button
            type="button"
            className="text-button"
            disabled={disabled}
            onClick={() => {
              setUndo({ ...colors });
              onReplace(autoColors(options));
            }}
          >
            <Palette size={14} aria-hidden />
            {t("Farben automatisch vergeben", "Assign colours automatically")}
          </button>
        </span>
      </div>
      {movable && (
        <small className="muted option-order-hint">
          {t(
            "Ziehe eine Option an ihrem Griff, um die Reihenfolge zu ändern – die Spalten des Boards und die Sortierung folgen ihr.",
            "Drag an option by its handle to change the order – the board's columns and sorting follow it.",
          )}
        </small>
      )}
      <ul className={`option-colors-list flex flex-wrap gap-fixed-6 m-[0] p-[0] [list-style:none] max-h-fixed-168 overflow-auto${dragging !== null ? " reordering" : ""}`} ref={list}>
        {options.map((option, index) => {
          const current = colors?.[option];
          return (
            <li
              key={option}
              data-option-index={index}
              className={`${dragging === index ? "dragging" : ""}${drop?.index === index ? ` drop-${drop.place}` : ""}`.trim() || undefined}
            >
              {movable && (
                <button
                  type="button"
                  className="option-drag-handle"
                  aria-label={t(`„${option}“ verschieben`, `Move “${option}”`)}
                  title={t("Ziehen oder Alt + Pfeiltaste", "Drag, or Alt + arrow key")}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  onPointerDown={(e) => pointerDown(e, index)}
                  onPointerMove={pointerMove}
                  onPointerUp={pointerUp}
                  onPointerCancel={endGesture}
                  onLostPointerCapture={(e) => {
                    if (gesture.current?.pointer === e.pointerId && !gesture.current.active) endGesture();
                  }}
                  onContextMenu={(e) => {
                    // A long press on Android: the drag, not the browser's menu.
                    if (gesture.current?.touch) e.preventDefault();
                  }}
                  onKeyDown={(e) => keyMove(e, index, "handle")}
                >
                  <DotsSixVertical size={14} aria-hidden />
                </button>
              )}
              <Dropdown.Root modal={false}>
                <Dropdown.Trigger asChild disabled={disabled}>
                  <button
                    type="button"
                    onKeyDown={(e) => keyMove(e, index, "chip")}
                    className="option-color-button inline-flex items-center gap-fixed-4 max-w-full p-[0]"
                    aria-label={`${t(`Farbe von ${option}`, `Colour of ${option}`)}: ${current ? colorLabel(current, t) : t("Standard", "Default")}`}
                  >
                    <span className={choiceChipClass(field, option)}>{option}</span>
                    <CaretDown size={11} aria-hidden />
                  </button>
                </Dropdown.Trigger>
                <Dropdown.Portal>
                  <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                    {movable && (
                      <>
                        <Dropdown.Item className="dropdown-item" disabled={index === 0} onSelect={() => move(index, index - 1, "chip")}>
                          <ArrowLeft size={14} aria-hidden />
                          {t("Nach vorn", "Move earlier")}
                        </Dropdown.Item>
                        <Dropdown.Item
                          className="dropdown-item"
                          disabled={index === options.length - 1}
                          onSelect={() => move(index, index + 1, "chip")}
                        >
                          <ArrowRight size={14} aria-hidden />
                          {t("Nach hinten", "Move later")}
                        </Dropdown.Item>
                        <Dropdown.Separator className="dropdown-separator" />
                      </>
                    )}
                    <Dropdown.RadioGroup value={current || ""} onValueChange={(value) => {
                        if (!isOptionColor(value)) return;
                        setUndo(null);
                        onChange(option, value);
                      }}>
                      {OPTION_COLORS.map((color) => (
                        <Dropdown.RadioItem key={color} value={color} className="dropdown-item">
                          <span className={`option-swatch opt-${color}`} aria-hidden />
                          {colorLabel(color, t)}
                        </Dropdown.RadioItem>
                      ))}
                    </Dropdown.RadioGroup>
                  </MenuContent>
                </Dropdown.Portal>
              </Dropdown.Root>
            </li>
          );
        })}
      </ul>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}

// How long a finger rests on the handle before the option moves (as the
// cards on phones, modules/screens/ui/database-phone.tsx).
const LONG_PRESS_MS = 480;
