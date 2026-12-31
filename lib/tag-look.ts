// How a tag looks (#948), the part shared by the server and the browser:
// the colour a tag named like a colour gets ("blue", "Grün", "rouge" …) and
// the optional icon in its chip – an emoji or a symbol of the icon library
// (lib/icon-library.ts), drawn in the tag's colour. No images.
//
// A tag's colour is "automatic" (page_tags.color_auto = 1) until someone
// chooses one: new tags named like a colour get that colour, the others
// the next colour in turn (lib/page-properties-server.ts). A chosen colour
// is never replaced – not by a rename, an import or the backfill of
// existing tags (data step tag-colors-166, lib/data-steps.ts).
import { tagColorFrom, type PageTagColor } from "./page-properties";
import { isLibraryIcon } from "./icon-library";

// Names folded for comparing: lower case, without accents (ł and ß
// spelled out), dashes and underscores as spaces, no leading "#".
export function foldColorName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en")
    .replace(/ł/g, "l")
    .replace(/ß/g, "ss")
    .replace(/^#+/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// The colour words of the interface languages (de, en, fr, pl, pt, ru, zh, ko).
// Brown has no colour of its own in the palette: it takes orange, the
// nearest.
const WORDS: Record<PageTagColor, string[]> = {
  blue: ["blue", "blau", "bleu", "bleue", "niebieski", "niebieska", "niebieskie", "azul", "синий", "синяя", "синее", "голубой", "голубая", "蓝", "蓝色", "藍", "藍色", "파란색", "파랑", "블루"],
  red: ["red", "rot", "rouge", "czerwony", "czerwona", "czerwone", "vermelho", "vermelha", "красный", "красная", "красное", "红", "红色", "紅", "紅色", "빨간색", "빨강", "레드"],
  green: ["green", "grün", "gruen", "vert", "verte", "zielony", "zielona", "zielone", "verde", "зелёный", "зелёная", "зелёное", "绿", "绿色", "綠", "綠色", "초록색", "초록", "녹색", "그린"],
  yellow: ["yellow", "gelb", "jaune", "żółty", "żółta", "żółte", "amarelo", "amarela", "жёлтый", "жёлтая", "жёлтое", "黄", "黄色", "黃", "黃色", "노란색", "노랑", "옐로"],
  orange: [
    "orange", "pomarańczowy", "pomarańczowa", "pomarańczowe", "laranja", "оранжевый", "оранжевая", "оранжевое", "橙", "橙色", "橘色", "주황색", "주황", "오렌지색",
    // brown
    "brown", "braun", "marron", "brun", "brune", "brązowy", "brązowa", "brązowe", "marrom", "castanho", "castanha", "коричневый", "коричневая", "коричневое", "棕", "棕色", "褐色", "咖啡色", "갈색",
  ],
  purple: ["purple", "violet", "lila", "violett", "violette", "fioletowy", "fioletowa", "fioletowe", "roxo", "roxa", "фиолетовый", "фиолетовая", "фиолетовое", "紫", "紫色", "보라색", "보라", "퍼플"],
  pink: ["pink", "rosa", "rose", "różowy", "różowa", "różowe", "розовый", "розовая", "розовое", "粉", "粉色", "粉红", "粉红色", "粉紅", "粉紅色", "분홍색", "분홍", "핑크"],
  gray: ["gray", "grey", "grau", "gris", "grise", "szary", "szara", "szare", "cinza", "cinzento", "cinzenta", "серый", "серая", "серое", "灰", "灰色", "회색", "그레이"],
  teal: ["teal", "türkis", "tuerkis", "turquoise", "cyan", "turkusowy", "turkusowa", "turkusowe", "turquesa", "бирюзовый", "бирюзовая", "бирюзовое", "青色", "青绿", "青绿色", "蓝绿色", "청록색", "청록"],
};
const BY_WORD = new Map<string, PageTagColor>(
  (Object.entries(WORDS) as [PageTagColor, string[]][]).flatMap(([color, words]) => words.map((word) => [foldColorName(word), color] as const)),
);
// "Light blue", "Hellblau", "bleu clair", "dark-red": the colour itself.
const BEFORE = /^(?:(?:light|dark|pale|bright|hell|dunkel|jasno|ciemno)\s?)/;
const AFTER = /\s(?:clair|claire|fonce|foncee|claro|clara|escuro|escura)$/;

// The palette colour a tag named like a colour gets; null for other names.
export function tagColorForName(name: string): PageTagColor | null {
  const folded = foldColorName(name);
  if (!folded || folded.length > 40) return null;
  return BY_WORD.get(folded) ?? BY_WORD.get(folded.replace(BEFORE, "").replace(AFTER, "")) ?? null;
}

// ---- Icons ----

export const MAX_TAG_ICON = 64;
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Component}‍️]+$/u;
const LIBRARY = /^icon:([A-Za-z]+)(?::#[0-9a-fA-F]{6})?$/;

// A tag icon as stored: an emoji, or "icon:<Name>" of the icon library (a
// colour picked with it is dropped – the chip draws it in the tag's
// colour); "" for none; null for anything else (refused).
export function cleanTagIcon(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const icon = raw.trim();
  if (!icon) return "";
  const library = LIBRARY.exec(icon);
  if (library) return isLibraryIcon(library[1]) ? `icon:${library[1]}` : null;
  return icon.length <= 16 && EMOJI.test(icon) && !/^[0-9#*]+$/.test(icon) ? icon : null;
}
// The library symbol of a stored icon ("icon:Star" → "Star"), else null.
export function tagIconName(icon: string | null | undefined): string | null {
  const m = /^icon:([A-Za-z]+)$/.exec(icon || "");
  return m && isLibraryIcon(m[1]) ? m[1] : null;
}

// ---- Colours of new tags ----

// The colour of a new tag and whether it counts as automatic: a colour
// given (chosen by a person, or brought by an import, a copy or an
// archive) wins – except grey or an unknown colour from an import
// (`imported`), which a colour name replaces; then the name's colour; then
// `next`, the next colour in turn. An archive says whether its colour was
// automatic (`auto`).
export function newTagColor(
  name: string,
  given: string | undefined,
  next: PageTagColor,
  options: { imported?: boolean; auto?: boolean } = {},
): { color: PageTagColor; auto: boolean } {
  const named = tagColorForName(name);
  if (given) {
    const color = tagColorFrom(given);
    if (!(options.imported && named && color === "gray")) return { color, auto: !!options.auto };
  }
  return named ? { color: named, auto: true } : { color: next, auto: true };
}
