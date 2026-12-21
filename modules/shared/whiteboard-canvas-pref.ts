import { z } from "zod";

// "Whiteboard-Fläche" (#399, Settings → Appearance & language and the
// board's "… → Ansicht und Aktionen"): whether the board's canvas follows
// the colour scheme – dark in dark mode, the default ("Wie das Gerät") –,
// always stays light or always is dark (#1374: the same three choices as
// the theme). Display only: the boards' colours are stored unchanged
// (modules/whiteboards/whiteboard-display-colors.ts), everyone sees their own choice and
// the exports stay light. Stored per person on the server
// (users.whiteboard_canvas: NULL = the default – "theme" –, "light" or "dark"),
// delivered with the bootstrap.
export const WHITEBOARD_CANVAS_PREFS = ["theme", "light", "dark"] as const;
export type WhiteboardCanvasPref = (typeof WHITEBOARD_CANVAS_PREFS)[number];
export const DEFAULT_WHITEBOARD_CANVAS: WhiteboardCanvasPref = "theme";
export const whiteboardCanvasSchema = z.enum(WHITEBOARD_CANVAS_PREFS);

// What a stored value means: only an explicit "light" or "dark" fixes the canvas.
export function whiteboardCanvasOf(value: z.JSONType | undefined): WhiteboardCanvasPref {
  return value === "light" || value === "dark" ? value : DEFAULT_WHITEBOARD_CANVAS;
}

// Whether the canvas is shown dark: always dark, or in dark mode unless kept light.
export function showsDarkCanvas(pref: WhiteboardCanvasPref, darkTheme: boolean): boolean {
  return pref === "dark" || (darkTheme && pref !== "light");
}
