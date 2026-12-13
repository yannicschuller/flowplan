// Pins (#1071): a page or record card on a whiteboard can be drawn as a
// compact map pin instead of a card – a round marker with the target's icon
// (or a dot) and its title as a label beside it. Meant for maps: a picture
// of a world, a floor plan, a site, with the records of a "Places" database
// pinned where they are.
//
// The look is stored on the element (`cardStyle: "pin"`, absent: the card).
// A pin is an ordinary element: it keeps its place on the board and grows
// and shrinks with the zoom like the picture under it, so it stays on the
// same spot of the map and an export shows it as on the board. Its marker
// is as large as the element is high; the label takes the rest of the
// width (cut with "…" when it does not fit).
//
// The marker's colour: for a record, the colour its database's mentions are
// coloured by (#1066, "Erwähnungen färben nach …", modules/document-model/mention-colors.ts –
// the option colour of the record's status or category), else the card's
// own colour. The colour comes with the record's live card data
// (modules/whiteboards/whiteboard-cards.ts), only for readers of the record and the
// property. Client-safe: the board (modules/whiteboards/ui/render.tsx) and
// the Markdown export's SVG (modules/whiteboards/whiteboard-svg.ts) draw from pinLayout().
import { isCellText } from "@/modules/database-model/empty-value";
import { isOptionColor, type OptionColor } from "@/modules/shared/option-colors";
import { hasOwnIcon, iconType } from "@/modules/document-model/page-link-icons";
import type { WhiteboardItem } from "./whiteboard-model";

export const CARD_STYLES = ["card", "pin"] as const;
export type CardStyle = (typeof CARD_STYLES)[number];
export const isCardStyle = <T>(value: T): value is T & CardStyle => CARD_STYLES.some((entry) => entry === value);

// How a card element is drawn: only cards can be pins.
export const cardStyleOf = (item: Pick<WhiteboardItem, "type" | "cardStyle">): CardStyle =>
  item.type === "card" && item.cardStyle === "pin" ? "pin" : "card";

// A new pin's marker (board units) and the widest label it gets.
export const PIN_MARKER = 32;
export const PIN_LABEL_MAX = 220;
// The size a card gets back when it stops being a pin.
export const CARD_SIZE = { record: { w: 260, h: 110 }, page: { w: 280, h: 80 } } as const;

// The markers' colours for the option colours of modules/shared/option-colors.ts:
// strong enough for a white ring and a white glyph, on a map picture too.
export const PIN_COLORS = {
  gray: "#6b7280",
  blue: "#1c7ed6",
  green: "#2f9e44",
  red: "#e03131",
  yellow: "#e8a90c",
  orange: "#f76707",
  purple: "#7048e8",
  pink: "#d6336c",
  teal: "#0c8599",
} satisfies Record<OptionColor, string>;
const HEX = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
// The marker's colour: the record's option colour (#1066), else the card's
// own colour, else the default of its kind.
export function pinColor(item: Pick<WhiteboardItem, "fill" | "rowId">, optionColor?: Parameters<typeof isOptionColor>[0]): string {
  if (isOptionColor(optionColor)) return PIN_COLORS[optionColor];
  if (isCellText(item.fill) && HEX.test(item.fill)) return item.fill;
  return item.rowId ? "#e0782c" : "#3b3fd8";
}

// What the marker shows: the target's own emoji or uploaded picture, else
// a dot (symbols of the icon library and the kinds' defaults included).
export type PinGlyph = { kind: "emoji"; text: string } | { kind: "image"; src: string } | { kind: "dot" };
export function pinGlyph(icon: string | null | undefined): PinGlyph {
  const own = (icon || "").trim();
  if (!own || !hasOwnIcon(own)) return { kind: "dot" };
  const type = iconType(own);
  if (type === "emoji") return { kind: "emoji", text: own };
  if (type === "image") return { kind: "image", src: own };
  return { kind: "dot" };
}

