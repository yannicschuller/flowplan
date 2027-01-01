// Rich text on stickies, shapes and text: the text stays a plain string
// (it merges and searches like before) with a small Markdown-like markup.
//   - item / * item      bullet list        1. item     numbered list
//   # Title              a heading line (#1084): larger and bold
//   **bold**  *italic* or _italic_  __underline__  [label](https://…)
// Bare http(s) addresses become links. The parser gives spans, never HTML:
// the board renders them as React elements, the SVG export escapes them
// (richTextHtml), so nothing from the board ever runs as markup. Links pass
// lib/whiteboard-links.ts safeHref (http, https, mailto, element links,
// mentions of pages, records and people, #567).
// A heading line stays a paragraph with `heading` set, so code that only
// knows paragraphs and lists treats it as a line of text; an older client
// shows it as plain text with its "# ".
// Sizes and icons (#1084) are written as links to addresses no client
// opens – [text](size:l), [Rocket](icon:Rocket:#337ea9) – so an older
// client shows their text as plain text:
//   [text](size:s|l|xl)  small, large or extra large (0.8, 1.35, 1.7 em)
//   [Name](icon:Name:#colour)  a symbol of the icon library, as text size
import { mentionHref, parseMention, safeHref, type Mention } from "./whiteboard-links";
import { parseLibraryIcon } from "./icon-library";
import { hasOwnIcon, iconType } from "./page-link-icons";

