"use client";
// Creating connected shapes on the board (#942, draw.io/Camunda style): the
// arrow handles around a selected shape, the line drawn from one of them,
// and the small picker of shapes where that line is let go on the empty
// board. The logic lives in lib/whiteboard-connect.ts; the gestures and the
// changes to the board in whiteboard.tsx.
import { useLayoutEffect, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Note } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { useMenuKeys } from "../menu-keys";
import { anchorSides, type AnchorSide, type Point, type ShapeKind, type WhiteboardItem } from "@/lib/whiteboard-model";
import { shapePath, sideVector } from "@/lib/whiteboard-geometry";
import { libraryShapes } from "@/lib/whiteboard-shapes-library";
import type { ConnectChoice } from "@/lib/whiteboard-connect";
import { LibraryPreview } from "./library-shape";

// How far out of the shape the handles sit, and the radius of their hit
// area (screen pixels: at least 32 px across for fingers).
const HANDLE_OUT = 30,
  HANDLE_HIT = 18;
const ANGLE: Record<AnchorSide, number> = { right: 0, bottom: 90, left: 180, top: -90 };

export function ConnectHandles({
  item,
  zoom,
  onDown,
}: {
  item: Pick<WhiteboardItem, "x" | "y" | "w" | "h">;
  zoom: number;
  onDown: (e: ReactPointerEvent, side: AnchorSide) => void;
}) {
  const t = useT();
  return (
    <g data-ui className="wb-connect-handles">
      {anchorSides.map((side) => {
        const v = sideVector(side);
        const x = item.x + item.w / 2 + v.x * (item.w / 2 + HANDLE_OUT / zoom),
          y = item.y + item.h / 2 + v.y * (item.h / 2 + HANDLE_OUT / zoom);
        return (
          <g
            key={side}
            className="wb-connect-handle"
            data-connect-handle={side}
            transform={`translate(${x} ${y}) scale(${1 / zoom}) rotate(${ANGLE[side]})`}
            onPointerDown={(e) => onDown(e, side)}
          >
            <title>
              {t(
                "Verbundene Form hinzufügen (klicken) oder Verbinder ziehen – auch mit ⌥ + Pfeiltaste",
                "Add a connected shape (click) or drag a connector – also with ⌥ + arrow key",
              )}
            </title>
            <circle className="wb-connect-hit" r={HANDLE_HIT} />
            <path className="wb-connect-arrow" d="M -4 -7 L 6 0 L -4 7 Z" />
          </g>
        );
      })}
    </g>
  );
}

// The line being drawn from a handle, up to the pointer or the element it
// will attach to.
export function ConnectPreview({ from, to, zoom }: { from: Point; to: Point; zoom: number }) {
  return (
    <g data-ui className="wb-connect-preview" pointerEvents="none">
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeWidth={2 / zoom} />
      <circle cx={to.x} cy={to.y} r={4 / zoom} />
    </g>
  );
}

function ChoicePreview({ choice }: { choice: ConnectChoice }) {
  if (choice === "sticky") return <Note size={28} />;
  if (choice.startsWith("lib:")) {
    const info = libraryShapes.find((s) => s.id === choice.slice(4));
    return info ? <LibraryPreview id={info.id} w={info.w} h={info.h} size={32} /> : null;
  }
  return (
    <svg width={32} height={32} viewBox="-2 -2 36 28" aria-hidden="true" className="wb-lib-preview">
      <path d={shapePath(choice.slice(6) as ShapeKind, 32, 24)} fill="none" stroke="currentColor" strokeWidth={1.6} />
    </svg>
  );
}

// The shapes to choose from where a line from a handle was let go on the
// empty board; `at` is the point on the board in screen pixels.
export function ConnectPicker({
  choices,
  at,
  bounds,
  label,
  onPick,
  onClose,
  trigger,
}: {
  choices: ConnectChoice[];
  at: Point;
  bounds: { width: number; height: number };
  label: (choice: ConnectChoice) => string;
  onPick: (choice: ConnectChoice) => void;
  onClose: () => void;
  trigger: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const menu = useMenuKeys<HTMLDivElement>({ open: true, close: onClose, trigger, orientation: "both" });
  // Beside the point, inside the board (CSS custom properties, no style).
  useLayoutEffect(() => {
    const el = menu.ref.current;
    if (!el) return;
    const width = el.offsetWidth || 200,
      height = el.offsetHeight || 60;
    el.style.setProperty("--wb-connect-left", `${Math.round(Math.max(8, Math.min(at.x + 8, bounds.width - width - 8)))}px`);
    el.style.setProperty("--wb-connect-top", `${Math.round(Math.max(8, Math.min(at.y + 8, bounds.height - height - 8)))}px`);
  }, [at.x, at.y, bounds.width, bounds.height, menu.ref]);
  return (
    <div
      ref={menu.ref}
      className="wb-connect-picker"
      role="menu"
      aria-label={t("Verbundene Form wählen", "Choose a connected shape")}
      onKeyDown={menu.onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {choices.map((choice) => (
        <button key={choice} type="button" role="menuitem" data-choice={choice} title={label(choice)} aria-label={label(choice)} onClick={() => onPick(choice)}>
          <ChoicePreview choice={choice} />
        </button>
      ))}
    </div>
  );
}
