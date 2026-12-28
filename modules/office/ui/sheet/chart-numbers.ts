// Numbers beside a chart's lines, written by a cell's number format. Only
// what axes need: digits, thousands, percent, currency signs, dates and
// times; what a format says beyond that is left out.
const LOCALE = new Map([["de", "de-DE"], ["en", "en-US"], ["fr", "fr-FR"], ["es", "es-ES"], ["it", "it-IT"]]);
const DAY = 86_400_000;
// Making a formatter takes longer than writing a thousand numbers with it.
const formats = new Map<string, Intl.NumberFormat>();
function formatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = locale + JSON.stringify(options);
  let found = formats.get(key);
  if (!found) formats.set(key, (found = new Intl.NumberFormat(locale, options)));
  return found;
}
// Day 0 is 1899-12-30, as spreadsheets count.
export const dateOf = (n: number) => new Date(Math.round((n - 25569) * DAY));
export const dayOf = (date: Date) => Math.round(date.getTime() / DAY) + 25569;

const TOKEN = /"([^"]*)"|\\(.)|\[(\$([^\]-]*)[^\]]*|[^\]]*)\]|_.|\*.|(E[+-]0+)|([#0?][#0?,.]*)|(AM\/PM|A\/P)|(y+|m+|d+|h+|s+)|([\s\S])/gi;
const bare = (format: string) => format.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");
export const isDate = (format: string) => /[ymdhs]/i.test(bare(format.split(";")[0])) && !/general/i.test(format);

export function writeNumber(value: number, format: string, language: string): string {
  const locale = LOCALE.get(language) ?? language;
  if (!format || /^general$/i.test(format)) {
    const size = Math.abs(value);
    if (size && (size >= 1e12 || size < 1e-6)) return value.toExponential(2).replace(/\.?0+e/, "e").replace("e", "E").replace(".", language === "en" ? "." : ",");
    return formatter(locale, { useGrouping: false, maximumSignificantDigits: 10 }).format(value === 0 ? 0 : value);
  }
  const sections = format.match(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])+/g) ?? [format];
  if (/^\s*@\s*$/.test(sections[0])) return writeNumber(value, "", language);
  const at = value < 0 && sections.length > 1 ? 1 : value === 0 && sections.length > 2 ? 2 : 0,
    section = sections[at];
  return isDate(section) ? date(value, section, locale) : number(at === 1 ? -value : value, section, locale);
}
function number(value: number, section: string, locale: string): string {
  const plain = bare(section),
    digits = /[#0?][#0?,.]*/.exec(plain)?.[0] ?? "";
  if (/%/.test(plain)) value *= 100 ** (plain.match(/%/g)?.length ?? 0);
  value /= 1000 ** (/,+$/.exec(digits)?.[0].length ?? 0);
  const [whole, part = ""] = digits.replace(/,+$/, "").split("."),
    scientific = /E[+-]0+/i.test(plain);
  const written = formatter(locale, {
    useGrouping: whole.includes(","),
    minimumIntegerDigits: Math.max(1, (whole.match(/0/g) ?? []).length),
    minimumFractionDigits: Math.min(20, (part.match(/0/g) ?? []).length),
    maximumFractionDigits: Math.min(20, part.replace(/[^#0?]/g, "").length),
    ...(scientific && { notation: "scientific" }),
  }).format(Math.abs(value));
  let out = "",
    done = false;
  for (const [all, words, letter, brackets, sign, power, run, , , other] of section.matchAll(TOKEN)) {
    if (words !== undefined || letter !== undefined) out += words ?? letter;
    else if (brackets !== undefined) out += sign ?? "";
    else if (run) {
      if (!done) out += written;
      done = true;
    } else if (power || /^[_*]/.test(all)) continue;
    else if (other) out += other;
  }
  if (!digits) return out.trim() || written;
  // A rounded zero has no sign.
  return `${value < 0 && /[1-9]/.test(written) ? "-" : ""}${out.trim()}`;
}
function date(value: number, section: string, locale: string): string {
  const day = dateOf(value),
    half = /AM\/PM|A\/P/i.test(section),
    two = (n: number, length: number) => String(n).padStart(Math.min(2, length), "0"),
    name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(day);
  const tokens = [...section.split(";")[0].matchAll(TOKEN)];
  return tokens
    .map(([all, words, letter, brackets, , , run, noon, part, other], i) => {
      if (words !== undefined || letter !== undefined) return words ?? letter;
      if (brackets !== undefined || /^[_*]/.test(all)) return "";
      if (noon) return day.getUTCHours() < 12 ? "AM" : "PM";
      if (run) return "";
      if (!part) return other ?? "";
      const [kind, n] = [part[0].toLowerCase(), part.length];
      if (kind === "y") return n > 2 ? String(day.getUTCFullYear()) : two(day.getUTCFullYear() % 100, 2);
      if (kind === "d") return n > 2 ? name({ weekday: n > 3 ? "long" : "short" }) : two(day.getUTCDate(), n);
      if (kind === "h") return two(half ? day.getUTCHours() % 12 || 12 : day.getUTCHours(), n);
      if (kind === "s") return two(day.getUTCSeconds(), n);
      // Minutes next to hours or seconds, otherwise months.
      const beside = (list: typeof tokens) => list.find((one) => one[8])?.[8][0].toLowerCase();
      if (n < 3 && (beside(tokens.slice(0, i).reverse()) === "h" || beside(tokens.slice(i + 1)) === "s")) return two(day.getUTCMinutes(), n);
      return n > 2 ? name({ month: n > 3 ? "long" : "short" }) : two(day.getUTCMonth() + 1, n);
    })
    .join("")
    .trim();
}
