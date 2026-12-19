// Where a popover at the caret goes (the editor's link popover, the "@"
// picker): under the anchor when it fits there, else above when it fits
// there, else on the side with more room. Its height is held to the room on
// that side (at most `cap`), so its last rows and buttons stay in the window.
import { safeInsets } from "@/modules/ui/ui/safe-area";

export type CaretAnchor = { left: number; top: number; bottom: number };
export type CaretSpot = { left: number; top: number; maxHeight: number };

export function caretPopoverSpot(anchor: CaretAnchor, size: { width: number; height: number }, gap: number, cap = 360): CaretSpot {
  const safe = safeInsets();
  const left = Math.max(safe.left + 8, Math.min(anchor.left, window.innerWidth - safe.right - 8 - size.width));
  const below = anchor.bottom + gap;
  const roomBelow = window.innerHeight - safe.bottom - 8 - below;
  const roomAbove = anchor.top - gap - (safe.top + 8);
  const under = size.height <= roomBelow || (size.height > roomAbove && roomBelow >= roomAbove);
  const maxHeight = Math.max(0, Math.min(cap, under ? roomBelow : roomAbove));
  const top = under ? below : anchor.top - gap - Math.min(size.height, maxHeight);
  return { left, top, maxHeight };
}
