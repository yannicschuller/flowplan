// The dot grid behind a board (#942). Zoomed out, the dots no longer shrink
// away: the grid steps to every 5th, 25th … dot, and the finer level fades
// out smoothly as its dots crowd together. The opacity follows the zoom
// alone (no animation), so it never flickers and needs nothing for reduced
// motion.

// Distance of the dots on the board at the finest level, in board units.
export const GRID_SPACING = 24;
// Each coarser level keeps every 5th dot.
export const GRID_STEP = 5;
// Dots closer than GRID_MIN_PX on screen are gone; from GRID_FULL_PX on
// they are fully there.
export const GRID_MIN_PX = 8;
export const GRID_FULL_PX = 16;

export type GridLevel = { spacing: number; opacity: number };

// The levels drawn at a zoom: the finest one whose dots are at least
// GRID_MIN_PX apart (fading in up to GRID_FULL_PX) and the next coarser
// one, fully there – its dots lie on the finer ones, so fading the finer
// level out leaves exactly the coarser one.
export function gridLevels(zoom: number): GridLevel[] {
  if (!(zoom > 0) || !Number.isFinite(zoom)) return [{ spacing: GRID_SPACING, opacity: 1 }];
  let spacing = GRID_SPACING;
  while (spacing * zoom < GRID_MIN_PX) spacing *= GRID_STEP;
  const px = spacing * zoom;
  const opacity = Math.min(1, Math.max(0, (px - GRID_MIN_PX) / (GRID_FULL_PX - GRID_MIN_PX)));
  const fine = { spacing, opacity: Math.round(opacity * 1000) / 1000 };
  return fine.opacity >= 1 ? [fine] : [fine, { spacing: spacing * GRID_STEP, opacity: 1 }];
}
// The radius of a dot on screen: as before at 100 % and closer, never
// smaller than 0.75 px nor larger than 3 px.
export const gridDotRadius = (zoom: number) => Math.min(3, Math.max(0.75, zoom));
