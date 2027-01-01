import { mailCardAttrs, mailCardMarkdown } from "./mail-card";
import type { DOMOutputSpec, Mark, Node } from "@tiptap/pm/model";
import { embedOpenUrl, embedProvider } from "./embed-providers";
import { tabTitle } from "./tabs-commands";
import { tabsMarkdown, type MarkdownTab } from "./tabs-markdown";
import { calloutType, documentSchema } from "./document-schema";
import { calloutColor, calloutIcon } from "./callout-types";
import { cleanHtml, htmlJson, jsonHtml } from "./document-server";
import { citedWorks, formatReference, pandocCitation } from "./citations";
import { ct } from "./content-locale";
import { footnoteText } from "./footnotes";
import { noteSpans } from "./footnote-format";
import { ct as tr } from "./content-locale";
import { captionText } from "./block-captions";
import { fenceMeta, type CodeBlockOptions } from "./code-block-options";
import { fenceLanguage } from "./code-languages";
import { citeScope } from "./meeting-core";
import { formatTimestamp } from "./transcript";
import { markdownSymbol } from "./task-status";
import { parseTaskRepeat } from "./task-repeat";
import { parseTaskAssignees } from "./task-assignee";
import { repeatPhrase } from "./task-repeat-parse";
import { blockColorComment, cellColorsComment } from "./block-colors";
import { toggleHeading } from "./document-schema";
import { badgeText, discoveryBlockOf } from "./page-blocks-node";
import { embedSyntax } from "./page-embed";
import { columnsDepth, formatAttributes } from "./markdown-directives";
import { fileBlockDisplay, isFileCardKind } from "./file-blocks";
import { HEX_COLOR, highlightColorByHex, textColorByHex } from "./text-colors";
import { queryDirectiveAttributes } from "./query-block-directive";
import { TAG_MENTION, isTagId, tagMentionText } from "./tag-mention";
import { RECORD_VALUE, RECORD_VALUE_TEXT, recordValueOfNode, type RecordValueRef } from "./record-value-node";
import { libraryNavConfig, recentConfig, subPagesConfig, tocLevel } from "./page-blocks";
import { chipIso, cleanDateChip, type DateChipValue } from "./date-chip";
// Captions (lib/block-captions.ts) in Markdown: an image's as its title,
// ![Alt](<file.png> "Caption"); a table's as Pandoc writes it, a line
// "Table: Caption" right below; a code block's likewise "Listing: Caption".
// lib/markdown-html.ts reads all three back.
export const CAPTION_LINE = { table: "Table", codeBlock: "Listing" } as const;
const imageTitle = (text: string) => ` "${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("&", "&amp;")}"`;
const captionLine = (node: Node) => {
  const caption = captionText(node.attrs.caption);
  const name = CAPTION_LINE[node.type.name as keyof typeof CAPTION_LINE];
  return caption && name ? `\n\n${name}: ${markdownText(caption)}` : "";
};
export type MarkdownContext = {
  url: (url: string) => string | null;
  linked: (source: string) => { title: string; url: string } | null;
  // Embedded whiteboards: an image (SVG in the ZIP export) and the link.
  whiteboard?: (pageId: string) => { title: string; image: string | null; url: string } | null;
  // Blocks of block extensions: the plugin's name and address.
  plugin?: (pluginId: string) => { name: string; url: string } | null;
  // Drawing blocks: a picture (SVG in the ZIP export) and their text.
  ink?: (attrs: Record<string, unknown>) => { image: string | null; text: string } | null;
  // draw.io diagrams: the address of a .drawio.svg written next to the
  // page (ZIP export). Without it the diagram's XML goes into a ```drawio
  // fence, which the import reads back.
  drawio?: (attrs: Record<string, unknown>) => string | null;
  // Blocks whose id is written as a marker (#88): those that links point
  // to. A text block ends with " ^id" (Obsidian's block reference), any
  // other block is followed by a line "^id"; lib/markdown-import.ts reads
  // both back.
  blockIds?: (blockId: string) => boolean;
  // Live embeds (#809): the embedded page's title, when the reader may read it.
  embed?: (pageId: string) => { title: string } | null;
};
const MARKER_ID = /^[A-Za-z0-9-]{1,64}$/;
// Text blocks carry the marker at the end of their (last) line.
const LINE_MARKED = new Set(["paragraph", "heading"]);
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
// The character of the marks written as Markdown delimiters.
const DELIMITERS: Record<string, string | undefined> = { bold: "*", italic: "*", strike: "~" };
export function markdownText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replace(/\\/g, "\\\\")
    .replace(/[`*_{}\[\]<>|~$]/g, "\\$&")
    // Also at the end of the text: a line of only "#", "+" or "1." is an
    // empty heading or list item.
    .replace(/^(\s*)(#{1,6}|[-+])(?=\s|$)/gm, "$1\\$2")
    .replace(/^(\s*\d+)([.)])(?=\s|$)/gm, "$1\\$2")
    // The spaces after a setext underline stay (text may follow).
    .replace(/^(\s*)(=+|-+)(?=\s*$)/gm, "$1\\$2")
    // " ^word" would read as a block id marker (lib/markdown-import.ts).
    .replace(/(^|\s)\^(?=[A-Za-z0-9-])/g, "$1\\^")
    // "^[" would read as an inline footnote inside a link's text.
    .replace(/\^(?=\\\[)/g, "\\^")
    // Bare web and mail addresses stay text: unescaped, GitHub Markdown
    // would make them links (with the backslashes above in the address).
    .replace(/(?<=[A-Za-z]):\/\//g, "\\://")
    .replace(/\b(www)\./gi, "$1\\.")
    .replace(/(?<=[\w.+-])@(?=[\w-]+\.)/g, "\\@")
    // The import (marked) ends a table row at a line or paragraph separator.
    .replace(/[\u2028\u2029]/g, (c) => `&#${c.charCodeAt(0)};`);
}
// The import trims a block's text as JavaScript does, which also takes
// no-break spaces, byte order marks and other Unicode spaces from its ends:
// there they are written as character references.
const UNICODE_SPACES = /^[^\S\t\n\v\f\r ]+|[^\S\t\n\v\f\r ]+$/g;
const keepEdges = (markdown: string) =>
  markdown.replace(UNICODE_SPACES, (run) => [...run].map((c) => `&#${c.codePointAt(0)};`).join(""));
export function markdownUrl(url: string) {
  return url.replace(/[\s<>\\"()|]/g, (c) => encodeURIComponent(c));
}
export function markdownLink(label: string, url: string) {
  return `[${markdownText(label)}](<${markdownUrl(url)}>)`;
}
export function fencedCode(source: string, language = "", meta = "") {
  const runs = source.match(/`+/g) || [],
    fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  const lang = /^[\w#+.-]*$/.test(language) ? language : "";
  const info = meta && !/[`\n]/.test(meta) ? `${lang} ${meta}`.trimStart() : lang;
  return `${fence}${info}\n${source}${source.endsWith("\n") ? "" : "\n"}${fence}`;
}
// A code block's options as fence meta ("{3-5} showLineNumbers startLine=10",
// lib/code-block-options.ts). A mermaid code block always names its view,
// so it does not come back as a Mermaid block from the source view.
function codeMeta(node: Node, language: string) {
  const attrs = node.attrs as Partial<CodeBlockOptions>;
  return fenceMeta({ ...attrs, view: attrs.view ?? (language === "mermaid" ? "code" : null) });
}
// In a table cell "|" ends the cell: it is written "\|", which GitHub
// Markdown reads back as "|" inside code too. Only code with line breaks
// (or "\|" of its own) stays HTML there. Markdown still applies between
// HTML tags, so every ASCII punctuation character inside is a character
// reference ("\" would escape the "&" of "&#124;", "*" make emphasis).
const htmlCodeInTable = (source: string) => /\n|\\\|/.test(source);
function inlineCode(source: string, inTable = false) {
  if (inTable && htmlCodeInTable(source))
    return `<code>${source.replace(/[!-/:-@[-`{-~]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, "<br>")}</code>`;
  const fence = "`".repeat(
    Math.max(1, ...(source.match(/`+/g) || []).map((run) => run.length + 1)),
  );
  const value = source.replace(/\n/g, " "),
    pad = /^`|`$|^ .* $/.test(value) && !/^[ ]+$/.test(value) ? " " : "";
  const code = `${fence}${pad}${value}${pad}${fence}`;
  return inTable ? code.replaceAll("|", "\\|") : code;
}
const htmlText = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function wrapMark(text: string, delimiter: string, close = delimiter) {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return match[2]
    ? match[1] + delimiter + match[2] + close + match[3]
    : text;
}
// Text and highlight colours for MCP (#1101), in the bracketed span of
// lib/markdown-directives.ts: a palette colour by name ({.color-red},
// {.highlight-gray}), any other "#rrggbb" as such ({color=#123456},
// {highlight=#e2e1dd}). The marks it writes, or null: a highlight without
// colour stays <mark>, a colour that is no hex is not written (the update
// names it as lost, lib/mcp.ts).
function colorSpan(node: Node): { attributes: string; marks: readonly Mark[] } | null {
  const classes: string[] = [],
    pairs: string[] = [],
    marks: Mark[] = [];
  for (const mark of node.marks) {
    const color = String(mark.attrs.color || "").toLowerCase();
    if (!HEX_COLOR.test(color) || (mark.type.name !== "textColor" && mark.type.name !== "highlight")) continue;
    const kind = mark.type.name === "textColor" ? "color" : "highlight";
    const name = kind === "color" ? textColorByHex(color) : highlightColorByHex(color);
    if (name) classes.push(`.${kind}-${name}`);
    else pairs.push(`${kind}=${color}`);
    marks.push(mark);
  }
  // Text colour first, then the highlight: one form for the same colours.
  const order = (part: string) => (/^\.?color/.test(part) ? 0 : 1);
  const parts = [...classes.sort((a, b) => order(a) - order(b)), ...pairs.sort((a, b) => order(a) - order(b))];
  return marks.length ? { attributes: `{${parts.join(" ")}}`, marks } : null;
}
// "**Note:**text" is no bold in Markdown: a delimiter between punctuation
// inside and a letter outside does not open or close. There the marks are
// written as HTML (<strong>Note:</strong>text), which the import reads.
// A letter is what Markdown takes for one: anything but white space and
// punctuation (also combining accents, "e\u0301**!**", and zero-width
// characters); emoji are punctuation ("**😀**x" is no bold). As the import
// (marked) reads it, the character before a delimiter is a UTF-16 unit, so
// an emoji there counts as a letter ("😀**!**"), and after a closing "*"
// the "~~" of struck text does too ("**Note:**~~old~~").
const LETTER = /[^\s\p{P}\p{S}]/u,
  PUNCTUATION = /[\p{P}\p{S}]/u;
function needsHtmlMarks(markdown: string, before: string, after: string) {
  const inner = [...markdown.trim()];
  if (!inner.length) return false;
  return (
    (!/^\s/.test(markdown) && PUNCTUATION.test(inner[0]) && LETTER.test(before)) ||
    (!/\s$/.test(markdown) && PUNCTUATION.test(inner[inner.length - 1]) && (LETTER.test(after) || after === "~"))
  );
}
// The character next to an inline node, as far as it decides the above.
function edge(node: Node, end: boolean) {
  // A page link chip is written as [Title](…) (#466).
  if (node.type.name === "pageLink") return end ? ")" : "[";
  if (!node.isText) return "";
  const text = node.text || "";
  // Struck text starts with "~~" (unless it starts with a space, which
  // goes before the delimiter – but not out of code or a link).
  const marks = new Set(node.marks.map((mark) => mark.type.name));
  if (!end && marks.has("strike") && (/^\S/.test(text) || marks.has("code") || marks.has("link"))) return "~";
  // The first character whole, the last one as its last UTF-16 unit (see
  // above).
  return (end ? text[text.length - 1] : [...text.slice(0, 2)][0]) || "";
}
// Source view ("Als Markdown bearbeiten"): what Markdown cannot hold stays
// intact. Blocks without a Markdown form become a marker
// <!-- flowplan:block N … --> naming blocks[N]; marks and inline nodes
// without one are written as inline HTML, which the import reads back.
export type MarkdownSource = {
  blocks: { html: string; label: string }[];
  // What gets lost anyway (alignment, indent …), for the notice.
  lossy: Set<string>;
};
export { BLOCK_MARKER } from "./markdown-html";
import { flowFenceMeta } from "./flow-diagram";
import { exportImageSource } from "./image-view";
// Blocks Markdown holds completely (with their content).
const MARKDOWN_BLOCKS = new Set([
  "paragraph",
  "heading",
  "horizontalRule",
  "pageBreak",
  "codeBlock",
  "mathBlock",
  "mermaidBlock",
  "flowDiagram",
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
  "blockquote",
  "callout",
  "toggle",
  // Tabs (#272) as the Obsidian Tabs plugin writes them.
  "tabs",
  "tab",
  "table",
  "tableRow",
  "tableCell",
  "tableHeader",
  "image",
]);
const attributeText = (value: unknown) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// A schema's DOM description as HTML: [tag, attrs?, ...children | 0].
function specHtml(spec: DOMOutputSpec, content = ""): string | null {
  if (typeof spec === "string") return htmlText(spec);
  if (!Array.isArray(spec) || typeof spec[0] !== "string" || !/^[a-z][a-z0-9]*$/i.test(spec[0])) return null;
  const [tag, ...rest] = spec as unknown as [string, ...unknown[]];
  let attrs = "",
    inner = "";
  for (const [index, part] of rest.entries()) {
    if (index === 0 && part && typeof part === "object" && !Array.isArray(part)) {
      for (const [name, value] of Object.entries(part as Record<string, unknown>))
        if (value !== null && value !== undefined && value !== false && /^[a-z][\w-]*$/i.test(name))
          attrs += ` ${name}="${attributeText(value)}"`;
      continue;
    }
    if (part === 0) inner += content;
    else {
      const child = specHtml(part as DOMOutputSpec, content);
      if (child === null) return null;
      inner += child;
    }
  }
  return `<${tag}${attrs}>${inner}</${tag}>`;
}
function markHtml(mark: Mark) {
  const spec = mark.type.spec.toDOM?.(mark, true);
  if (!spec) return null;
  const html = specHtml(spec, "\u0000");
  if (!html) return null;
  const [open, close] = html.split("\u0000");
  return close === undefined ? null : { open, close };
}
// "Verlinkt von" and "Nicht verlinkte Erwähnungen" (#2011) are lists of
// the block "recentPages".
const blockLabel = (node: Node) => {
  const list = node.type.name === "recentPages" && discoveryBlockOf(node.attrs.config);
  if (list) return list === "backlinks" ? tr("Verlinkt von", "Linked from") : tr("Nicht verlinkte Erwähnungen", "Unlinked mentions");
  return blockLabels[node.type.name]?.() || node.type.name;
};
const blockLabels: Record<string, () => string> = {
  linkedDatabase: () => tr("Verknüpfte Datenbank", "Linked database"),
  syncedBlock: () => tr("Synchronisierter Block", "Synced block"),
  whiteboardEmbed: () => tr("Whiteboard", "Whiteboard"),
  drawBlock: () => tr("Handschrift", "Handwriting"),
  drawioBlock: () => tr("draw.io-Diagramm", "draw.io diagram"),
  media: () => tr("Medium", "Media"),
  linkCard: () => tr("Linkvorschau", "Link preview"),
  mailCard: () => tr("Mail", "Mail"),
  functionPlot: () => tr("Funktionsgraph", "Function graph"),
  metricBlock: () => tr("Kennzahl", "Metric"),
  queryBlock: () => tr("Abfrage", "Query"),
  tocBlock: () => tr("Inhaltsverzeichnis", "Table of contents"),
  subPages: () => tr("Unterseiten", "Sub-pages"),
  recentPages: () => tr("Zuletzt geändert", "Recently updated"),
  libraryNav: () => tr("Buch oder Regal", "Book or shelf"),
  pageEmbed: () => tr("Eingebettete Seite", "Embedded page"),
  pluginBlock: () => tr("Erweiterung", "Extension"),
  workflowButton: () => tr("Workflow-Knopf", "Workflow button"),
  columns: () => tr("Spalten", "Columns"),
  meeting: () => tr("Besprechung", "Meeting"),
  table: () => tr("Tabelle", "Table"),
  image: () => tr("Bild", "Image"),
};
// A cell's task list Markdown holds (#658): "- [x] Text<br>- [ ] …", read
// back by lib/markdown-html.ts – one line of text per task, nothing the
// pipe table cannot write (subtasks, colours, carried-over journal tasks).
const CELL_TASK_ATTRS = new Set(["checked", "status", "symbol", "due", "blockId"]);
function plainTaskList(list: Node) {
  if (list.type.name !== "taskList" || !list.childCount) return false;
  let plain = true;
  list.forEach((item) => {
    const text = item.firstChild;
    if (
      item.childCount !== 1 ||
      text?.type.name !== "paragraph" ||
      Object.entries(item.attrs).some(([name, value]) => !CELL_TASK_ATTRS.has(name) && value !== (item.type.spec.attrs?.[name]?.default ?? null)) ||
      Object.entries(text.attrs).some(([name, value]) => name !== "blockId" && value !== (text.type.spec.attrs?.[name]?.default ?? null))
    )
      plain = false;
    text?.forEach((child) => {
      if (child.type.name === "hardBreak") plain = false;
    });
  });
  return plain;
}
// Tables Markdown holds: no merged cells, widths, or more than one
// paragraph (or task list) per cell.
function plainTable(node: Node) {
  let plain = true;
  node.descendants((child) => {
    if (!plain) return false;
    if (child.type.name === "tableCell" || child.type.name === "tableHeader") {
      if (
        (Number(child.attrs.colspan) || 1) > 1 ||
        (Number(child.attrs.rowspan) || 1) > 1 ||
        child.attrs.colwidth ||
        child.childCount > 1 ||
        (child.firstChild?.type.name !== "paragraph" && !(child.type.name === "tableCell" && child.firstChild && plainTaskList(child.firstChild)))
      )
        plain = false;
      return false;
    }
    return true;
  });
  return plain;
}
export function htmlToMarkdown(
  html: string,
  context: MarkdownContext,
  // `directives`: Flowplan's own blocks in the directive syntax of
  // lib/markdown-directives.ts (#920), lossless for a read → edit → write
  // round trip (MCP); without it the human-friendly forms below.
  // `recordValue`: what a record's property in the text (#1885) says to
  // whoever gets the Markdown. `recordRefs`: such an element stays its HTML
  // instead, which every import reads back (backups, Git).
  options: { source?: MarkdownSource; directives?: boolean; recordValue?: (ref: RecordValueRef | null) => string; recordRefs?: boolean } = {},
): string {
  const doc = documentSchema().nodeFromJSON(
    htmlJson(cleanHtml(html)),
  );
  // Citations as Pandoc "[@key]"; the bibliography lists every cited work.
  const cited: { key: string; item: string }[] = [];
  let bibliographies = 0;
  doc.descendants((node) => {
    if (node.type.name === "citation") cited.push({ key: String(node.attrs.key || ""), item: String(node.attrs.item || "") });
    if (node.type.name === "bibliography") bibliographies++;
  });
  const references = () =>
    citedWorks(cited)
      .map(
        (item) =>
          "- " +
          formatReference(item, ct)
            .map((part) =>
              /^https?:\/\/\S+$/.test(part.text)
                ? `<${markdownUrl(part.text)}>`
                : part.italic
                  ? wrapMark(markdownText(part.text), "*")
                  : markdownText(part.text),
            )
            .join(""),
      )
      .join("\n");
  const bibliography = (title: string) => {
    const list = references();
    return `## ${markdownText(title)}` + (list ? `\n\n${list}` : "");
  };
  const source = options.source;
  const directives = !source && !!options.directives;
  // A directive's label: its text, as Markdown text.
  const label = (text: string) => `[${markdownText(text)}]`;
  const notes: string[] = [];
  const cites = citeScope();
  // Whole blocks Markdown cannot hold, as a marker (source view only).
  function placeholder(node: Node) {
    if (!source) return null;
    const keep =
      !MARKDOWN_BLOCKS.has(node.type.name) ||
      (node.type.name === "table" && !plainTable(node)) ||
      (node.type.name === "image" && !!(node.attrs.width || node.attrs.height || node.attrs.annotations || node.attrs.occlusion || node.attrs.title || node.attrs.align || node.attrs.crop || node.attrs.rotate || node.attrs.flip));
    if (!keep) return null;
    const index = source.blocks.length;
    const label = blockLabel(node).replace(/-{2,}|>/g, " ");
    source.blocks.push({
      html: jsonHtml({ type: "doc", content: [node.toJSON()] }),
      label,
    });
    return `<!-- flowplan:block ${index} ${label} -->`;
  }
  function lose(node: Node) {
    if (!source) return;
    if (node.attrs.textAlign && node.attrs.textAlign !== "left") source.lossy.add(tr("Ausrichtung", "Alignment"));
    if (node.attrs.indent) source.lossy.add(tr("Einzug", "Indent||noun"));
    if (node.attrs.dir) source.lossy.add(tr("Textrichtung", "Text direction"));
    if (node.attrs.reactions) source.lossy.add(tr("Reaktionen", "Reactions"));
    if (node.attrs.journalSince || node.attrs.journalContinued) source.lossy.add(tr("Übertragene Aufgaben", "Carried-over tasks"));
  }
  // `glued`: the last character written right before this node.
  function inline(node: Node, inTable = false, before = "", after = "", glued = ""): string {
    if (node.type.name === "hardBreak") return "  \n";
    // In the source view a citation stays as HTML, so applying keeps it.
    if (node.type.name === "citation" && source) {
      const spec = node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      if (html) return html;
    }
    if (node.type.name === "citation")
      return pandocCitation(String(node.attrs.key || ""), String(node.attrs.locator || ""));
    if (node.type.name === "footnote") {
      notes.push(footnoteText(node.attrs.note));
      return `[^${notes.length}]`;
    }
    if (node.type.name === "mention" && source) {
      const spec = node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      if (html) return html;
    }
    if (node.type.name === "mention" && directives)
      return `:mention${label(String(node.attrs.label || ""))}${formatAttributes({ user: String(node.attrs.userId || "") })}`;
    if (node.type.name === "mention")
      return markdownText("@" + String(node.attrs.label || ""));
    // A tag in the text (#984): as HTML in the source view, as a directive
    // with its id in Flowplan's own Markdown, else "#Name" ('#"Two words"').
    if (node.type.name === TAG_MENTION) {
      const name = String(node.attrs.name || "");
      const spec = source && node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      if (html) return html;
      if (directives && isTagId(node.attrs.id)) return `:mention${label(name)}${formatAttributes({ tag: String(node.attrs.id) })}`;
      return markdownText(tagMentionText(name));
    }
    // A record's property (#1885): its reference as HTML in the source view
    // and backups, as a directive for MCP clients (its value as the label,
    // which writing ignores), else the value for this reader.
    if (node.type.name === RECORD_VALUE) {
      const spec = (source || options.recordRefs) && node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      if (html) return html;
      const ref = recordValueOfNode(node);
      const text = options.recordValue?.(ref) ?? RECORD_VALUE_TEXT;
      if (directives) return `:value${label(text)}${ref ? formatAttributes({ database: ref.pageId, record: ref.rowId, property: ref.fieldId }) : ""}`;
      return markdownText(text);
    }
    // A date chip (#983): as HTML in the source view (applying keeps it),
    // a directive for MCP clients, else its ISO text.
    if (node.type.name === "dateChip") {
      const value = cleanDateChip(node.attrs as DateChipValue);
      if (!value) return "";
      const spec = source && node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      if (html) return html;
      if (directives) return `:date${label(chipIso(value))}${formatAttributes({ zone: value.time ? value.zone : "" })}`;
      return markdownText(chipIso(value));
    }
    // A status badge (#807): as HTML in the source view (applying keeps it),
    // else its text in bold brackets.
    if (node.type.name === "statusBadge" && directives)
      return `:badge${label(badgeText(node.attrs.text))}${formatAttributes({ color: String(node.attrs.color || "gray") })}`;
    if (node.type.name === "statusBadge") {
      const spec = source && node.type.spec.toDOM?.(node);
      const html = spec && specHtml(spec);
      return html || `**[${markdownText(badgeText(node.attrs.text))}]**`;
    }
    // A citation chip of a meeting summary (#199): its segment's time, like
    // the transcript's lines.
    if (node.type.name === "meetingCite") {
      const label = cites.label(node.attrs);
      return label ? `\`${label}\`` : "";
    }
    // A page link as a chip (#466): written as the link it is,
    // [Title](</#page=…>), which the import reads back as a chip.
    if (node.type.name === "pageLink") {
      const link = node.type.schema.marks.link;
      const title = String(node.attrs.title || "");
      if (!title) return "";
      return inline(node.type.schema.text(title, link ? [...node.marks, link.create({ href: String(node.attrs.href || "") })] : node.marks), inTable, before, after, glued);
    }
    if (node.type.name === "mathInline") {
      const value = String(node.attrs.expression || "");
      return inTable && htmlCodeInTable(value)
        ? inlineCode(value, true)
        : /[`\n]/.test(value)
          ? inlineCode(value, inTable)
          : `$${inlineCode(value, inTable)}$`;
    }
    // Spoiler text as one directive around its whole run (#920): the run
    // without the mark, inside ":spoiler[…]".
    const spoiler = directives ? node.type.schema.marks.spoiler : undefined;
    if (spoiler && !node.isText && node.childCount) {
      const segments: { hidden: boolean; nodes: Node[] }[] = [];
      node.forEach((child) => {
        const hidden = !!spoiler.isInSet(child.marks);
        const last = segments[segments.length - 1];
        const plain = hidden ? child.mark(spoiler.removeFromSet(child.marks)) : child;
        if (last && last.hidden === hidden) last.nodes.push(plain);
        else segments.push({ hidden, nodes: [plain] });
      });
      if (segments.some((segment) => segment.hidden))
        return segments
          .map((segment) => {
            const text = inline(node.type.create(node.attrs, segment.nodes), inTable);
            return segment.hidden ? `:spoiler[${text}]` : text;
          })
          .join("");
    }
    if (!node.isText) {
      // Text and highlight colours as one bracketed span around each run
      // of neighbours that share them (#1101): [text]{.highlight-red}.
      const spans: (ReturnType<typeof colorSpan> | null)[] = [];
      node.forEach((child) => spans.push(directives ? colorSpan(child) : null));
      let result = "";
      for (let index = 0; index < node.childCount; ) {
        const span = spans[index];
        let piece: string;
        if (span) {
          const nodes: Node[] = [];
          while (index < node.childCount && spans[index]?.attributes === span.attributes) {
            const child = node.child(index);
            nodes.push(child.mark(child.marks.filter((mark) => !spans[index]!.marks.includes(mark))));
            index++;
          }
          piece = `[${inline(node.type.create(node.attrs, nodes), inTable)}]${span.attributes}`;
        } else {
          const child = node.child(index);
          const previous = index > 0 ? (spans[index - 1] ? "}" : edge(node.child(index - 1), true)) : "",
            next = index < node.childCount - 1 ? (spans[index + 1] ? "[" : edge(node.child(index + 1), false)) : "";
          piece = inline(child, inTable, previous, next, result.slice(-1));
          index++;
        }
        // "!" or "^" right before a link would make it an image or an
        // inline footnote ("^[…]"): escaped there.
        if (piece[0] === "[" && /[!^]$/.test(result)) result = result.slice(0, -1) + "\\" + result.slice(-1);
        // ":badge" right before a link would read as a directive (#920).
        if (directives && piece[0] === "[" && /:[a-z]+$/.test(result)) result = result.replace(/:([a-z]+)$/, "\\:$1");
        result += piece;
      }
      return result;
    }
    const isCode = node.marks.some((mark) => mark.type.name === "code");
    const text = isCode
      ? inlineCode(node.text || "", inTable)
      : markdownText(node.text || "");
    const marked = wrapMarks(node, text, before, after);
    // Two runs that share a mark but not all of them, side by side
    // ("**a**" and "**[b](…)**", "~~a~~" and "~~*b*~~"): the delimiters
    // that touch fuse into one run ("****"), which neither closes nor
    // opens. The second run's marks are written as HTML then
    // ("**a**<strong>[b](…)</strong>"), which the import reads.
    return /^[*~]/.test(marked) && marked[0] === glued ? wrapMarks(node, text, before, after, true) : marked;
  }
  // A mark as HTML: for MCP with the spaces at its edges inside (#1101).
  const wrapTag = (text: string, tag: string) => (directives ? `<${tag}>${text}</${tag}>` : wrapMark(text, `<${tag}>`, `</${tag}>`));
  function wrapMarks(node: Node, text: string, before: string, after: string, allHtml = false) {
    // What a delimiter has inside it, as far as needsHtmlMarks goes: the
    // text with the links, HTML and other delimiters around it
    // ("**[Link](…)**中文" and "~~*a*~~b" are no bold or strike), except
    // a delimiter of the same character, which forms one run with it
    // ("***a***b" is bold and italic): `run` is what that run has inside.
    let result = text,
      run = text,
      runChar = "";
    for (const mark of node.marks) {
      const char = DELIMITERS[mark.type.name],
        // Spaces at the edges stay outside "**" (Markdown reads no bold
        // there); for MCP (#1101) they stay inside, as HTML, so a round
        // trip does not split the marks around them.
        html = allHtml || needsHtmlMarks(char && char === runChar ? run : result, before, after) || (!!char && directives && /^\s|\s$/.test(result)),
        inside = result;
      if (mark.type.name === "bold") result = html ? wrapTag(result, "strong") : wrapMark(result, "**");
      if (mark.type.name === "italic") result = html ? wrapTag(result, "em") : wrapMark(result, "*");
      if (mark.type.name === "strike") result = html ? wrapTag(result, "s") : wrapMark(result, "~~");
      if (mark.type.name === "underline") result = `<u>${result}</u>`;
      // MCP (#1101): superscript and subscript as the HTML the import reads.
      if ((mark.type.name === "superscript" || mark.type.name === "subscript") && directives)
        result = `<${mark.type.name === "superscript" ? "sup" : "sub"}>${result}</${mark.type.name === "superscript" ? "sup" : "sub"}>`;
      if (mark.type.name === "highlight" && !(source && mark.attrs.color)) result = `<mark>${result}</mark>`;
      if (mark.type.name === "link") {
        const url = context.url(String(mark.attrs.href || ""));
        if (url) result = `[${result}](<${markdownUrl(url)}>)`;
      }
      // A flashcard's gap (lib/cloze-mark.ts) in Anki's syntax, which the
      // import reads back (lib/markdown-html.ts).
      // Spoiler text as a directive (#920).
      if (mark.type.name === "spoiler" && directives) result = `:spoiler[${result}]`;
      if (mark.type.name === "cloze") {
        const hint = String(mark.attrs.hint || "").replace(/[{}:\n]/g, " ").trim();
        result = `{{c${Number(mark.attrs.n) || 1}::${result}${hint ? `::${markdownText(hint)}` : ""}}}`;
      }
      // Without a Markdown form: as inline HTML in the source view.
      if (
        source &&
        !["bold", "italic", "strike", "underline", "link", "code", "cloze"].includes(mark.type.name) &&
        !(mark.type.name === "highlight" && !mark.attrs.color)
      ) {
        const wrap = markHtml(mark);
        if (wrap) result = wrap.open + result + wrap.close;
        else source.lossy.add(mark.type.name);
      }
      if (char && !html) {
        if (char !== runChar) [run, runChar] = [inside, char];
      } else [run, runChar] = [result, ""];
    }
    return result;
  }
  // Lists written right after a list of the same kind, with the other
  // marker ("*", "1)"): with the same one, Markdown reads both as one list.
  const otherMarker = new Set<Node>();
  function children(node: Node, inTable = false) {
    const result: string[] = [];
    let previous: Node | null = null,
      written: Node | null = null;
    node.forEach((child) => {
      if (written?.type === child.type && LISTS.has(child.type.name) && !otherMarker.has(written)) otherMarker.add(child);
      let text = block(child, inTable);
      if (text) written = child;
      // A paragraph below a table or code block that would read as its
      // caption ("Table: …") keeps its colon escaped.
      if (previous && child.type.name === "paragraph" && previous.type.name in CAPTION_LINE && !captionText(previous.attrs.caption))
        text = text.replace(/^((?:table|listing)?):/i, "$1\\:");
      previous = child;
      result.push(text);
    });
    return result.filter(Boolean).join("\n\n");
  }
  // The block's id as a marker, when wanted (not inside tables, and only
  // ids Obsidian accepts: letters, digits and dashes).
  function marker(node: Node, inTable: boolean) {
    const id = String(node.attrs.blockId || "");
    return !inTable && MARKER_ID.test(id) && context.blockIds?.(id) ? id : "";
  }
  function block(node: Node, inTable = false): string {
    const text = blockBody(node, inTable);
    // A block colour (#238) as a comment before the block, which other
    // Markdown tools do not show (lib/block-colors.ts); not in tables.
    const color = inTable || !text ? "" : blockColorComment(node.attrs.blockColor);
    const id = node.type.name === "listItem" || node.type.name === "taskItem" ? "" : marker(node, inTable);
    const marked = !id || !text ? text : LINE_MARKED.has(node.type.name) ? `${text} ^${id}` : `${text}\n\n^${id}`;
    return color ? `${color}\n\n${marked}` : marked;
  }
  // Flowplan's blocks as directives (#920, lib/markdown-directives.ts), or
  // null for blocks Markdown writes as such.
  function directiveBlock(node: Node): string | null {
    const attrs = node.attrs;
    switch (node.type.name) {
      case "linkCard":
        return `::linkcard${label(String(attrs.title || ""))}${formatAttributes({ url: String(attrs.url || ""), provider: String(attrs.provider || ""), description: String(attrs.description || ""), image: String(attrs.image || "") })}`;
      // An uploaded file's block (#1932) by the file's id; an outside embed
      // by its address, which keeps the one the text holds.
      case "media": {
        const src = String(attrs.src || "");
        const file = /^\/api\/files\/([a-f0-9-]+)$/.exec(src)?.[1];
        const title = String(attrs.title || "");
        const width = Number(attrs.width) || 100;
        if (file) return `::file${title ? label(title) : ""}${formatAttributes({ id: file, display: isFileCardKind(attrs.kind) ? fileBlockDisplay(attrs.display, attrs.kind) : "", width: width === 100 ? "" : width })}`;
        return ["embed", "nextcloud"].includes(String(attrs.kind)) && src ? `::embed${title ? label(title) : ""}${formatAttributes({ url: src })}` : null;
      }
      case "columns": {
        const fence = ":".repeat(4 + 2 * columnsDepth(node));
        const columns: string[] = [];
        node.forEach((column) => {
          const width = Number(column.attrs.width) || null;
          columns.push(`${fence.slice(1)}column${width ? formatAttributes({ width }) : ""}\n${children(column)}\n${fence.slice(1)}`);
        });
        return `${fence}columns\n${columns.join("\n")}\n${fence}`;
      }
      case "tocBlock":
        return `::toc${formatAttributes({ depth: tocLevel(attrs.config) })}`;
      case "subPages": {
        const config = subPagesConfig(attrs.config);
        return `::subpages${formatAttributes({ depth: config.depth, sort: config.sort, tag: config.tag })}`;
      }
      case "recentPages": {
        const config = recentConfig(attrs.config);
        if (config.list) return config.list === "backlinks" ? "::backlinks" : "::mentions";
        return `::recent${formatAttributes({ scope: config.scope, limit: config.limit, journal: config.journal ? "true" : "" })}`;
      }
      case "libraryNav": {
        const config = libraryNavConfig(attrs.config);
        return `::library${formatAttributes({ shelf: config.shelf || "", book: config.book || "", view: config.view })}`;
      }
      // The page by its id (with its title, when the reader may read it),
      // the section by its heading's block id and text.
      case "pageEmbed": {
        const page = String(attrs.pageId || "");
        const title = context.embed?.(page)?.title || "";
        return `::embed${title ? label(title) : ""}${formatAttributes({ page, section: String(attrs.sectionId || ""), heading: String(attrs.heading || "") })}`;
      }
      // Synced, query and linked database blocks (#920, phase 2): what
      // names them, written back they stay (lib/mcp-blocks.ts).
      case "syncedBlock":
        return `::synced${formatAttributes({ id: String(attrs.pageId || "") })}`;
      case "queryBlock": {
        const query = queryDirectiveAttributes(String(attrs.config || ""));
        return `::query${query.label ? label(query.label) : ""}${formatAttributes(query.attrs)}`;
      }
      case "linkedDatabase": {
        const source = String(attrs.source || "");
        const title = context.linked(source)?.title || "";
        return `::database${title ? label(title) : ""}${formatAttributes({ id: String(attrs.id || ""), source, compact: attrs.compact === true ? "true" : "", width: attrs.fullWidth === true ? "full" : "" })}`;
      }
      default:
        return null;
    }
  }
  function blockBody(node: Node, inTable = false): string {
    const kept = placeholder(node);
    if (kept !== null) return kept;
    lose(node);
    const directive = directives && !inTable ? directiveBlock(node) : null;
    if (directive !== null) return directive;
    switch (node.type.name) {
      case "paragraph": {
        const text = keepEdges(inline(node, inTable));
        // A line that starts like a directive stays text (#920).
        return directives && /^:{2,}[a-z]/.test(text) ? `\\${text}` : text;
      }
      case "heading":
        return (
          "#".repeat(Math.max(1, Math.min(6, Number(node.attrs.level) || 1))) +
          " " +
          // A trailing "#" run would be read as the closing sequence.
          keepEdges(inline(node, inTable)).replace(/(^|\s)#(#*\s*)$/, "$1\\#$2")
        );
      case "horizontalRule":
        return "---";
      // Read back by the import (lib/markdown-html.ts), understood by
      // Pandoc, Typora and most Markdown-to-PDF tools (#216).
      case "pageBreak":
        return '<div style="page-break-after: always"></div>';
      case "bibliography":
        return bibliography(String(node.attrs.title || ct("Literaturverzeichnis", "References")));
      case "codeBlock":
        return inTable
          ? inlineCode(node.textContent, true)
          : fencedCode(node.textContent, fenceLanguage(String(node.attrs.language || "")), codeMeta(node, fenceLanguage(String(node.attrs.language || "")))) +
            captionLine(node);
      case "mathBlock":
        return inTable
          ? inlineCode(String(node.attrs.expression || ""), true)
          : fencedCode(String(node.attrs.expression || ""), "math");
      case "mermaidBlock":
        return inTable
          ? inlineCode(String(node.attrs.source || ""), true)
          : fencedCode(String(node.attrs.source || ""), "mermaid");
      // A flow diagram (#427) as a ```flow fence, its unit in the meta;
      // the import makes it the block again (lib/markdown-html.ts).
      case "flowDiagram":
        return inTable
          ? inlineCode(String(node.attrs.source || ""), true)
          : fencedCode(String(node.attrs.source || ""), "flow", flowFenceMeta(String(node.attrs.unit || "")));
      case "image": {
        const url = context.url(exportImageSource(node.attrs)),
          alt = String(node.attrs.alt || ct("Bild", "Image"));
        const caption = captionText(node.attrs.caption);
        // An image without alt text keeps none (the label only stands in
        // for a missing picture).
        return url
          ? `![${markdownText(String(node.attrs.alt || ""))}](<${markdownUrl(url)}>${caption ? imageTitle(caption) : ""})`
          : `${markdownText(alt)} ${ct("(nicht verfügbar)", "(not available)")}` + (caption ? ` – ${markdownText(caption)}` : "");
      }
      case "media": {
        // A click-to-load embed (#1095): the original at Google, not the player.
        const consent = node.attrs.kind === "embed" ? embedProvider(String(node.attrs.src || "")) : undefined;
        if (consent?.consent) return markdownLink(String(node.attrs.title || consent.name), embedOpenUrl(String(node.attrs.src)));
        // A Nextcloud embed (#1274): its share link.
        if (node.attrs.kind === "nextcloud") return markdownLink(String(node.attrs.title || "Nextcloud"), String(node.attrs.src || ""));
        const url = context.url(String(node.attrs.src || "")),
          title = String(
            node.attrs.title ||
              { audio: "Audio", video: "Video", embed: "Video" }[
                node.attrs.kind as string
              ] ||
              ct("Medium", "Media"),
          );
        return url
          ? markdownLink(title, url)
          : `${markdownText(title)} ${ct("nicht verfügbar", "not available")}`;
      }
      case "bulletList":
      case "orderedList":
      case "taskList": {
        const result: string[] = [];
        node.forEach((item, _offset, index) => {
          const other = otherMarker.has(node),
            bullet = other ? "* " : "- ";
          const prefix =
            node.type.name === "orderedList"
              ? `${(Number(node.attrs.start) || 1) + index}${other ? ")" : "."} `
              : node.type.name === "taskList"
                ? `${bullet}[${markdownSymbol(item.attrs)}] `
                : bullet;
          lose(item);
          const content = children(item, inTable).split("\n");
          // An empty first line with subitems below stays empty: the
          // subitems are not the item's own text.
          if (item.firstChild?.type.name === "paragraph" && !item.firstChild.content.size && item.childCount > 1) content.unshift("");
          // An item's colour (#238) as an inline comment after its text
          // (before a due date and an id, which have to end the line).
          const itemColor = inTable ? "" : blockColorComment(item.attrs.blockColor);
          // The people a task is given to (#998): "👤 @Anna" after its text
          // (before its colour); as a mention directive or the mention's
          // HTML where they are read back (lib/markdown-html.ts).
          const people = node.type.name === "taskList" ? parseTaskAssignees(item.attrs.assignees) : [];
          if (people.length)
            content[0] += ` 👤 ${people
              .map((p) =>
                source
                  ? `<span data-mention="${htmlText(p.id)}" class="mention">@${htmlText(p.name)}</span>`
                  : directives
                    ? `:mention${label(p.name)}${formatAttributes({ user: p.id })}`
                    : markdownText(`@${p.name}`),
              )
              .join(" ")}`;
          if (itemColor) content[0] += ` ${itemColor}`;
          // Recurring tasks (#810) as in Obsidian Tasks: "🔁 every week on
          // Monday", before the due date.
          const repeat = node.type.name === "taskList" ? parseTaskRepeat(item.attrs.repeat) : null;
          if (repeat) content[0] += ` 🔁 ${repeatPhrase(repeat)}`;
          // Due dates as in Obsidian Tasks: "- [ ] Call 📅 2026-05-04".
          if (node.type.name === "taskList" && /^\d{4}-\d{2}-\d{2}$/.test(String(item.attrs.due || "")))
            content[0] += ` 📅 ${item.attrs.due}`;
          // The item's id at the end of its line (#88).
          const itemId = marker(item, inTable);
          if (itemId) content[0] += ` ^${itemId}`;
          result.push(
            prefix +
              content[0] +
              content
                .slice(1)
                // A task's content starts after "- ", not after its "[x] ".
                .map((line) => "\n" + " ".repeat(node.type.name === "taskList" ? 2 : prefix.length) + line)
                .join(""),
          );
        });
        return result.join("\n");
      }
      case "blockquote":
      case "callout": {
        // Callouts as GitHub alerts: > [!WARNING] …. A callout's own symbol
        // leads its text ("> 💡 Text", read back by lib/markdown-html.ts);
        // its own colour follows as a comment GitHub does not show.
        let body = children(node, inTable);
        if (node.type.name === "callout") {
          const icon = calloutIcon(node.attrs.icon),
            color = calloutColor(node.attrs.color);
          if (icon) body = node.firstChild?.type.name === "paragraph" && body && !/^\s/.test(body) ? `${icon} ${body}` : `${icon}\n\n${body}`;
          if (color) body += `\n\n<!-- flowplan:callout color=${color} -->`;
          body = `[!${calloutType(node.attrs.type).toUpperCase()}]\n\n${body}`;
        }
        return body
          .split("\n")
          .map((line) => "> " + line)
          .join("\n");
      }
      // An empty title stays empty (#230), so it comes back empty.
      // A toggle heading (#238): its title as a heading inside <summary>,
      // as GitHub renders it.
      case "toggle": {
        const title = htmlText(String(node.attrs.title ?? "")).replaceAll("|", "&#124;");
        const level = toggleHeading(node.attrs.heading);
        return `<details>\n<summary>${level ? `<h${level}>${title}</h${level}>` : title}</summary>\n\n${children(node, inTable)}\n\n</details>`;
      }
      // The meeting block (#199): title, then its three parts.
      case "meeting":
        return cites.within(node, () => [`### ${markdownText(String(node.attrs.title || ct("Besprechung", "Meeting")))}`, children(node, inTable)].filter(Boolean).join("\n\n"));
      case "meetingSummary":
      case "meetingAgenda":
      case "meetingTranscript": {
        const body = children(node, inTable).trim();
        if (!body) return "";
        const label =
          node.type.name === "meetingSummary" ? ct("Zusammenfassung", "Summary") : node.type.name === "meetingAgenda" ? ct("Notizen", "Notes") : ct("Transkript", "Transcript");
        return `**${label}**\n\n${body}`;
      }
      case "meetingSegment": {
        const speaker = String(node.attrs.speaker || "");
        return `\`${formatTimestamp(Number(node.attrs.start) || 0)}\`${speaker ? ` **${markdownText(speaker)}:**` : ""} ${markdownText(node.textContent)}`;
      }
      case "columns": {
        const columns: string[] = [];
        node.forEach((column, _offset, index) =>
          columns.push(
            `**${ct(`Spalte ${index + 1}`, `Column ${index + 1}`)}**\n\n${children(column, inTable)}`,
          ),
        );
        return columns.join("\n\n");
      }
      // Tabs (#272): the Obsidian Tabs plugin's code block
      // (lib/tabs-markdown.ts), read back by lib/markdown-html.ts.
      case "tabs": {
        const tabs: MarkdownTab[] = [];
        node.forEach((tab) => tabs.push({ title: tabTitle(tab.attrs.title), icon: tab.attrs.icon, color: tab.attrs.color, body: children(tab, inTable) }));
        return tabsMarkdown(tabs);
      }
      // A mail card (lib/mail-card.ts): a quote with subject, sender and date.
      case "mailCard": {
        const card = mailCardAttrs(node.attrs);
        if (!card) return "";
        return mailCardMarkdown(card, { mail: ct("Mail", "Mail"), noSubject: ct("(ohne Betreff)", "(no subject)"), from: ct("Von", "From"), date: ct("Datum", "Date") });
      }
      case "whiteboardEmbed": {
        const board = context.whiteboard?.(String(node.attrs.pageId || ""));
        if (!board) return ct("Whiteboard nicht verfügbar", "Whiteboard not available");
        const link = markdownLink(board.title || "Whiteboard", board.url);
        // The marker lets a re-import (Git, lib/git-export.ts) restore the embed.
        const marker = `<!-- flowplan:whiteboard ${String(node.attrs.pageId)} ${Math.round(Number(node.attrs.height) || 380)} -->\n`;
        return marker + (board.image ? `![${markdownText(board.title || "Whiteboard")}](<${markdownUrl(board.image)}>)\n\n${link}` : link);
      }
      case "drawBlock": {
        const ink = context.ink?.(node.attrs);
        const label = tr("Handschrift", "Handwriting");
        const image = ink?.image ? `![${markdownText(label)}](<${markdownUrl(ink.image)}>)` : `*${markdownText(label)}*`;
        return ink?.text ? `${image}\n\n${markdownText(ink.text)}` : image;
      }
      case "drawioBlock": {
        const label = ct("draw.io-Diagramm", "draw.io diagram");
        const image = context.drawio?.(node.attrs);
        if (image) return `![${markdownText(label)}](<${markdownUrl(image)}>)`;
        const xml = String(node.attrs.xml || "");
        return xml && !inTable ? fencedCode(xml, "drawio") : `*${markdownText(label)}*`;
      }
      case "pluginBlock": {
        // A placeholder link: the frame cannot live in Markdown; its text can.
        const plugin = context.plugin?.(String(node.attrs.pluginId || ""));
        const label = `${ct("Erweiterung", "Extension")}: ${String(node.attrs.label || plugin?.name || node.attrs.blockType || "")}`.trim();
        const text = String(node.attrs.text || "").trim();
        // Flowlets (#1318) have no address of their own: the label alone.
        const head = plugin?.url ? markdownLink(label, plugin.url) : `*${markdownText(label)}*`;
        return text ? `${head}\n\n${markdownText(text)}` : head;
      }
      // Knowledge-base blocks (#807) not turned into lists before
      // (lib/page-blocks-server.ts does it for the download): a note.
      case "tocBlock":
      case "subPages":
      case "recentPages":
      case "libraryNav":
        return `*${markdownText(`${blockLabel(node)} (${ct("nur in Flowplan", "only in Flowplan")})`)}*`;
      // The button cannot work in Markdown: its label as a note.
      case "workflowButton":
        return `*${markdownText(`${ct("Workflow-Knopf", "Workflow button")}: ${String(node.attrs.label || "")}`.trim())}*`;
      // A query block not resolved before (lib/query-block-export.ts does
      // it for the exports): a note.
      // A live embed (#809): Obsidian's ![[Title#Section]], which the
      // Obsidian import turns into an embed again; the content stays at its
      // source. Without the page's title (not readable): a note.
      case "pageEmbed": {
        const source = context.embed?.(String(node.attrs.pageId || ""));
        return source
          ? embedSyntax(source.title, String(node.attrs.heading || ""))
          : `*${markdownText(ct("Eingebettete Seite (nur in Flowplan)", "Embedded page (only in Flowplan)"))}*`;
      }
      case "queryBlock":
        return `*${markdownText(ct("Abfrage (nur in Flowplan)", "Query (only in Flowplan)"))}*`;
      case "linkedDatabase": {
        const linked = context.linked(String(node.attrs.source || ""));
        return linked
          ? markdownLink(`${ct("Verknüpfte Datenbank", "Linked database")}: ${linked.title}`, linked.url)
          : ct("Verknüpfte Datenbank nicht verfügbar", "Linked database not available");
      }
      case "table": {
        const grid: string[][] = [],
          occupied = new Set<string>();
        // Cell colours (#240): a comment before the table, by grid place.
        const colors: { row: number; column: number; color: unknown }[] = [];
        let width = 0;
        if (node.childCount > 1000)
          throw new Error("Markdown-Tabelle überschreitet 1.000 Zeilen.");
        node.forEach((row, _offset, rowIndex) => {
          grid[rowIndex] ||= [];
          let column = 0;
          row.forEach((cell) => {
            while (occupied.has(`${rowIndex}:${column}`)) column++;
            const colspan = Math.max(1, Number(cell.attrs.colspan) || 1),
              rowspan = Math.max(1, Number(cell.attrs.rowspan) || 1);
            if (column + colspan > 1000 || rowIndex + rowspan > 1000)
              throw new Error(
                "Markdown-Tabelle überschreitet 1.000 Zeilen oder Spalten.",
              );
            if (cell.attrs.blockColor) colors.push({ row: rowIndex, column, color: cell.attrs.blockColor });
            grid[rowIndex][column] = children(cell, true).replace(
              /\n/g,
              "<br>",
            );
            for (let r = rowIndex; r < rowIndex + rowspan; r++)
              for (let c = column; c < column + colspan; c++) {
                occupied.add(`${r}:${c}`);
                grid[r] ||= [];
                if (r !== rowIndex || c !== column) grid[r][c] = "";
              }
            column += colspan;
            width = Math.max(width, column);
          });
        });
        const lines = grid.map(
          (row) =>
            "| " +
            Array.from({ length: width }, (_, i) => row[i] || "").join(" | ") +
            " |",
        );
        if (!lines.length) return "";
        // A synthetic empty header preserves a first row made entirely of data cells.
        if (
          !Array.from(
            { length: node.firstChild!.childCount },
            (_, i) => node.firstChild!.child(i).type.name,
          ).includes("tableHeader")
        )
          lines.unshift("| " + " | ".repeat(width - 1) + " |");
        lines.splice(1, 0, "| " + Array(width).fill("---").join(" | ") + " |");
        const colorLine = inTable ? "" : cellColorsComment(colors);
        return (colorLine ? `${colorLine}\n` : "") + lines.join("\n") + (inTable ? "" : captionLine(node));
      }
      default:
        return children(node, inTable);
    }
  }
  const body = children(doc).trim();
  // Cited works without a bibliography block: listed at the end.
  const withReferences =
    cited.length && !bibliographies ? `${body}\n\n${bibliography(ct("Literaturverzeichnis", "References"))}` : body;
  // The note's formatting as Markdown (lib/footnote-format.ts); web
  // addresses stay as they are, so they remain links.
  const noteText = (note: string) =>
    noteSpans(note)
      .map((span) => {
        if (span.href && span.href === span.text && !span.bold && !span.italic && !span.code) return span.text;
        let text = span.code ? `\`${span.text}\`` : markdownText(span.text);
        if (span.italic) text = `*${text}*`;
        if (span.bold) text = `**${text}**`;
        return span.href ? `[${text}](${span.href})` : text;
      })
      .join("");
  const definitions = notes.map((note, index) => `[^${index + 1}]: ${noteText(note) || " "}`).join("\n");
  return (definitions ? `${withReferences}\n\n${definitions}` : withReferences) + "\n";
}
// The page as Markdown for the source view, and the blocks kept aside.
// `blockIds`: the blocks links point to keep their id (#88).
export function markdownSource(html: string, blockIds?: (blockId: string) => boolean) {
  const source: MarkdownSource = { blocks: [], lossy: new Set() };
  const markdown = htmlToMarkdown(
    html,
    {
      // Links and files stay as they are (relative to Flowplan).
      url: (url) => (/^(https?:|mailto:|\/)/i.test(url) ? url : null),
      linked: () => null,
      blockIds,
    },
    { source },
  );
  return { markdown, blocks: source.blocks, lossy: [...source.lossy] };
}
