// The interface's type scale (app/globals.css --text-xs … --text-xl) from
// its base size: 14 px in Flowplan's own look, a theme's type.base else.
// Apart from lib/ui-theme-css.ts, so the text size (lib/text-size-pref.ts)
// has it without the themes' colours.
export const DEFAULT_TYPE_BASE = 14;
export function typeScale(base: number) {
  return { xs: base - 3, sm: base - 2, md: base - 1, base, lg: base + 2, xl: base + 6 };
}
/** On a phone in the hand nothing to read is below 14 px (#639). */
export function phoneTypeScale(base: number) {
  const s = typeScale(base);
  return { ...s, xs: Math.max(14, s.xs), sm: Math.max(14, s.sm), md: Math.max(15, s.md), base: Math.max(15, s.base) };
}
