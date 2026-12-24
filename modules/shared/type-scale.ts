// The interface's type scale (app/globals.css --text-2xs … --text-xl) from
// its base size: 16 px in K-Note's own look (12 12 14 16 18 20), a theme's
// type.base else. Apart from modules/appearance/ui-theme-css.ts, so the text
// size (modules/appearance/text-size-css.ts) has it without the themes' colours.
export const DEFAULT_TYPE_BASE = 16;
// Never below 12 px.
export function typeScale(base: number) {
  const small = Math.max(12, base - 4);
  return { xs: small, sm: small, md: Math.max(12, base - 2), base, lg: base + 2, xl: base + 4 };
}
// The scale with K-Note's steps between its sizes.
export function typeSteps(base: number) {
  const s = typeScale(base);
  return { "2xs": s.xs, xs: s.xs, "xs-plus": s.xs, sm: s.sm, "sm-plus": s.md, md: s.md, "md-plus": s.md, base: s.base, lg: s.lg, xl: s.xl };
}
/** On a phone in the hand labels start at 14 px, text and fields at 16 (#639). */
export function phoneTypeSteps(base: number) {
  const s = typeSteps(base);
  const label = (size: number) => Math.max(14, size);
  const text = (size: number) => Math.max(16, size);
  return { ...s, xs: label(s.xs), "xs-plus": label(s["xs-plus"]), sm: label(s.sm), "sm-plus": label(s["sm-plus"]), md: text(s.md), "md-plus": text(s["md-plus"]), base: text(s.base), lg: Math.max(18, s.lg) };
}
