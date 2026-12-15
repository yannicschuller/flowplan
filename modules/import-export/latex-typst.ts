// The LaTeX of math blocks and inline math (KaTeX in the editor) as Typst
// math, for the server-side PDF (#1205, modules/import-export/export-typst.ts). Only the
// common part of LaTeX: letters, numbers, operators, sub- and superscripts,
// fractions, roots, accents, fonts, Greek letters, the usual symbols,
// \left…\right and the matrix, cases and aligned environments. Anything
// else (an unknown command or environment, unbalanced braces) gives null,
// and the caller prints the expression as code instead – a PDF never fails
// because of one formula.
// Pure: no Node.js, no DOM.

const GREEK = [
  "alpha", "beta", "gamma", "delta", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau",
  "upsilon", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega",
];
const SYMBOLS = new Map<string, string>(Object.entries({
  ...Object.fromEntries(GREEK.map((name) => [name, name])),
  // LaTeX's \epsilon and \phi are the lunate forms, \var… the others.
  epsilon: "epsilon.alt", varepsilon: "epsilon", phi: "phi.alt", varphi: "phi", vartheta: "theta.alt", varpi: "pi.alt", varrho: "rho.alt", varsigma: "sigma.alt",
  sum: "sum", prod: "product", coprod: "product.co", int: "integral", iint: "integral.double", iiint: "integral.triple", oint: "integral.cont",
  infty: "infinity", pm: "plus.minus", mp: "minus.plus", times: "times", cdot: "dot.op", div: "div", ast: "ast", star: "star", circ: "compose", bullet: "bullet",
  cdots: "dots.h.c", ldots: "dots.h", dots: "dots.h", vdots: "dots.v", ddots: "dots.down",
  leq: "lt.eq", le: "lt.eq", geq: "gt.eq", ge: "gt.eq", neq: "eq.not", ne: "eq.not", approx: "approx", equiv: "equiv", sim: "tilde.op", simeq: "tilde.eq", cong: "tilde.equiv",
  propto: "prop", ll: "lt.double", gg: "gt.double", prec: "prec", succ: "succ", perp: "perp", parallel: "parallel", mid: "divides",
  to: "arrow.r", rightarrow: "arrow.r", leftarrow: "arrow.l", gets: "arrow.l", leftrightarrow: "arrow.l.r", Rightarrow: "arrow.r.double", Leftarrow: "arrow.l.double",
  Leftrightarrow: "arrow.l.r.double", implies: "arrow.r.double.long", iff: "arrow.l.r.double.long", mapsto: "arrow.r.bar", uparrow: "arrow.t", downarrow: "arrow.b",
  longrightarrow: "arrow.r.long", longleftarrow: "arrow.l.long",
  in: "in", notin: "in.not", ni: "in.rev", subset: "subset", subseteq: "subset.eq", supset: "supset", supseteq: "supset.eq", cup: "union", cap: "inter",
  bigcup: "union.big", bigcap: "inter.big", setminus: "without", emptyset: "emptyset", varnothing: "nothing", forall: "forall", exists: "exists", nexists: "exists.not",
  partial: "partial", nabla: "nabla", angle: "angle", degree: "degree", prime: "prime", ell: "ell", hbar: "planck", Re: "Re", Im: "Im", aleph: "aleph",
  land: "and", wedge: "and", lor: "or", vee: "or", neg: "not", lnot: "not", oplus: "plus.circle", otimes: "times.circle", odot: "dot.circle",
  langle: "chevron.l", rangle: "chevron.r", lceil: "ceil.l", rceil: "ceil.r", lfloor: "floor.l", rfloor: "floor.r", lvert: "bar.v", rvert: "bar.v", vert: "bar.v",
  Vert: "bar.v.double", lVert: "bar.v.double", rVert: "bar.v.double", top: "top", bot: "bot", triangle: "triangle.stroked.t", square: "square.stroked",
  checkmark: "checkmark", dagger: "dagger", ddagger: "dagger.double",
  // Spacing.
  ",": "thin", ":": "med", ">": "med", ";": "thick", quad: "quad", qquad: "wide", " ": "space", "!": "",
  // Escaped characters.
  "{": "{", "}": "}", "%": "%", "&": "\\&", "_": "\\_", "#": "\\#", $: "\\$", "|": "bar.v.double", "\\": "\\",
}));
// Operators written upright (\sin x).
const OPERATORS = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth", "log", "ln", "lg", "exp", "det", "dim", "ker", "deg", "gcd", "lim", "liminf", "limsup", "max", "min", "sup", "inf", "arg", "hom", "mod", "Pr"]);
const ACCENTS = new Map<string, string>(Object.entries({ hat: "hat", widehat: "hat", bar: "macron", overline: "overline", underline: "underline", vec: "arrow", overrightarrow: "arrow", dot: "dot", ddot: "dot.double", tilde: "tilde", widetilde: "tilde", acute: "acute", grave: "grave", breve: "breve", check: "caron", overbrace: "overbrace", underbrace: "underbrace" }));
const FONTS = new Map<string, string>(Object.entries({ mathbf: "upright(bold", boldsymbol: "bold", bm: "bold", mathit: "italic", mathrm: "upright", mathbb: "bb", mathcal: "cal", mathscr: "scr", mathfrak: "frak", mathsf: "sans", mathtt: "mono" }));
const MATRICES = new Map<string, string | null>(Object.entries({ matrix: "#none", smallmatrix: "#none", pmatrix: '"("', bmatrix: '"["', Bmatrix: '"{"', vmatrix: '"|"', Vmatrix: '"||"' }));
// Delimiters after \left, \right, \big …
const DELIMITERS = new Map<string, string>(Object.entries({ "(": "(", ")": ")", "[": "[", "]": "]", "\\{": "{", "\\}": "}", "|": "|", "\\|": "‖", ".": "", "\\langle": "chevron.l", "\\rangle": "chevron.r", "\\lvert": "|", "\\rvert": "|", "\\lfloor": "floor.l", "\\rfloor": "floor.r", "\\lceil": "ceil.l", "\\rceil": "ceil.r", "/": "\\/" }));

