// Where an inline extension of marked may next start, found without reading
// the whole rest of the paragraph each time.
//
// marked asks every inline extension's start() where its syntax next begins
// each time it reads plain text, with all of the paragraph that is left.
// Searching all of it made a paragraph of many links or embeds quadratic: a
// note that embeds a file 50,000 times kept a worker busy for 20 s before
// the import refused it. The answer only matters while it is before the end
// of the text run marked reads anyway (lib/marked's inline "text" rule ends
// it before links, emphasis, code, HTML, escapes, URLs …): a later one cuts
// nothing. So only that far is searched, plus the longest the syntax can
// be. The text rule read from the very start of the rest reaches at least as
// far as the run marked reads from one character earlier, so the window is
// never too short (tests/marked-start.test.ts compares with a full search).
import { Lexer } from "marked";

const TEXT = new RegExp(Lexer.rules.inline.gfm.text.source);

/** The first index at which `pattern` matches in `src`, searched only as
 * far as it can matter to marked; undefined when none is there. `longest`
 * is the most characters a match of the pattern can have. */
export function inlineStart(src: string, pattern: RegExp | string, longest: number): number | undefined {
  const run = TEXT.exec(src);
  const window = run ? src.slice(0, run[0].length + longest) : src;
  const index = typeof pattern === "string" ? window.indexOf(pattern) : window.search(pattern);
  return index < 0 ? undefined : index;
}
