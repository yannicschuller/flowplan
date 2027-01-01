// Touch press feedback (#777): what a finger presses answers at once, the
// way native apps do – without the sideways shift of #377. The pure parts
// (which element, which kind of feedback, when it ends) live here and are
// unit-tested in tests/touch-press.test.ts; components/touch-feedback.tsx
// listens and sets the attribute, app/globals.css draws it.
//
// Two kinds (the maintainer's decision, after AppFlowy and Anytype):
// - "compact": icon buttons, chips, toolbar and tab bar buttons shrink to
//   98 % around their own centre – a small box, its middle stays put;
// - "row": full-width rows (sidebar pages, list rows, menu items, records,
//   settings rows) only dim, they never scale: a row scaled around its
//   middle moves its icon and title sideways (#377). The dim does not
//   animate: in WebKit an animated opacity gave the row a layer of its own
//   and the sidebar's rows shifted a little under a tap (#801).

/** What a finger can press. A record's card or line answers as a whole, not
 *  only the title in it that is its button (#2081). */
export const PRESSABLE =
  '.opener-area, button:not(.card-opener), .dropdown-item, a[href], [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"]';

/** Rows by their class or role: always dimmed, whatever their width. */
export const ROW =
  '.dropdown-item, [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], .page-nav-title, .page-nav, .home-page-row, .recent-card, .record-card, .notification-item, .notification-row, .setting-row, .settings-row, .main-nav > button:not(.main-nav-toggle), .page-menu-quick-item, tr';

/** Where nothing gets press feedback: text fields (editable content is
 *  left out by isContentEditable, which also knows the islands of a node
 *  view that are not editable) and what opts out. */
export const NO_PRESS = 'input, textarea, select, [data-no-press]';

/** The rows of the lists with a roving tab stop (the page tree with its
 *  records and journal days, the document list): a finger's tap focuses
 *  the row itself, without scrolling (#1100, components/touch-feedback.tsx). */
export const TAP_FOCUS_ROW = '[role="treeitem"][tabindex], [role="option"][tabindex]';

/** Wait this long before showing it: the start of a scroll does not flash. */
export const PRESS_DELAY_MS = 60;
/** A finger that moved this far scrolls (or drags); the press ends. */
export const PRESS_SLOP_PX = 10;
/** A tap quicker than the delay still shows it this long. */
export const PRESS_FLASH_MS = 90;
/** How that quick tap shows it, compact control or row: it only dims. The
 *  flash comes after the finger lifted – just when what the tap opened is
 *  placed against the control's box, or the next tap aims at it – and a
 *  shrink there would move the box under both (the whiteboard's tool
 *  options stayed open, #777). Held, a compact control still shrinks. */
export const PRESS_FLASH_KIND: PressKind = "row";
/** How long the way back keeps its transition. */
export const PRESS_RELEASE_MS = 160;

export type PressKind = "compact" | "row";

/** The kind of feedback for a pressed element of this size. A row: by its
 *  class or role, wider than 60 % of the window, an inline link (a box
 *  that cannot scale), or long and flat like a list row (wider than 160 px
 *  and at least five times as wide as tall – the sidebar rows on an iPad). */
export function pressKind(box: { width: number; height: number }, viewportWidth: number, element: { row: boolean; inline: boolean }): PressKind {
  if (element.row || element.inline) return "row";
  if (viewportWidth > 0 && box.width > viewportWidth * 0.6) return "row";
  if (box.width > 160 && box.width >= box.height * 5) return "row";
  return "compact";
}

/** Whether a finger moved beyond the slop since it came down. */
export function movedBeyondSlop(dx: number, dy: number, slop = PRESS_SLOP_PX) {
  return dx * dx + dy * dy > slop * slop;
}

/** Whether a finger's press on a menu button of a toolbar that scrolls
 *  sideways was a tap (#784): the finger stayed within the slop and the
 *  button stayed where it was (the bar did not scroll under it). Only a
 *  tap opens the menu; a swipe that starts on the button scrolls. */
export function wasTap(finger: { dx: number; dy: number }, button: { dx: number; dy: number }, slop = PRESS_SLOP_PX) {
  return !movedBeyondSlop(finger.dx, finger.dy, slop) && !movedBeyondSlop(button.dx, button.dy, slop / 2);
}