class Unsupported extends Error {}
const MAX_LENGTH = 4000;

// A Typst string literal.
const quoted = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function latexToTypst(latex: string): string | null {
  if (latex.length > MAX_LENGTH) return null;
  try {
    const parser = new Parser(latex.replace(/(^|[^\\])%[^\n]*/g, "$1"));
    const out = parser.sequence(null).trim();
    if (parser.pos < parser.src.length) return null;
    return out || null;
  } catch (error) {
    if (error instanceof Unsupported) return null;
    throw error;
  }
}

class Parser {
  pos = 0;
  depth = 0;
  constructor(public src: string) {}
  private peek() {
    return this.src[this.pos];
  }
  private skipSpace() {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos++;
  }
  private command() {
    // After the backslash: a word or one character.
    const match = /^[a-zA-Z]+/.exec(this.src.slice(this.pos));
    if (match) {
      this.pos += match[0].length;
      return match[0];
    }
    const char = this.src[this.pos];
    if (char === undefined) throw new Unsupported();
    this.pos++;
    return char;
  }
  // A group {…} or one token, as Typst.
  argument(): string {
    this.skipSpace();
    if (this.peek() === "{") {
      this.pos++;
      const inner = this.sequence("}");
      this.pos++;
      return inner.trim();
    }
    const one = this.token();
    if (one === null) throw new Unsupported();
    return one.trim();
  }
  // The raw text of a group {…} (for \text, \operatorname, environments).
  private rawGroup(): string {
    this.skipSpace();
    if (this.peek() !== "{") throw new Unsupported();
    let depth = 0;
    const start = this.pos + 1;
    for (; this.pos < this.src.length; this.pos++) {
      const char = this.src[this.pos];
      if (char === "\\") this.pos++;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        this.pos++;
        return this.src.slice(start, this.pos - 1);
      }
    }
    throw new Unsupported();
  }
  private optional(): string | null {
    this.skipSpace();
    if (this.peek() !== "[") return null;
    this.pos++;
    const inner = this.sequence("]");
    this.pos++;
    return inner.trim();
  }
  // Tokens up to `end` (not consumed), or to the end of the text.
  sequence(end: string | null, stop?: (parser: Parser) => boolean): string {
    if (++this.depth > 60) throw new Unsupported();
    let out = "";
    while (this.pos < this.src.length) {
      const char = this.peek();
      if (end && char === end) break;
      if (!end && char === "}") throw new Unsupported();
      if (stop?.(this)) break;
      const piece = this.token();
      if (piece === null) break;
      out += piece;
    }
    if (end && this.peek() !== end) throw new Unsupported();
    this.depth--;
    return out;
  }
  // A script argument: wrapped in parentheses, which Typst drops.
  private script(): string {
    const arg = this.argument();
    return /^[\p{L}\p{N}.]+$/u.test(arg) && !/^\p{L}{2,}$/u.test(arg) ? arg : `(${arg})`;
  }
  token(): string | null {
    const char = this.peek();
    if (char === undefined) return null;
    if (/\s/.test(char)) {
      this.skipSpace();
      return " ";
    }
    this.pos++;
    if (/\p{L}/u.test(char)) return ` ${char} `;
    if (/[0-9.]/.test(char)) {
      let number = char;
      while (/[0-9.]/.test(this.peek() || "")) number += this.src[this.pos++];
      return ` ${number} `;
    }
    switch (char) {
      case "^":
        return `^${this.script()} `;
      case "_":
        return `_${this.script()} `;
      // A group without a command is invisible in LaTeX; an empty one
      // ({}^{14}C) carries a script.
      case "{": {
        const inner = this.sequence("}");
        this.pos++;
        return inner.trim() ? ` ${inner.trim()} ` : " zws ";
      }
      case "'":
        return "'";
      // Characters with a meaning of their own in Typst math, kept as
      // characters (separated, so that "<=" or "->" stay two of them).
      case "/":
      case ",":
      case ";":
      case "*":
      case "#":
      case "$":
      case "@":
      case "\"":
        return ` \\${char} `;
      case "&":
        return " & ";
      case "~":
        return " space ";
      case "+":
      case "-":
      case "=":
      case "<":
      case ">":
      case "!":
      case ":":
      case "|":
      case "?":
      case "(":
      case ")":
      case "[":
      case "]":
        return ` ${char} `;
      case "\\":
        return this.backslash();
      default:
        // Other symbols (×, ≤ …) as they are; anything that is no symbol
        // or punctuation is left to the code fallback.
        if (/[\p{S}\p{P}]/u.test(char)) return ` ${char} `;
        throw new Unsupported();
    }
  }
  private backslash(): string {
    const name = this.command();
    if (name === "\\") return " \\ ";
    const symbol = SYMBOLS.get(name);
    if (symbol !== undefined) return ` ${symbol} `;
    if (OPERATORS.has(name)) return ` ${name === "liminf" ? 'op("lim inf", limits: #true)' : name === "limsup" ? 'op("lim sup", limits: #true)' : name === "mod" ? 'op("mod")' : name} `;
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
      const top = this.argument(),
        bottom = this.argument();
      return ` frac(${top}, ${bottom}) `;
    }
    if (name === "binom" || name === "dbinom" || name === "tbinom") {
      const top = this.argument(),
        bottom = this.argument();
      return ` binom(${top}, ${bottom}) `;
    }
    if (name === "sqrt") {
      const index = this.optional();
      const radicand = this.argument();
      return index ? ` root(${index}, ${radicand}) ` : ` sqrt(${radicand}) `;
    }
    const accent = ACCENTS.get(name);
    if (accent !== undefined) return ` ${accent}(${this.argument()}) `;
    const font = FONTS.get(name);
    if (font !== undefined) {
      const arg = this.argument();
      // Several letters as one upright word, not a product of variables.
      const word = /^(\s*\p{L}\s*){2,}$/u.test(arg) ? quoted(arg.replace(/\s+/g, "")) : arg;
      // \mathbf is upright, as in LaTeX: upright(bold(…)).
      return font.includes("(") ? ` ${font}(${word})) ` : ` ${font}(${word}) `;
    }
    if (name === "text" || name === "textrm" || name === "textit" || name === "textbf" || name === "mbox" || name === "mathrm" || name === "operatorname") {
      const text = this.rawGroup().replace(/\\([{}%&_#$ ])/g, "$1");
      if (/\\/.test(text)) throw new Unsupported();
      const value = quoted(text);
      if (name === "operatorname") return ` op(${value}) `;
      if (name === "textbf") return ` bold(${value}) `;
      if (name === "textit") return ` italic(${value}) `;
      return ` ${value} `;
    }
    if (name === "left" || name === "right" || name === "big" || name === "Big" || name === "bigg" || name === "Bigg" || name === "bigl" || name === "bigr" || name === "Bigl" || name === "Bigr" || name === "middle") {
      this.skipSpace();
      let delimiter = this.src[this.pos++] || "";
      if (delimiter === "\\") delimiter += this.command();
      const typst = DELIMITERS.get(delimiter);
      if (typst === undefined) throw new Unsupported();
      return typst ? ` ${typst} ` : " ";
    }
    if (name === "displaystyle" || name === "textstyle" || name === "limits" || name === "nolimits") return " ";
    if (name === "begin") return this.environment();
    throw new Unsupported();
  }
  // \begin{…} … \end{…}: matrices, cases, aligned.
  private environment(): string {
    const name = this.rawGroup().trim();
    const kind = name.replace(/\*$/, "");
    if (kind === "array") this.rawGroup();
    const rows: string[][] = [[]];
    let cell = "";
    const endTag = `\\end{${name}}`;
    for (;;) {
      if (this.pos >= this.src.length) throw new Unsupported();
      if (this.src.startsWith(endTag, this.pos)) {
        this.pos += endTag.length;
        break;
      }
      if (this.src.startsWith("\\\\", this.pos)) {
        this.pos += 2;
        rows[rows.length - 1].push(cell);
        rows.push([]);
        cell = "";
        continue;
      }
      if (this.peek() === "&") {
        this.pos++;
        rows[rows.length - 1].push(cell);
        cell = "";
        continue;
      }
      cell += this.sequence(null, (p) => p.src.startsWith(endTag, p.pos) || p.src.startsWith("\\\\", p.pos) || p.peek() === "&");
    }
    rows[rows.length - 1].push(cell);
    const filled = rows.filter((row) => row.some((c) => c.trim()));
    if (MATRICES.has(kind) || kind === "array") {
      const delim = kind === "array" ? "#none" : MATRICES.get(kind);
      return ` mat(delim: ${delim}, ${filled.map((row) => row.map((c) => c.trim() || "zws").join(", ")).join("; ")}) `;
    }
    if (kind === "cases") return ` cases(${filled.map((row) => row.map((c) => c.trim()).join(" & ")).join(", ")}) `;
    if (kind === "aligned" || kind === "align" || kind === "gathered" || kind === "gather" || kind === "split" || kind === "equation" || kind === "alignat")
      return ` ${filled.map((row) => row.join(" & ")).join(" \\ ")} `;
    throw new Unsupported();
  }
}
