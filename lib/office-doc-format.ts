// What the toolbar of text documents offers (components/office/document/toolbar.tsx).
type LinkedStyle = { id: string; type: string; definition?: { attrs?: { name?: string } } };
type T = (de: string, en: string) => string;

// The usual ones; those of the file are added. A device without one shows
// the closest it has, the file keeps the name.
export const FONTS = ["Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Helvetica", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];
// Colours of the text itself, stored in the file.
export const TEXT_COLORS = [
  { color: "#000000", de: "Schwarz", en: "Black" },
  { color: "#595959", de: "Grau", en: "Grey" },
  { color: "#c00000", de: "Rot", en: "Red" },
  { color: "#c55a11", de: "Orange", en: "Orange" },
  { color: "#7f6000", de: "Ocker", en: "Ochre" },
  { color: "#538135", de: "Grün", en: "Green" },
  { color: "#1f7a7a", de: "Petrol", en: "Teal" },
  { color: "#2e74b5", de: "Blau", en: "Blue" },
  { color: "#1f3864", de: "Dunkelblau", en: "Dark blue" },
  { color: "#7030a0", de: "Violett", en: "Purple" },
  { color: "#c2185b", de: "Pink", en: "Pink" },
  { color: "#ffffff", de: "Weiß", en: "White" },
];
// Word knows 16 of these by name; these are among them, so a highlight stays
// one there.
export const HIGHLIGHTS = [
  { color: "#ffff00", de: "Gelb", en: "Yellow" },
  { color: "#00ff00", de: "Hellgrün", en: "Bright green" },
  { color: "#00ffff", de: "Türkis", en: "Turquoise" },
  { color: "#ff00ff", de: "Pink", en: "Pink" },
  { color: "#ff0000", de: "Rot", en: "Red" },
  { color: "#c0c0c0", de: "Hellgrau", en: "Light grey" },
];

// The styles people know first and in their usual order, then the file's own.
const FIRST = ["normal", "title", "subtitle", "heading 1", "heading 2", "heading 3", "heading 4", "heading 5", "heading 6", "quote", "intense quote", "caption", "no spacing"];
// Styles that belong to a function of Word's (lists, headers, contents), not
// to a choice.
const HIDDEN = /^(toc|index|header|footer|footnote|endnote|annotation|balloon|list|table of|macro|envelope|body text|comment|envelope|message|plain text|block text|closing|signature|salutation|date|note|e-mail|html|normal indent|normal \(web\)|document map)/;
export const nameOf = (style: LinkedStyle) => (style.definition?.attrs?.name || style.id).trim();
export function orderedStyles<S extends LinkedStyle>(all: S[]): S[] {
  const rank = (style: S) => {
    const at = FIRST.indexOf(nameOf(style).toLowerCase());
    return at < 0 ? FIRST.length : at;
  };
  return all
    .filter((style) => style.type === "paragraph" && style.definition?.attrs && !HIDDEN.test(nameOf(style).toLowerCase()) && !/^heading [7-9]$/i.test(nameOf(style)))
    .sort((a, b) => rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b)));
}
export function styleName(style: LinkedStyle, t: T): string {
  const name = nameOf(style),
    known = name.toLowerCase();
  const heading = /^heading (\d)$/.exec(known);
  if (heading) return t(`Überschrift ${heading[1]}`, `Heading ${heading[1]}`);
  if (known === "normal") return t("Standard", "Normal");
  if (known === "title") return t("Titel", "Title");
  if (known === "subtitle") return t("Untertitel", "Subtitle");
  if (known === "quote") return t("Zitat", "Quote");
  if (known === "intense quote") return t("Starkes Zitat", "Intense quote");
  if (known === "caption") return t("Beschriftung", "Caption");
  if (known === "no spacing") return t("Ohne Abstand", "No spacing");
  return name;
}
