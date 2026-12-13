"use client";
// Measures an element's text with the board's own text layout (#1017,
// modules/whiteboards/whiteboard-text-fit.ts): a hidden .wb-text box inside the board, so
// the font, line height and wrapping are exactly those of render.tsx's
// TextBox. Rich text is built from the same parsed blocks as RichText
// (rich-text.tsx) – as DOM nodes with text content, never as HTML.
import { hasRichText, parseRichText, type Span } from "@/modules/whiteboards/whiteboard-richtext";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { TextMeasure } from "@/modules/whiteboards/whiteboard-text-fit";
import { boardFontClass } from "@/modules/whiteboards/whiteboard-text-style";
import { mentionHref, parseMention } from "@/modules/whiteboards/whiteboard-links";
import { linkIconFor } from "@/modules/editor-kit/ui/page-link-icons-store";
import { iconType } from "@/modules/document-model/page-link-icons";
import { BOARD_HEADING, BOARD_INLINE_ICON, BOARD_LINK, MENTION_EMOJI, MENTION_GLYPH, MENTION_ICON, PAGE_MENTION } from "./rich-styles";

function spanNode(span: Span): Node {
  let node: Node = document.createTextNode(span.text);
  // A library symbol takes 1em, as the board draws it (rich-text.tsx).
  if (span.icon) {
    const icon = document.createElement("span");
    icon.className = BOARD_INLINE_ICON;
    const box = document.createElement("span");
    box.className = "wb-inline-icon-box";
    icon.append(box);
    node = icon;
  }
  for (const [on, tag] of [
    [span.bold, "strong"],
    [span.italic, "em"],
    [span.underline, "u"],
  ] as const) {
    if (!on) continue;
    const el = document.createElement(tag);
    el.append(node);
    node = el;
  }
  if (span.size) {
    const sized = document.createElement("span");
    sized.className = `wb-size-${span.size}`;
    sized.append(node);
    node = sized;
  }
  if (!span.href) return node;
  const link = document.createElement("span");
  link.className = BOARD_LINK;
  // A mention of a page or record with its icon (#1086, rich-text.tsx):
  // the icon's room, as the board draws it.
  const mention = parseMention(span.href);
  const name = mention?.kind === "page" ? linkIconFor(mentionHref(mention)) : null;
  if (name) {
    link.className = PAGE_MENTION;
    const icon = document.createElement("span");
    icon.className = iconType(name) === "emoji" ? MENTION_EMOJI : MENTION_ICON;
    const glyph = document.createElement("span");
    glyph.className = MENTION_GLYPH;
    icon.append(glyph);
    link.append(icon);
  }
  link.append(node);
  return link;
}
function fillRich(box: HTMLElement, text: string) {
  const rich = document.createElement("div");
  rich.className = "wb-rich";
  for (const block of parseRichText(text)) {
    if (block.kind === "p") {
      const p = document.createElement("p");
      if (block.heading) p.className = BOARD_HEADING;
      if (block.spans.length) p.append(...block.spans.map(spanNode));
      else p.append(document.createElement("br"));
      rich.append(p);
      continue;
    }
    const list = document.createElement(block.kind);
    if (block.kind === "ol") list.setAttribute("start", String(block.start));
    for (const item of block.items) {
      const li = document.createElement("li");
      li.append(...item.map(spanNode));
      list.append(li);
    }
    rich.append(list);
  }
  box.append(rich);
}

// A measure for one element's text, inside `host` (the board's element).
// The hidden box stays in the board for the next measurement.
export function textMeasure(host: HTMLElement | null, item: Pick<WhiteboardItem, "type" | "text" | "bold" | "italic" | "underline" | "font">): TextMeasure | null {
  if (!host) return null;
  let wrap = host.querySelector<HTMLElement>(":scope > .wb-fit-measure");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "wb-fit-measure";
    wrap.setAttribute("aria-hidden", "true");
    host.append(wrap);
  }
  const box = document.createElement("div");
  box.className = `wb-text${boardFontClass(item)}`;
  box.style.fontWeight = item.bold ? "700" : "400";
  box.style.fontStyle = item.italic ? "italic" : "";
  box.style.textDecoration = item.underline ? "underline" : "";
  const text = item.text || "";
  if (hasRichText(text)) fillRich(box, text);
  else box.textContent = text;
  wrap.replaceChildren(box);
  return (fontSize, width) => {
    box.style.width = `${width}px`;
    box.style.fontSize = `${fontSize}px`;
    return box.getBoundingClientRect().height;
  };
}
