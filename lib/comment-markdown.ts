// Markdown to a formatted comment (#1285): the notes an import brings
// along (rows.import / row.create `notes`, lib/record-import.ts) are
// Markdown, comments keep the small format of text comments
// (lib/comment-content.ts: paragraphs, lists, quotes, code, bold, italic,
// strike, code and links). Headings become bold paragraphs, rules and
// tables plain text; an unsafe link keeps only its text. Whatever the
// comment format refuses falls back to the text as written, a paragraph per
// line.
import { Lexer, type Token, type Tokens } from "marked";
import { commentText, normalizeCommentContent, plainCommentContent, safeCommentLink, type CommentMark, type CommentNode } from "./comment-content";

type Mark = CommentMark;

function inline(tokens: Token[] | undefined, marks: Mark[]): CommentNode[] {
  const out: CommentNode[] = [];
  const text = (value: string, with_: Mark[] = marks) => {
    if (!value) return;
    const parts = value.split("\n");
    parts.forEach((part, i) => {
      if (i) out.push({ type: "hardBreak" });
      if (part) out.push({ type: "text", text: part, ...(with_.length ? { marks: with_ } : {}) });
    });
  };
  const add = (list: Mark[], mark: Mark) => (list.some((m) => m.type === mark.type) ? list : [...list, mark]);
  for (const token of tokens || []) {
    switch (token.type) {
      case "strong":
        out.push(...inline((token as Tokens.Strong).tokens, add(marks, { type: "bold" })));
        break;
      case "em":
        out.push(...inline((token as Tokens.Em).tokens, add(marks, { type: "italic" })));
        break;
      case "del":
        out.push(...inline((token as Tokens.Del).tokens, add(marks, { type: "strike" })));
        break;
      case "codespan":
        text(unescape((token as Tokens.Codespan).text), add(marks, { type: "code" }));
        break;
      case "link": {
        const link = token as Tokens.Link;
        out.push(...inline(link.tokens, safeCommentLink(link.href) ? add(marks, { type: "link", attrs: { href: link.href } }) : marks));
        break;
      }
      case "br":
        out.push({ type: "hardBreak" });
        break;
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens?.length) out.push(...inline(t.tokens, marks));
        else text(unescape(t.text));
        break;
      }
      default:
        text(unescape("text" in token && typeof token.text === "string" ? token.text : token.raw));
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
    switch (token.type) {
      case "space":
        break;
      case "paragraph":
        out.push(paragraph(inline((token as Tokens.Paragraph).tokens, [])));
        break;
      case "heading":
        out.push(paragraph(inline((token as Tokens.Heading).tokens, [{ type: "bold" }])));
        break;
      case "code":
        out.push({ type: "codeBlock", content: (token as Tokens.Code).text ? [{ type: "text", text: (token as Tokens.Code).text }] : [] });
        break;
      case "blockquote": {
        const inner = blocks((token as Tokens.Blockquote).tokens);
        if (inner.length) out.push({ type: "blockquote", content: inner });
        break;
      }
      case "list": {
        const list = token as Tokens.List;
        const items = list.items.map((item): CommentNode => {
          const inner = blocks(item.tokens);
          // A list item starts with a paragraph (lib/comment-content.ts).
          return { type: "listItem", content: inner[0]?.type === "paragraph" ? inner : [paragraph([]), ...inner] };
        });
        if (items.length)
          out.push(list.ordered ? { type: "orderedList", attrs: { start: typeof list.start === "number" && list.start >= 1 ? list.start : 1 }, content: items } : { type: "bulletList", content: items });
        break;
      }
      case "text": {
        // A tight list item's text.
        const t = token as Tokens.Text;
        out.push(paragraph(t.tokens?.length ? inline(t.tokens, []) : inline([{ type: "text", raw: t.raw, text: t.text } as Tokens.Text], [])));
        break;
      }
      case "hr":
        break;
      default:
        if (token.raw.trim()) out.push(paragraph(inline([{ type: "text", raw: token.raw, text: token.raw.trim() } as Tokens.Text], [])));
    }
  }
  return out;
}

// The comment of a Markdown text: its content (the format of text
// comments) and its plain text (`body`).
export function markdownComment(markdown: string): { content: CommentNode; body: string } {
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
