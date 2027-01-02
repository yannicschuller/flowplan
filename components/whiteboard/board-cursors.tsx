"use client";
// Where the others are on the board and the laser pointers' trails: they move
// many times a second, so they are drawn by themselves and the board's
// elements stay as they are.
import { useMemo, type RefObject } from "react";
import { guestLabel } from "@/lib/guest-name";
import type { Point } from "@/lib/whiteboard-model";
import { useT } from "../i18n";
import { useLive, type LiveValue } from "../live-value";

export type Presence = {
  user_id: string;
  name: string;
  x: number;
  y: number;
  laser?: boolean;
  view?: { x: number; y: number; w: number; h: number };
};
export type Trail = { x: number; y: number; t: number }[];
type View = Point & { zoom: number };

const personColors = [
  "#e03131",
  "#1971c2",
  "#2f9e44",
  "#f08c00",
  "#7048e8",
  "#c2255c",
];
const colorFor = (id: string) =>
  personColors[
    [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) %
      personColors.length
  ];

// What a presenting person sees: null without one, undefined while they are
// not on the board. The same object until it changes.
export function usePresenterView(cursors: LiveValue<Presence[]>, userId: string | undefined) {
  const key = useLive(cursors, (list) => {
    const presenter = userId ? list.find((p) => p.user_id === userId) : undefined;
    return presenter && JSON.stringify(presenter.view ?? null);
  });
  return useMemo(() => (key === undefined ? undefined : (JSON.parse(key) as Presence["view"] | null)), [key]);
}

export function BoardCursors({
  cursors,
  away,
  view,
  svg,
  moveTo,
}: {
  cursors: LiveValue<Presence[]>;
  // In another breakout room.
  away?: ReadonlySet<string>;
  view: View;
  svg: RefObject<SVGSVGElement | null>;
  moveTo: (view: View) => void;
}) {
  const t = useT();
  const shown = useLive(cursors).filter((p) => !away?.has(p.user_id));
  if (!shown.length) return null;
  const box = svg.current?.getBoundingClientRect();
  const w = box?.width || 0,
    h = box?.height || 0;
  return shown.map((p) => {
    const name = guestLabel(t, p.name);
    const s = { x: (p.x - view.x) * view.zoom, y: (p.y - view.y) * view.zoom };
    const inside = !box || (s.x >= 0 && s.y >= 0 && s.x <= w && s.y <= h);
    if (inside)
      return (
        <div
          key={p.user_id}
          className="wb-cursor"
          style={{
            transform: `translate(${s.x}px, ${s.y}px)`,
            color: colorFor(p.user_id),
          }}
        >
          <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M1 1 L6 15 L8 9 L14 7 Z"
              fill="currentColor"
              stroke="#fff"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <span style={{ background: colorFor(p.user_id) }}>{name}</span>
        </div>
      );
    // Someone working elsewhere on the board: a marker at the edge
    // pointing their way; clicking brings them into view.
    const cx = Math.min(Math.max(s.x, 16), w - 16),
      cy = Math.min(Math.max(s.y, 16), h - 16);
    const angle = (Math.atan2(s.y - cy, s.x - cx) * 180) / Math.PI;
    return (
      <button
        key={p.user_id}
        type="button"
        className="wb-cursor-edge"
        title={t(`Zu ${name} springen`, `Jump to ${name}`)}
        aria-label={t(`Zu ${name} springen`, `Jump to ${name}`)}
        style={{
          left: cx,
          top: cy,
          background: colorFor(p.user_id),
        }}
        onClick={() =>
          moveTo({
            ...view,
            x: p.x - w / 2 / view.zoom,
            y: p.y - h / 2 / view.zoom,
          })
        }
      >
        <i style={{ transform: `rotate(${angle}deg)` }} aria-hidden="true">
          ➜
        </i>
        {name}
      </button>
    );
  });
}

// On the board itself (in its coordinates).
export function LaserTrails({ trails, zoom }: { trails: LiveValue<Map<string, Trail>>; zoom: number }) {
  const now = Date.now();
  return [...useLive(trails)].map(([key, points]) => {
    if (!points.length) return null;
    const last = points[points.length - 1];
    return (
      <g key={`trail-${key}`} data-ui className="wb-laser" pointerEvents="none">
        {points.slice(1).map((q, i) => (
          <line
            key={i}
            x1={points[i].x}
            y1={points[i].y}
            x2={q.x}
            y2={q.y}
            strokeWidth={(6 * (1 - (now - q.t) / 700)) / zoom + 0.5 / zoom}
            opacity={Math.max(0, 1 - (now - q.t) / 700)}
          />
        ))}
        <circle cx={last.x} cy={last.y} r={6 / zoom} opacity={Math.max(0.2, 1 - (now - last.t) / 700)} />
      </g>
    );
  });
}
