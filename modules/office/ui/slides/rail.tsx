"use client";
// The slides one below the other (on phones side by side at the bottom).
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, DotsThree, Eye, EyeSlash, Trash } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import type { Deck } from "./model";
import { slideText } from "./model";
import { type Frame, Miniature, css } from "./view";
import type { Peer } from "./canvas";
import { Item } from "../tools";

type Props = {
  deck: Deck;
  current: string;
  frame: Omit<Frame, "number">;
  readOnly: boolean;
  phone: boolean;
  peers: Peer[];
  onOpen: (id: string) => void;
  onMove: (id: string, by: { after: string | null }) => void;
  onDuplicate: (id: string) => void;
  onHide: (id: string, hidden: boolean) => void;
  onDelete: (id: string) => void;
};
export default function Rail({ deck, current, frame, readOnly, phone, peers, onOpen, onMove, onDuplicate, onHide, onDelete }: Props) {
  const t = useT();
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const press = useRef<{ id: string; at: number; moved: boolean } | null>(null);
  const { slides } = deck,
    width = phone ? 104 : 148;
  useLayoutSync(() => {
    list.current?.querySelector(`[data-slide="${CSS.escape(current)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);
  // Where a dragged slide would go: before the slide with this index.
  const target = (event: ReactPointerEvent) => {
    const items = [...list.current!.children];
    const i = items.findIndex((item) => {
      const box = item.getBoundingClientRect();
      return phone ? event.clientX < box.left + box.width / 2 : event.clientY < box.top + box.height / 2;
    });
    return i < 0 ? items.length : i;
  };
  const moveBy = (i: number, by: number) => {
    const to = i + by;
    if (to < 0 || to >= slides.length) return;
    const rest = slides.filter((_, n) => n !== i);
    onMove(slides[i].id, { after: rest[to - 1]?.id ?? null });
  };
  const drop = () => {
    const from = drag ? slides.findIndex((s) => s.id === drag.id) : -1;
    if (drag && from >= 0) moveBy(from, (drag.to > from ? drag.to - 1 : drag.to) - from);
    setDrag(null);
    press.current = null;
  };
  return (
    <nav className={`os-rail flex-none overscroll-contain border-border in-data-writing:hidden ${phone ? "w-full overflow-x-auto overflow-y-hidden border-t" : "w-52 overflow-x-hidden overflow-y-auto border-e"}`} aria-label={t("Folien", "Slides")}>
      <ol ref={list} className={`m-0 list-none gap-1 ${phone ? "flex w-max p-2" : "display-grid px-2 py-3"}`}>
        {slides.map((slide, i) => {
          const here = peers.filter((p) => p.slide === slide.id),
            on = slide.id === current,
            line = drag ? (drag.to === i ? "before" : drag.to === slides.length && i === slides.length - 1 ? "after" : undefined) : undefined;
          return (
            <li key={slide.id} className="group/slide relative m-0 data-dragged:opacity-50" data-drop={line} data-dragged={drag?.id === slide.id || undefined}>
              {line && <span className={`pointer-events-none absolute z-1 rounded-full bg-primary ${phone ? `inset-y-0 w-0.5 ${line === "after" ? "-right-0.75" : "-left-0.75"}` : `inset-x-0 h-0.5 ${line === "after" ? "-bottom-0.75" : "-top-0.75"}`}`} />}
              <button
                type="button"
                className={`os-slide-button flex w-full touch-pan-x touch-pan-y items-start justify-start rounded-(--radius-md) ${phone ? "gap-1 p-1" : "gap-2 pt-1 pr-2 pb-2 pl-1"}`}
                data-slide={slide.id}
                aria-current={on ? "true" : undefined}
                aria-label={`${t(`Folie ${i + 1}`, `Slide ${i + 1}`)}${slideText(slide) ? `: ${slideText(slide).split("\n")[0].slice(0, 80)}` : ""}${slide.hidden ? ` (${t("ausgeblendet", "hidden")})` : ""}`}
                onClick={() => {
                  if (!press.current?.moved) onOpen(slide.id);
                }}
                onPointerDown={(event) => {
                  if (readOnly || event.button || event.pointerType === "touch") return;
                  press.current = { id: slide.id, at: phone ? event.clientX : event.clientY, moved: false };
                }}
                onPointerMove={(event) => {
                  const p = press.current;
                  if (!p || !event.buttons) return;
                  if (!p.moved && Math.abs((phone ? event.clientX : event.clientY) - p.at) < 6) return;
                  if (!p.moved) event.currentTarget.setPointerCapture(event.pointerId);
                  p.moved = true;
                  setDrag({ id: p.id, to: target(event) });
                }}
                onPointerUp={() => setTimeout(drop)}
                onPointerCancel={() => {
                  setDrag(null);
                  press.current = null;
                }}
                onKeyDown={(event) => {
                  const by = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
                  if (by) {
                    event.preventDefault();
                    if (event.altKey && !readOnly) moveBy(i, by);
                    else if (slides[i + by]) {
                      onOpen(slides[i + by].id);
                      list.current?.querySelectorAll<HTMLElement>(".os-slide-button")[i + by]?.focus();
                    }
                  } else if (!readOnly && (event.key === "Delete" || event.key === "Backspace")) {
                    event.preventDefault();
                    onDelete(slide.id);
                  } else if (!readOnly && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
                    event.preventDefault();
                    onDuplicate(slide.id);
                  }
                }}
              >
                <span className={`display-grid flex-none justify-items-end gap-1 pt-0.5 text-xs tabular-nums ${phone ? "w-3.5" : "w-4.5"} ${on ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                  {i + 1}
                  {slide.hidden && <EyeSlash size={14} aria-hidden />}
                </span>
                <span className={`relative rounded-(--radius-xs) data-hidden:opacity-45 ${on ? "outline-2 outline-offset-2 outline-primary" : ""}`} data-hidden={slide.hidden || undefined}>
                  <Near width={width} height={(width * deck.h) / deck.w}>
                    <Miniature slide={slide} layout={deck.layouts.find((l) => l.id === slide.layout)} frame={frame} number={i + 1} width={width} />
                  </Near>
                </span>
                {here.length > 0 && (
                  <span className={`absolute flex gap-0.5 ${phone ? "start-6 bottom-2" : "start-8.5 bottom-3.5"}`}>
                    {here.slice(0, 3).map((p) => (
                      <span key={p.client} className="display-grid size-4.5 place-items-center rounded-full bg-(--peer) text-2xs font-semibold text-white ring-2 ring-background" title={p.user.name} ref={css({ "--peer": cursorColor(p.user.id) })}>
                        {p.user.name.slice(0, 1).toUpperCase()}
                      </span>
                    ))}
                  </span>
                )}
              </button>
              {!readOnly && (
                <Dropdown.Root>
                  <Dropdown.Trigger asChild>
                    <button
                      type="button"
                      className={`absolute p-0 text-secondary-text opacity-0 group-hover/slide:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100 hover:bg-transparent hover:[&>svg]:bg-hover ${phone ? "end-0 top-0 size-11" : "end-3 top-2 size-6 pointer-coarse:end-1 pointer-coarse:top-0"}`}
                      aria-label={t(`Folie ${i + 1}: Aktionen`, `Slide ${i + 1}: actions`)}
                    >
                      <DotsThree weight="bold" className={`box-content size-4 rounded-control bg-background ring-1 ring-border ${phone ? "p-0.5" : "p-1"}`} aria-hidden />
                    </button>
                  </Dropdown.Trigger>
                  <Dropdown.Portal>
                    <MenuContent className="dropdown min-w-50" align="start" collisionPadding={safeCollisionPadding()} aria-label={t(`Folie ${i + 1}`, `Slide ${i + 1}`)}>
                      <Item icon={<Copy />} onSelect={() => onDuplicate(slide.id)}>{t("Duplizieren", "Duplicate")}</Item>
                      <Item icon={<ArrowUp />} disabled={!i} onSelect={() => moveBy(i, -1)}>{t("Nach vorne", "Move earlier")}</Item>
                      <Item icon={<ArrowDown />} disabled={i === slides.length - 1} onSelect={() => moveBy(i, 1)}>{t("Nach hinten", "Move later")}</Item>
                      <Item icon={slide.hidden ? <Eye /> : <EyeSlash />} onSelect={() => onHide(slide.id, !slide.hidden)}>{slide.hidden ? t("Einblenden", "Show") : t("Ausblenden", "Hide")}</Item>
                      <Dropdown.Separator className="dropdown-separator" />
                      <Item icon={<Trash />} danger disabled={slides.length < 2} onSelect={() => onDelete(slide.id)}>{t("Löschen", "Delete")}</Item>
                    </MenuContent>
                  </Dropdown.Portal>
                </Dropdown.Root>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// Draws its contents once they come near: long decks open quickly.
function Near({ width, height, children }: { width: number; height: number; children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(false);
  useSubscription(() => {
    if (near || !ref.current) return () => {};
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "400px" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [near]);
  return (
    <span className="block" ref={(el) => { ref.current = el; css({ width, height })(el); }}>
      {near && children}
    </span>
  );
}
