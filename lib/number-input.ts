// Numbers typed into number properties (#1411): cells, records, form
// questions, filters and default values are text inputs read with
// parseNumber, so "25000,50" is 25000.5 whatever the browser's language
// (a number input in English dropped the comma: 2500050). "1.234,5" and
// "1,234.5" both read right; a lone separator before exactly three digits
// ("1,234", "1.234") is the thousands separator of the UI language and its
// decimal separator otherwise.
import { parseNumber } from "./table-database";

export type DecimalSeparator = "." | ",";

// The decimal separator of a language tag ("de-DE" → ",", "en-GB" → ".").
export function decimalSeparator(tag: string | undefined): DecimalSeparator {
  try {
    return new Intl.NumberFormat(tag).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : ".";
  } catch {
    return ".";
  }
}

const AMBIGUOUS = /^(-?\d{1,3})([.,])(\d{3})$/;
const EXPONENT = /^-?(?:\d+(?:\.\d*)?|\.\d+)e[+-]?\d+$/i;

// The number a person typed, or null when it is none (empty included).
export function parseNumberInput(raw: string, decimal: DecimalSeparator): number | null {
  // An amount copied as the table shows it: "1.234,56 €", "$1,234.56".
  const value = raw.trim().replace(/^([-−]?)\s*\p{Sc}\s*|\s*\p{Sc}$/gu, "$1").replace(/^−/, "-");
  const ambiguous = AMBIGUOUS.exec(value);
  if (ambiguous && ambiguous[2] !== decimal) return Number(ambiguous[1] + ambiguous[3]);
  const n = parseNumber(value);
  if (n !== null) return n;
  // What a number input shows for very large or small numbers (1e+21).
  if (EXPONENT.test(value)) {
    const e = Number(value);
    return Number.isFinite(e) ? e : null;
  }
  return null;
}

// A stored number as the input shows it: no grouping, the language's
// decimal separator – so reading it back gives the same number.
export function numberDraft(value: unknown, decimal: DecimalSeparator): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return value === null || value === undefined ? "" : String(value);
  const text = String(value);
  return decimal === "," && !/e/i.test(text) ? text.replace(".", ",") : text;
}
