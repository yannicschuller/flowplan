"use client";
// Property settings of a select or multi-select (#242): every option as its
// chip; a click opens the colours. "Assign colours automatically" colours
// all options in turn; "Undo" beside it puts the colours back (a toast
// would sit behind the dialog). Nothing is stored before "Save".
// The options' order (#1105) – the board's columns and sorting follow it:
// drag an option by its handle (a mouse at once, a finger after a long
// press), Alt + arrow key on the handle or the chip, or "Move earlier" /
// "Move later" in its menu.
// Sections (#2144, lib/option-sections.ts): "Add section" puts a heading
// above the options; they are dragged between sections the same way, step
// over their edges by key, or go there by "Section" in their menu. The
// heading's own menu renames, moves and removes it (its options stay).
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent, MenuSub, MenuSubContent, MenuSubTrigger } from "./menu-sheet";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CaretDown, CaretRight, Check, DotsSixVertical, Palette, PencilSimple, Plus, Rows, Trash } from "@phosphor-icons/react";
import {
  cleanSectionName,
  dropOption,
  foldSectionName,
  MAX_OPTION_SECTIONS,
  MAX_SECTION_NAME,
  orderBySections,
  placeOption,
  removeSection,
  stepOption,
  stepSection,
  type Arranged,
  type OptionSection,
} from "@/lib/option-sections";
import { useT } from "./i18n";
import { colorLabel } from "./color-label";
import { safeCollisionPadding } from "./safe-area";
import { OPTION_COLORS, autoColors, choiceChipClass, type OptionColor } from "@/lib/option-colors";

// Where a dragged option lands: beside another one, or in an empty section.
type Drop = { option: string; place: "before" | "after" } | { section: string | null };
const sameDrop = (a: Drop | null, b: Drop | null) => JSON.stringify(a) === JSON.stringify(b);

