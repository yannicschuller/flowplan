"use client";
// The picture of an image occlusion card with its masks – in the focus mode
// (modules/study/ui/focus.tsx) and the preview of the mask editor
// (./occlusion-editor.tsx). A module of its own, so the editor (loaded on
// demand) does not pull in the other card parts.
import { cn } from "@/modules/ui/cn";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { OcclusionCard } from "@/modules/study/study-content";
import type { OcclusionMask, OcclusionText } from "@/modules/document-model/study-occlusion";
import { useOcclusionZoom, type ZoomGate } from "./occlusion-zoom";

// The picture with its SVG layers (unit U4+, study part 4; were .occlusion-* of
// app/study.css): geometry in SVG attributes, the look here. The frame
// (hook occlusion-frame: the public page sizes its picture through it) holds
// the picture and the layers over it; when zoomable it clips, and outlines
// itself while zoomed (data-zoomed, set by occlusion-zoom.ts with the
// is-zoomed hook; a variant named after the hook would put "is-zoomed" in
// every class string). Masks asked in
// the signal colour, the others in a quiet one, opened ones as a dashed
// outline; texts on the picture dark on a light halo, above the masks.
export const OCCLUSION_FRAME = "occlusion-frame relative inline-block max-w-full leading-0 align-top";
export const OCCLUSION_IMAGE = "block max-w-full w-auto h-auto rounded-[0.375rem] select-none [-webkit-user-drag:none]";
export const OCCLUSION_LAYER = "absolute inset-0 w-full h-full overflow-visible";
const MASK_OTHER = "fill-occlusion-other stroke-occlusion-other-line [stroke-width:0.09375rem]";
const MASK_ASKED = "fill-occlusion-asked stroke-occlusion-asked-line [stroke-width:0.15625rem]";
const MASK_OPEN = "fill-transparent stroke-occlusion-open-line [stroke-width:0.15625rem] [stroke-dasharray:6_4]";
const OCCLUSION_TEXT = "fill-occlusion-ink stroke-occlusion-halo [stroke-width:0.22em] [stroke-linejoin:round] [paint-order:stroke] font-semibold pointer-events-none";

