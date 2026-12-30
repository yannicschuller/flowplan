// A number of an Excel cell in the words of its format code ("#,##0.00 €"),
// with the reader's decimal and thousands separators, for the spreadsheet
// preview (#1664). Not everything Excel can: fractions, conditions and text
// between the digits fall back to the plain number. Pure, for the browser and
// tests/cell-number.test.ts.

type Section = { before: string; after: string; plain: boolean; digits: [number, number, number]; group: boolean; factor: number; exponent: number | null };

// The formats a workbook names by number only (ECMA-376, 18.8.30).
const BUILTIN: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  37: "#,##0;-#,##0",
  38: "#,##0;-#,##0",
  39: "#,##0.00;-#,##0.00",
  40: "#,##0.00;-#,##0.00",
  48: "0.0E+0",
  49: "@",
};
export const builtinCode = (id: number) => BUILTIN[id] ?? "General";

// A section's literal text and its digits; null: a code this does not read.
function section(code: string): Section | null {
  let before = "",
    after = "",
    digits = "",
    factor = 1;
  const literal = (text: string) => {
    if (digits) after += text;
    else before += text;
  };
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"') {
      const end = code.indexOf('"', i + 1);
      if (end < 0) return null;
      literal(code.slice(i + 1, end));
      i = end;
    } else if (c === "\\") literal(code[++i] ?? "");
    // A gap as wide as the next character, or that character as filling.
    else if (c === "_") {
      i++;
      literal(" ");
    } else if (c === "*") i++;
    else if (c === "[") {
      const end = code.indexOf("]", i);
      if (end < 0) return null;
      const inner = code.slice(i + 1, end);
      if (inner.startsWith("$")) literal(inner.slice(1).split("-")[0]);
      else if (/[<>=]/.test(inner)) return null;
      i = end;
    } else if (/[0#?.,]/.test(c)) {
      if (after.trim()) return null;
      after = "";
      digits += c;
    } else if (/e/i.test(c) && digits && /^E[+-]0+/i.test(code.slice(i))) {
      const exponent = /^E[+-](0+)/i.exec(code.slice(i))![1];
      digits += `E${exponent.length}`;
      i += exponent.length + 1;
    } else if (c === "%") {
      factor *= 100;
      literal("%");
    } else if (/[a-z/@]/i.test(c)) return null;
    else literal(c);
  }
  const exponent = /E(\d+)$/.exec(digits);
  const mask = exponent ? digits.slice(0, exponent.index) : digits;
  const parts = mask.split(".");
  if (parts.length > 2) return null;
  // Commas at the end: in thousands, in millions …
  const scale = /,+$/.exec(mask)?.[0].length ?? 0;
  const whole = parts[0].replace(/,+$/, "");
  const count = (text: string, of: RegExp) => text.match(of)?.length ?? 0;
  return {
    before,
    after,
    plain: !digits,
    digits: [Math.max(1, count(whole, /0/g)), count(parts[1] ?? "", /0/g), count(parts[1] ?? "", /[0#?]/g)],
    group: whole.includes(","),
    factor: factor / 1000 ** scale,
    exponent: exponent ? Number(exponent[1]) : null,
  };
}

// Text in quotes may hold a semicolon.
function sections(code: string) {
  const out = [""];
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === "\\") {
      out[out.length - 1] += code.slice(i, i + 2);
      i++;
      continue;
    }
    if (code[i] === '"') quoted = !quoted;
    if (code[i] === ";" && !quoted) out.push("");
    else out[out.length - 1] += code[i];
  }
  return out.map(section);
}

const parsed = new Map<string, (Section | null)[]>();
const numbers = new Map<string, Intl.NumberFormat>();
function format(tag: string, options: Intl.NumberFormatOptions) {
  const key = `${tag}|${options.minimumIntegerDigits}|${options.minimumFractionDigits}|${options.maximumFractionDigits}|${options.useGrouping}|${options.maximumSignificantDigits}`;
  let found = numbers.get(key);
  if (!found) numbers.set(key, (found = new Intl.NumberFormat(tag, options)));
  return found;
}

export function cellNumber(raw: string, code: string, tag: string): string {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value) || code.trim() === "@") return raw;
  // 15 digits, as Excel keeps them: 8684.629999999999 is 8684.63.
  const general = () => (Math.abs(value) >= 1e15 || (value && Math.abs(value) < 1e-9) ? raw : format(tag, { maximumSignificantDigits: 15, useGrouping: false }).format(value));
  if (!code || /^general$/i.test(code.trim())) return general();
  let all = parsed.get(code);
  if (!all) {
    if (parsed.size > 500) parsed.clear();
    parsed.set(code, (all = sections(code)));
  }
  const own = value < 0 && all.length > 1 ? 1 : value === 0 && all.length > 2 ? 2 : 0;
  const s = all[own];
  if (!s) return general();
  if (s.plain) return `${s.before}${s.after}`.trim() || (code.trim() ? "" : general());
  const [whole, min, max] = s.digits;
  // The section for negative numbers writes its own sign.
  const amount = Number(((own === 1 ? -value : value) * s.factor).toPrecision(15));
  let text: string;
  if (s.exponent !== null) {
    const [mantissa, power] = Math.abs(amount).toExponential(max).split("e");
    text = `${format(tag, { minimumFractionDigits: min, maximumFractionDigits: max }).format(Number(mantissa))}E${power[0]}${power.slice(1).padStart(s.exponent, "0")}`;
  } else text = format(tag, { minimumIntegerDigits: Math.min(21, whole), minimumFractionDigits: Math.min(20, min), maximumFractionDigits: Math.min(20, max), useGrouping: s.group }).format(Math.abs(amount));
  // Nothing left after rounding: no "-0,00".
  const negative = amount < 0 && /[1-9]/.test(text);
  return `${negative ? "-" : ""}${s.before}${text}${s.after}`.trim();
}
