// The whiteboard pen (#455): a pen and a highlighter, each with its colour,
// width and opacity, remembered on this device as the last used setting.
// Every stroke stores its own look (`opacity`, `highlight`), so the board,
// its static renderings and the exports (modules/whiteboards/ui/
// board-export.ts, modules/whiteboards/whiteboard-svg.ts) draw it alike. Highlighter
// strokes are multiplied over what lies under them, like a marker on paper
// (on the dark canvas they are only translucent: app/whiteboard-draw.css).
import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";
import type { WhiteboardItem } from "./whiteboard-model";

export type PenMode = "pen" | "highlighter";
export type PenStyle = { color: string; width: number; opacity: number };
export type PenSettings = { mode: PenMode; pen: PenStyle; highlighter: PenStyle };

// Fine, medium, bold – the same steps as a selected line's width for the
// pen, broad ones for the highlighter.
export const PEN_WIDTHS = [2, 3, 5] as const;
export const HIGHLIGHTER_WIDTHS = [12, 20, 32] as const;
export const HIGHLIGHTER_COLORS = ["#ffd43b", "#ffa94d", "#ff8787", "#faa2c1", "#b197fc", "#74c0fc", "#8ce99a", "#c0eb75"];
export const HIGHLIGHTER_OPACITY = 0.35;
// The opacity slider: 10–100 %, in steps of 5.
export const MIN_OPACITY = 0.1;
export const OPACITY_STEP = 0.05;

export const DEFAULT_PEN: PenSettings = {
  mode: "pen",
  pen: { color: "#1f2937", width: 3, opacity: 1 },
  highlighter: { color: HIGHLIGHTER_COLORS[0], width: HIGHLIGHTER_WIDTHS[1], opacity: HIGHLIGHTER_OPACITY },
};

const HEX = /^#[0-9a-f]{6}$/i;
const opacityInput = z.transform((value) => Number.isFinite(value) ? Number(value) : 1);
const penInput = z.transform((raw) => {
  const s = z.util.isObject(raw) || Array.isArray(raw) ? raw : {};
  return {
    mode: "mode" in s ? s.mode : undefined,
    pen: "pen" in s ? s.pen : undefined,
    highlighter: "highlighter" in s ? s.highlighter : undefined,
  };
});
const legacyPenWidth = z.transform((value) => Number(value));
// An opacity as stored: 0.1–1 in steps of 0.05; anything else is full.
export function cleanOpacity(value: z.input<typeof opacityInput>): number {
  const stepped = Math.round(opacityInput.parse(value) / OPACITY_STEP) * OPACITY_STEP;
  return Math.round(Math.min(1, Math.max(MIN_OPACITY, stepped)) * 100) / 100;
}
function cleanStyle(raw: z.output<typeof penInput>["pen"], fallback: PenStyle, widths: readonly number[]): PenStyle {
  const s = z.util.isObject(raw) || Array.isArray(raw) ? raw : {};
  const color = "color" in s ? s.color : undefined;
  const width = "width" in s ? s.width : undefined;
  const opacity = "opacity" in s ? s.opacity : undefined;
  return {
    color: isCellText(color) && HEX.test(color) ? color.toLowerCase() : fallback.color,
    width: widths.find((step) => step === width) ?? fallback.width,
    opacity: opacity === undefined ? fallback.opacity : cleanOpacity(opacity),
  };
}
export function cleanPenSettings(raw: z.input<typeof penInput>, legacyWidth?: z.input<typeof legacyPenWidth>): PenSettings {
  const s = penInput.parse(raw);
  const pen = cleanStyle(s.pen, DEFAULT_PEN.pen, PEN_WIDTHS);
  // Earlier versions kept only the pen's width.
  if (!s.pen) {
    const width = legacyPenWidth.parse(legacyWidth);
    if (PEN_WIDTHS.some((w) => w === width)) pen.width = Number(legacyWidth);
  }
  return {
    mode: s.mode === "highlighter" ? "highlighter" : "pen",
    pen,
    highlighter: cleanStyle(s.highlighter, DEFAULT_PEN.highlighter, HIGHLIGHTER_WIDTHS),
  };
}

const KEY = "flowplan-board-pen";
const LEGACY_WIDTH_KEY = "flowplan-board-pen-width";
export function loadPenSettings(): PenSettings {
  try {
    return cleanPenSettings(JSON.parse(localStorage.getItem(KEY) || "null"), localStorage.getItem(LEGACY_WIDTH_KEY));
  } catch {
    return cleanPenSettings(null);
  }
}
export function savePenSettings(settings: PenSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}

// The properties of a new stroke drawn with the setting.
export function strokeProps(settings: PenSettings): Pick<WhiteboardItem, "stroke" | "strokeWidth" | "opacity" | "highlight"> {
  const style = settings[settings.mode];
  const opacity = cleanOpacity(style.opacity);
  return {
    stroke: style.color,
    strokeWidth: style.width,
    ...(opacity < 1 && { opacity }),
    ...(settings.mode === "highlighter" && { highlight: true }),
  };
}

// How a stored stroke is drawn: its opacity (undefined: opaque) and
// whether it is a highlighter stroke.
type StrokeLook = { opacity?: number; highlight: boolean };
export function strokeLook(item: Pick<WhiteboardItem, "opacity" | "highlight">): StrokeLook {
  const opacity = item.opacity === undefined ? 1 : cleanOpacity(item.opacity);
  return { ...(opacity < 1 && { opacity }), highlight: item.highlight === true };
}
