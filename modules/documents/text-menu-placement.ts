// Where the text menu opens for a selection (modules/documents/ui/text-menu.tsx,
// #210): above the selection – unless there it would cover the editor's
// fixed formatting toolbar, another bar that stays at the top (the record
// dialog's heading, the page's top bar) or leave the visible area; then
// below it. Window coordinates throughout.

export type MenuRect = { left: number; top: number; right: number; bottom: number };

// The marks the text menu offers. Bold, italic and code stay at the text as
// quick access; underline, strikethrough and highlight live in the
// formatting toolbar (and keep their shortcuts) – the menu offers them only
// where that toolbar is not shown (focus mode, a page whose toolbar is
// hidden), so they stay reachable without a keyboard.
export type TextMenuMark = "bold" | "italic" | "underline" | "strike" | "highlight" | "code";
// A mark the person took out of the toolbar (#292, modules/shared/toolbar-layout.ts)
// is offered here as well, so it stays reachable.
export function textMenuMarks(toolbarShown: boolean, hiddenInToolbar: readonly string[] = []): TextMenuMark[] {
  const all: TextMenuMark[] = ["bold", "italic", "underline", "strike", "highlight", "code"];
  if (!toolbarShown) return all;
  return all.filter((mark) => mark === "bold" || mark === "italic" || mark === "code" || hiddenInToolbar.includes(mark));
}

function overlaps(a: MenuRect, b: MenuRect) {
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
}

export function textMenuSide({
  selection,
  menu,
  gap,
  minTop,
  toolbar,
  bars = [],
  prefer = "above",
  maxBottom = Infinity,
}: {
  // The selected text: its top and bottom.
  selection: { top: number; bottom: number };
  // Where the menu would be across (left, width) and how tall it is.
  menu: { left: number; width: number; height: number };
  // The space between the selection and the menu.
  gap: number;
  // The top of the visible area (window, keyboard-shifted view, the
  // scrolled dialog or page).
  minTop: number;
  // The editor's formatting toolbar, when shown. Above the selection it
  // keeps the menu below its bottom over the whole width: the menu covers
  // neither the toolbar nor what is shown above it.
  toolbar?: MenuRect | null;
  // Other bars that stay put over the text; the menu does not cover them.
  bars?: MenuRect[];
  // Notion's panel opens below the selection: "below" keeps it there while it
  // fits above `maxBottom`, and goes up (as "above" would) only where it
  // does not.
  prefer?: "above" | "below";
  maxBottom?: number;
}): "above" | "below" {
  if (prefer === "below" && selection.bottom + gap + menu.height <= maxBottom) return "below";
  const box = { left: menu.left, right: menu.left + menu.width, top: selection.top - gap - menu.height, bottom: selection.top - gap };
  let limit = minTop;
  if (toolbar && toolbar.bottom <= selection.top + 1) limit = Math.max(limit, toolbar.bottom);
  if (box.top < limit) return "below";
  if (toolbar && overlaps(box, toolbar)) return "below";
  return bars.some((bar) => overlaps(box, bar)) ? "below" : "above";
}

// After a selection made by touch (#917: a long press, the handles) the
// menu keeps clear of what the system draws around it: the handles hang
// below the selected text, Android's own selection bar (Copy, Paste …)
// sits above it. So the menu goes below the handles; where there is no
// room for that, above the system's bar; failing both, as far down as
// fits. Returns the menu's top (window coordinates).
export const TOUCH_HANDLE_ROOM = 36;
export const TOUCH_SYSTEM_BAR_ROOM = 64;
export function touchMenuTop({
  selection,
  height,
  minTop,
  maxBottom,
}: {
  selection: { top: number; bottom: number };
  height: number;
  // The visible area (below the bars at the top, above the keyboard and a
  // toolbar docked on it).
  minTop: number;
  maxBottom: number;
}): number {
  const below = selection.bottom + TOUCH_HANDLE_ROOM;
  if (below + height <= maxBottom) return below;
  const above = selection.top - TOUCH_SYSTEM_BAR_ROOM - height;
  if (above >= minTop) return above;
  return Math.max(minTop, Math.min(below, maxBottom - height));
}
