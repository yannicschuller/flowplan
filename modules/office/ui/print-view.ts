"use client";
// A page to print of what an office editor draws: every sheet of paper with
// what is on it, with exactly the styles it needs, and nothing of the app.
// modules/ui/ui/print-page.ts hands it to the print dialog; the dialog's "Save
// as PDF" keeps the text as text, in the fonts of this device, so every
// script it can show is in the file.
type Leaf = { element: Element; width: number; height: number; scale?: number };

export const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
export const styleSheet = (css: string) => `<style>${css.replace(/<\//g, "<\\/")}</style>`;
// Pages of the app print the address behind a link; here it is in the PDF, and
// it would move what is laid out.
export const PLAIN_LINKS = ":is(.print-leaf, .book-sheet) a::after { content: none !important; }";
export function printDocumentOf(title: string, css: string, body: string) {
  return `<!doctype html><html lang="${escapeHtml(document.documentElement.lang)}" data-theme="light"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>${styleSheet(css)}</head><body>${body}</body></html>`;
}

// Leaves of paper, each on a page of its own size, printed to its edge.
export function printLeaves(title: string, leaves: Leaf[], more = "") {
  const sizes = [...new Set(leaves.map(({ width, height }) => `${width}px ${height}px`))];
  const css = [
    ...sizes.map((size, n) => `@page leaf${n} { size: ${size}; margin: 0; }\n.print-leaf${n} { page: leaf${n}; width: ${size.split(" ")[0]}; height: calc(${size.split(" ")[1]} - 1px); }`),
    // One pixel less than the page: rounding must not make another one.
    `html, body { margin: 0; padding: 0; background: #fff; }
.print-leaf { position: relative; overflow: hidden; break-after: page; break-inside: avoid; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.print-leaf:last-child { break-after: auto; }
.print-leaf > * { transform-origin: 0 0; }
${PLAIN_LINKS}`,
    ...[...new Set(leaves.map((leaf) => leaf.scale ?? 1))].filter((scale) => scale !== 1).map((scale) => `.${scaled(scale)} > * { transform: scale(${scale}); }`),
    usedStyles(leaves.map((leaf) => leaf.element)),
    more,
  ].join("\n");
  const body = leaves.map(({ element, width, height, scale = 1 }) => `<div class="print-leaf print-leaf${sizes.indexOf(`${width}px ${height}px`)}${scale === 1 ? "" : ` ${scaled(scale)}`}">${element.outerHTML}</div>`).join("");
  return printDocumentOf(title, css, `<div class="print-leaves">${body}</div>`);
}
const scaled = (scale: number) => `print-scale-${String(scale).replace(".", "-")}`;

// The rules of this page that say anything about these elements, with the
// values their variables have here, the fonts they name, and what they get
// from around them.
export function usedStyles(elements: Element[]): string {
  const root = elements[0];
  if (!root) return "";
  // What there is to match, each kind once.
  const kinds = new Map<string, Element>();
  const all = elements.flatMap((element) => [element, ...element.querySelectorAll("*")]);
  for (const el of all) kinds.set(`${el.tagName} ${[...el.attributes].filter((a) => a.name !== "style" && !/^data-pm-|^data-block-id|^data-layout-/.test(a.name)).map((a) => `${a.name}=${a.value}`).join(" ")} ${el.parentElement?.className}`, el);
  const some = [...kinds.values()],
    parts: string[] = [],
    faces: CSSFontFaceRule[] = [];
  const said = (selector: string) => {
    // ::before and :hover say nothing of whether the element is there.
    const plain = selector.replace(/::?(?:before|after|marker|placeholder|selection|first-letter|first-line)\b/g, "") || "*";
    if (/:(?:hover|active|focus|focus-visible|focus-within)\b/.test(plain.replace(/:not\([^)]*\)/g, ""))) return false;
    try {
      return some.some((el) => el.matches(plain));
    } catch {
      return false;
    }
  };
  const walk = (rules: CSSRuleList): string =>
    [...rules]
      .map((rule) => {
        if (rule instanceof CSSStyleRule) return said(rule.selectorText) ? rule.cssText : "";
        if (rule instanceof CSSFontFaceRule) return faces.push(rule) && "";
        if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches ? walk(rule.cssRules) : "";
        if (!("cssRules" in rule) || !(rule.cssRules instanceof CSSRuleList) || rule instanceof CSSKeyframesRule) return "";
        const inner = walk(rule.cssRules);
        return inner && `${rule.cssText.slice(0, rule.cssText.indexOf("{"))}{${inner}}`;
      })
      .filter(Boolean)
      .join("\n");
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try {
      if (!sheet.disabled) parts.push(walk(sheet.cssRules));
    } catch {
      // From elsewhere: not ours.
    }
  }
  const css = parts.join("\n"),
    own = all.map((el) => el.getAttribute("style") ?? "").join(";"),
    around = root.parentElement ?? document.body,
    look = getComputedStyle(around);
  // var(--x) as it is here; one variable may name others only by its value.
  const names = new Set([...`${css};${own}`.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
  const values = [...names].map((name) => [name, look.getPropertyValue(name).trim()]).filter(([, value]) => value);
  const inherited = ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "color", "text-align", "white-space", "font-feature-settings", "font-optical-sizing", "font-synthesis", "font-variant-ligatures"].map((name) => `${name}: ${look.getPropertyValue(name)};`);
  const named = `${css};${own};${values.map(([, value]) => value).join()};${inherited.join("")}`.toLowerCase();
  return `${written(faces, named)}\n:root { ${values.map(([name, value]) => `${name}: ${value};`).join(" ")} }\n.print-leaf { ${inherited.join(" ")} }\n${css}`;
}
// The page's own fonts that a text names.
const written = (faces: CSSFontFaceRule[], named: string) =>
  faces
    .filter((face) => named.includes(face.style.getPropertyValue("font-family").replace(/["']/g, "").toLowerCase()))
    .map((face) => absolute(face.cssText, face.parentStyleSheet?.href))
    .join("\n");
export function fontFaces(families: string): string {
  const faces: CSSFontFaceRule[] = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) if (rule instanceof CSSFontFaceRule) faces.push(rule);
    } catch {
      // From elsewhere: not ours.
    }
  }
  return written(faces, families.toLowerCase());
}
const absolute = (css: string, base: string | null | undefined) => css.replace(/url\("?([^")]+)"?\)/g, (all, url: string) => (url.startsWith("data:") ? all : `url("${new URL(url, base ?? location.href).href}")`));