export const TEXT_SIZES = ["s", "l", "xl"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
// The factor of each size, as .wb-size-* in app/whiteboard-board.css.
export const SIZE_SCALE: Record<TextSize, number> = { s: 0.8, l: 1.35, xl: 1.7 };
export type Span = { text: string; bold?: boolean; italic?: boolean; underline?: boolean; href?: string; size?: TextSize; icon?: string };
export type Block =
  | { kind: "p"; spans: Span[]; heading?: true }
  | { kind: "ul"; items: Span[][] }
  | { kind: "ol"; start: number; items: Span[][] };

type Marks = Omit<Span, "text">;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*(\d{1,4})[.)]\s+(.*)$/;
// "# " at the start of a line (one level only: "#tag" and "## x" stay text).
const HEADING = /^ {0,3}#[ \t]+/;
const LIST_PREFIX = /^\s*([-*•]|\d{1,4}[.)])\s+/;
// Inline patterns, tried at the earliest position (ties: in this order).
// A size may hold links (one level of brackets inside); an icon is text of
// its own (`literal`), like a bare address.
const SIZE_RE = /\[((?:[^[\]\n]|\[[^[\]\n]{1,500}\]\([^()\s]{1,2000}\))+)\]\(size:(s|l|xl)\)/;
const ICON_RE = /\[([^[\]\n]{1,100})\]\((icon:[A-Za-z]{1,40}:#[0-9a-fA-F]{6})\)/;
const LINK_RE = /\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)/;
const URL_RE = /\bhttps?:\/\/[^\s<>()[\]"']*[^\s<>()[\]"'.,;:!?]/;
type Found = { marks: Marks; inner: string; literal?: boolean };
const PATTERNS: { re: RegExp; mark: (m: RegExpExecArray) => Found | null }[] = [
  { re: SIZE_RE, mark: (m) => ({ marks: { size: m[2] as TextSize }, inner: m[1] }) },
  { re: ICON_RE, mark: (m) => (parseLibraryIcon(m[2]) ? { marks: { icon: m[2] }, inner: m[1], literal: true } : null) },
  {
    re: LINK_RE,
    mark: (m) => {
      const href = safeHref(m[2]);
      return href ? { marks: { href }, inner: m[1] } : { marks: {}, inner: m[1] };
    },
  },
  { re: /\*\*(?=\S)([^\n]*?\S)\*\*/, mark: (m) => ({ marks: { bold: true }, inner: m[1] }) },
  { re: /__(?=\S)([^\n]*?\S)__/, mark: (m) => ({ marks: { underline: true }, inner: m[1] }) },
  { re: /\*(?=[^\s*])([^*\n]*?[^\s*])\*|\*([^\s*])\*/, mark: (m) => ({ marks: { italic: true }, inner: m[1] ?? m[2] }) },
  { re: /(?<![\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w])|(?<![\w])_([^\s_])_(?![\w])/, mark: (m) => ({ marks: { italic: true }, inner: m[1] ?? m[2] }) },
  {
    re: URL_RE,
    mark: (m) => {
      const href = safeHref(m[0]);
      return href ? { marks: { href }, inner: m[0], literal: true } : null;
    },
  },
];

function inline(text: string, marks: Marks, out: Span[], depth = 0) {
  let rest = text;
  while (rest) {
    let best: ({ index: number; length: number } & Found) | null = null;
    if (depth < 6)
      for (const pattern of PATTERNS) {
        const m = pattern.re.exec(rest);
        if (!m || (best && m.index >= best.index)) continue;
        // Links inside links stay text, sizes inside sizes too.
        if (marks.href && (pattern.re === LINK_RE || pattern.re === URL_RE || pattern.re === ICON_RE)) continue;
        if (marks.size && pattern.re === SIZE_RE) continue;
        const found = pattern.mark(m);
        if (!found) continue;
        best = { index: m.index, length: m[0].length, ...found };
      }
    if (!best) {
      push(out, { ...marks, text: rest });
      return;
    }
    if (best.index) push(out, { ...marks, text: rest.slice(0, best.index) });
    if (best.literal) push(out, { ...marks, ...best.marks, text: best.inner });
    else inline(best.inner, { ...marks, ...best.marks }, out, depth + 1);
    rest = rest.slice(best.index + best.length);
  }
}
// Neighbouring spans with the same marks become one.
function push(out: Span[], span: Span) {
  if (!span.text) return;
  const last = out[out.length - 1];
  if (
    last &&
    !last.icon &&
    !span.icon &&
    last.bold === span.bold &&
    last.italic === span.italic &&
    last.underline === span.underline &&
    last.href === span.href &&
    last.size === span.size
  )
    last.text += span.text;
  else out.push(clean(span));
}
function clean(span: Span): Span {
  const result: Span = { text: span.text };
  if (span.bold) result.bold = true;
  if (span.italic) result.italic = true;
  if (span.underline) result.underline = true;
  if (span.href) result.href = span.href;
  if (span.size) result.size = span.size;
  if (span.icon) result.icon = span.icon;
  return result;
}
export function inlineSpans(text: string): Span[] {
  const out: Span[] = [];
  inline(text, {}, out);
  return out;
}

export function parseRichText(raw: string): Block[] {
  const text = String(raw ?? "").slice(0, 20000);
  const blocks: Block[] = [];
  for (const line of text.split("\n")) {
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: "p", spans: inlineSpans(line.slice(heading[0].length)), heading: true });
      continue;
    }
    const bullet = BULLET.exec(line),
      number = bullet ? null : NUMBER.exec(line);
    const last = blocks[blocks.length - 1];
    if (bullet) {
      if (last?.kind === "ul") last.items.push(inlineSpans(bullet[1]));
      else blocks.push({ kind: "ul", items: [inlineSpans(bullet[1])] });
    } else if (number) {
      if (last?.kind === "ol") last.items.push(inlineSpans(number[2]));
      else blocks.push({ kind: "ol", start: Number(number[1]) || 1, items: [inlineSpans(number[2])] });
    } else blocks.push({ kind: "p", spans: inlineSpans(line) });
  }
  return blocks;
}
// Whether the text uses any of the markup (plain texts render as before).
export function hasRichText(text: string | undefined) {
  if (!text) return false;
  return /(^|\n)\s*([-*•]|\d{1,4}[.)])\s|(^|\n) {0,3}#[ \t]|\*|__|_\S|\]\(|https?:\/\//.test(text);
}

// The text without markup: for search, previews and the summary.
export function plainText(raw: string) {
  if (!hasRichText(raw)) return raw;
  return parseRichText(raw)
    .map((block) =>
      block.kind === "p" ? block.spans.map((s) => s.text).join("") : block.items.map((spans) => spans.map((s) => s.text).join("")).join("\n"),
    )
    .join("\n");
}

