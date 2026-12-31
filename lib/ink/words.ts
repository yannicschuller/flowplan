// The typed text of a surface in the order one reads it: from the top,
// then from the left. For screen readers, which get nothing out of the
// drawn page.
import { itemBounds, type Box } from "./geometry";
import type { InkItem } from "./model";

// `covered`: boxes that hide what is under them (closed tape).
export function wordsOn(items: InkItem[], covered: Box[] = []) {
  return items
    .flatMap((item) => (item.type === "text" ? [{ text: item.text, box: itemBounds(item) }] : []))
    .filter(({ box }) => !covered.some((c) => c.x < box.x + box.w && c.x + c.w > box.x && c.y < box.y + box.h && c.y + c.h > box.y))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    .map((entry) => entry.text)
    .join("\n");
}
