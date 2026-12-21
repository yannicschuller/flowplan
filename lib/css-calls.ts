// CSS function calls in text that someone sent (the inline styles of
// draw.io pictures and brand SVGs): each call whose name `start` matches
// (a regular expression with the g flag that ends at the "(") runs to the
// first ")" after it, or to the end of the text when none follows (a
// browser reads an unclosed call to the end as well). `replace` gets the
// text inside and the whole call and returns what takes its place.
// Linear: every stretch of the text is scanned once, whatever it holds.
export function replaceCssCalls(css: string, start: RegExp, replace: (inner: string, whole: string) => string): string {
  let out = "",
    last = 0;
  start.lastIndex = 0;
  for (let match = start.exec(css); match; match = start.exec(css)) {
    const open = match.index + match[0].length;
    const close = css.indexOf(")", open);
    const end = close === -1 ? css.length : close + 1;
    out += css.slice(last, match.index) + replace(css.slice(open, close === -1 ? css.length : close), css.slice(match.index, end));
    last = end;
    if (end >= css.length) break;
    start.lastIndex = end;
  }
  start.lastIndex = 0;
  return out + css.slice(last);
}

// The address inside url(…): without the space around it and without a
// pair of quotes around it.
export function cssUrlAddress(inner: string) {
  const text = inner.trim();
  return text.length >= 2 && (text[0] === '"' || text[0] === "'") && text.endsWith(text[0]) ? text.slice(1, -1) : text;
}

// The longest inline style or presentation attribute that is cleaned at
// all; a longer one is left out.
export const MAX_INLINE_CSS = 64 * 1024;
