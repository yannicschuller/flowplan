// Markdown to editor HTML without sanitizing: the conversion the Markdown
// import uses (lib/markdown-import.ts adds sanitizing on the server). Safe
// for the browser – the editor's schema drops what it does not know, and AI
// answers are inserted through it (lib/ai/insert.ts).
import { Marked, Renderer, type Token, type Tokens, type TokenizerAndRendererExtension } from "marked";
import type { CalloutType } from "./document-schema";
import { calloutColor, calloutIcon } from "./callout-types";
import { footnoteText } from "./footnotes";
import { noteFromHtml } from "./footnote-format";
import { fenceLanguage } from "./code-languages";
import { importedCodeAttributes, splitInfo } from "./code-block-options";
import { isDrawioXml } from "./drawio";
import { flowFenceUnit, isFlowSource } from "./flow-diagram";
import { taskList } from "./task-list-html";
import { attrsOfSymbol, statusHtml } from "./task-status";
import { formatTaskRepeat } from "./task-repeat";
import { findRepeatPhrase } from "./task-repeat-parse";
import { taskAssigneesValue } from "./task-assignee";
import { splitTabs } from "./tabs-markdown";
import { tabColor, tabIcon } from "./tab-look";
import { PAGE_BREAK_HTML } from "./page-break-node";
import { BLOCK_COLOR_COMMENT, CELL_COLORS_COMMENT, blockColor, parseCellColors } from "./block-colors";
import { dollarMathAt } from "./math-dollars";
import { inlineStart } from "./marked-start";
import { dateDirectiveExtension, directiveExtensions, type DirectiveLookup } from "./markdown-directives";
import { libraryNavAttribute, recentAttribute, subPagesAttribute, tocLevel } from "./page-blocks";
import { embedAttributes, parseEmbedSyntax } from "./page-embed";

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// A block of the source view kept aside (lib/markdown.ts writes it).
export const BLOCK_MARKER = /^<!-- flowplan:block (\d{1,5})(?: [^\n]*?)? -->\s*$/;

// GitHub alerts (> [!WARNING]) and Obsidian callouts (> [!danger] Title)
// become callouts; Obsidian's further kinds map to the nearest of the five.
const ALERTS: Record<string, CalloutType> = {
  note: "note", info: "note", todo: "note", abstract: "note", summary: "note", tldr: "note",
  question: "note", help: "note", faq: "note", example: "note", quote: "note", cite: "note",
  tip: "tip", hint: "tip", success: "tip", check: "tip", done: "tip",
  important: "important",
  warning: "warning", attention: "warning",
  caution: "caution", danger: "caution", error: "caution", bug: "caution", failure: "caution", fail: "caution", missing: "caution",
};
// A callout's own colour, written by lib/markdown.ts as
// <!-- flowplan:callout color=green --> at its end (see the html renderer).
const CALLOUT_MARK = /\s*<!--flowplan-callout:([a-z]+)-->\s*$/;
// Inline tags that may open and close within a callout's title line.
const TITLE_TAG = /<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi;
const VOID_TAGS = new Set(["img", "br", "input", "wbr"]);
function balanced(html: string) {
  const open: string[] = [];
  for (const [, closing, name] of html.matchAll(TITLE_TAG)) {
    const tag = name.toLowerCase();
    if (VOID_TAGS.has(tag)) continue;
    if (!closing) open.push(tag);
    else if (open.pop() !== tag) return false;
  }
  return !open.length;
}
function alert(body: string) {
  // The title is the rest of the first line with its inline formatting and
  // links (#666) – up to the line's end, a line break or the paragraph's
  // end. Formatting that runs on into the next line leaves the title at
  // its plain text before the first tag, as before.
  let match = /^<p>\[!([A-Za-z]+)\][+-]?[ \t]*((?:(?!\n|<br\s*\/?>|<\/p>)[^])*)(?:\n|<br\s*\/?>)?/.exec(body);
  if (match && !balanced(match[2])) match = /^<p>\[!([A-Za-z]+)\][+-]?[ \t]*([^\n<]*)(?:\n|<br>)?/.exec(body);
  if (!match) return null;
  const type = ALERTS[match[1].toLowerCase()] ?? "note";
  const title = match[2].trim();
  let rest = ("<p>" + body.slice(match[0].length)).replace(/^<p>\s*<\/p>\s*/, "");
  let attrs = "",
    colour = "";
  const color = CALLOUT_MARK.exec(rest);
  if (color) {
    rest = rest.slice(0, color.index);
    if (calloutColor(color[1])) colour = ` data-callout-color="${color[1]}"`;
  }
  // A single emoji or symbol leading the text is the callout's own symbol
  // ("> 💡 Text", as Flowplan writes it and Notion shows callouts).
  const lead = /^<p>([^\s<]{1,32})(?: +|\n|<br>|(?=<\/p>))/.exec(rest);
  const icon = lead && calloutIcon(decode(lead[1]));
  if (lead && icon) {
    rest = ("<p>" + rest.slice(lead[0].length)).replace(/^<p>\s*<\/p>\s*/, "");
    attrs += ` data-callout-icon="${escaped(icon)}"`;
  }
  return `<aside data-callout="${type}"${attrs}${colour}>${title ? `<p><strong>${title}</strong></p>` : ""}${rest || "<p></p>"}</aside>`;
}
// Notion's Markdown export writes callouts as <aside>💡 Text</aside>; they
// become alerts (outside code blocks), so the emoji is their symbol.
function notionCallouts(markdown: string) {
  if (!/^<aside>/m.test(markdown)) return markdown;
  const lines = markdown.split("\n"),
    out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
      out.push(line);
      continue;
    }
    if (opening) fence = opening[1];
    const start = /^<aside>\s*(.*)$/.exec(line);
    const end = start ? lines.findIndex((l, j) => j >= i && /<\/aside>\s*$/.test(l)) : -1;
    if (!start || end < 0 || end - i > 500) {
      out.push(line);
      continue;
    }
    const inner = end === i ? [start[1]] : [start[1], ...lines.slice(i + 1, end + 1)];
    inner[inner.length - 1] = inner[inner.length - 1].replace(/<\/aside>\s*$/, "");
    const body = inner.join("\n").trim();
    out.push("> [!NOTE]", ...body.split("\n").map((l) => `> ${l}`), "");
    i = end;
  }
  return out.join("\n");
}

