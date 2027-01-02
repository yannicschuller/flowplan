import test from "node:test";
import assert from "node:assert/strict";
import { Marked, type TokenizerAndRendererExtension, type TokenizerThis } from "marked";
import { inlineStart } from "../lib/marked-start";
import { markdownToRawHtml } from "../lib/markdown-html";

// Extensions shaped like those of lib/markdown-html.ts, with start() either
// searching all of the rest or only the window inlineStart() reads.
function extensions(windowed: boolean): TokenizerAndRendererExtension[] {
  const start = (pattern: RegExp | string, longest: number) => function (this: TokenizerThis, src: string) {
    if (windowed) return inlineStart(src, pattern, longest, this.lexer.state.inLink);
    const index = typeof pattern === "string" ? src.indexOf(pattern) : src.search(pattern);
    return index < 0 ? undefined : index;
  };
  const token = (name: string, at: RegExp) => ({
    name,
    level: "inline" as const,
    tokenizer(src: string) {
      const found = at.exec(src);
      return found ? { type: name, raw: found[0] } : undefined;
    },
    renderer: (t: { raw: string }) => `<${name}>${t.raw}</${name}>`,
  });
  return [
    { ...token("fn", /^(?:\[\^\w+\]|\^\[[^\]\n]*\])/), start: start(/\[\^|\^\[/, 2) },
    { ...token("cloze", /^\{\{c\d{1,2}::[^}\n]*\}\}/), start: start(/\{\{c\d{1,2}::/, 7) },
    { ...token("dollar", /^\$[^$\n]+\$/), start: start("$", 1) },
    { ...token("mention", /^:mention\[[^\]\n]*\]/), start: start(/:(?:mention|badge|spoiler)\[/, 9) },
  ];
}
const full = new Marked({ gfm: true, async: false }).use({ extensions: extensions(false) });
const windowed = new Marked({ gfm: true, async: false }).use({ extensions: extensions(true) });

test("inlineStart: the same tokens as a search of the whole rest, for random text full of Markdown", () => {
  const pieces = [
    "a", "b", " ", "  ", "\n", "x_y", "_", "*", "**", "`", "~", "~~", "[", "]", "(", ")", "!", "<", ">", "\\", "^", "[^1]", "^[n]", "{{c1::x}}", "{{c", "::",
    "$", "$a$", "http", "https://e.org", "www.e.org", "a@b.de", "mailto:a@b.de", ":mention[p]", ":badge[", "[l](u)", "[a@b.de $a$", "](u)", "a.b+c@d-e.org", "@", "FTP://e.org", "é", "![[a.pdf]]", "w ![i](a.png) ", "&amp;",
  ];
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 6000; i++) {
    const text = Array.from({ length: 1 + Math.floor(random() * 40) }, () => pieces[Math.floor(random() * pieces.length)]).join("");
    assert.equal(windowed.parse(text), full.parse(text), JSON.stringify(text));
  }
});

test("a paragraph of 50,000 links is read in linear time, and gaps, notes and formulas after them still count", () => {
  const links = "w [a](a.pdf) ".repeat(50_000);
  const started = performance.now();
  const html = markdownToRawHtml(`start ${links}{{c1::gap}} text^[inline note] $x^2$ end`);
  const took = performance.now() - started;
  assert.equal(html.match(/<a /g)?.length, 50_000);
  assert.match(html, /<span data-cloze="1">gap<\/span>/);
  assert.match(html, /data-math="x\^2"/);
  assert.match(html, /inline note/);
  assert.doesNotMatch(html, /\^\[inline note\]/);
  // Searching the whole rest each time took about 20 s here.
  assert.ok(took < 5000, `took ${took.toFixed(0)} ms`);
});

test("a paragraph of 50,000 e-mail addresses, web addresses, spaces or dots is read in linear time", () => {
  for (const piece of ["a@b.de ", "https://e.org ", "word ", " ", ".", "a.b@", "www."]) {
    const started = performance.now();
    const html = markdownToRawHtml(`start ${piece.repeat(50_000)} $x^2$ end`);
    const took = performance.now() - started;
    assert.match(html, /data-math="x\^2"/, JSON.stringify(piece));
    assert.ok(took < 8000, `${piece}: took ${took.toFixed(0)} ms`);
  }
});
