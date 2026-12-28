// Paper, margins and the headings of a text document, as numbers
// (modules/office/ui/document/page.ts, outline.tsx). Inside, everything is
// in twips as in the docx (1440 to the inch): A4 stays exactly A4.
export type PageSize = { width: number; height: number };
export type PageMargins = { top: number; right: number; bottom: number; left: number };
export const TWIPS = 1440;
export const twips = (inches: number) => Math.round(inches * TWIPS);
export const cm = (value: number) => (value / TWIPS) * 2.54;
export const fromCm = (value: number) => Math.round((value / 2.54) * TWIPS);

export const PAPERS = [
  { id: "a3", name: "A3", width: 16838, height: 23811 },
  { id: "a4", name: "A4", width: 11906, height: 16838 },
  { id: "a5", name: "A5", width: 8391, height: 11906 },
  { id: "b5", name: "B5", width: 9979, height: 14175 },
  { id: "letter", name: "Letter", width: 12240, height: 15840 },
  { id: "legal", name: "Legal", width: 12240, height: 20160 },
  { id: "tabloid", name: "Tabloid", width: 15840, height: 24480 },
] as const;
// Portrait whichever way round it lies; other programs round a little.
export const paperOf = ({ width, height }: PageSize) => {
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  return PAPERS.find((paper) => Math.abs(paper.width - short) < 30 && Math.abs(paper.height - long) < 30) ?? null;
};
export const turned = ({ width, height }: PageSize, landscape: boolean): PageSize => (landscape === width > height || width === height ? { width, height } : { width: height, height: width });

const margins = (side: number, top = side): PageMargins => ({ top, right: side, bottom: top, left: side });
export const MARGINS = [
  { id: "normal", de: "Normal", en: "Normal", margins: margins(fromCm(2.5)) },
  { id: "narrow", de: "Schmal", en: "Narrow", margins: margins(fromCm(1.27)) },
  { id: "moderate", de: "Mittel", en: "Moderate", margins: margins(fromCm(1.91), fromCm(2.54)) },
  { id: "wide", de: "Breit", en: "Wide", margins: margins(fromCm(5.08), fromCm(2.54)) },
] as const;
const SIDES = ["top", "right", "bottom", "left"] as const;
export const marginsOf = (own: PageMargins) => MARGINS.find((preset) => SIDES.every((side) => Math.abs(preset.margins[side] - own[side]) < 12)) ?? null;
// Something has to be left to write on.
export const LEAST = fromCm(2);
export const fits = (size: PageSize, own: PageMargins) => SIDES.every((side) => own[side] >= 0) && size.width - own.left - own.right >= LEAST && size.height - own.top - own.bottom >= LEAST;
// "2,5" as well as "2.5", in centimetres.
export function readCm(text: string): number | null {
  const typed = text.trim().replace(",", ".").replace(/\s*cm$/i, "");
  return /^\d{1,2}(\.\d{0,3})?$/.test(typed) ? fromCm(Number(typed)) : null;
}

// The library adds what is new at the end of a section's setup; Word wants
// the order of the standard and may refuse the file.
type Setup = { elements: { name?: string }[] };
const isSetup = <S>(setup: S): setup is S & Setup => setup instanceof Object && "elements" in setup && Array.isArray(setup.elements);
const ORDER = "headerReference footerReference footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg textDirection bidi rtlGutter docGrid printerSettings sectPrChange".split(" ");
export function inOrder<S>(setup: S): S {
  if (!isSetup(setup)) return setup;
  const rank = ({ name }: { name?: string }) => {
    const at = ORDER.indexOf((name ?? "").replace(/^w:/, ""));
    return at < 0 ? ORDER.length : at;
  };
  return { ...setup, elements: [...setup.elements].sort((a, b) => rank(a) - rank(b)) };
}
