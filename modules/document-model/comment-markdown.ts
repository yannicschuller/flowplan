// Markdown to a formatted comment (#1285): the notes an import brings
// along (rows.import / row.create `notes`, modules/databases/record-import.ts) are
// Markdown, comments keep the small format of text comments
// (modules/document-model/comment-content.ts: paragraphs, lists, quotes, code, bold, italic,
// strike, code and links). Headings become bold paragraphs, rules and
// tables plain text; an unsafe link keeps only its text. Whatever the
// comment format refuses falls back to the text as written, a paragraph per
// line.
import { z } from "zod";
import { Lexer, type MarkedToken, type Token, type Tokens } from "marked";
import { commentText, normalizeCommentContent, plainCommentContent, safeCommentLink, type CommentMark, type CommentNode } from "./comment-content";

type Mark = CommentMark;

// The tokens marked's own lexer makes (no extensions are used): their
// `type` tells which one it is.
const MARKED_TYPES: ReadonlySet<string> = new Set<MarkedToken["type"]>([
  "blockquote", "br", "checkbox", "code", "codespan", "def", "del", "em", "escape", "heading", "hr", "html",
  "image", "link", "list", "list_item", "paragraph", "space", "strong", "table", "text",
]);
const isMarkedToken = (token: Token): token is MarkedToken => MARKED_TYPES.has(token.type);
// A text token of its own (a tight list item's text, a token shown as written).
const textToken = (raw: string, text: string): Tokens.Text => ({ type: "text", raw, text });

function inline(tokens: Token[] | undefined, marks: Mark[]): CommentNode[] {
  const out: CommentNode[] = [];
  const text = (value: string, with_: Mark[] = marks) => {
    if (!value) return;
    const parts = value.split("\n");
    parts.forEach((part, i) => {
      if (i) out.push({ type: "hardBreak" });
      if (!part) return;
      const node: CommentNode = { type: "text", text: part };
      if (with_.length) node.marks = with_;
      out.push(node);
    });
  };
  const add = (list: Mark[], mark: Mark) => (list.some((m) => m.type === mark.type) ? list : [...list, mark]);
  const asWritten = (token: Token) => text(unescape(z.string().catch(token.raw).parse("text" in token ? token.text : undefined)));
  for (const token of tokens || []) {
    if (!isMarkedToken(token)) {
      asWritten(token);
      continue;
    }
    switch (token.type) {
      case "strong":
        out.push(...inline(token.tokens, add(marks, { type: "bold" })));
        break;
      case "em":
        out.push(...inline(token.tokens, add(marks, { type: "italic" })));
        break;
      case "del":
        out.push(...inline(token.tokens, add(marks, { type: "strike" })));
        break;
      case "codespan":
        text(unescape(token.text), add(marks, { type: "code" }));
        break;
      case "link": {
        out.push(...inline(token.tokens, safeCommentLink(token.href) ? add(marks, { type: "link", attrs: { href: token.href } }) : marks));
        break;
      }
      case "br":
        out.push({ type: "hardBreak" });
        break;
      case "text":
        if (token.tokens?.length) out.push(...inline(token.tokens, marks));
        else text(unescape(token.text));
        break;
      default:
        asWritten(token);
    }
  }
  return out;
}
// marked keeps entities in its text: back to the characters.
function unescape(value: string) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}
const paragraph = (content: CommentNode[]): CommentNode => ({ type: "paragraph", content });

function blocks(tokens: Token[]): CommentNode[] {
  const out: CommentNode[] = [];
  for (const token of tokens) {
    if (!isMarkedToken(token)) {
      if (token.raw.trim()) out.push(paragraph(inline([textToken(token.raw, token.raw.trim())], [])));
      continue;
    }
    switch (token.type) {
      case "space":
        break;
      case "paragraph":
        out.push(paragraph(inline(token.tokens, [])));
        break;
      case "heading":
        out.push(paragraph(inline(token.tokens, [{ type: "bold" }])));
        break;
      case "code":
        out.push({ type: "codeBlock", content: token.text ? [{ type: "text", text: token.text }] : [] });
        break;
      case "blockquote": {
        const inner = blocks(token.tokens);
        if (inner.length) out.push({ type: "blockquote", content: inner });
        break;
      }
      case "list": {
        const list = token;
        const items = list.items.map((item): CommentNode => {
          const inner = blocks(item.tokens);
          // A list item starts with a paragraph (modules/document-model/comment-content.ts).
          return { type: "listItem", content: inner[0]?.type === "paragraph" ? inner : [paragraph([]), ...inner] };
        });
        if (items.length)
          out.push(list.ordered ? { type: "orderedList", attrs: { start: list.start !== "" && list.start >= 1 ? list.start : 1 }, content: items } : { type: "bulletList", content: items });
        break;
      }
      case "text":
        // A tight list item's text.
        out.push(paragraph(token.tokens?.length ? inline(token.tokens, []) : inline([textToken(token.raw, token.text)], [])));
        break;
      case "hr":
        break;
      default:
        if (token.raw.trim()) out.push(paragraph(inline([textToken(token.raw, token.raw.trim())], [])));
    }
  }
  return out;
}

// The comment of a Markdown text: its content (the format of text
// comments) and its plain text (`body`).
export function markdownComment(markdown: string) {
  let content: CommentNode;
  try {
    const nodes = blocks(new Lexer({ gfm: true, breaks: true }).lex(markdown));
    content = normalizeCommentContent({ type: "doc", content: nodes.length ? nodes : [paragraph([])] });
    // Only a rule or the like: the text as written.
    if (!commentText(content).trim()) throw new Error("empty");
  } catch {
    content = normalizeCommentContent(plainCommentContent(markdown.trim()));
  }
  return { content, body: commentText(content).trim() };
}
