import { createCssVariablesTheme, createHighlighterCoreSync, type LanguageRegistration } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

// Shiki itself, loaded with the first code block that needs it
// (lib/code-highlight.ts). The JavaScript regex engine instead of
// Oniguruma: no WebAssembly to fetch, and it reads every bundled grammar.
// The theme names its colours as CSS variables ("var(--code-token-keyword)");
// tokens turn them into classes, coloured by app/globals.css in light and
// dark mode.
const THEME = "flowplan";
const highlighter = createHighlighterCoreSync({
  themes: [createCssVariablesTheme({ name: THEME, variablePrefix: "--code-", fontStyle: true })],
  langs: [],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
});

export type CodeToken = { from: number; to: number; className: string };

export function addGrammars(grammars: LanguageRegistration[]) {
  highlighter.loadLanguageSync(grammars);
}

const FONT_STYLES: [number, string][] = [
  [1, "tok-italic"],
  [2, "tok-bold"],
  [4, "tok-underline"],
];
// Shiki stops a line after this long (ms): the rest of it keeps the colour
// of where it stopped.
const LINE_LIMIT = 500;
// A grammar's expressions compile where a text first needs them: the first
// line of a language takes 50 to 1000 times as long as the next one, past the
// limit in Safari and on slow devices (C++: about a second). That time must not
// count against the text, and the text must stay limited (it can be
// anybody's). So a harmless text compiles the start of the grammar, and the
// first real one is read again when it was slow: what the pass before
// compiled is ready then. Far beyond the limit it is the text that is slow.
const PASSES = 3;
const compiled = new Set<string>();
function tokenLines(language: string, text: string) {
  const read = (code: string, tokenizeTimeLimit: number) => highlighter.codeToTokensBase(code, { lang: language, theme: THEME, tokenizeTimeLimit });
  if (compiled.has(language) || !text.trim()) return read(text, LINE_LIMIT);
  compiled.add(language);
  read("a", 0);
  for (let pass = 1; ; pass++) {
    const start = Date.now();
    const lines = read(text, LINE_LIMIT);
    const took = Date.now() - start;
    if (took < LINE_LIMIT || took > 4 * LINE_LIMIT || pass === PASSES) return lines;
  }
}

// Offsets into the text with the token's classes; text without a colour of
// its own (the foreground) gets none.
export function tokenize(language: string, text: string): CodeToken[] {
  const lines = tokenLines(language, text);
  const tokens: CodeToken[] = [];
  for (const line of lines)
    for (const token of line) {
      const classes: string[] = [];
      const kind = /^var\(--code-token-([a-z-]+)/.exec(token.color || "")?.[1];
      if (kind) classes.push(`tok-${kind}`);
      for (const [flag, name] of FONT_STYLES) if ((token.fontStyle || 0) > 0 && (token.fontStyle! & flag) === flag) classes.push(name);
      if (classes.length && token.content)
        tokens.push({ from: token.offset, to: token.offset + token.content.length, className: classes.join(" ") });
    }
  return tokens;
}