// A rough width of a text in a sans-serif font: wide characters (CJK,
// emoji) count as a whole em, the others a little more than half.
export function textWidth(text: string, font: number): number {
  let w = 0;
  for (const ch of text) w += /[ᄀ-￿]/.test(ch) && !/[ -⁯]/.test(ch) ? font : font * 0.58;
  return w;
}
// The title cut to `width`, with "…" when it had to be cut.
export function fitLabel(title: string, width: number, font: number): string {
  const text = title.replace(/\s+/g, " ").trim();
  if (textWidth(text, font) <= width) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join("")}…`, font) > width) chars.pop();
  return chars.length ? `${chars.join("").trimEnd()}…` : "";
}

// An uploaded picture inside the marker: a square within the circle
// (half its side, as a share of the radius).
export const PIN_IMAGE = 0.62;
export const pinFontSize =(marker: number) => Math.max(6, Math.round(marker * 0.44 * 10) / 10);

// The parts of a pin in the element's box: the marker (a circle on the
// left, as large as the element is high), the label beside it.
export type PinLayout = {
  cx: number;
  cy: number;
  r: number;
  font: number;
  label: string;
  labelX: number;
  labelY: number;
  labelW: number;
  labelH: number;
};
export function pinLayout(item: Pick<WhiteboardItem, "w" | "h">, title: string): PinLayout {
  const d = Math.max(4, Math.min(item.h, item.w));
  const font = pinFontSize(d);
  const pad = font * 0.45;
  const labelX = d + d * 0.18;
  const room = item.w - labelX;
  const label = room >= font * 1.5 ? fitLabel(title, room - pad * 2, font) : "";
  const labelH = Math.min(item.h, font * 1.6);
  return {
    cx: d / 2,
    cy: item.h / 2,
    r: d / 2,
    font,
    label,
    labelX,
    labelY: (item.h - labelH) / 2,
    labelW: label ? Math.min(room, textWidth(label, font) + pad * 2) : 0,
    labelH,
  };
}

// The element's new properties for a look: a pin as wide as its marker
// and label need (the label at most PIN_LABEL_MAX), a card its usual size.
// The element keeps its place (its top left corner).
export function cardStylePatch(item: Pick<WhiteboardItem, "type" | "rowId" | "cardStyle">, style: CardStyle, title: string): Partial<WhiteboardItem> {
  if (item.type !== "card") return {};
  if (style === "card") return item.cardStyle === "pin" ? { cardStyle: undefined, ...(item.rowId ? CARD_SIZE.record : CARD_SIZE.page) } : {};
  if (item.cardStyle === "pin") return {};
  const font = pinFontSize(PIN_MARKER);
  const label = Math.min(PIN_LABEL_MAX, Math.ceil(textWidth(title.trim() || "…", font) + font * 0.9));
  return { cardStyle: "pin", w: Math.round(PIN_MARKER * 1.18 + label), h: PIN_MARKER };
}

// A pin as SVG markup in its element's box (the Markdown export,
// modules/whiteboards/whiteboard-svg.ts). Texts and addresses are escaped here.
export function pinSvg(
  item: Pick<WhiteboardItem, "w" | "h" | "fill" | "rowId">,
  data: { title: string; icon?: string | null; color?: unknown; image?: (src: string) => string | null },
): string {
  const esc = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const l = pinLayout(item, data.title);
  const glyph = pinGlyph(data.icon);
  const font = "font-family=\"system-ui,-apple-system,'Segoe UI',sans-serif\"";
  const src = glyph.kind === "image" ? (data.image ? data.image(glyph.src) : glyph.src) : null;
  const inner =
    glyph.kind === "emoji"
      ? `<text x="${l.cx}" y="${l.cy}" text-anchor="middle" dominant-baseline="central" font-size="${l.r * 1.05}">${esc(glyph.text)}</text>`
      : src
        ? `<image href="${esc(src)}" x="${l.cx - l.r * PIN_IMAGE}" y="${l.cy - l.r * PIN_IMAGE}" width="${l.r * PIN_IMAGE * 2}" height="${l.r * PIN_IMAGE * 2}" preserveAspectRatio="xMidYMid meet"/>`
        : `<circle cx="${l.cx}" cy="${l.cy}" r="${l.r * 0.28}" fill="#ffffff"/>`;
  return (
    `<circle cx="${l.cx}" cy="${l.cy}" r="${Math.max(1, l.r - 1)}" fill="${esc(pinColor(item, data.color))}" stroke="#ffffff" stroke-width="${Math.max(1, l.r * 0.14)}" filter="url(#wb-shadow)"/>` +
    inner +
    (l.label
      ? `<rect x="${l.labelX}" y="${l.labelY}" width="${l.labelW}" height="${l.labelH}" rx="${l.labelH / 2}" fill="#ffffff" fill-opacity="0.92"/>` +
        `<text x="${l.labelX + l.font * 0.45}" y="${item.h / 2}" dominant-baseline="central" ${font} font-size="${l.font}" font-weight="600" fill="#1f2937">${esc(l.label)}</text>`
      : "")
  );
}
