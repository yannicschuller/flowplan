import { withLookups, type Awaitable } from "@/modules/shared/resolve-ahead";
import { parseDocument, DomUtils } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import { cleanHtml } from "@/modules/document-model/document-server";
import { shallowHtml } from "@/modules/shared/html-nesting";
import { markdownToRawHtml, type MarkdownImportOptions } from "./markdown-html";
import { withToggleIds } from "@/modules/document-model/block-ids";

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