const decode = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
// A note's Markdown in the note's own syntax (lib/footnote-format.ts):
// bold, italic, code and links stay, other markup goes.
function plainNote(markdown: string) {
  const html = new Marked({ gfm: true, async: false }).parseInline(markdown) as string;
  return footnoteText(noteFromHtml(html, decode));
}
// Footnote definitions ("[^1]: Text", continued by indented lines) are taken
// out of the text; code blocks stay untouched.
function footnoteDefinitions(markdown: string) {
  const notes = new Map<string, string>();
  const out: string[] = [];
  let fence: string | null = null,
    current: string | null = null;
  for (const line of markdown.split("\n")) {
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(line);
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
      continue;
    }
    if (opening) {
      fence = opening[1];
      current = null;
      out.push(line);
      continue;
    }
    const definition = /^ {0,3}\[\^([^\]\s]{1,64})\]:[ \t]?(.*)$/.exec(line);
    if (definition) {
      current = notes.has(definition[1]) ? null : definition[1];
      if (current !== null) notes.set(current, definition[2]);
      continue;
    }
    if (current !== null && /^(?: {2,}|\t)\S/.test(line)) {
      notes.set(current, `${notes.get(current)} ${line.trim()}`);
      continue;
    }
    current = null;
    out.push(line);
  }
  return {
    markdown: out.join("\n"),
    notes: new Map([...notes].map(([label, text]) => [label, plainNote(text)])),
  };
}
// Captions (lib/block-captions.ts) as lib/markdown.ts writes them: an
// image's title; "Table: …" (or Pandoc's ": …") in the paragraph right
// below a table, "Listing: …" below a code block.
const TABLE_CAPTION = /^(?:table)?:[ \t]+(\S[^\n]*)$/i,
  LISTING_CAPTION = /^listing:[ \t]+(\S[^\n]*)$/i;