export function OptionColorList({
  options: given,
  sections = NO_SECTIONS,
  colors,
  disabled,
  onChange,
  onReplace,
  onArrange,
}: {
  options: string[];
  sections?: OptionSection[];
  // The colours as they will be stored (new options with their coming one).
  colors: Record<string, OptionColor> | undefined;
  disabled?: boolean;
  onChange: (option: string, color: OptionColor) => void;
  onReplace: (colors: Record<string, OptionColor>) => void;
  // The options in a new order and their sections; without it neither can
  // be changed.
  onArrange?: (next: Arranged) => void;
}) {
  const t = useT();
  const [undo, setUndo] = useState<Record<string, OptionColor> | null>(null);
  const [dragging, setDragging] = useState<string | null>(null),
    [drop, setDrop] = useState<Drop | null>(null),
    [status, setStatus] = useState("");
  // The section whose name is being written; `fresh`: not there yet.
  const [naming, setNaming] = useState<{ id: string; fresh: boolean } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    pointer: number;
    option: string;
    x: number;
    y: number;
    touch: boolean;
    active: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    item: HTMLElement;
    drop: Drop | null;
  } | null>(null);
  const options = orderBySections(given, sections);
  const state: Arranged = { options, sections };
  if (!options.length && !sections.length) return null;
  const field = { type: "select" as const, optionColors: colors };
  const arrangeable = !!onArrange && !disabled;
  const movable = arrangeable && (options.length > 1 || sections.length > 0);
  const sectionOfOption = (option: string) => sections.find((s) => s.options.includes(option));

  // Shows the option's new place; the focus stays with it.
  function move(option: string, next: Arranged | null, focus: "handle" | "chip" | null) {
    if (!next || !onArrange) return;
    onArrange(next);
    const section = next.sections.find((s) => s.options.includes(option));
    const placed = new Set(next.sections.flatMap((s) => s.options));
    const own = section?.options ?? next.options.filter((o) => !placed.has(o));
    const at = own.indexOf(option) + 1;
    setStatus(
      section
        ? t(`„${option}“ ist jetzt in „${section.name}“ an Position ${at} von ${own.length}.`, `“${option}” is now in “${section.name}” at position ${at} of ${own.length}.`)
        : next.sections.length
          ? t(`„${option}“ ist jetzt ohne Abschnitt an Position ${at} von ${own.length}.`, `“${option}” is now without a section at position ${at} of ${own.length}.`)
          : t(`„${option}“ ist jetzt an Position ${at} von ${own.length}.`, `“${option}” is now at position ${at} of ${own.length}.`),
    );
    if (focus)
      requestAnimationFrame(() =>
        list.current
          ?.querySelector<HTMLElement>(`li[data-option-index="${next.options.indexOf(option)}"] ${focus === "handle" ? ".option-drag-handle" : ".option-color-button"}`)
          ?.focus(),
      );
  }
  // Alt + arrow key on the handle or the chip: one place on.
  function keyMove(e: KeyboardEvent<HTMLElement>, option: string, focus: "handle" | "chip") {
    if (!movable || !e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    move(option, stepOption(state, option, step), focus);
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
    setDragging(g.option);
    setOffset(g.item, e.clientX - g.x, e.clientY - g.y);
  }
  // The option under the pointer and the side it is on; in a section without
  // another option the section.
  function target(x: number, y: number): Drop | null {
    const g = gesture.current;
    if (!g || !list.current) return null;
    const away = (box: DOMRect) => (y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0);
    const nearest = <T,>(of: T[], distance: (one: T) => number) => of.reduce<T | null>((best, one) => (best === null || distance(one) < distance(best) ? one : best), null);
    const areas = sections.length ? [...list.current.querySelectorAll<HTMLElement>("[data-section-id]")] : [list.current];
    const area = nearest(areas, (el) => away(el.getBoundingClientRect()));
    if (!area) return null;
    const others = [...area.querySelectorAll<HTMLElement>("li[data-option-index]")]
      .map((li) => ({ option: options[Number(li.dataset.optionIndex)], box: li.getBoundingClientRect() }))
      .filter((o) => o.option !== g.option);
    // Rows first (the list wraps), then the distance along the row.
    const over = nearest(others, ({ box }) => away(box) * 1000 + Math.abs(x - box.left - box.width / 2));
    if (over) return { option: over.option, place: x < over.box.left + over.box.width / 2 || y < over.box.top ? "before" : "after" };
    const section = area.dataset.sectionId || null;
    return sections.length && section !== (sectionOfOption(g.option)?.id ?? null) ? { section } : null;
  }
  function pointerDown(e: PointerEvent<HTMLButtonElement>, option: string) {
    if (!movable || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    const item = e.currentTarget.closest("li") as HTMLElement | null;
    if (!item) return;
    endGesture();
    const touch = e.pointerType === "touch";
    gesture.current = { pointer: e.pointerId, option, x: e.clientX, y: e.clientY, touch, active: false, timer: null, item, drop: null };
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
    setDrop((d) => (sameDrop(d, next) ? d : next));
  }
  function pointerUp(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const { active, drop: over, option } = g;
    endGesture();
    if (active && over) move(option, "section" in over ? placeOption(state, option, over.section) : dropOption(state, option, over.option, over.place), "handle");
  }

  // ---- Sections ----
  const arrange = (next: Arranged | null) => {
    if (next) onArrange?.(next);
  };
  // An empty name changes nothing; one another section has is refused.
  // Returns what is wrong.
  function name(id: string, typed: string): string | null {
    const next = cleanSectionName(typed);
    if (next && sections.some((s) => s.id !== id && foldSectionName(s.name) === foldSectionName(next)))
      return t(`Den Abschnitt „${next}“ gibt es schon.`, `There is already a section “${next}”.`);
    setNaming(null);
    if (!next) return null;
    if (naming?.fresh) arrange({ options, sections: [...sections, { id, name: next, options: [] }] });
    else if (sections.find((s) => s.id === id)?.name !== next) arrange({ options, sections: sections.map((s) => (s.id === id ? { ...s, name: next } : s)) });
    return null;
  }
  // The section's heading, or "Add section" when there is none.
  const focusSection = (id: string) =>
    requestAnimationFrame(() =>
      (
        list.current?.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(id)}"] .option-section-button`) ?? list.current?.parentElement?.querySelector<HTMLElement>(".option-section-add")
      )?.focus(),
    );
  const nameField = (id: string, current: string) => (
    <SectionName
      key={id}
      value={current}
      onName={(typed) => name(id, typed)}
      onDone={() => {
        setNaming(null);
        focusSection(id);
      }}
    />
  );

  const item = (option: string) => {
    const index = options.indexOf(option);
    const current = colors?.[option];
    return (
      <li
        key={option}
        data-option-index={index}
        className={`${dragging === option ? "dragging" : ""}${drop && "option" in drop && drop.option === option ? ` drop-${drop.place}` : ""}`.trim() || undefined}
      >
        {movable && (
          <button
            type="button"
            className="option-drag-handle"
            aria-label={t(`„${option}“ verschieben`, `Move “${option}”`)}
            title={t("Ziehen oder Alt + Pfeiltaste", "Drag, or Alt + arrow key")}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            onPointerDown={(e) => pointerDown(e, option)}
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
            onKeyDown={(e) => keyMove(e, option, "handle")}
          >
            <DotsSixVertical size={14} aria-hidden />
          </button>
        )}
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger asChild disabled={disabled}>
            <button
              type="button"
              onKeyDown={(e) => keyMove(e, option, "chip")}
              className="option-color-button"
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
                  <Dropdown.Item className="dropdown-item" disabled={!stepOption(state, option, -1)} onSelect={() => move(option, stepOption(state, option, -1), "chip")}>
                    <ArrowLeft size={14} aria-hidden />
                    {t("Nach vorn", "Move earlier")}
                  </Dropdown.Item>
                  <Dropdown.Item
                    className="dropdown-item"
                    disabled={!stepOption(state, option, 1)}
                    onSelect={() => move(option, stepOption(state, option, 1), "chip")}
                  >
                    <ArrowRight size={14} aria-hidden />
                    {t("Nach hinten", "Move later")}
                  </Dropdown.Item>
                  {sections.length > 0 && (
                    <MenuSub>
                      <MenuSubTrigger className="dropdown-item page-menu-sub-trigger">
                        <Rows size={14} aria-hidden />
                        <span>{t("Abschnitt", "Section")}</span>
                        <CaretRight className="page-menu-sub-caret" aria-hidden />
                      </MenuSubTrigger>
                      <Dropdown.Portal>
                        <MenuSubContent className="dropdown page-menu-sub" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                          <Dropdown.RadioGroup
                            value={sectionOfOption(option)?.id ?? ""}
                            onValueChange={(id) => id !== (sectionOfOption(option)?.id ?? "") && move(option, placeOption(state, option, id || null), "chip")}
                          >
                            {sections.map((s) => (
                              <Dropdown.RadioItem key={s.id} value={s.id} className="dropdown-item">
                                <span>{s.name}</span>
                                <Dropdown.ItemIndicator className="dropdown-hint">
                                  <Check size={14} aria-hidden />
                                </Dropdown.ItemIndicator>
                              </Dropdown.RadioItem>
                            ))}
                            <Dropdown.RadioItem value="" className="dropdown-item">
                              <span>{t("Ohne Abschnitt", "No section")}</span>
                              <Dropdown.ItemIndicator className="dropdown-hint">
                                <Check size={14} aria-hidden />
                              </Dropdown.ItemIndicator>
                            </Dropdown.RadioItem>
                          </Dropdown.RadioGroup>
                        </MenuSubContent>
                      </Dropdown.Portal>
                    </MenuSub>
                  )}
                  <Dropdown.Separator className="dropdown-separator" />
                </>
              )}
              <Dropdown.RadioGroup value={current || ""} onValueChange={(value) => {
                  setUndo(null);
                  onChange(option, value as OptionColor);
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
  };
  const items = (own: readonly string[]) => <ul className={`option-colors-list${dragging !== null ? " reordering" : ""}`}>{own.map(item)}</ul>;
  const loose = options.filter((o) => !sectionOfOption(o));
  const emptySection = (id: string | null) => (
    <p className={`option-section-empty muted${drop && "section" in drop && drop.section === id ? " drop-into" : ""}`}>
      {t("Noch keine Optionen", "No options yet")}
    </p>
  );

  return (
    <div className="option-colors" role="group" aria-labelledby="option-colors-label">
      <div className="option-colors-head">
        <span id="option-colors-label">{t("Farben der Optionen", "Option colours")}</span>
        <span className="option-colors-actions">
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
      <div className={sections.length ? "option-sections" : undefined} ref={list}>
        {sections.map((s, at) => (
          <div key={s.id} className="option-section" role="group" aria-label={s.name} data-section-id={s.id}>
            {naming?.id === s.id ? (
              nameField(s.id, s.name)
            ) : (
              <Dropdown.Root modal={false}>
                <Dropdown.Trigger asChild disabled={!arrangeable}>
                  <button type="button" className="option-section-button" aria-label={t(`Abschnitt „${s.name}“`, `Section “${s.name}”`)}>
                    <span>{s.name}</span>
                    <CaretDown size={11} aria-hidden />
                  </button>
                </Dropdown.Trigger>
                <Dropdown.Portal>
                  <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                    <Dropdown.Item className="dropdown-item" onSelect={() => setNaming({ id: s.id, fresh: false })}>
                      <PencilSimple size={14} aria-hidden />
                      {t("Umbenennen", "Rename")}
                    </Dropdown.Item>
                    <Dropdown.Item className="dropdown-item" disabled={at === 0} onSelect={() => arrange(stepSection(state, s.id, -1))}>
                      <ArrowUp size={14} aria-hidden />
                      {t("Nach oben", "Move up")}
                    </Dropdown.Item>
                    <Dropdown.Item className="dropdown-item" disabled={at === sections.length - 1} onSelect={() => arrange(stepSection(state, s.id, 1))}>
                      <ArrowDown size={14} aria-hidden />
                      {t("Nach unten", "Move down")}
                    </Dropdown.Item>
                    <Dropdown.Separator className="dropdown-separator" />
                    <Dropdown.Item
                      className="dropdown-item"
                      onSelect={() => {
                        arrange(removeSection(state, s.id));
                        setStatus(t(`Abschnitt „${s.name}“ entfernt, seine Optionen bleiben.`, `Section “${s.name}” removed, its options stay.`));
                      }}
                    >
                      <Trash size={14} aria-hidden />
                      {t("Abschnitt entfernen (Optionen bleiben)", "Remove section (options stay)")}
                    </Dropdown.Item>
                  </MenuContent>
                </Dropdown.Portal>
              </Dropdown.Root>
            )}
            {s.options.length ? items(s.options) : emptySection(s.id)}
          </div>
        ))}
        {!sections.length ? (
          items(loose)
        ) : loose.length || dragging !== null ? (
          <div className="option-section" role="group" aria-label={t("Ohne Abschnitt", "No section")} data-section-id="">
            <span className="option-section-none">{t("Ohne Abschnitt", "No section")}</span>
            {loose.length ? items(loose) : emptySection(null)}
          </div>
        ) : null}
        {naming?.fresh && nameField(naming.id, "")}
      </div>
      {arrangeable && !naming?.fresh && sections.length < MAX_OPTION_SECTIONS && (
        <button type="button" className="text-button option-section-add" onClick={() => setNaming({ id: crypto.randomUUID(), fresh: true })}>
          <Plus size={14} aria-hidden />
          {t("Abschnitt hinzufügen", "Add section")}
        </button>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}

// How long a finger rests on the handle before the option moves (as the
// cards on phones, components/database-phone.tsx).
const LONG_PRESS_MS = 480;
const NO_SECTIONS: OptionSection[] = [];

// The name of a section while it is written. Enter and leaving the field
// take it, Escape keeps the old one – the dialog stays open (data-layer,
// components/layer-host.ts).
function SectionName({ value, onName, onDone }: { value: string; onName: (typed: string) => string | null; onDone: () => void }) {
  const t = useT();
  const [text, setText] = useState(value),
    [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  // After the menu that asked for it has closed and given the focus back.
  useEffect(() => {
    const timer = setTimeout(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => clearTimeout(timer);
  }, []);
  const take = (leaving: boolean) => {
    if (over.current) return;
    const wrong = onName(text);
    if (wrong) return setError(wrong);
    over.current = true;
    if (!leaving) onDone();
  };
  return (
    <span className="option-section-name" data-layer="">
      <input
        ref={field}
        type="text"
        aria-label={t("Name des Abschnitts", "Section name")}
        aria-invalid={!!error || undefined}
        placeholder={t("z. B. In Arbeit", "e.g. In progress")}
        maxLength={MAX_SECTION_NAME}
        autoComplete="off"
        enterKeyHint="done"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onBlur={() => take(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            // Not the dialog's "Save".
            e.preventDefault();
            take(false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            over.current = true;
            onDone();
          }
        }}
      />
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
    </span>
  );
}