// An image occlusion card (modules/document-model/study-occlusion.ts): the picture with an
// SVG layer of its masks in proportions (viewBox 0 0 1 1, stretched over the
// picture) – geometry as SVG attributes, colours by class, no inline styles.
// Before revealing the masks asked are covered and highlighted ("hide-all":
// every other mask covered too; "hide-one": the others not drawn); after
// revealing they are open with an outline. Texts on the picture (Anki's text
// shapes) lie above the masks on both sides and are never asked. Screen
// readers get the picture's alternative text, the texts and "Bereich 3 von
// 7 verdeckt"; the labels come with the answer (they are the answer).
// `zoom`: two fingers zoom the picture (./occlusion-zoom.ts), the gestures
// claimed from the card's swipes through the gate.
export function OcclusionImage({ occlusion, reveal, zoom }: { occlusion: OcclusionCard; reveal: boolean; zoom?: ZoomGate }) {
  const t = useT();
  const target = new Set(occlusion.target);
  const area = t(`Bereich ${occlusion.index} von ${occlusion.total}`, `Area ${occlusion.index} of ${occlusion.total}`);
  const frame = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  // The picture's proportions, for texts that keep their shape (the layer
  // is 1000 units high: browsers draw tiny font sizes badly).
  const [ratio, setRatio] = useState<number | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const measure = () => {
    const el = image.current;
    if (el?.naturalWidth && el.naturalHeight) setRatio(el.naturalWidth / el.naturalHeight);
  };
  // A picture from the cache may be there before React listens for "load".
  useEffect(measure, [occlusion.src]);
  useOcclusionZoom(frame, content, zoom, `${occlusion.src}|${occlusion.target.join(",")}`);
  const texts = occlusion.texts || [];
  return (
    <figure className={`occlusion-card mx-auto my-0 max-w-full ${reveal ? "revealed" : ""}`}>
      <div className={`${OCCLUSION_FRAME}${zoom ? " overflow-hidden rounded-[0.375rem] touch-none data-zoomed:cursor-move data-zoomed:outline data-zoomed:outline-border" : ""}`} ref={frame}>
        <div className="occlusion-zoom relative origin-top-left [&.is-settling]:[transition:transform_160ms_ease-out] [[data-motion=off]_&.is-settling]:[transition:none]" ref={content}>
          <img
            ref={image}
            src={occlusion.src}
            alt=""
            draggable={false}
            className={`${OCCLUSION_IMAGE} max-h-[min(58vh,40rem)]`}
            onLoad={measure}
          />
          <svg className={OCCLUSION_LAYER} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden focusable="false">
            {occlusion.masks.map((mask) => {
              const asked = target.has(mask.id);
              if (!asked && occlusion.mode === "hide-one") return null;
              return <MaskShape key={mask.id} mask={mask} className={`occlusion-mask ${asked ? (reveal ? `open ${MASK_OPEN}` : `asked ${MASK_ASKED}`) : `other ${MASK_OTHER}`}`} />;
            })}
          </svg>
          {texts.length > 0 && ratio && (
            <svg className={`occlusion-texts ${OCCLUSION_LAYER}`} viewBox={`0 0 ${ratio * 1000} 1000`} preserveAspectRatio="none" aria-hidden focusable="false">
              {texts.map((text) => (
                <OcclusionTextShape key={text.id} text={text} scale={{ x: ratio * 1000, y: 1000 }} />
              ))}
            </svg>
          )}
        </div>
      </div>
      <figcaption className="sr-only">
        {occlusion.alt ? t(`Bild: ${occlusion.alt}. `, `Picture: ${occlusion.alt}. `) : ""}
        {texts.length ? t(`Text auf dem Bild: ${texts.map((x) => x.text).join(", ")}. `, `Text on the picture: ${texts.map((x) => x.text).join(", ")}. `) : ""}
        {reveal ? t(`${area} aufgedeckt.`, `${area} revealed.`) : t(`${area} verdeckt.`, `${area} covered.`)}
      </figcaption>
    </figure>
  );
}
// One mask as an SVG shape (proportions; the stroke keeps its width).
export function MaskShape({ mask, className, scale = { x: 1, y: 1 } }: { mask: OcclusionMask; className: string; scale?: { x: number; y: number } }) {
  const common = { className, vectorEffect: "non-scaling-stroke" as const };
  if (mask.shape === "ellipse")
    return <ellipse {...common} cx={(mask.x + mask.w / 2) * scale.x} cy={(mask.y + mask.h / 2) * scale.y} rx={(mask.w / 2) * scale.x} ry={(mask.h / 2) * scale.y} />;
  if (mask.shape === "polygon") return <polygon {...common} points={(mask.points || []).map(([x, y]) => `${x * scale.x},${y * scale.y}`).join(" ")} />;
  return <rect {...common} x={mask.x * scale.x} y={mask.y * scale.y} width={mask.w * scale.x} height={mask.h * scale.y} />;
}
// A text on the picture, in a layer whose units are as wide as high (`scale`
// maps the proportions to them): its top left at x/y, one line per row.
export function OcclusionTextShape({ text, scale, className = "" }: { text: OcclusionText; scale: { x: number; y: number }; className?: string }) {
  const size = text.size * scale.y;
  return (
    <text className={cn(OCCLUSION_TEXT, className)} x={text.x * scale.x} y={text.y * scale.y} fontSize={size} dominantBaseline="hanging">
      {text.text.split("\n").map((line, i) => (
        <tspan key={i} x={text.x * scale.x} dy={i ? size * 1.2 : 0}>
          {line}
        </tspan>
      ))}
    </text>
  );
}