type Captioned = { flowplanCaption?: string };
const captionPlain = (markdown: string) =>
  decode((new Marked({ gfm: true, async: false }).parseInline(markdown) as string).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim().slice(0, 500);
function attachCaptions(tokens: Token[]) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === "blockquote") attachCaptions((token as Tokens.Blockquote).tokens);
    if (token.type === "list") for (const item of (token as Tokens.List).items) attachCaptions(item.tokens);
    const language = token.type === "code" ? splitInfo((token as Tokens.Code).lang).language.toLowerCase() : "";
    const pattern = token.type === "table" ? TABLE_CAPTION : token.type === "code" && language !== "math" && language !== "mermaid" ? LISTING_CAPTION : null;
    if (!pattern) continue;
    let next = i + 1;
    while (tokens[next]?.type === "space") next++;
    const line = tokens[next]?.type === "paragraph" ? pattern.exec((tokens[next] as Tokens.Paragraph).text.trim()) : null;
    const caption = line && captionPlain(line[1]);
    if (!caption) continue;
    (token as Captioned).flowplanCaption = caption;
    tokens.splice(next, 1);
  }
  return tokens;
}

// "👤" and the mentions after it, at the end of a task's text (#998); a
// colour marker (#238) and a block marker (#88) may follow.
const TASK_PEOPLE = /\s*👤((?:\s*<span\b[^>]*\bdata-mention="[\w-]{1,64}"[^>]*>[^<]*<\/span>)+)(?=(?:\s*<!--flowplan-color:[a-z-]+-->)?(?:\s+\^[A-Za-z0-9-]{1,64})?\s*$)/u;
const MENTION_SPAN = /<span\b[^>]*\bdata-mention="([\w-]{1,64})"[^>]*>@?([^<]*)<\/span>/g;
// "📅 2026-05-04" (Obsidian Tasks) at the end of a task's rendered text
// becomes its due date (a block marker " ^id" may follow, #88).
function dueDate(html: string) {
  let attrs = "";
  html = html.replace(/\s*📅\s*(\d{4}-\d{2}-\d{2})(?=(?:\s+\^[A-Za-z0-9-]{1,64})?\s*$)/, (_d: string, date: string) => {
    attrs = ` data-due="${date}"`;
    return "";
  });
  // "🔁 every week on Monday" (#810) before it: the task's repeat rule.
  html = html.replace(/\s*🔁\s*([\p{L}\d ,.]+?)(?=(?:\s+\^[A-Za-z0-9-]{1,64})?\s*$)/u, (whole: string, phrase: string) => {
    const found = findRepeatPhrase(phrase);
    if (!found || phrase.trim().length !== found.raw.trim().length) return whole;
    attrs += ` data-repeat="${formatTaskRepeat(found.rule)}"`;
    return "";
  });
  // "👤 @Anna" (#998) before them – as mentions (a directive or the source
  // view's HTML): the people the task is given to. A plain "@Anna" names
  // nobody and stays text.
  html = html.replace(TASK_PEOPLE, (whole: string, spans: string) => {
    const people = [...spans.matchAll(MENTION_SPAN)].map((m) => ({ id: m[1], name: decode(m[2]) }));
    const value = taskAssigneesValue(people);
    if (!value) return whole;
    attrs += ` data-assignees="${escaped(value)}"`;
    return "";
  });
  return { html, attrs };
}
// A table cell's lines (split at <br>) in runs of tasks and text, or null
// when no line is a task (#658). A task line starts with plain text "[c]"
// – optionally after a list marker – where c is a task state
// (lib/task-status.ts); inline code, escaped brackets ("\[ \]") and links
// are no checkbox.
const CELL_TASK = /^[ \t]*(?:[-*+][ \t]+)?\[([^\]\s]| )\](?=[ \t]|$)[ \t]*/;
type CellRun = { task: boolean; lines: Token[][]; attrs: NonNullable<ReturnType<typeof attrsOfSymbol>>[] };
function cellTasks(tokens: Token[]): CellRun[] | null {
  const lines: Token[][] = [[]];
  for (const token of tokens)
    if (token.type === "html" && /^<br\s*\/?>$/i.test(token.raw)) lines.push([]);
    else lines[lines.length - 1].push(token);
  const runs: CellRun[] = [];
  let tasks = 0,
    gap = false;
  for (const line of lines) {
    // An empty line ends a paragraph ("a<br><br>b" is how lib/markdown.ts
    // writes two blocks of a cell).
    if (line.every((token) => token.type === "text" && !token.raw.trim())) {
      gap = true;
      continue;
    }
    const first = line[0];
    const marker = first?.type === "text" ? CELL_TASK.exec(first.raw) : null;
    const attrs = marker ? attrsOfSymbol(marker[1]) : null;
    let tokens = line;
    if (attrs) {
      const rest = first.raw.slice(marker![0].length);
      tokens = rest ? [{ type: "text", raw: rest, text: rest }, ...line.slice(1)] : line.slice(1);
      tasks++;
    }
    const run = runs[runs.length - 1];
    if (run && run.task === !!attrs && !(gap && !attrs)) {
      run.lines.push(tokens);
      if (attrs) run.attrs.push(attrs);
    } else runs.push({ task: !!attrs, lines: [tokens], attrs: attrs ? [attrs] : [] });
    gap = false;
  }
  return tasks ? runs : null;
}

