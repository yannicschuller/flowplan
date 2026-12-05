// "Breite des Titels" in a list view (#932): the title part of every row is
// as wide as view.listTitleWidth (px) and the properties follow right after
// it. Unset is the automatic layout – the title as wide as it is, the
// properties at the far edge. Dragging the edge of the titles (or the arrow
// keys on it) stays between LIST_TITLE_MIN and LIST_TITLE_MAX; a
// double-click goes back to automatic.
export const LIST_TITLE_MIN = 120;
export const LIST_TITLE_MAX = 800;
// One arrow key press on the handle.
export const LIST_TITLE_STEP = 20;

export function clampListTitleWidth(width: number) {
  if (!Number.isFinite(width)) return LIST_TITLE_MIN;
  return Math.max(LIST_TITLE_MIN, Math.min(LIST_TITLE_MAX, Math.round(width)));
}

// The width after an arrow key on the handle; null for other keys.
export function listTitleWidthAfterKey(current: number, key: string) {
  if (key === "ArrowRight") return clampListTitleWidth(current + LIST_TITLE_STEP);
  if (key === "ArrowLeft") return clampListTitleWidth(current - LIST_TITLE_STEP);
  return null;
}
