// What a number field makes of its text (components/number-field.tsx). The
// text itself is never corrected while somebody types: "4" on the way to
// "45" is below a minimum of 5, and that is fine until the field is left.
export type NumberRange = {
  min?: number;
  max?: number;
  // Whole numbers unless false.
  whole?: boolean;
};

// The number the text says, or null (empty, "-", "1e").
export function typedNumber(text: string): number | null {
  const n = text.trim() ? Number(text) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

export function fitNumber(n: number, { min = -Infinity, max = Infinity, whole = true }: NumberRange): number {
  return Math.min(max, Math.max(min, whole ? Math.round(n) : n));
}

// Can be taken over as it stands.
export const fitsRange = (n: number, range: NumberRange) => fitNumber(n, range) === n;

// The value once the field is left: what was typed, within the range; `left`
// for an empty field; `before` for a text that is no number.
export function settledNumber(text: string, before: number | null, left: number | null, range: NumberRange): number | null {
  if (!text.trim()) return left;
  const n = typedNumber(text);
  return n === null ? before : fitNumber(n, range);
}
