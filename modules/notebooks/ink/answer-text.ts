// A longer text on a sheet or drawing (#1536): text items do not wrap by
// themselves and hold INK_LIMITS.textLength characters, so an answer of the
// AI is broken into lines that fit and, where needed, into several items one
// below the other. Smaller type when it would not fit the sheet otherwise.
import type { Box } from "./geometry";
import { INK_LIMITS, LINE_HEIGHT, inkId, type InkItem, type InkText } from "@/modules/shared/ink/model";
import { besideBox } from "./selection";
import { textWidth } from "./text-style";

type Look = Pick<InkText, "color" | "size" | "font" | "rec">;
const MIN_SIZE = 7;
const MARGIN = 8;

export function wrapInkText(text: string, width: number, look: Pick<InkText, "size" | "font">) {
  const chars = Math.min(INK_LIMITS.textLength, Math.max(8, Math.floor(width / textWidth({ ...look, text: "x" }))));
  return text.split("\n").flatMap((line) => {
    const indent = /^\s*/.exec(line)![0].slice(0, Math.floor(chars / 2));
    const out: string[] = [];
    let rest = line.trimEnd();
    while (rest.length > chars) {
      const space = rest.lastIndexOf(" ", chars);
      let cut = space > indent.length ? space : chars;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut -= 1;
      out.push(rest.slice(0, cut).trimEnd());
      rest = indent + rest.slice(cut).trimStart();
    }
    return [...out, rest];
  });
}

// The sheet with the answer on it, null when it holds no more elements: ink
// beyond INK_LIMITS.itemsPerPage is dropped when it is saved.
export function withAnswer(list: InkItem[], added: InkItem[], replaced?: ReadonlySet<string>): InkItem[] | null {
  const next = [...(replaced ? list.filter((item) => !replaced.has(item.id)) : list), ...added];
  return next.length > INK_LIMITS.itemsPerPage ? null : next;
}

// `box`: the selection. `beside` puts the text next to it (or below it, or
// where there is room), else it takes the selection's place.
export function answerTextItems(text: string, look: Look, box: Box, sheet: { width: number; height: number }, beside: boolean): InkText[] {
  let size = look.size;
  let at = { x: box.x, y: box.y };
  let lines: string[] = [];
  let step = 0;
  for (;;) {
    const style = { ...look, size };
    step = size * LINE_HEIGHT.default;
    const right = sheet.width - (box.x + box.w) - 12 - MARGIN;
    const room = beside && right >= sheet.width * 0.3 ? right : Math.max(sheet.width * 0.3, sheet.width - box.x - MARGIN);
    lines = wrapInkText(text, room, style);
    const w = textWidth({ ...style, text: lines.join("\n") }),
      h = lines.length * step;
    if (beside) at = besideBox(box, sheet, { w, h });
    // On the sheet as a whole.
    at = { x: Math.max(0, Math.min(at.x, sheet.width - w)), y: Math.max(0, Math.min(at.y, sheet.height - h)) };
    if (h <= sheet.height || size <= MIN_SIZE) break;
    size = Math.max(MIN_SIZE, Math.round(size * 0.85 * 10) / 10);
  }
  const items: InkText[] = [];
  let from = 0;
  while (from < lines.length) {
    let to = from,
      length = 0;
    while (to < lines.length && (to === from || length + 1 + lines[to].length <= INK_LIMITS.textLength)) length += lines[to++].length + 1;
    const part = lines.slice(from, to).join("\n");
    if (part.trim())
      items.push({ ...look, id: inkId(), type: "text", size, x: Math.round(at.x * 100) / 100, y: Math.round((at.y + from * step) * 100) / 100, text: part.slice(0, INK_LIMITS.textLength) });
    from = to;
  }
  return items;
}
