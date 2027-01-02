// Where an inline extension of marked may next start, found without reading
// the whole rest of the paragraph each time.
//
// marked asks every inline extension's start() where its syntax next begins
// each time it reads plain text, with all of the paragraph that is left.
// Searching all of it made a paragraph of many links or embeds quadratic: a
// note that embeds a file 50,000 times kept a worker busy for 20 s before
// the import refused it. The answer only matters while it is before the end
// of the text run marked reads anyway (it ends before links, emphasis, code,
// HTML, escapes, URLs, e-mail addresses …): a later one cuts nothing. So only
// that far is searched, plus the longest the syntax can be. The window may be
// longer than marked's run, never shorter (tests/marked-start.test.ts
// compares with a full search).
import { Lexer } from "marked";

// Everything that ends marked's text run wherever it stands, after what a run
// always begins with: one character, or a whole row of backticks or tildes.
const STOP = String.raw`[\\<!\[${"`"}*~_]|(?<! ) {2,}\n|(?<![a-zA-Z])(?:https?|ftp):\/\/|(?<![^\s*_~(])www\.`;
// An e-mail address ends it too, but only a whole one that marked makes a
// link of (the last alternative of its url rule), and not inside a link's
// text. Tried only where an address can begin (as a line break only at its
// first space), so a long word or row of spaces is read once.
const EMAIL = Lexer.rules.inline.gfm.url.source.slice(Lexer.rules.inline.gfm.url.source.lastIndexOf("|^") + 2);
const RUN = new RegExp(String.raw`^(?:\`+|~+|[^])(?:(?!${STOP}|(?<![A-Za-z0-9._+\\-])(?:${EMAIL}))[^])*`, "i");
const RUN_IN_LINK = new RegExp(String.raw`^(?:\`+|~+|[^])(?:(?!${STOP})[^])*`, "i");

/** The first index at which `pattern` matches in `src`, searched only as
 * far as it can matter to marked; undefined when none is there. `longest`
 * is the most characters a match of the pattern can have, `inLink` marked's
 * own state (`this.lexer.state.inLink` in start()). */
export function inlineStart(src: string, pattern: RegExp | string, longest: number, inLink: boolean): number | undefined {
  const run = (inLink ? RUN_IN_LINK : RUN).exec(src);
  const window = run ? src.slice(0, run[0].length + longest) : src;
  const index = typeof pattern === "string" ? window.indexOf(pattern) : window.search(pattern);
  return index < 0 ? undefined : index;
}
