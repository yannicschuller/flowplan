"use client";
// Drawing a shape item (modules/shared/ink/shapes.ts) in the ink layer: the outline
// with its dashes and translucent fill, arrow heads solid. The same as the
// SVG export (modules/notebooks/ink/svg.ts).
import { memo } from "react";
import { lineWidth } from "@/modules/notebooks/ink/geometry";
import type { InkStroke } from "@/modules/shared/ink/model";
import { dashArray, shapePaths, SHAPE_FILL_OPACITY } from "@/modules/shared/ink/shapes";

export const InkShapeItem = memo(function InkShapeItem({ item, className }: { item: InkStroke; className?: string }) {
  const figure = item.shape!;
  const { body, heads, closed } = shapePaths(figure, item.width);
  const width = lineWidth(item);
  const dash = dashArray(figure.dash, width);
  const fill = closed && figure.fill ? figure.fill : "none";
  return (
    <>
      <path
        className={className}
        d={body}
        fill={fill}
        fillOpacity={fill === "none" ? undefined : SHAPE_FILL_OPACITY}
        stroke={item.color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dash?.join(" ")}
      />
      {heads && <path className={className} d={heads} fill="none" stroke={item.color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />}
    </>
  );
});

// The attributes of the one draft path while a shape is drawn (outline and
// heads in one path; the fill shows only on closed shapes).
export function shapeDraft(stroke: InkStroke) {
  const figure = stroke.shape!;
  const { body, heads, closed } = shapePaths(figure, stroke.width);
  const width = lineWidth(stroke);
  return {
    d: body + heads,
    fill: closed && figure.fill ? figure.fill : "none",
    fillOpacity: String(SHAPE_FILL_OPACITY),
    width: String(width),
    dash: dashArray(figure.dash, width)?.join(" ") || "",
  };
}
// Applies a stroke to a draft path element (shapes and plain strokes).
export function paintDraft(el: SVGPathElement, stroke: InkStroke, plain: { d: string; fill: boolean }) {
  if (stroke.shape) {
    const a = shapeDraft(stroke);
    el.setAttribute("d", a.d);
    el.setAttribute("fill", a.fill);
    el.setAttribute("fill-opacity", a.fillOpacity);
    el.setAttribute("stroke", stroke.color);
    el.setAttribute("stroke-width", a.width);
    if (a.dash) el.setAttribute("stroke-dasharray", a.dash);
    else el.removeAttribute("stroke-dasharray");
    return;
  }
  el.removeAttribute("stroke-dasharray");
  el.removeAttribute("fill-opacity");
  el.setAttribute("d", plain.d);
  el.setAttribute("fill", plain.fill ? stroke.color : "none");
  el.setAttribute("stroke", plain.fill ? "none" : stroke.color);
  el.setAttribute("stroke-width", String(lineWidth(stroke)));
}
