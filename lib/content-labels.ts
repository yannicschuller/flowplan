// Labels the style sheets draw themselves (`content:` of ::before/::after):
// the page break's name on screen (app/print-options.css) and the title
// line of callouts (app/globals.css). They come from the translations
// (#695): app/layout.tsx puts them on the root as CSS variables for the
// page's language, so a new language needs no CSS rule. The style sheets
// keep the English text as the fallback.
import { calloutLabels } from "./callout-types";

type T = (de: string, en: string) => string;

// A CSS string: quotes and backslashes escaped, no line breaks, and no "<"
// (the rule sits in a <style> element, which "</style" would end).
export const cssString = (text: string) =>
  `"${text.replace(/[\\"]/g, "\\$&").replace(/</g, "\\3c ").replace(/[\r\n\f]+/g, " ")}"`;

export function contentLabelsCss(t: T) {
  const callout = calloutLabels(t);
  const vars: Record<string, string> = {
    "--page-break-label": t("Seitenumbruch", "Page break"),
    "--callout-label-note": callout.note,
    "--callout-label-tip": callout.tip,
    "--callout-label-important": callout.important,
    "--callout-label-warning": callout.warning,
    "--callout-label-caution": callout.caution,
  };
  return `:root{${Object.entries(vars)
    .map(([name, value]) => `${name}:${cssString(value)}`)
    .join(";")}}`;
}
