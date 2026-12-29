"use client";
// The slides one below the other (on phones side by side at the bottom).
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Copy, DotsThree, Eye, EyeSlash, Trash } from "@phosphor-icons/react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useT } from "../../i18n";
import { MenuContent } from "../../menu-sheet";
import { safeCollisionPadding } from "../../safe-area";
import { cursorColor } from "@/lib/cursor-protocol";
import type { Deck, Slide } from "./model";
import { slideText } from "./model";
import { type Frame, Miniature, css } from "./view";
import type { Peer } from "./canvas";
import { Item } from "./tools";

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
  const press = useRef<{ id: string; at: number; moved: boolean; to: number } | null>(null);
  const { slides } = deck,
    width = phone ? 104 : 148;
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    // The gesture's own: let go right after a move, the last drawing does not
    // have it yet.
    const p = press.current;
    const from = p?.moved ? slides.findIndex((s) => s.id === p.id) : -1;
    if (p && from >= 0) moveBy(from, (p.to > from ? p.to - 1 : p.to) - from);
    setDrag(null);
    press.current = null;
  };
  return (
    <nav className="os-rail" aria-label={t("Folien", "Slides")}>
      <ol ref={list}>
        {slides.map((slide, i) => {
          const here = peers.filter((p) => p.slide === slide.id);
          return (
            <li key={slide.id} data-drop={drag ? (drag.to === i ? "before" : drag.to === slides.length && i === slides.length - 1 ? "after" : undefined) : undefined} data-dragged={drag?.id === slide.id || undefined}>
              <button
                type="button"
                className="os-slide-button"
                aria-current={slide.id === current ? "true" : undefined}
                aria-label={`${t(`Folie ${i + 1}`, `Slide ${i + 1}`)}${slideText(slide) ? `: ${slideText(slide).split("\n")[0].slice(0, 80)}` : ""}${slide.hidden ? ` (${t("ausgeblendet", "hidden")})` : ""}`}
                onClick={() => {
                  if (!press.current?.moved) onOpen(slide.id);
                }}
                onPointerDown={(event) => {
                  if (readOnly || event.button || event.pointerType === "touch") return;
                  // Captured at once: a quick drag's only move may already be
                  // outside every slide (above the first).
                  event.currentTarget.setPointerCapture(event.pointerId);
                  press.current = { id: slide.id, at: phone ? event.clientX : event.clientY, moved: false, to: 0 };
                }}
                onPointerMove={(event) => {
                  const p = press.current;
                  if (!p || !event.buttons) return;
                  if (!p.moved && Math.abs((phone ? event.clientX : event.clientY) - p.at) < 6) return;
                  p.moved = true;
                  p.to = target(event);
                  setDrag({ id: p.id, to: p.to });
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
                <span className="os-number">
                  {i + 1}
                  {slide.hidden && <EyeSlash size={14} aria-hidden />}
                </span>
                <span className="os-shot" data-hidden={slide.hidden || undefined}>
                  <Near width={width} height={(width * deck.h) / deck.w}>
                    <Miniature slide={slide} layout={deck.layouts.find((l) => l.id === slide.layout)} frame={frame} number={i + 1} width={width} />
                  </Near>
                </span>
                {here.length > 0 && (
                  <span className="os-here">
                    {here.slice(0, 3).map((p) => (
                      <span key={p.client} title={p.user.name} ref={css({ "--peer": cursorColor(p.user.id) })}>
                        {p.user.name.slice(0, 1).toUpperCase()}
                      </span>
                    ))}
                  </span>
                )}
              </button>
              {!readOnly && (
                <Dropdown.Root>
                  <Dropdown.Trigger asChild>
                    <button type="button" className="os-slide-menu" aria-label={t(`Folie ${i + 1}: Aktionen`, `Slide ${i + 1}: actions`)}>
                      <DotsThree weight="bold" aria-hidden />
                    </button>
                  </Dropdown.Trigger>
                  <Dropdown.Portal>
                    <MenuContent className="dropdown os-menu" align="start" collisionPadding={safeCollisionPadding()} aria-label={t(`Folie ${i + 1}`, `Slide ${i + 1}`)}>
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
  useEffect(() => {
    if (near || !ref.current) return;
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "400px" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [near]);
  return (
    <span className="os-near" ref={(el) => { ref.current = el; css({ width, height })(el); }}>
      {near && children}
    </span>
  );
}