const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// The SVG export of mentions (#1086): the icon of the mentioned page or
// record, when the reader may read it (`mentionIcon`, the export's own
// lookups) and it has one of its own – an emoji as text, a library symbol
// as the ring of its colour, an uploaded picture through `image` (the
// export's address for it; null leaves it out).
export type RichTextHtmlOptions = {
  mentionIcon?: (target: { pageId: string; rowId?: string }) => string | null | undefined;
  image?: (src: string) => string | null;
};
const libraryRing = (color: string) =>
  `<span style="display:inline-block;width:0.8em;height:0.8em;box-sizing:border-box;border:0.12em solid ${color};border-radius:50%;vertical-align:-0.05em"></span>`;
export function mentionIconHtml(icon: string | null | undefined, image?: (src: string) => string | null): string {
  const own = (icon || "").trim();
  if (!own || !hasOwnIcon(own)) return "";
  const type = iconType(own);
  let html = "";
  if (type === "emoji") html = escape(own);
  else if (type === "library") {
    const parsed = parseLibraryIcon(own);
    html = parsed ? libraryRing(parsed.color) : "";
  } else if (type === "image") {
    const src = image ? image(own) : null;
    html = src ? `<img src="${escape(src)}" alt="" style="width:0.95em;height:0.95em;object-fit:cover;border-radius:3px;vertical-align:-0.12em"/>` : "";
  }
  return html ? `<span style="margin-right:0.25em">${html}</span>` : "";
}
function spansHtml(spans: Span[], options: RichTextHtmlOptions = {}) {
  return spans
    .map((s) => {
      // A library symbol: the interface draws it; the export shows a ring in
      // its colour (as for symbol elements, lib/whiteboard-svg.ts).
      const icon = s.icon ? parseLibraryIcon(s.icon) : null;
      let html = icon ? libraryRing(icon.color) : escape(s.text);
      if (s.size) html = `<span style="font-size:${SIZE_SCALE[s.size]}em">${html}</span>`;
      if (s.bold) html = `<b>${html}</b>`;
      if (s.italic) html = `<i>${html}</i>`;
      if (s.underline) html = `<u>${html}</u>`;
      // A mention is its title as text: its address only works inside Flowplan.
      const mention = s.href ? parseMention(s.href) : null;
      if (mention) {
        const before = mention.kind === "page" && options.mentionIcon ? mentionIconHtml(options.mentionIcon(mention), options.image) : "";
        html = `${before}<span style="text-decoration:underline">${html}</span>`;
      } else if (s.href) html = `<a href="${escape(s.href)}" style="color:inherit;text-decoration:underline">${html}</a>`;
      return html;
    })
    .join("");
}
// A heading line, as .wb-rich .wb-heading in app/whiteboard-board.css.
export const HEADING_STYLE = "font-size:1.35em;font-weight:700;line-height:1.25";
// XHTML for the SVG export: every text escaped, links only from safeHref.
export function richTextHtml(raw: string, options: RichTextHtmlOptions = {}) {
  const list = "margin:0;padding-left:1.3em;text-align:left";
  return parseRichText(raw)
    .map((block) =>
      block.kind === "p"
        ? `<div${block.heading ? ` style="${HEADING_STYLE}"` : ""}>${spansHtml(block.spans, options) || "<br/>"}</div>`
        : block.kind === "ul"
          ? `<ul style="${list}">${block.items.map((i) => `<li>${spansHtml(i, options)}</li>`).join("")}</ul>`
          : `<ol start="${block.start}" style="${list}">${block.items.map((i) => `<li>${spansHtml(i, options)}</li>`).join("")}</ol>`,
    )
    .join("");
}

// The board's text as HTML for documents.html (lib/whiteboard.ts
// whiteboardSummary): plain text, with mentions as the page links and
// person mentions documents use – what backlinks (lib/text-links.ts), the
// graph, renames and notifications read there. Every text escaped.
export function summaryHtml(raw: string, max = 2000) {
  const html: string[] = [];
  let left = max;
  const add = (spans: Span[]) => {
    for (const s of spans) {
      if (left <= 0) return;
      const text = escape(s.text.slice(0, left));
      left -= s.text.length;
      const mention = s.href ? parseMention(s.href) : null;
      if (mention?.kind === "page") html.push(`<a href="${escape(mentionHref(mention))}">${text}</a>`);
      else if (mention?.kind === "person") html.push(`<span data-mention="${escape(mention.userId)}">${text}</span>`);
      else html.push(text);
    }
  };
  const lines = parseRichText(raw).flatMap((block) => (block.kind === "p" ? [block.spans] : block.items));
  lines.forEach((spans, i) => {
    if (i && left > 0) {
      html.push("\n");
      left--;
    }
    add(spans);
  });
  return html.join("");
}

