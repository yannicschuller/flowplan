// Documents: blocks and spans as elements (docs/specs/displays.md §6).
// Unknown types show nothing.
import type { Block, PaletteColor, Span } from "../../types";
import { append, h } from "./dom";
import { picture } from "./media";
import type { View } from "./model";

const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
export const color = (name: PaletteColor | null | undefined | string) => (name && COLORS.indexOf(name) >= 0 ? `c-${name}` : "");

export function spans(list: Span[]): Node[] {
  return (list || []).map((span) => {
    const names = [span.bold && "b", span.italic && "i", span.strike && "s", span.code && "code", span.color && `ink ${color(span.color)}`].filter(Boolean).join(" ");
    return names ? h("span", names, span.text) : document.createTextNode(span.text);
  });
}
function list(block: Extract<Block, { type: "list" }>) {
  const counts: number[] = [];
  return h(
    "div",
    "list",
    ...block.items.map((item) => {
      const depth = Math.max(0, Math.min(5, item.depth || 0));
      counts.length = Math.min(counts.length, depth + 1);
      counts[depth] = (counts[depth] === undefined ? (depth ? 0 : (block.start || 1) - 1) : counts[depth]) + 1;
      const numbered = item.ordered === undefined ? block.ordered : item.ordered;
      const box = item.checked !== undefined;
      return h("div", `item d${depth}${item.checked ? " done" : ""}`, h("span", box ? `box${item.checked ? " on" : ""}` : "mark", box ? "" : numbered ? `${counts[depth]}.` : "•"), h("span", "text", ...spans(item.spans)));
    }),
  );
}
export function block(b: Block): HTMLElement | null {
  switch (b.type) {
    case "heading":
      return h("div", `h h${b.level}`, ...spans(b.spans));
    case "paragraph":
      return h("p", "", ...spans(b.spans));
    case "list":
      return list(b);
    case "quote":
      return h("blockquote", "", ...blocks(b.blocks));
    case "callout":
      return h("div", `callout ${color(b.color)}`, b.icon && h("span", "icon", b.icon), h("div", "inner", ...blocks(b.blocks)));
    case "code":
      return h("pre", "", b.text);
    case "image": {
      const image = picture(b.imageUrl, window.innerWidth, "", b.alt || "");
      if (!image) return null;
      const box = h("div", "image", image);
      box.dataset.ratio = String(b.width > 0 && b.height > 0 ? b.width / b.height : 1.5);
      box.dataset.width = String(b.width);
      return box;
    }
    case "table": {
      const table = h("table");
      b.rows.forEach((row, i) => {
        const line = h("tr");
        append(line, row.map((cell) => h(b.header && !i ? "th" : "td", "", ...spans(cell))));
        table.appendChild(line);
      });
      return table;
    }
    case "divider":
      return h("div", "divider");
    case "unsupported":
      return h("div", "unsupported", b.label);
    default:
      return null;
  }
}
export const blocks = (list: Block[]) => (list || []).map(block).filter((el): el is HTMLElement => !!el);

// Pictures get their size from the model before they have loaded: nothing
// moves when they do.
export function sizeImages(root: Element, width: number, height: number) {
  for (const box of Array.from(root.querySelectorAll<HTMLElement>(".image"))) {
    const ratio = Number(box.dataset.ratio) || 1.5;
    const w = Math.min(width, height * ratio, Math.max(Number(box.dataset.width) * 1.5 || 0, width * 0.3));
    box.style.width = `${Math.floor(w)}px`;
    box.style.height = `${Math.floor(w / ratio)}px`;
  }
}

// A document as pages: its blocks flow through columns as high as the
// screen, so no line is ever cut, and turning a page moves on by a screen.
export function flow(list: Block[]): View {
  const inner = h("div", "flow-inner", ...blocks(list));
  const el = h("div", "flow", inner);
  let step = 0;
  return {
    el,
    layout() {
      const width = el.clientWidth,
        height = el.clientHeight;
      const gap = Math.round(width * 0.05);
      const columns = (count: number, large = false) => {
        const column = Math.floor((width - gap * (count - 1)) / count);
        el.classList.toggle("wide", large);
        inner.style.columnWidth = `${column}px`;
        inner.style.columnGap = `${gap}px`;
        sizeImages(inner, count === 1 ? Math.min(column, height * 1.4) : column, height * (count === 1 ? 0.6 : 0.5));
        return Math.max(1, Math.round((inner.scrollWidth + gap) / (width + gap)));
      };
      step = width + gap;
      // One column while it fits, in large type if that does; else two
      // beside each other, on a high screen one after the other.
      if (columns(1, true) === 1 || columns(1) === 1) return 1;
      return columns(width > height * 1.2 ? 2 : 1);
    },
    page(index) {
      inner.style.transform = index ? `translateX(${-index * step}px)` : "";
    },
  };
}
