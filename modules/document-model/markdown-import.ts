import { withLookups, type Awaitable } from "@/modules/shared/resolve-ahead";
import { parseDocument, DomUtils } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { cleanHtml, escaped } from "@/modules/document-model/document-server";
import { shallowHtml } from "@/modules/shared/html-nesting";
import { markdownToRawHtml, type MarkdownImportOptions } from "./markdown-html";
import { withToggleIds } from "@/modules/document-model/block-ids";
import { splitFrontmatter } from "@/modules/shared/frontmatter";

export type { MarkdownImportOptions } from "./markdown-html";

// GitHub-flavoured Markdown to sanitized editor HTML (modules/import-export/markdown-html.ts
// does the conversion). `resolve` maps link and image targets (e.g. files
// inside an export) and may drop them by returning null.
// Toggles get a block id of their own (modules/document-model/block-ids.ts, #230) – not in
// the source view, whose round trip leaves a document as it was.
export function markdownToHtml(...args: Parameters<typeof markdownToRawHtml>) {
  const html = blockMarkers(markdownToRawHtml(...args));
  return cleanHtml(args[2]?.source ? html : withToggleIds(html));
}
// A Markdown text without files next to it (a file imported as a page, the
// notes of a call): web links and pictures stay, any other target is
// dropped. The same conversion as everywhere else, so numbered lists, tasks
// and tables arrive as such (#1636). Lines with nothing but `&nbsp;` or
// `<br>`, which AI answers use as spacing, make no empty paragraphs (#1683).
export function markdownHtml(text: string) {
  const parts = longLinesApart(readableFrontmatter(text.replace(/\r\n?/g, "\n")));
  return parts
    .map((part) => (part.plain ? `<p>${escaped(part.text)}</p>` : markdownToHtml(part.text, webTarget).replace(EMPTY_PARAGRAPH, "").replace(LOOSE_BREAKS, "$1")))
    .join("")
    .trim();
}
const EMPTY_PARAGRAPH = /<p>(?:\s|&nbsp;|<br\s?\/?>)*<\/p>/g;
// A `<br>` on a line of its own between two blocks.
const LOOSE_BREAKS = /(^|<\/(?:p|h[1-6]|ul|ol|table|pre|blockquote|details|aside|div|figure)>|<hr\s?\/?>)\s*(?:<br\s?\/?>\s*)+/g;
// Frontmatter still at the top was not taken over (unknown keys): a code
// block, as Markdown would read it as a line and a heading.
function readableFrontmatter(text: string) {
  const { data, body } = splitFrontmatter(text);
  if (!Object.keys(data).length) return text;
  const lines = text.replace(/^\uFEFF/, "").split("\n");
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line));
  const yaml = lines.slice(1, end).join("\n");
  const fence = "`".repeat(Math.max(3, ...[...yaml.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}yaml\n${yaml}\n${fence}\n\n${body}`;
}
const webTarget = (href: string, kind: "link" | "image") => ((kind === "image" ? /^https?:/i : /^(https?:|mailto:)/i).test(href.trim()) ? href.trim() : null);
// Reading emphasis and links takes marked much longer than linear time in a
// line without end (a file of 2 MB "[" kept a worker busy for seconds). A
// line this long is no prose: it stays plain text, outside of code blocks.
// Pictures written into the text as data: addresses are dropped anyway and
// do not count.
const LONG_LINE = 20_000;
function longLinesApart(text: string): { text: string; plain?: boolean }[] {
  const lines = text.split("\n");
  if (!lines.some((line) => line.length > LONG_LINE)) return [{ text }];
  const parts: { text: string; plain?: boolean }[] = [];
  let open: string[] = [],
    fence = "";
  const close = () => {
    if (open.length) parts.push({ text: open.join("\n") });
    open = [];
  };
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = "";
      open.push(line);
      continue;
    }
    if (marker && line.length <= LONG_LINE) fence = marker;
    const short = line.length > LONG_LINE ? line.replace(/data:[\w.+-]{1,64}\/[\w.+-]{1,64};base64,[\w+/=]*/g, "data:,") : line;
    if (short.length <= LONG_LINE) open.push(short);
    else {
      close();
      parts.push({ text: short, plain: true });
    }
  }
  close();
  return parts;
}
// The same with a link resolver and whiteboard lookup that read the
// database (#127): answered ahead (modules/shared/resolve-ahead.ts), the conversion
// itself is synchronous.
export function markdownToHtmlAsync(
  markdown: string,
  resolve: (href: string, kind: "link" | "image") => string | null | Promise<string | null>,
  options: Awaitable<MarkdownImportOptions> = {},
) {
  type Lookups = { resolve: (href: string, kind: "link" | "image") => string | null } & MarkdownImportOptions;
  return withLookups<Lookups, string>(
    (pass) => ({
      resolve: pass.read(resolve),
      source: options.source,
      blocks: options.blocks && pass.read(options.blocks),
      directive: options.directive && pass.read(options.directive),
      whiteboard: options.whiteboard && pass.read(options.whiteboard),
      wholePath: options.wholePath && pass.read(options.wholePath),
    }),
    ({ resolve: sync, ...rest }) => markdownToHtml(markdown, sync, rest),
  );
}

// Block ids from markers (#88), as Obsidian writes them and Flowplan's
// export does (modules/import-export/markdown.ts): " ^id" at the end of a paragraph, heading
// or list item, or a line "^id" of its own right after any other block
// (table, code, quote, list …). The marker goes; the block keeps the id.
const TRAILING = /\s\^([A-Za-z0-9-]{1,64})\s*$/;
const ALONE = /^\s*\^([A-Za-z0-9-]{1,64})\s*$/;
const ESCAPED_CARET = "\uFDD0";
const isTag = (node: ChildNode | null | undefined): node is Element => !!node && node.type === "tag";
// The plain text an element's own content ends with (nested lists and
// blocks skipped); null when it ends with formatting, code or a link.
function lastText(el: Element): (ChildNode & { data: string }) | null {
  for (let i = el.children.length - 1; i >= 0; i--) {
    const child = el.children[i];
    if (child.type === "text") {
      if (child.data.trim()) return child;
      continue;
    }
    if (isTag(child) && ["ul", "ol", "pre", "table", "blockquote", "div", "details", "aside"].includes(child.name)) continue;
    return null;
  }
  return null;
}
function takeTrailing(el: Element) {
  const text = lastText(el);
  const match = text && TRAILING.exec(text.data);
  if (!text || !match) return null;
  text.data = text.data.slice(0, match.index);
  return match[1];
}
export function blockMarkers(html: string) {
  if (!html.includes("^")) return html;
  // Escaped carets (rendered as an entity by modules/import-export/markdown-html.ts) are kept
  // out of the marker search.
  const doc = parseDocument(shallowHtml(html.replaceAll("&#94;", ESCAPED_CARET)), { decodeEntities: true });
  const handled = new Set<Element>();
  // List items: the marker at the end of the item's own line.
  for (const li of DomUtils.findAll((el) => el.name === "li", doc.children)) {
    const head = li.children.find((c) => isTag(c) || (c.type === "text" && c.data.trim()));
    const own = isTag(head) && head.name === "p" ? head : li;
    if (own !== li) handled.add(own);
    const id = takeTrailing(own);
    if (id && !li.attribs["data-block-id"]) li.attribs["data-block-id"] = id;
  }
  for (const el of DomUtils.findAll((el) => /^(p|h[1-6])$/.test(el.name), doc.children)) {
    if (handled.has(el)) continue;
    const alone = el.name === "p" && el.children.every((c) => c.type === "text") ? ALONE.exec(DomUtils.textContent(el)) : null;
    if (alone) {
      // A marker line of its own names the block before it.
      let previous = el.prev;
      while (previous && !isTag(previous)) previous = previous.prev;
      if (isTag(previous)) {
        const target = previous.name === "figure" ? previous.children.find((c): c is Element => isTag(c) && (c.name === "img" || c.name === "pre")) || previous : previous;
        if (!target.attribs["data-block-id"]) target.attribs["data-block-id"] = alone[1];
        DomUtils.removeElement(el);
        continue;
      }
    }
    const id = takeTrailing(el);
    if (id && !el.attribs["data-block-id"]) el.attribs["data-block-id"] = id;
  }
  return DomUtils.getOuterHTML(doc.children, { encodeEntities: "utf8" }).replaceAll(ESCAPED_CARET, "^");
}