const footnote = (note: string) => `<sup data-footnote="${escaped(footnoteText(note))}"></sup>`;

export type MarkdownImportOptions = {
  // Embedded whiteboards from Flowplan's own export (lib/markdown.ts): the
  // marker, the SVG and the link become the embed again when the board may
  // be embedded here; otherwise the image and link stay as they are.
  whiteboard?: (pageId: string) => boolean;
  // Source view (lib/markdown.ts markdownSource): the blocks kept aside,
  // by the number in their marker, and inline HTML read as such.
  blocks?: (index: number) => string | null;
  source?: boolean;
  // Flowplan's own blocks as directives (#920, lib/markdown-directives.ts):
  // only where the caller answers their lookups (MCP, lib/mcp-blocks.ts).
  directive?: DirectiveLookup;
};

// GitHub-flavoured Markdown to editor HTML. `resolve` maps link and image
// targets (e.g. files inside an export) and may drop them by returning null.
export function markdownToRawHtml(
  markdown: string,
  resolve: (href: string, kind: "link" | "image") => string | null = (href) =>
    href,
  options: MarkdownImportOptions = {},
) {
  // The link parts match in linear time ("\]" and "\)" end them), so a large
  // file cannot hold up the server.
  markdown = markdown.replace(
    /<!-- flowplan:whiteboard ([0-9a-f-]{36}) (\d{2,4}) -->\n(?:!\[(?:\\.|[^\]\\\n])*\]\((?:<[^>\n]*>|[^)\n]*)\)\n\n)?\[(?:\\.|[^\]\\\n])*\]\((?:<[^>\n]*>|[^)\n]*)\)/g,
    (block, pageId: string, height: string) =>
      options.whiteboard?.(pageId) ? `<!-- flowplan:whiteboard ${pageId} ${height} -->` : block.replace(/^<!--[^\n]*-->\n/, ""),
  );
  const { markdown: body, notes } = footnoteDefinitions(notionCallouts(markdown));
  const footnoteRef: TokenizerAndRendererExtension = {
    name: "footnoteRef",
    level: "inline",
    start(src: string) {
      return inlineStart(src, /\[\^|\^\[/, 2, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const reference = /^\[\^([^\]\s]{1,64})\]/.exec(src);
      if (reference && notes.has(reference[1]))
        return { type: "footnoteRef", raw: reference[0], note: notes.get(reference[1]) };
      // Obsidian's inline notes: ^[Text]
      const inline = /^\^\[((?:\\.|\[[^\]\n]*\]|[^\]\\\n]){1,2000})\]/.exec(src);
      if (inline) return { type: "footnoteRef", raw: inline[0], note: plainNote(inline[1]) };
      return undefined;
    },
    renderer: (token) => footnote(String(token.note || "")),
  };
  // An escaped caret ("\^C") is text, never a block id marker: it stays an
  // entity, which blockMarkers() in lib/markdown-import.ts leaves alone.
  const caret: TokenizerAndRendererExtension = {
    name: "escape",
    renderer: (token) => (token.text === "^" ? "&#94;" : false),
  };
  // A page break (#216): "\pagebreak" or "\newpage" (LaTeX, Pandoc) on a
  // line of its own.
  const pageBreak: TokenizerAndRendererExtension = {
    name: "pageBreak",
    level: "block",
    start(src: string) {
      const index = src.search(/^ {0,3}\\(?:pagebreak|newpage)[ \t]*$/m);
      return index < 0 ? undefined : index;
    },
    tokenizer(src: string) {
      const found = /^ {0,3}\\(?:pagebreak|newpage)[ \t]*(?:\n+|$)/.exec(src);
      return found ? { type: "pageBreak", raw: found[0] } : undefined;
    },
    renderer: () => PAGE_BREAK_HTML,
  };
  // A flashcard's gap in Anki's syntax, {{c1::answer}} or
  // {{c1::answer::hint}} (lib/markdown.ts writes the editor's mark so),
  // becomes the mark again (lib/cloze-mark.ts); the answer keeps its inline
  // Markdown. Nested gaps are not read (the outer one stays text).
  const cloze: TokenizerAndRendererExtension = {
    name: "cloze",
    level: "inline",
    start(src: string) {
      return inlineStart(src, /\{\{c\d{1,2}::/, 7, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const found = /^\{\{c(\d{1,2})::((?:(?!\{\{|\}\}|::)[\s\S]){1,2000}?)(?:::((?:(?!\{\{|\}\})[^\n]){0,200}?))?\}\}/.exec(src);
      const n = found ? Number(found[1]) : 0;
      if (!found || n < 1 || n > 99) return undefined;
      return { type: "cloze", raw: found[0], n, hint: (found[3] || "").trim(), tokens: this.lexer.inlineTokens(found[2]) };
    },
    renderer(token) {
      const hint = token.hint ? ` data-cloze-hint="${escaped(decode(String(token.hint).replace(/\\(.)/g, "$1")))}"` : "";
      return `<span data-cloze="${Number(token.n)}"${hint}>${this.parser.parseInline(token.tokens || [])}</span>`;
    },
  };
  // A property of a record (#1885) as the source view and backups write it:
  // the whole element, only in this exact form (the cleaning checks its ids).
  const recordValue: TokenizerAndRendererExtension = {
    name: "recordValue",
    level: "inline",
    start(src: string) {
      return inlineStart(src, '<span class="live-value"', 26, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const found = /^<span class="live-value" data-record-value="[^"<>]{0,200}"(?: data-record-field="[\w-]{1,64}")?>[^<>\n]{0,400}<\/span>/.exec(src);
      return found ? { type: "recordValue", raw: found[0] } : undefined;
    },
    renderer: (token) => token.raw,
  };
  // Formulas written with dollars (#446, the rule of lib/math-dollars.ts,
  // as Pandoc reads them; pasted text follows it too, lib/chat-paste.ts):
  // $…$ and $$…$$ inside text are inline formulas – the editor has no
  // display formula inside a line – and $$…$$ on lines of its own a formula
  // block. $`…`$ (GitLab, Flowplan's own export) is read below.
  const dollarMath: TokenizerAndRendererExtension = {
    name: "dollarMath",
    level: "inline",
    start(src: string) {
      return inlineStart(src, "$", 1, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      if (src[0] !== "$" || src[1] === "`") return undefined;
      const math = dollarMathAt(src, 0);
      if (math) return { type: "dollarMath", raw: src.slice(0, math.to), expression: math.expression };
      // A "$$" that opens nothing is text; its second "$" opens nothing either.
      if (src[1] === "$") return { type: "text", raw: "$$", text: "$$" };
      return undefined;
    },
    renderer: (token) => `<span data-math="${escaped(String(token.expression))}">${escaped(String(token.expression))}</span>`,
  };
  const mathBlockAt = (src: string, at: number) => {
    const lead = /^ {0,3}/.exec(src.slice(at))![0].length;
    if (!src.startsWith("$$", at + lead)) return null;
    const math = dollarMathAt(src, at + lead);
    const rest = math?.display ? /^[ \t]*(?:\n+|$)/.exec(src.slice(math.to)) : null;
    return math && rest ? { raw: src.slice(at, math.to + rest[0].length), expression: math.expression } : null;
  };
  const dollarMathBlock: TokenizerAndRendererExtension = {
    name: "dollarMathBlock",
    level: "block",
    // Only where a whole formula block starts, so a paragraph is not cut
    // at a line that merely begins with "$$".
    start(src: string) {
      for (const line of src.matchAll(/^ {0,3}\$\$/gm)) if (mathBlockAt(src, line.index)) return line.index;
      return undefined;
    },
    tokenizer(src: string) {
      const block = mathBlockAt(src, 0);
      return block ? { type: "dollarMathBlock", ...block } : undefined;
    },
    renderer: (token) => `<div data-math="${escaped(String(token.expression))}">${escaped(String(token.expression))}</div>\n`,
  };
  const marked = new Marked({ gfm: true, breaks: false, async: false });
  marked.use({
    extensions: [
      ...(options.directive
        ? directiveExtensions(options.directive, escaped, { toc: tocLevel, subPages: subPagesAttribute, recent: recentAttribute, library: libraryNavAttribute, embed: embedAttributes, parseEmbed: parseEmbedSyntax })
        : // Dates (#983) need no lookup: read in every import.
          [dateDirectiveExtension(escaped)]),
      footnoteRef,
      caret,
      pageBreak,
      cloze,
      dollarMath,
      recordValue,
      dollarMathBlock,
    ],
    hooks: { processAllTokens: (tokens) => attachCaptions(tokens as Token[]) },
    renderer: {
      link({ href, tokens }: Tokens.Link) {
        const text = this.parser.parseInline(tokens);
        const target = resolve(href, "link");
        return target ? `<a href="${escaped(target)}">${text}</a>` : text;
      },
      image({ href, text, title }: Tokens.Image) {
        const target = resolve(href, "image");
        if (!target) return escaped(text);
        const image = `<img src="${escaped(target)}" alt="${escaped(text)}">`;
        // The title is the caption (lib/markdown.ts writes it so).
        const caption = title ? decode(title).replace(/\s+/g, " ").trim().slice(0, 500) : "";
        return caption ? `<figure class="block-figure">${image}<figcaption>${escaped(caption)}</figcaption></figure>` : image;
      },
      table(token: Tokens.Table) {
        let html = Renderer.prototype.table.call(this, token);
        // An empty header row is how Markdown writes a table without one
        // (lib/markdown.ts does so): the table starts with its rows.
        if (token.rows.length && token.header.every((cell) => !cell.text.trim())) html = html.replace(/<thead>[\s\S]*?<\/thead>\n?/, "");
        const caption = (token as Captioned).flowplanCaption;
        return caption ? html.replace(/^<table>/, `<table><caption>${escaped(caption)}</caption>`) : html;
      },
      // Checkboxes in a table cell (#658): "[ ] …", "- [x] …" or an
      // Obsidian state ("[/] …") at the start of the cell or of a line
      // after <br> become the cell's task list; other lines stay text.
      tablecell(token: Tokens.TableCell) {
        const cell = !token.header && cellTasks(token.tokens);
        if (!cell) return Renderer.prototype.tablecell.call(this, token);
        const parts = cell.map((part) => {
          if (!part.task) return `<p>${part.lines.map((line) => this.parser.parseInline(line)).join("<br>")}</p>`;
          const items = part.lines.map((line, i) => {
            const attrs = part.attrs[i];
            const done = dueDate(this.parser.parseInline(line));
            return `<li data-type="taskItem" data-checked="${attrs.checked}"${statusHtml(attrs)}${done.attrs}><p>${done.html}</p></li>`;
          });
          return `<ul data-type="taskList">${items.join("")}</ul>`;
        });
        const tag = token.align ? `<td align="${token.align}">` : "<td>";
        return `${tag}${parts.join("")}</td>\n`;
      },
      // Task list items become editor task items; "📅 2026-05-04" (Obsidian
      // Tasks) at the end of the text becomes the due date (a block marker
      // " ^id" may follow, #88).
      list(token: Tokens.List) {
        return taskList.call(this, token, { head: dueDate });
      },
      blockquote({ tokens }: Tokens.Blockquote) {
        const body = this.parser.parse(tokens);
        return alert(body) ?? `<blockquote>${body}</blockquote>`;
      },
      // ~~strike~~ as the editor stores it (<del> does not pass the cleaning).
      del({ tokens }: Tokens.Del) {
        return `<s>${this.parser.parseInline(tokens)}</s>`;
      },
      // Formulas from math fences. Mermaid fences become code blocks that
      // show the diagram (#95) – in the source view a plain ```mermaid is
      // the Mermaid block it was written from (lib/markdown.ts gives mermaid
      // code blocks a view= in their meta).
      code(token: Tokens.Code) {
        const { text } = token;
        const { language: written, meta } = splitInfo(token.lang);
        const language = written.toLowerCase();
        // Tabs (#272): the Obsidian Tabs plugin's code block, each tab's
        // content Markdown of its own (lib/tabs-markdown.ts).
        if (language === "tabs") {
          const tabs = splitTabs(text);
          if (!tabs.length) return "";
          const sections = tabs.map(
            (tab) =>
              `<section data-tab="true"><h4 class="editor-tab-title"${tabIcon(tab.icon) ? ` data-tab-icon="${escaped(tab.icon!)}"` : ""}${tabColor(tab.color) ? ` data-block-color="${tab.color}"` : ""}>${escaped(tab.title)}</h4><div data-tab-body="true">${tab.body ? (marked.parse(tab.body) as string) : "<p></p>"}</div></section>`,
          );
          return `<div data-tabs="true">${sections.join("")}</div>\n`;
        }
        if (language === "math") return `<div data-math="${escaped(text)}">${escaped(text)}</div>`;
        // A draw.io diagram as lib/markdown.ts writes it outside ZIP
        // exports: the block again, its picture drawn on the next edit.
        if (language === "drawio" && isDrawioXml(text)) return `<div class="drawio-block" data-drawio="${escaped(text)}" data-drawio-svg=""></div>`;
        // A flow diagram (#427) as lib/markdown.ts writes it.
        if (language === "flow" && isFlowSource(text))
          return `<div class="flow-diagram" data-flow-diagram="${escaped(text)}" data-flow-unit="${escaped(flowFenceUnit(meta))}"></div>`;
        if (language === "mermaid" && options.source && !meta)
          return `<div class="mermaid-block" data-mermaid="${escaped(text)}">${escaped(text)}</div>`;
        // Older ids and aliases ("js", "py") as Shiki's ids (lib/code-languages.ts).
        const code = Renderer.prototype.code
          .call(this, { ...token, lang: language ? fenceLanguage(language) : "" })
          .trim()
          .replace(/^<pre>/, `<pre${importedCodeAttributes(language, meta)}>`);
        const caption = (token as Captioned).flowplanCaption;
        return caption ? `<figure class="block-figure">${code}<figcaption>${escaped(caption)}</figcaption></figure>` : code + "\n";
      },
      // Raw HTML in Markdown is shown as text, never interpreted – except
      // the few tags Flowplan's own export writes.
      html({ text }: Tokens.HTML | Tokens.Tag) {
        // Only a marker the caller vouched for above becomes an embed.
        const board = /^<!-- flowplan:whiteboard ([0-9a-f-]{36}) (\d{2,4}) -->\s*$/.exec(text);
        if (board && options.whiteboard?.(board[1]))
          return `<div data-whiteboard="${board[1]}" data-whiteboard-height="${Math.min(2000, Math.max(120, Number(board[2])))}"></div>`;
        if (board) return "";
        // A callout's own colour; alert() above takes it from the end of
        // the callout (elsewhere the cleaning drops the comment).
        const callout = /^<!-- flowplan:callout color=([a-z]+) -->\s*$/.exec(text);
        if (callout) return calloutColor(callout[1]) ? `<!--flowplan-callout:${callout[1]}-->` : "";
        const kept = BLOCK_MARKER.exec(text);
        if (kept && options.blocks) return options.blocks(Number(kept[1])) ?? "";
        // Toggles: <details><summary>Title</summary> … </details>
        const details = /^<details>\s*<summary>([\s\S]*?)<\/summary>\s*$/i.exec(text);
        if (details) {
          // A toggle heading (#238): a heading inside <summary>.
          const heading = /^\s*<h([1-4])>/i.exec(details[1]);
          return `<details${heading ? ` data-heading="${heading[1]}"` : ""}><summary>${escaped(decode(details[1].replace(/<[^>]*>/g, "")))}</summary><div>`;
        }
        // A block colour (#238, lib/block-colors.ts): a marker the next
        // block takes as its attribute below.
        const color = BLOCK_COLOR_COMMENT.exec(text.trim());
        if (color) return blockColor(color[1]) ? `<!--flowplan-color:${color[1]}-->` : "";
        // Cell colours of the table that follows (#240).
        const cellColors = CELL_COLORS_COMMENT.exec(text.trim());
        if (cellColors) return `<!--flowplan-cells:${[...parseCellColors(cellColors[1])].map(([at, value]) => `${at}=${value}`).join(" ")}-->`;
        if (/^<\/details>\s*$/i.test(text)) return "</div></details>";
        // <code> as lib/markdown.ts writes code with "\|" in table cells.
        if (/^<\/?(?:u|mark|sup|sub|strong|em|s|code)>$|^<br\s*\/?>$/i.test(text)) return text;
        // A page break as lib/markdown.ts writes it (and Pandoc, Typora):
        // <div style="page-break-after: always"></div> (#216).
        if (/^<div\s+(?:class="page-break"\s+)?style="\s*(?:page-)?break-(?:after|before)\s*:\s*(?:always|page)\s*;?\s*"\s*(?:\/>|>\s*<\/div>)\s*$/i.test(text)) return PAGE_BREAK_HTML;
        // In the source view inline formatting comes as HTML; what is kept
        // is decided by the cleaning below and the editor's schema (also a
        // date chip's <time>, #983).
        if (options.source && /^<\/?(?:u|mark|sup|sub|s|span|time)\b[^<>]*>$|^<br\s*\/?>$/i.test(text)) return text;
        return escaped(text);
      },
    },
  });
  const html = (marked.parse(body) as string)
    // A captioned image alone in its paragraph stands on its own.
    .replace(/<p>(<figure class="block-figure"><img [^>]*><figcaption>[^<]*<\/figcaption><\/figure>)<\/p>/g, "$1")
    // An image alone in its paragraph stands on its own too (otherwise the
    // editor keeps an empty paragraph in front of it).
    .replace(/<p>(<img [^>]*>)<\/p>/g, "$1")
    // Inline formulas: $`a^2`$
    .replace(/\$<code>([^<]*)<\/code>\$/g, (_, expression: string) => `<span data-math="${expression}">${expression}</span>`)
    // Block colours (#238): the marker before a block (or at the start of
    // a list item's text) becomes the block's attribute; others are dropped.
    .replace(/<!--flowplan-color:([a-z-]+)-->\s*<(p|h[1-6]|blockquote|details)\b/g, (_, color: string, tag: string) => `<${tag} data-block-color="${color}"`)
    // The whitespace before the marker is trimmed in the callback: a "\s*"
    // after the lazy body would rescan every run of spaces from each of
    // its characters (quadratic in the item's length).
    .replace(
      /<li\b([^>]*)>((?:(?!<\/?(?:li|ul|ol)\b)[\s\S])*?)<!--flowplan-color:([a-z-]+)-->/g,
      (_, attrs: string, before: string, color: string) => `<li${attrs} data-block-color="${color}">${before.trimEnd()}`,
    )
    .replace(/<!--flowplan-color:[a-z-]+-->/g, "")
    // Cell colours (#240): onto the cells of the table right after the marker.
    .replace(/<!--flowplan-cells:([^>]*)-->\s*(<table>[\s\S]*?<\/table>)/g, (_, spec: string, table: string) => colorCells(table, parseCellColors(spec)))
    .replace(/<!--flowplan-cells:[^>]*-->/g, "");
  return html;
}

// Gives the cells of a table's HTML their colours by "row.column" (the
// Markdown grid: merged cells do not exist there).
function colorCells(table: string, colors: Map<string, string>) {
  let row = -1;
  return table.replace(/<tr>([\s\S]*?)<\/tr>/g, (_whole, inner: string) => {
    row++;
    let column = -1;
    const cells = inner.replace(/<(td|th)\b([^>]*)>/g, (_cell, tag: string, attrs: string) => {
      column++;
      const color = colors.get(`${row}.${column}`);
      return color ? `<${tag}${attrs} data-block-color="${color}">` : `<${tag}${attrs}>`;
    });
    return `<tr>${cells}</tr>`;
  });
}
