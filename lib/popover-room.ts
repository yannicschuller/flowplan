import { safeInsets } from "../components/safe-area";
import { placeAtCaret, visibleArea, type Area, type Placement } from "./caret-popover";

// Less than this beside its button is no use for a month: two of its weeks.
const USEFUL = 260;

// Where a small popover goes that hangs on a button: below it, above it
// when it only fits there. On a phone held sideways a month is taller than
// either side – its last weeks and buttons lay below the screen, where
// nothing scrolls to. With little room on both sides it lies over the
// button, as high as the area allows; the rest scrolls inside it.
export function placeOnButton(anchor: { top: number; bottom: number }, height: number, area: Area, margin = 8): Placement {
  const place = placeAtCaret(anchor, height, area, { gap: 4, margin, max: Infinity });
  if (place.maxHeight >= Math.min(height, USEFUL)) return place;
  const maxHeight = Math.round(Math.max(0, Math.min(height, area.bottom - area.top - 2 * margin)));
  return { ...place, maxHeight, top: Math.round(Math.max(area.top + margin, Math.min(anchor.bottom + 4, area.bottom - margin - maxHeight))) };
}

// The same for an element, inside what the person sees: above the keyboard,
// out of the notch and the home indicator. `el` needs `overflow: auto` and
// the returned maxHeight.
export function popoverRoom(el: HTMLElement, anchor: { top: number; bottom: number }): Placement {
  const safe = safeInsets();
  const vv = window.visualViewport;
  const area = visibleArea(vv ? { offsetTop: vv.offsetTop, height: vv.height } : { offsetTop: 0, height: window.innerHeight }, { safeTop: safe.top });
  // Its full height: the content and the borders.
  const height = el.scrollHeight + (el.offsetHeight - el.clientHeight);
  return placeOnButton(anchor, height, { top: area.top, bottom: Math.min(area.bottom, window.innerHeight - safe.bottom) });
}
