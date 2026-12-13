"use client";
// Creating connected shapes on the board (#942, draw.io/Camunda style): the
// arrow handles around a selected shape, the line drawn from one of them,
// and the small picker of shapes where that line is let go on the empty
// board. The logic lives in modules/whiteboards/whiteboard-connect.ts; the gestures and the
// changes to the board in whiteboard.tsx.
import { type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Note } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useMenuKeys } from "@/modules/ui/ui/menu-keys";
import { anchorPoint, anchorSides, endAnchor, shapeKinds, type AnchorSide, type ConnectorEnd, type Point, type WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { shapePath, sideVector } from "@/modules/whiteboards/whiteboard-geometry";
import { libraryShapes } from "@/modules/whiteboards/whiteboard-shapes-library";
import { sideMidpoint, type ConnectChoice } from "@/modules/whiteboards/whiteboard-connect";
import { LIB_PREVIEW, LibraryPreview } from "./library-shape";

// How far out of the shape the handles sit, and the radius of their hit
// area (screen pixels: at least 32 px across for fingers).
const HANDLE_OUT = 30,
  HANDLE_HIT = 18;
const ANGLE = { right: 0, bottom: 90, left: 180, top: -90 } satisfies Record<AnchorSide, number>;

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
    <g data-ui>
      {anchorSides.map((side) => {
        const v = sideVector(side);
        const x = item.x + item.w / 2 + v.x * (item.w / 2 + HANDLE_OUT / zoom),
          y = item.y + item.h / 2 + v.y * (item.h / 2 + HANDLE_OUT / zoom);
        return (
          <g
            key={side}
            className="wb-connect-handle group cursor-pointer"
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
            <circle className="wb-connect-hit fill-transparent" r={HANDLE_HIT} />
            <path className="fill-primary [fill-opacity:0.55] pointer-coarse:[fill-opacity:0.8] group-hover-any:[fill-opacity:1] [transition:fill-opacity_0.12s]" d="M -4 -7 L 6 0 L -4 7 Z" />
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
    <g data-ui pointerEvents="none">
      <line className="stroke-primary [stroke-dasharray:6_4]" x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeWidth={2 / zoom} />
      <circle className="fill-primary" cx={to.x} cy={to.y} r={4 / zoom} />
    </g>
  );
}

// The element a connector end will attach to (#942): its outline, the side
// midpoints a fixed end snaps to, and the point the end takes – filled when
// fixed near a side, hollow when it floats (shown at the middle before a
// connector is started), on a port no midpoints. While an end is drawn and,
// with the connector tool, already before pressing (`start`).
export function ConnectTarget({
  target,
  end,
  at,
  zoom,
  start,
}: {
  target: WhiteboardItem;
  end: ConnectorEnd | undefined;
  at: Point;
  zoom: number;
  start?: boolean;
}) {
  const fixed = !end?.port && !!endAnchor(end);
  return (
    <g
      data-ui
      className="wb-connect-target"
      data-connect-target={target.id}
      {...(fixed ? { "data-connect-fixed": "" } : {})}
      {...(start ? { "data-connect-start": "" } : {})}
      pointerEvents="none"
    >
      <path
        className="wb-connect-outline"
        d={shapePath(target.type === "shape" ? target.shape : "rectangle", target.w, target.h)}
        transform={`translate(${target.x} ${target.y})${target.rotation ? ` rotate(${target.rotation} ${target.w / 2} ${target.h / 2})` : ""}`}
        fill="none"
        strokeWidth={2 / zoom}
      />
      {!end?.port &&
        anchorSides.map((side) => {
          const m = anchorPoint(target, sideMidpoint(side));
          return <circle key={side} className="fill-primary [fill-opacity:0.45]" cx={m.x} cy={m.y} r={3 / zoom} />;
        })}
      <circle className={`wb-connect-anchor${fixed ? " fixed" : ""}`} cx={at.x} cy={at.y} r={5 / zoom} strokeWidth={2 / zoom} />
    </g>
  );
}

function ChoicePreview({ choice }: { choice: ConnectChoice }) {
  if (choice === "sticky") return <Note size={28} />;
  if (choice.startsWith("lib:")) {
    const info = libraryShapes.find((s) => s.id === choice.slice(4));
    return info ? <LibraryPreview id={info.id} w={info.w} h={info.h} size={32} /> : null;
  }
  const kind = choice.slice(6);
  return (
    <svg width={32} height={32} viewBox="-2 -2 36 28" aria-hidden="true" className={LIB_PREVIEW}>
      <path d={shapePath(shapeKinds.find((candidate) => candidate === kind), 32, 24)} fill="none" stroke="currentColor" strokeWidth={1.6} />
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
  useLayoutSync(() => {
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
      className="absolute left-(--wb-connect-left,0.5rem) top-(--wb-connect-top,0.5rem) z-6 flex gap-0.5 p-1 rounded-md bg-background bg-position-[initial] border border-border shadow-raised"
      role="menu"
      aria-label={t("Verbundene Form wählen", "Choose a connected shape")}
      onKeyDown={menu.onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          role="menuitem"
          className="display-grid place-items-center size-11 rounded-control text-foreground hover-any:bg-hover hover-any:bg-position-[initial] focus-visible:bg-hover focus-visible:bg-position-[initial]"
          data-choice={choice}
          title={label(choice)}
          aria-label={label(choice)}
          onClick={() => onPick(choice)}
        >
          <ChoicePreview choice={choice} />
        </button>
      ))}
    </div>
  );
}
