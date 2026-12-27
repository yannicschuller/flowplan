import { safeInsets } from "../components/safe-area";
import { placeAtCaret, visibleArea, type Placement } from "./caret-popover";

// Where a small popover goes that hangs on a button: below it, above it
// when it only fits there, else on the side with more room and only as high
// as that – inside what the person sees (above the keyboard, out of the
// notch and the home indicator). On a phone held sideways a month is
// taller than either side: without a height of its own its last weeks and
// buttons lay below the screen, where nothing scrolls to. `el` needs
// `overflow: auto` and the returned maxHeight.
export function popoverRoom(el: HTMLElement, anchor: { top: number; bottom: number }): Placement {
  const safe = safeInsets();
  const vv = window.visualViewport;
  const area = visibleArea(vv ? { offsetTop: vv.offsetTop, height: vv.height } : { offsetTop: 0, height: window.innerHeight }, { safeTop: safe.top });
  // Its full height, without the borders that offsetHeight adds.
  const height = el.scrollHeight + (el.offsetHeight - el.clientHeight);
  return placeAtCaret(anchor, height, { top: area.top, bottom: Math.min(area.bottom, window.innerHeight - safe.bottom) }, { gap: 4, max: Infinity });
}
