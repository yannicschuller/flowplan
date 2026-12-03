import { useId } from "react";

// Flowplan's mark: a solid plan on top, two layers flowing out beneath it,
// on an ultramarine tile. Keep in sync with public/icon.svg (logoSvg in
// lib/workspace-theme.ts). A workspace's accent (#277) recolours the tile and
// the glyph through --logo-* (app/globals.css .brand-mark); without one the
// attributes below are what shows.
//
// As a loading animation (#851, app/brand-mark.css) only the three parts
// move, the shapes stay as they are:
//   flow  – the two layers light up one after the other (loading: the
//           workspace's first load, signing in, the share target)
//   stack – the plan settles from above, then the layers appear (start-up)
// The system's "reduce motion" and "Animationen: Reduziert/Aus" show the
// still mark. The mark stays aria-hidden: the loading text around it is
// the accessible status.
export type BrandMarkAnimation = "flow" | "stack";

export function BrandMark({ size = 32, animation }: { size?: number; animation?: BrandMarkAnimation }) {
  const id = useId();
  return (
    <svg
      className={animation ? `brand-mark brand-mark-${animation}` : "brand-mark"}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop className="brand-mark-from" offset="0" stopColor="#4146e6" />
          <stop className="brand-mark-to" offset="1" stopColor="#6a3fe0" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path className="brand-mark-ink brand-mark-plan" d="M16 6.8 25.2 11.4 16 16 6.8 11.4Z" fill="#fff" />
      <g className="brand-mark-ink" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        <path className="brand-mark-l1" d="M6.8 16 16 20.6 25.2 16" opacity=".72" />
        <path className="brand-mark-l2" d="M6.8 20.6 16 25.2 25.2 20.6" opacity=".42" />
      </g>
    </svg>
  );
}
