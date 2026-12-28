// What we use of Slidewise: its package names type files it does not ship.
declare module "@textcortex/slidewise" {
  import type { FC, ReactNode } from "react";
  type Box = { id: string; x: number; y: number; w: number; h: number; rotation: number; z: number };
  type Vector = { d: string; viewW: number; viewH: number; fill?: string; stroke?: string; fillRule?: string };
  export type SlideElement = Box &
    (
      | { type: "text"; background?: string; backingPath?: Vector }
      | { type: "shape"; fill: string; path?: Vector }
      | { type: "image"; src: string; crop?: { l: number; r: number; t: number; b: number }; radius?: number }
      | { type: "line"; stroke: string; strokeWidth: number }
      | { type: "table"; headerFill: string; headerTextColor?: string; rowFill: string; rowAltFill?: string }
      | { type: "group"; children: SlideElement[] }
      | { type: "chart"; ooxmlXml?: string }
      | { type: "unknown" }
    );
  export type Slide = { id: string; background: string; elements: SlideElement[] };
  export type Deck = { version: number; title: string; slides: Slide[]; webFonts?: { family: string; src: string; weight?: number; italic?: boolean }[] };
  export function parsePptx(data: ArrayBuffer): Promise<Deck>;
  export const Root: FC<{ deck: unknown; readOnly?: boolean; className?: string; children?: ReactNode }>;
  export const SlideRail: { Item: FC<{ slide: unknown; children?: ReactNode }>; Thumbnail: FC<{ width?: number }> };
}
declare module "@textcortex/slidewise/style.css";
