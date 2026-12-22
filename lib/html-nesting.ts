import { Parser, type ParserOptions } from "htmlparser2";
import { scanHtml } from "./html-tokens";

// Untrusted HTML may be nested as deep as it is long. Building and walking
// such a tree takes quadratic time and a lot of memory. Real pages stay far
// below this: a few hundred levels at most.
export const MAX_HTML_DEPTH = 2000;

const TOO_DEEP = new Error("too deep");
// Counts with the parser that builds the tree afterwards (same options), so
// implied end tags, void elements and `<path/>` in an SVG count as there.
// It stops at the limit, which also bounds the parser's own stack.
function tooDeep(html: string, options: ParserOptions) {
  let tags = 0;
  for (let i = html.indexOf("<"); i >= 0 && tags <= MAX_HTML_DEPTH; i = html.indexOf("<", i + 1)) tags++;
  if (tags <= MAX_HTML_DEPTH) return false;
  let depth = 0;
  const parser = new Parser(
    {
      onopentagname: () => {
        if (++depth > MAX_HTML_DEPTH) throw TOO_DEEP;
      },
      onclosetag: () => {
        depth--;
      },
    },
    options,
  );
  try {
    parser.end(html);
    return false;
  } catch (error) {
    if (error === TOO_DEEP) return true;
    throw error;
  }
}

// The HTML as it is or, nested deeper than the limit, its text alone.
export function shallowHtml(html: string, options: ParserOptions = {}) {
  if (!tooDeep(html, options)) return html;
  const text: string[] = [];
  let hidden = "";
  scanHtml(html, {
    open: ({ name }) => {
      if (!hidden && /^(script|style|textarea|title)$/.test(name)) hidden = name;
    },
    close: (name) => {
      if (name === hidden) hidden = "";
    },
    text: (raw) => {
      if (!hidden) text.push(raw.replaceAll("<", "&lt;"));
    },
  });
  return `<p>${text.join("")}</p>`;
}