// The text of a mention: what the board shows and what a rename looks for.
export const mentionLabel = (label: string) =>
  label.replace(/[[\]\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
// A mention as it is written into the text.
export function mentionMarkup(label: string, target: Mention) {
  return `[${mentionLabel(label) || "…"}](${mentionHref(target)})`;
}
// The mentions of a page or record whose text is its old title get the
// new title (like links in documents, lib/link-titles.ts); a mention with
// its own wording (an alias) stays as it is. Null: the text is unchanged.
export function retitleMentions(raw: string, target: { pageId: string; rowId?: string }, before: string, after: string) {
  const old = mentionLabel(before),
    next = mentionLabel(after);
  if (!old || !next || old === next || !raw.includes(target.rowId || target.pageId)) return null;
  const text = relabelMentions(raw, (mention, label) =>
    mention.pageId === target.pageId && mention.rowId === target.rowId && label.trim() === old ? next : null,
  );
  return text === raw ? null : text;
}
type PageMention = Extract<Mention, { kind: "page" }>;
// The text with other labels on its mentions of pages and records; null
// keeps a label (also lib/link-labels-server.ts boardLabels()).
export function relabelMentions(raw: string, label: (mention: PageMention, text: string) => string | null) {
  if (!raw.includes("#page=")) return raw;
  return raw.replace(/\[([^\]\n]{1,500})\]\(([^()\s]{1,2000})\)/g, (all, text: string, href: string) => {
    const mention = parseMention(href);
    const next = mention?.kind === "page" ? label(mention, text) : null;
    return next == null || next === text ? all : `[${mentionLabel(next) || "…"}](${href})`;
  });
}

// ---- editing helpers (the text field of the board) ----
export type Edit = { text: string; start: number; end: number };
function lineRange(text: string, start: number, end: number) {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const next = text.indexOf("\n", end);
  return { from, to: next < 0 ? text.length : next };
}
// Bullets or numbers on the selected lines, or off when all have them.
export function toggleList(text: string, start: number, end: number, kind: "ul" | "ol"): Edit {
  const { from, to } = lineRange(text, start, end);
  const lines = text.slice(from, to).split("\n");
  const has = (line: string) => (kind === "ul" ? BULLET.test(line) : NUMBER.test(line));
  const strip = (line: string) => line.replace(LIST_PREFIX, "");
  const off = lines.every(has);
  const next = lines.map((line, i) => (off ? strip(line) : `${kind === "ul" ? "- " : `${i + 1}. `}${strip(line)}`)).join("\n");
  const result = text.slice(0, from) + next + text.slice(to);
  return { text: result, start: from, end: from + next.length };
}
// A heading on the lines of the caret or selection, or off when all of
// them are headings (#1084). A list item becomes a heading line; empty
// lines of a longer selection stay empty. The caret keeps its place in
// the text.
export function toggleHeading(text: string, start: number, end: number): Edit {
  const { from, to } = lineRange(text, start, end);
  const lines = text.slice(from, to).split("\n");
  const filled = lines.filter((line) => line.trim());
  const off = (filled.length ? filled : lines).every((line) => HEADING.test(line));
  const out: string[] = [];
  let oldAt = from,
    newAt = from,
    nextStart = start,
    nextEnd = end;
  for (const line of lines) {
    const keep = !off && (HEADING.test(line) || (!line.trim() && lines.length > 1));
    const removed = off ? (HEADING.exec(line)?.[0].length ?? 0) : keep ? 0 : (LIST_PREFIX.exec(line)?.[0].length ?? 0);
    const added = off || keep ? "" : "# ";
    const next = added + line.slice(removed);
    const map = (pos: number) => newAt + Math.max(0, pos - oldAt - removed) + added.length;
    if (start >= oldAt && start <= oldAt + line.length) nextStart = map(start);
    if (end >= oldAt && end <= oldAt + line.length) nextEnd = map(end);
    out.push(next);
    oldAt += line.length + 1;
    newAt += next.length + 1;
  }
  const next = out.join("\n");
  return { text: text.slice(0, from) + next + text.slice(to), start: nextStart, end: nextEnd };
}
// ---- sizes (#1084) ----
// A line as runs of text with one size each (the markup inside a size kept
// as it is), and where a place in the line lies in the text without the
// size brackets.
type Run = { text: string; size?: TextSize };
function sizeRuns(line: string) {
  const runs: Run[] = [];
  const bounds: { raw: number; inner: number; end: number; content: number; length: number }[] = [];
  const re = new RegExp(SIZE_RE.source, "g");
  let at = 0,
    content = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > at) {
      runs.push({ text: line.slice(at, m.index) });
      content += m.index - at;
    }
    runs.push({ text: m[1], size: m[2] as TextSize });
    bounds.push({ raw: m.index, inner: m.index + 1, end: m.index + m[0].length, content, length: m[1].length });
    content += m[1].length;
    at = m.index + m[0].length;
  }
  if (at < line.length) runs.push({ text: line.slice(at) });
  // A place in the line → the same place in the text of the runs.
  const toContent = (pos: number) => {
    let shift = 0;
    for (const b of bounds) {
      if (pos <= b.raw) break;
      if (pos < b.end) return b.content + Math.max(0, Math.min(b.length, pos - b.inner));
      shift += b.end - b.raw - b.length;
    }
    return pos - shift;
  };
  return { runs, toContent };
}
// One size for the text from `from` to `to` of a line (places in the text
// of its runs); the rest keeps its own. Neighbours of one size merge.
function resize(runs: Run[], from: number, to: number, size: TextSize | null) {
  const pieces: Run[] = [];
  let at = 0;
  const add = (text: string, sz?: TextSize) => {
    if (!text) return;
    const last = pieces[pieces.length - 1];
    if (last && last.size === sz) last.text += text;
    else pieces.push(sz ? { text, size: sz } : { text });
  };
  for (const run of runs) {
    const a = Math.max(0, Math.min(run.text.length, from - at)),
      b = Math.max(0, Math.min(run.text.length, to - at));
    add(run.text.slice(0, a), run.size);
    add(run.text.slice(a, b), size || undefined);
    add(run.text.slice(b), run.size);
    at += run.text.length;
  }
  // Back to markup, and where a place of the text lands in it (`end`: the
  // place closes a sized piece rather than opening the next one).
  let line = "",
    content = 0;
  const marks: { content: number; raw: number; length: number }[] = [];
  for (const piece of pieces) {
    const open = piece.size ? 1 : 0;
    marks.push({ content, raw: line.length + open, length: piece.text.length });
    line += piece.size ? `[${piece.text}](size:${piece.size})` : piece.text;
    content += piece.text.length;
  }
  const toRaw = (pos: number, end: boolean) => {
    const mark = end ? marks.find((m) => pos > m.content && pos <= m.content + m.length) : marks.find((m) => pos >= m.content && pos < m.content + m.length);
    if (mark) return mark.raw + pos - mark.content;
    return line.length;
  };
  return { line, toRaw };
}
// The one size a whole text has (null: normal), or undefined when its parts
// differ.
export function sizeOfText(text: string): TextSize | null | undefined {
  const sizes = new Set<TextSize | null>();
  for (const line of text.split("\n")) {
    const prefix = (HEADING.exec(line) || LIST_PREFIX.exec(line))?.[0].length ?? 0;
    for (const run of sizeRuns(line.slice(prefix)).runs) if (run.text.trim()) sizes.add(run.size ?? null);
  }
  return sizes.size > 1 ? undefined : ([...sizes][0] ?? null);
}
// A size on the selected text, or on the caret's whole line; null or
// "normal" takes the size off. Lines are sized one by one (sizes never
// span a line break); list and heading marks stay outside.
export function setTextSize(text: string, start: number, end: number, size: TextSize | null): Edit {
  const { from, to } = lineRange(text, start, end);
  const lines = text.slice(from, to).split("\n");
  const out: string[] = [];
  let oldAt = from,
    newAt = from,
    nextStart = start,
    nextEnd = end;
  for (const line of lines) {
    const prefix = (HEADING.exec(line) || LIST_PREFIX.exec(line))?.[0].length ?? 0;
    const lineEnd = oldAt + line.length;
    let a = start === end ? oldAt + prefix : Math.max(start, oldAt + prefix),
      b = start === end ? lineEnd : Math.min(end, lineEnd);
    if (a > b) a = b;
    const { runs, toContent } = sizeRuns(line);
    if (a === b && start !== end) {
      if (start >= oldAt && start <= lineEnd) nextStart = newAt + start - oldAt;
      if (end >= oldAt && end <= lineEnd) nextEnd = newAt + end - oldAt;
      out.push(line);
    } else {
      const { line: next, toRaw } = resize(runs, toContent(a - oldAt), toContent(b - oldAt), size);
      if (start >= oldAt && start <= lineEnd) nextStart = newAt + (start === end ? toRaw(toContent(start - oldAt), false) : toRaw(toContent(a - oldAt), false));
      if (end >= oldAt && end <= lineEnd) nextEnd = start === end ? nextStart : newAt + toRaw(toContent(b - oldAt), true);
      out.push(next);
    }
    oldAt += line.length + 1;
    newAt += out[out.length - 1].length + 1;
  }
  const next = out.join("\n");
  return { text: text.slice(0, from) + next + text.slice(to), start: nextStart, end: Math.max(nextStart, nextEnd) };
}
// A library symbol or an emoji at the caret (in place of the selection).
export function insertSymbol(text: string, start: number, end: number, value: string): Edit {
  const icon = parseLibraryIcon(value);
  const insert = icon ? `[${icon.name}](${value})` : value;
  const result = text.slice(0, start) + insert + text.slice(end);
  return { text: result, start: start + insert.length, end: start + insert.length };
}
// Backspace right after the "# " of a heading line: the line is text again.
export function removeHeading(text: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const { from } = lineRange(text, start, start);
  const prefix = HEADING.exec(text.slice(from, start));
  if (!prefix || start !== from + prefix[0].length) return null;
  return { text: text.slice(0, from) + text.slice(start), start: from, end: from };
}
// Whether the first line of a text is a heading (the toolbar's state).
export const startsWithHeading = (text: string | undefined) => HEADING.test(text || "");
// Enter in a list: the next item; Enter on an empty item ends the list.
export function continueList(text: string, caret: number): Edit | null {
  const { from, to } = lineRange(text, caret, caret);
  const line = text.slice(from, to);
  const bullet = /^(\s*)([-*•])\s+(.*)$/.exec(line),
    number = bullet ? null : /^(\s*)(\d{1,4})([.)])\s+(.*)$/.exec(line);
  if (!bullet && !number) return null;
  const content = bullet ? bullet[3] : number![4];
  if (!content.trim()) {
    const result = text.slice(0, from) + text.slice(to);
    return { text: result, start: from, end: from };
  }
  const prefix = bullet ? `${bullet[1]}${bullet[2]} ` : `${number![1]}${Number(number![2]) + 1}${number![3]} `;
  const insert = `\n${prefix}`;
  const result = text.slice(0, caret) + insert + text.slice(caret);
  return { text: result, start: caret + insert.length, end: caret + insert.length };
}
// Bold, italic or underline around the selection (or off again).
export function toggleMark(text: string, start: number, end: number, mark: "**" | "*" | "__"): Edit {
  const before = text.slice(Math.max(0, start - mark.length), start),
    after = text.slice(end, end + mark.length);
  if (before === mark && after === mark && !(mark === "*" && text.slice(start - 2, start) === "**"))
    return { text: text.slice(0, start - mark.length) + text.slice(start, end) + text.slice(end + mark.length), start: start - mark.length, end: end - mark.length };
  return { text: text.slice(0, start) + mark + text.slice(start, end) + mark + text.slice(end), start: start + mark.length, end: end + mark.length };
}
// A link around the selection (or the address itself as label).
export function insertLink(text: string, start: number, end: number, href: string): Edit | null {
  const safe = safeHref(href);
  if (!safe) return null;
  const label = text.slice(start, end).replace(/[[\]\n]/g, " ").trim() || safe;
  const link = `[${label}](${safe})`;
  return { text: text.slice(0, start) + link + text.slice(end), start: start + link.length, end: start + link.length };
}
