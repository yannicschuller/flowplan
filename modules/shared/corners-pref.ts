import { z } from "zod";

// "Ecken" (#1374, Settings → Darstellung & Sprache): how round the corners
// of the whole interface are – buttons, fields, cards, menus, dialogs and
// the settings' panels alike.
//   sharp  – "Eckig": square corners (0–2 px), like the window's frame
//   medium – "Mittel": today's look, exactly (the default)
//   round  – "Rund": larger corners everywhere
// Applied by scaling the radius tokens (--radius-xs/sm/md/lg, app/globals.css
// "Corners") under data-corners on <html> and on the app's root (the first
// paint, rendered on the server); --radius-full (pills, avatars) stays.
// Stored per person on the server (users.corners: NULL = the default), so
// it follows the person to every device (modules/appearance/user-corners.ts).
// Pure: no React, no DOM, no database.
export const CORNERS = ["sharp", "medium", "round"] as const;
export type Corners = (typeof CORNERS)[number];
export const DEFAULT_CORNERS: Corners = "medium";
export const cornersSchema = z.enum(CORNERS);

// What a stored value means: anything unknown is the default.
export function cornersOf(value: z.JSONType | undefined): Corners {
  return value === "sharp" || value === "round" ? value : DEFAULT_CORNERS;
}

// The attribute value on <html> and the app's root: none for the default,
// so nothing at all changes.
export function cornersAttribute(value: z.JSONType | undefined): string | undefined {
  const corners = cornersOf(value);
  return corners === DEFAULT_CORNERS ? undefined : corners;
}

