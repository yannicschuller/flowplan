// Numbers written as text. Below the database model, where the tables read
// them (modules/database-model/table-database.ts keeps both names), because
// the filters of page properties do too.

// Numbers in German or English writing: 12, -3, 1,5, 1.5, .5, 1.234,56,
// 1,234.56, 1.234.567. Two different separators: the last one is the
// decimal point; one separator repeated: thousands; one separator once: the
// decimal point.
export function parseNumber(raw: string): number | null {
  // Narrow and non-breaking spaces group thousands too; plain spaces do not
  // (phone numbers stay text).
  const value = raw.trim().replace(/[  ]/g, "").replace(/^−/, "-");
  if (!/^-?(?:\d+(?:[.,]\d+)*|[.,]\d+)$/.test(value)) return null;
  const dots = value.split(".").length - 1,
    commas = value.split(",").length - 1;
  let normal = value;
  if (dots && commas) {
    const decimal = value.lastIndexOf(".") > value.lastIndexOf(",") ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    // The decimal point comes once, after every thousands separator.
    if ((decimal === "." ? dots : commas) !== 1) return null;
    if (!/^-?\d{1,3}(?:[.,]\d{3})*[.,]\d+$/.test(value)) return null;
    normal = value.split(thousands).join("").replace(",", ".");
  } else if (dots > 1 || commas > 1) {
    if (!/^-?\d{1,3}(?:[.,]\d{3})+$/.test(value)) return null;
    normal = value.replace(/[.,]/g, "");
  } else normal = value.replace(",", ".");
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}

// A number in a file or a text, also as JavaScript writes very large and
// small ones ("1e-7") and with a plus; null when it is none. Every place that
// reads a number property's value from text goes through this or, for what a
// person types, modules/database-model/number-input.ts (tests/number-reading.test.ts).
export function readNumber(raw: string): number | null {
  const text = raw.trim();
  const n = parseNumber(text.replace(/^\+(?=[\d.,])/, ""));
  if (n !== null) return n;
  const written = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : Number.NaN;
  return Number.isFinite(written) ? written : null;
}
