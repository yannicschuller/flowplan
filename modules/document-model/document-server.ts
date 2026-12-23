import { Window, Document as HappyDocument, HTMLElement as HappyElement, type Node as HappyNode } from "happy-dom";
import { z } from "zod";
import * as HappyDom from "happy-dom/lib/PropertySymbol.js";
import { DOMParser as SchemaParser, DOMSerializer, Node as PMNode, type Schema } from "@tiptap/pm/model";
import { embedHosts, embedOpenUrl, embedProvider } from "./embed-providers";
import { storedNextcloudShare } from "@/modules/shared/nextcloud-links";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import sanitize from "sanitize-html";
import { Parser as HtmlTokenizer } from "htmlparser2";
import { shallowHtml } from "@/modules/shared/html-nesting";
import { documentSchema } from "./document-schema";
import { calloutColor, calloutIcon } from "./callout-types";
import { BLOCK_COLOR_VALUES } from "./block-colors";
import { fenceLanguage } from "./code-languages";
import { importedCodeAttributes } from "./code-block-options";
import { sanitizeDrawioSvg } from "@/modules/document-model/drawio-svg";
import { MAX_DRAWIO_XML } from "@/modules/document-model/drawio";
import { cleanFlowSource, cleanFlowUnit } from "./flow-diagram";
import { cleanQueryAttribute } from "./query-block";
import { cleanEmbedBlock, cleanEmbedHeading, embedPageId, PAGE_EMBED_VERSION } from "./page-embed";
import { isPageBreakStyle } from "./page-break-node";
import { occlusionAttribute } from "@/modules/document-model/study-occlusion";
import { MEETING_LANGUAGES } from "@/modules/shared/meeting-languages";
import { COLUMN_WIDTH_VALUES } from "./column-widths";
import { cropAttribute, parseCrop } from "@/modules/shared/image-view";
import { recentAttribute, statusColor, subPagesAttribute, tocLevel } from "./page-blocks";
const dir = { name: "dir", multiple: false, values: ["ltr", "rtl", "auto"] };
// Block and cell colours (#238, #240, modules/document-model/block-colors.ts) and toggle headings: only their names.
const blockColorAttr = { name: "data-block-color", multiple: false, values: BLOCK_COLOR_VALUES };
const toggleHeadingAttr = { name: "data-heading", multiple: false, values: ["1", "2", "3", "4"] };
// A meeting's language (modules/document-model/meeting-schema.ts): only the languages it offers.
const meetingLanguageAttr = { name: "data-meeting-language", multiple: false, values: [...MEETING_LANGUAGES] };
// A column's width in percent (modules/document-model/columns-block.ts): only the whole numbers it may have.
const columnWidthAttr = { name: "data-width", multiple: false, values: COLUMN_WIDTH_VALUES };
// cleanHtml with a transform that awaits (database lookups, #127): the
// tags are collected in a first pass, transformed one after the other, and
// the results applied in a second pass over the same HTML – sanitize-html
// calls its transforms synchronously, in document order, the same order
// both times. The transform must keep the tag name.
export async function cleanHtmlAsync(
  html: string,
  transform: (tagName: string, attribs: sanitize.Attributes) => Promise<{ tagName: string; attribs: sanitize.Attributes }> | { tagName: string; attribs: sanitize.Attributes },
) {
  const tags: [string, sanitize.Attributes][] = [];
  cleanHtml(html, (tagName, attribs) => {
    tags.push([tagName, { ...attribs }]);
    return { tagName, attribs };
  });
  const results: { tagName: string; attribs: sanitize.Attributes }[] = [];
  for (const [tagName, attribs] of tags) results.push(await transform(tagName, attribs));
  let next = 0;
  return cleanHtml(html, (tagName, _attribs) => {
    const result = results[next++];
    if (!result || tags[next - 1][0] !== tagName) throw new Error("cleanHtmlAsync: the second pass met other tags");
    return result;
  });
}
// The knowledge-base blocks' settings (#807) only as modules/document-model/page-blocks.ts
// writes them, each on its own tag.
const PAGE_BLOCK_ATTRS: [string, string, (raw: string) => string][] = [
  ["data-toc-block", "div", (raw) => String(tocLevel(raw))],
  ["data-sub-pages", "div", subPagesAttribute],
  ["data-recent-pages", "div", recentAttribute],
  ["data-status-badge", "span", statusColor],
];
function pageBlockAttributes(tagName: string, attribs: sanitize.Attributes) {
  let next = attribs;
  for (const [name, tag, clean] of PAGE_BLOCK_ATTRS) {
    if (!(name in next)) continue;
    const { [name]: raw, ...rest } = next;
    if (tagName !== tag) {
      next = rest;
      continue;
    }
    const value = clean(raw);
    // The look as the editor writes it (also for imported and pasted HTML).
    next = { ...rest, [name]: value, class: tag === "span" ? `status-badge tag tag-colored opt-${value}` : "page-list-block" };
  }
  return next;
}
// A live embed (#809) only on a div, with its source as Flowplan writes it
// (modules/document-model/page-embed.ts); a share link's stable placeholder for an embed the
// guest cannot see (modules/publishing/publication.ts hiddenPlaceholder) stays as it is.
const HIDDEN_REF = /^\/share\/[\w-]+\/hidden\/[0-9a-f]{24}$/;
function embedAttributesOf(result: { tagName: string; attribs: Record<string, string> }) {
  const { "data-page-embed": source, "data-embed-block": block, "data-embed-heading": heading, "data-embed-v": _version, ...rest } = result.attribs;
  if (result.tagName !== "div" || source === undefined) return rest;
  const keep = (value: string | undefined, clean: (value: string) => string) => (value && HIDDEN_REF.test(value) ? value : clean(value || ""));
  const pageId = embedPageId(source);
  const cleanBlock = keep(block, cleanEmbedBlock),
    cleanHeading = keep(heading, cleanEmbedHeading);
  return {
    ...rest,
    "data-page-embed": HIDDEN_REF.test(source) ? source : pageId ? `/#page=${pageId}` : "",
    ...(!!cleanBlock && { "data-embed-block": cleanBlock }),
    ...(!!cleanHeading && { "data-embed-heading": cleanHeading }),
    "data-embed-v": String(PAGE_EMBED_VERSION),
  };
}
// A click-to-load provider's frame (#1095, pasted or imported HTML) becomes
// its card with the original's link, as the editor stores it. The address
// is one of the provider's exact player shapes (no quotes or markup).
// Each tag is cut out once (up to its ">") and only its own text searched
// for the address, so the scan stays linear for any input.
const IFRAME_START = /<iframe\b/gi;
const IFRAME_SRC = /\bsrc\s*=\s*(["'])([^"'<>]*)\1/i;
const IFRAME_END = /\s*<\/iframe\s*>/iy;
function consentEmbedCards(html: string) {
  if (!/<iframe/i.test(html)) return html;
  let out = "",
    last = 0;
  IFRAME_START.lastIndex = 0;
  for (let match = IFRAME_START.exec(html); match; match = IFRAME_START.exec(html)) {
    const close = html.indexOf(">", match.index);
    if (close === -1) break;
    let end = close + 1;
    const raw = IFRAME_SRC.exec(html.slice(match.index, close))?.[2];
    const src = raw?.replace(/&amp;/g, "&");
    const provider = src ? embedProvider(src) : null;
    if (src && provider?.consent) {
      IFRAME_END.lastIndex = end;
      if (IFRAME_END.test(html)) end = IFRAME_END.lastIndex;
      out += html.slice(last, match.index) + `<div class="consent-embed" data-consent-embed="${escaped(src)}"><a href="${escaped(embedOpenUrl(src))}">${escaped(provider.name)}</a></div>`;
      last = end;
    }
    IFRAME_START.lastIndex = end;
  }
  IFRAME_START.lastIndex = 0;
  return out + html.slice(last);
}
export function cleanHtml(html: string, transform?: sanitize.Transformer) {
  return sanitize(consentEmbedCards(shallowHtml(html)), {
    allowedTags: [
      ...sanitize.defaults.allowedTags,
      "img",
      "input",
      "label",
      "aside",
      "details",
      "summary",
      "mark",
      "s",
      "u",
      "video",
      "audio",
      "iframe",
    ],
    allowedAttributes: {
      ...sanitize.defaults.allowedAttributes,
      "*": [
        "class",
        "style",
        "data-type",
        "data-checked",
        "data-status",
        "data-symbol",
        "data-journal-since",
        "data-journal-continued",
        "data-journal-was",
        "data-due",
        // A recurring task's rule (#810, modules/document-model/task-repeat.ts).
        "data-repeat",
        // The people a task is given to (#998, modules/document-model/task-assignee.ts).
        "data-assignees",
        "data-reactions",
        "data-block-id",
        "data-synced-block",
        "data-suggestion",
        "data-suggestion-id",
        "data-suggestion-author",
        "data-suggestion-name",
        "data-suggestion-at",
        "data-pdf",
        // A 3D file's card (#384, modules/document-model/document-schema.ts).
        "data-model",
        // An HTML file's card (#398, modules/document-model/document-schema.ts).
        "data-html-file",
        // A spreadsheet's card (#402, modules/document-model/document-schema.ts).
        "data-sheet-file",
        // A presentation's or text document's card (#562, modules/document-model/document-schema.ts).
        "data-office-file",
        "data-title",
        "data-spoiler",
        // A gap of a flashcard (modules/document-model/cloze-mark.ts).
        "data-cloze",
        "data-cloze-hint",
        "data-indent",
        "data-callout",
        "data-math",
        "data-mermaid",
        "data-drawio",
        "data-drawio-svg",
        "data-function-plot",
        // A flow diagram's text and unit (#427), cut to their limits below.
        "data-flow-diagram",
        "data-flow-unit",
        "data-metric",
        // The query block's configuration (#808), cleaned below.
        "data-query-block",
        // Knowledge-base blocks (#807, modules/document-model/page-blocks.ts), cleaned below.
        "data-toc-block",
        "data-sub-pages",
        "data-recent-pages",
        "data-status-badge",
        // A live embed of a page or section (#809), cleaned below.
        "data-page-embed",
        "data-embed-block",
        "data-embed-heading",
        "data-embed-v",
        "data-plugin",
        "data-plugin-type",
        "data-plugin-label",
        "data-plugin-data",
        // A Flowlet's bindings (#1318, modules/shared/flowlet-manifest.ts).
        "data-plugin-bindings",
        // The version it is pinned to.
        "data-plugin-version",
        "data-workflow-button",
        "data-label",
        "data-code-wrap",
        "data-code-view",
        "data-line-numbers",
        "data-start-line",
        "data-highlight-lines",
        "data-collapsed",
        "data-collapsed-lines",
        "data-linked-database",
        "data-whiteboard",
        "data-whiteboard-height",
        "data-ink-block",
        "data-ink-height",
        "data-ink-paper",
        "data-ink-page",
        "data-ink-from",
        "data-linked-source",
        "data-linked-views",
        "data-linked-version",
        // Block options of a linked database (#852, #1347).
        "data-linked-compact",
        "data-linked-width",
        "data-linked-border",
        "data-mention",
        // A tag in the text (#984, modules/document-model/tag-mention.ts).
        "data-tag",
        "data-columns",
        "data-column",
        // The tabs block (#272, modules/document-model/tabs-block.ts).
        "data-tabs",
        "data-tab",
        "data-tab-body",
        "data-link-card",
        // A click-to-load embed's player (#1095), checked below.
        "data-consent-embed",
        // A Nextcloud embed's share link (#1274), checked below.
        "data-nextcloud-embed",
        "data-link-title",
        "data-link-provider",
        "data-link-description",
        "data-link-image",
        // A mail card (docs/specs/mail.md, modules/document-model/mail-card.ts): checked by its parseHTML.
        "data-mail-card",
        "data-mail-folder",
        "data-mail-message",
        "data-mail-uid",
        "data-mail-subject",
        "data-mail-from",
        "data-mail-date",
        "data-mail-excerpt",
        "data-citation",
        "data-citation-item",
        "data-citation-locator",
        "data-bibliography",
        "data-bibliography-title",
        "data-footnote",
        // The page break block (#216, modules/document-model/page-break-node.ts).
        "data-page-break",
        // The meeting block (#199, modules/document-model/meeting-schema.ts).
        "data-meeting",
        "data-meeting-title",
        "data-meeting-date",
        "data-meeting-attendees",
        "data-meeting-event",
        "data-meeting-start",
        "data-meeting-instructions",
        "data-meeting-prompt",
        "data-meeting-part",
        "data-segment",
        "data-start",
        "data-end",
        "data-speaker",
        "data-track",
        "data-session",
        "data-hallucination",
        "data-edited",
        "data-hash",
        "data-meeting-cite",
        "data-n",
        "data-cite-start",
      ],
      // Text direction of blocks (modules/document-model/text-direction.ts), only its values.
      ...Object.fromEntries(
        ["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "li", "table", "tr"].map((tag) => [
          tag,
          ["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li"].includes(tag) ? [dir, blockColorAttr] : [dir],
        ]),
      ),
      // A callout's own symbol and colour name (checked in transformTags).
      aside: [dir, "data-callout-icon", "data-callout-color"],
      // data-page-link: a page link as a chip (#466, modules/document-model/page-chip.ts).
      // data-display: shown as a card (#1000).
      a: ["href", "name", "target", "rel", { name: "data-page-link", multiple: false, values: [""] }, { name: "data-display", multiple: false, values: ["card"] }],
      // A picture's crop, turn and mirroring (#804): checked in transformTags.
      img: [
        "src",
        "alt",
        "width",
        "height",
        "data-original",
        "data-annotations",
        "data-occlusion",
        "data-crop",
        { name: "data-align", multiple: false, values: ["center", "right"] },
        { name: "data-rotate", multiple: false, values: ["90", "180", "270"] },
        { name: "data-flip", multiple: false, values: ["h", "v", "hv"] },
      ],
      input: ["type", "checked", "disabled"],
      ol: ["start", dir],
      // Cell colours (#240): only the names, like blocks.
      td: ["colspan", "rowspan", "colwidth", dir, blockColorAttr],
      th: ["colspan", "rowspan", "colwidth", dir, blockColorAttr],
      details: ["open", dir, blockColorAttr, toggleHeadingAttr],
      // The meeting block's language (on its <div data-meeting>), a
      // column's width, a file card at full width (#1000).
      div: [meetingLanguageAttr, columnWidthAttr, { name: "data-display", multiple: false, values: ["full"] }],
      // A date chip (#983, modules/document-model/date-chip-node.ts): its ISO value and zone.
      time: ["datetime", { name: "data-date-chip", multiple: false, values: [""] }, "data-zone"],
      video: ["src", "controls", "preload"],
      audio: ["src", "controls", "preload"],
      iframe: ["src", "title", "allowfullscreen", "sandbox", "loading"],
    },
    allowedStyles: {
      "*": {
        "text-align": [/^(left|center|right|justify)$/],
        color: [/^#[0-9a-f]{3,8}$/i],
        "background-color": [/^#[0-9a-f]{3,8}$/i],
        width: [/^(25|50|75)%$/],
      },
    },
    allowedIframeHostnames: embedHosts,
    exclusiveFilter: (frame) => frame.tag === "iframe" && !frame.attribs.src,
    transformTags: {
      // A draw.io block's picture is cleaned as SVG (modules/document-model/drawio-svg.ts),
      // its diagram kept only within the limit.
      // A page break from Word, Google Docs or Markdown
      // (<div style="page-break-after: always">) becomes the block (#216).
      "*": (tagName, attribs) => {
        const result = transform ? transform(tagName, attribs) : { tagName, attribs };
        if (result.tagName === "div" && isPageBreakStyle(result.attribs.style)) result.attribs = { ...result.attribs, "data-page-break": "", class: "page-break" };
        // Image occlusion masks only as Flowplan writes them (modules/document-model/study-occlusion.ts).
        if ("data-occlusion" in result.attribs) {
          const { "data-occlusion": raw, ...rest } = result.attribs;
          const masks = result.tagName === "img" ? occlusionAttribute(raw) : null;
          result.attribs = masks ? { ...rest, "data-occlusion": masks } : rest;
        }
        // A crop only as four shares within the picture (modules/shared/image-view.ts).
        if ("data-crop" in result.attribs) {
          const { "data-crop": raw, ...rest } = result.attribs;
          const crop = result.tagName === "img" ? cropAttribute(parseCrop(raw)) : null;
          result.attribs = crop ? { ...rest, "data-crop": crop } : rest;
        }
        // A click-to-load embed (#1095): only a player of such a provider.
        if ("data-consent-embed" in result.attribs) {
          const { "data-consent-embed": src, ...rest } = result.attribs;
          result.attribs = result.tagName === "div" && embedProvider(src || "")?.consent ? { ...rest, "data-consent-embed": src } : rest;
        }
        // A Nextcloud embed (#1274): only a share link in its stored form.
        if ("data-nextcloud-embed" in result.attribs) {
          const { "data-nextcloud-embed": src, ...rest } = result.attribs;
          result.attribs = result.tagName === "div" && storedNextcloudShare(src || "") ? { ...rest, "data-nextcloud-embed": src } : rest;
        }
        if ("data-flow-diagram" in result.attribs || "data-flow-unit" in result.attribs) result.attribs = flowAttributes(result);
        if ("data-query-block" in result.attribs) {
          const { "data-query-block": config, ...rest } = result.attribs;
          result.attribs = result.tagName === "div" ? { ...rest, "data-query-block": cleanQueryAttribute(config) } : rest;
        }
        result.attribs = pageBlockAttributes(result.tagName, result.attribs);
        if ("data-page-embed" in result.attribs || "data-embed-block" in result.attribs || "data-embed-heading" in result.attribs || "data-embed-v" in result.attribs)
          result.attribs = embedAttributesOf(result);
        return "data-drawio" in result.attribs || "data-drawio-svg" in result.attribs ? drawioAttributes(result) : result;
      },
      // Only the known providers' player URLs survive, not any page on
      // their hosts.
      // A click-to-load provider's player (#1095) becomes its card: a stored
      // document never carries a frame that loads on its own.
      // A click-to-load provider's frame (#1095) never stays a frame (it
      // became its card before, consentEmbedCards).
      iframe: (tagName, attribs) =>
        embedProvider(attribs.src || "") && !embedProvider(attribs.src || "")?.consent
          ? {
              tagName,
              attribs: {
                ...attribs,
                sandbox: "allow-scripts allow-same-origin allow-presentation",
                loading: "lazy",
              },
            }
          : { tagName: "iframe", attribs: {} },
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, rel: "noopener noreferrer" },
      }),
      // Only a single emoji or symbol stays a callout's symbol, only a
      // colour name of the palette its colour.
      aside: (tagName, attribs) => {
        const { "data-callout-icon": rawIcon, "data-callout-color": rawColor, ...rest } = attribs;
        const icon = calloutIcon(rawIcon),
          color = calloutColor(rawColor);
        return {
          tagName,
          attribs: { ...rest, ...(!!icon && { "data-callout-icon": icon }), ...(!!color && { "data-callout-color": color }) },
        };
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
  });
}
// A flow diagram's source and unit only on its <div>, within their limits.
function flowAttributes(result: sanitize.Tag): sanitize.Attributes {
  const { "data-flow-diagram": source, "data-flow-unit": unit, ...rest } = result.attribs;
  if (result.tagName !== "div" || source === undefined) return rest;
  return { ...rest, "data-flow-diagram": cleanFlowSource(source), "data-flow-unit": cleanFlowUnit(unit) };
}
function drawioAttributes(result: sanitize.Tag): sanitize.Tag {
  const { "data-drawio": xml, "data-drawio-svg": svg, ...rest } = result.attribs;
  if (result.tagName !== "div") return { ...result, attribs: rest };
  return {
    ...result,
    attribs: {
      ...rest,
      "data-drawio": xml && xml.length <= MAX_DRAWIO_XML ? xml : "",
      "data-drawio-svg": svg ? sanitizeDrawioSvg(svg) : "",
    },
  };
}
// HTML ⇄ the editor's Yjs state on the server, as @tiptap/html/server's
// generateJSON/generateHTML do – but with one DOM (happy-dom) for the whole
// process instead of a new window per call (#163). A window let go is only
// torn down once the event loop turns; an import writes thousands of pages
// in one transaction, and every page's window (with its parsed
// document) stayed in memory until the end – the heap ran out.
let shared: { window: Window; schema: Schema } | null = null;
function serverDom() {
  shared ??= {
    window: new Window({
      settings: {
        disableJavaScriptEvaluation: true,
        disableJavaScriptFileLoading: true,
        disableCSSFileLoading: true,
        disableIframePageLoading: true,
        disableComputedStyleRendering: true,
      },
    }),
    schema: documentSchema(),
  };
  return shared;
}
// happy-dom finds a node's siblings and removes a child by searching the
// parent's list of children (indexOf), so walking a long list with
// nextSibling – as ProseMirror's parser does – or taking it apart child by
// child costs the square of its length: 60,000 paragraphs held the one
// event loop for half a minute. The children of a long list get their
// position remembered and their siblings answered from it (checked on every
// call, so a parse rule that moves nodes still gets the right answer);
// shorter lists keep happy-dom's own lookup.
type DomNode = HappyNode & { [SIBLING_INDEX]?: number };
const LONG_CHILD_LIST = 64;
const SIBLING_INDEX = Symbol("siblingIndex");
function siblingOf(node: DomNode, offset: 1 | -1) {
  const parent = node[HappyDom.parentNode];
  const list = parent?.[HappyDom.nodeArray];
  if (!list) return null;
  const self = node[HappyDom.proxy] || node;
  let index = node[SIBLING_INDEX] ?? -1;
  if (list[index] !== self) {
    for (let i = 0; i < list.length; i++) rememberIndex(list[i], i);
    index = list.indexOf(self);
    if (index < 0) return null;
  }
  return list[index + offset] ?? null;
}
const fastSiblings: PropertyDescriptorMap = {
  nextSibling: {
    configurable: true,
    get(this: DomNode) {
      return siblingOf(this, 1);
    },
  },
  previousSibling: {
    configurable: true,
    get(this: DomNode) {
      return siblingOf(this, -1);
    },
  },
};
// Whether this happy-dom keeps children as we expect (its internals); if
// not, everything falls back to its public API.
function happyDomInternals(node: DomNode) {
  return Array.isArray(node[HappyDom.nodeArray]) && z.util.getParsedType(node[HappyDom.destroy]) === "function";
}
function rememberIndex(node: DomNode, index: number) {
  node[SIBLING_INDEX] = index;
}
function indexLongChildLists(root: DomNode) {
  const stack = [root];
  while (stack.length) {
    const list = stack.pop()![HappyDom.nodeArray];
    const long = list.length > LONG_CHILD_LIST;
    for (let i = 0; i < list.length; i++) {
      const child = list[i];
      if (long) {
        rememberIndex(child, i);
        Object.defineProperties(child, fastSiblings);
      }
      if (child[HappyDom.nodeArray].length) stack.push(child);
    }
  }
}
const serverElement = z.custom<HTMLElement>((node) => node instanceof HappyElement);
const serverDocument = z.custom<Document>((node) => node instanceof HappyDocument);
type DocumentJson = { type?: string; content?: unknown };
// What @tiptap/html/server's generateJSON(html, documentExtensions) gives.
// The parsed nodes are taken apart afterwards: happy-dom keeps query results
// (querySelector, as parse rules of figures and details use it) in WeakRefs,
// and V8 keeps every WeakRef's target until the running task ends – in a
// synchronous import that would again be every page's whole DOM. happy-dom's
// own teardown (the one its window runs when it closes) unlinks every node
// in one pass; removing the children one by one would again search the
// parent's list for each.
//
// A long text is parsed in parts of about `chunk` characters, cut between
// two top-level blocks: happy-dom needs some 400 bytes of memory per
// character of HTML, so a document of a few megabytes held gigabytes at
// once and ended the worker thread that converted it (MCP read_page: "JS
// heap out of memory"). Each block is parsed the same on its own (see
// htmlChunks), so the parts give the same document as the whole.
export const HTML_JSON_CHUNK = 256 * 1024;
export function htmlJson(html: string, chunk = HTML_JSON_CHUNK): DocumentJson {
  if (html.length <= chunk) return htmlJsonPart(html);
  const parts = htmlChunks(html, chunk);
  if (parts.length < 2) return htmlJsonPart(html);
  let doc: DocumentJson | null = null;
  const content: unknown[] = [];
  for (const part of parts) {
    const json = htmlJsonPart(part);
    doc ??= json;
    if (Array.isArray(json.content)) for (const node of json.content) content.push(node);
  }
  return { ...doc, content };
}
// Top-level elements that ProseMirror parses the same whether their
// neighbours are in the same parse or not: blocks of their own, never
// wrapped together with what stands next to them (as list items, table
// rows, inline content or a <div> without a rule of its own would be).
const SPLIT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre", "hr", "figure", "details", "aside"]);
// The HTML in parts of at least `chunk` characters (the last may be
// shorter), cut only before a top-level SPLIT_BLOCKS element that directly
// follows another one (nothing but whitespace or comments between them).
export function htmlChunks(html: string, chunk: number): string[] {
  const cuts: number[] = [];
  let depth = 0,
    from = 0,
    // The last top-level element was a SPLIT_BLOCKS element, and nothing
    // but whitespace came after it.
    clean = false;
  const parser = new HtmlTokenizer(
    {
      onopentag(name) {
        if (depth === 0) {
          const at = parser.startIndex;
          if (clean && SPLIT_BLOCKS.has(name) && at - from >= chunk) {
            cuts.push(at);
            from = at;
          }
          clean = false;
        }
        depth++;
      },
      onclosetag(name) {
        depth = Math.max(0, depth - 1);
        if (depth === 0) clean = SPLIT_BLOCKS.has(name);
      },
      ontext(text) {
        if (depth === 0 && /\S/.test(text)) clean = false;
      },
    },
    { decodeEntities: false },
  );
  parser.end(html);
  if (!cuts.length) return [html];
  const parts: string[] = [];
  let start = 0;
  for (const cut of cuts) {
    parts.push(html.slice(start, cut));
    start = cut;
  }
  parts.push(html.slice(start));
  return parts;
}
function htmlJsonPart(html: string): DocumentJson {
  const { window, schema } = serverDom();
  const body = window.document.createElement("body");
  body.innerHTML = html;
  const internals = happyDomInternals(body);
  try {
    if (internals) indexLongChildLists(body);
    return SchemaParser.fromSchema(schema).parse(serverElement.parse(body)).toJSON();
  } finally {
    if (internals) body[HappyDom.destroy]();
    else {
      const stack: HappyNode[] = [body];
      while (stack.length) {
        const node = stack.pop()!;
        for (let child = node.lastChild; child; child = node.lastChild) {
          node.removeChild(child);
          stack.push(child);
        }
      }
    }
  }
}
// What generateHTML(json, documentExtensions) gives.
export function jsonHtml(json: DocumentJson) {
  const { window, schema } = serverDom();
  const document = serverDocument.parse(window.document);
  const wrap = document.createElement("div");
  DOMSerializer.fromSchema(schema).serializeFragment(PMNode.fromJSON(schema, json).content, { document }, wrap);
  const html = wrap.innerHTML;
  wrap.innerHTML = "";
  return html;
}
export function htmlState(html: string) {
  return cleanHtmlState(cleanHtml(html));
}
// The same for HTML that has been through cleanHtml already (the import
// writes thousands of pages, #594: it cleans each page once).
export function cleanHtmlState(clean: string) {
  const doc = prosemirrorJSONToYDoc(serverDom().schema, htmlJson(clean || "<p></p>"), "default");
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}
// Someone else's HTML (an import, a template, a clip) as a new document: its
// state and the HTML that state gives, so the stored HTML is what the first
// save writes. The state keeps marks on text only, not on line breaks or
// mentions: one <mark> across a <br> becomes two (#1106), and with the
// importer's own HTML stored, the first save would look like a change.
export type StoredHtml = { html: string; state: Uint8Array };
export function storedDocument(html: string): StoredHtml {
  return storedCleanDocument(cleanHtml(html));
}
// The same for HTML that has been through cleanHtml already.
export function storedCleanDocument(clean: string): StoredHtml {
  const doc = prosemirrorJSONToYDoc(serverDom().schema, htmlJson(clean || "<p></p>"), "default");
  try {
    return { html: clean && stateHtml(doc), state: Y.encodeStateAsUpdate(doc) };
  } finally {
    doc.destroy();
  }
}
// Merges a saved update into the stored document. A new page starts as a
// single empty paragraph (htmlState("") when it is first opened). Content
// written from scratch for it – "Umwandeln in → Seite", scripts and tests
// that build a document on their own – does not build on that paragraph,
// so Yjs keeps both, and the random client ids decide whether the empty
// line ends up above or below the content. Such an update replaces the
// blank page instead: the empty paragraph is deleted (a tombstone, so a
// copy of it that comes back later stays deleted). Updates of editors that
// loaded the page refer to its paragraph and merge as usual.
//
// An editor may have typed into that paragraph before it heard of the
// replacement. Yjs drops an insert into a deleted element (it lands deleted
// and is garbage-collected), so such text is re-attached: the deleted
// paragraph's id is recorded in the document (REPLACED_BLANKS), and an
// update that puts something into it gets the paragraph rebuilt from the
// update alone (rebuiltBlank) and inserted as a new paragraph where the
// deleted one stands. That is where Yjs puts the paragraph when the typed
// text arrives first (the page is not blank then and both merge as usual),
// so both orders give the same document: the typed text above or below the
// content, as the client ids order the two. The other ways out do not work
// with Yjs: a deleted item cannot be revived, nothing moves an item, and
// handing the editor's own items to another parent would leave the editor
// and the server with different documents (the editor keeps its items where
// it put them). Keeping the empty paragraph until it gets text would leave
// the empty line this replacement exists to avoid. Limits: what the editor
// sends in a later update into the text it already sent (keystrokes made
// while that save was on its way, before the editor applied the answer) is
// not re-attached, nor is a second editor's text into the same paragraph
// merged into the first one's copy – each becomes a paragraph of its own.
//
// Returns the state vector of what was written for the sender – the update
// and text re-attached for it, not the record of a replaced paragraph – for
// "who wrote what" (modules/document-model/document-authors.ts).
export function applyDocumentUpdate(doc: Y.Doc, update: Uint8Array) {
  const fragment = doc.getXmlFragment("default");
  const only = fragment.length === 1 ? fragment.get(0) : null;
  const blank = only instanceof Y.XmlElement && only.nodeName === "paragraph" && only.length === 0;
  // The server's own changes go in a transaction apart from the update's:
  // Yjs takes one that applies an update for a remote one and gives the
  // document a new client id when it also wrote with its own.
  if (blank && independentUpdate(doc, update)) {
    Y.applyUpdate(doc, update);
    const written = Y.encodeStateVector(doc);
    const id = only._item!.id;
    // Its blocks deleted again within it: the page keeps its paragraph.
    if (fragment.length > 1)
      doc.transact(() => {
        fragment.delete(fragment.toArray().indexOf(only), 1);
        doc.getMap(REPLACED_BLANKS).set(`${id.client}:${id.clock}`, true);
      });
    return written;
  }
  const replaced = doc.getMap(REPLACED_BLANKS);
  const copies = replaced.size ? reattached(doc, update, replaced) : [];
  Y.applyUpdate(doc, update);
  if (copies.length)
    doc.transact(() => {
      for (const { at, paragraph } of copies) {
        const index = liveBefore(fragment, at);
        if (index !== null) fragment.insert(index, [paragraph]);
      }
    });
  return Y.encodeStateVector(doc);
}
// The ids ("client:clock") of blank paragraphs replaced by content written
// from scratch (applyDocumentUpdate), a map at the document's root: editors
// read only the "default" fragment.
const REPLACED_BLANKS = "replacedBlanks";
// For each replaced blank paragraph that `update` puts something new into:
// the paragraph as the update makes it, as a copy to insert.
function reattached(doc: Y.Doc, update: Uint8Array, replaced: Y.Map<unknown>) {
  const known = Y.decodeStateVector(Y.encodeStateVector(doc));
  const targets = new Map<string, Y.ID>();
  for (const s of Y.decodeUpdate(update).structs) {
    if (!(s instanceof Y.Item) || !(s.parent instanceof Y.ID)) continue;
    // Repeated delivery: only what the document does not have yet.
    if (s.id.clock + s.length <= (known.get(s.id.client) || 0)) continue;
    const key = `${s.parent.client}:${s.parent.clock}`;
    if (replaced.has(key)) targets.set(key, s.parent);
  }
  const copies: { at: Y.ID; paragraph: Y.XmlElement }[] = [];
  for (const at of targets.values()) {
    const paragraph = rebuiltBlank(doc, update, at);
    if (paragraph) copies.push({ at, paragraph });
  }
  return copies;
}
// The blank paragraph `at` as `update` fills it, rebuilt in a document of
// its own where it is not deleted: the paragraph at the same id (after
// filler for the client's earlier clocks), then the update and whatever the
// stored document holds back for missing parts (updates out of order).
// A copy of its content, or null when nothing visible came into it.
function rebuiltBlank(doc: Y.Doc, update: Uint8Array, at: Y.ID) {
  const scratch = new Y.Doc({ gc: false });
  try {
    scratch.clientID = at.client;
    if (at.clock) scratch.getText("filler").insert(0, "x".repeat(at.clock));
    const paragraph = new Y.XmlElement("paragraph");
    scratch.getXmlFragment("default").insert(0, [paragraph]);
    // Done writing as that client (Yjs warns when an update brings its own id).
    scratch.clientID = at.client ? 0 : 1;
    Y.applyUpdate(scratch, update);
    const pending = doc.store;
    if (pending.pendingStructs) Y.applyUpdate(scratch, pending.pendingStructs.update);
    if (pending.pendingDs) Y.applyUpdate(scratch, pending.pendingDs);
    const visible = paragraph.toArray().some((child) => !(child instanceof Y.XmlText) || child.length > 0);
    return visible ? paragraph.clone() : null;
  } finally {
    scratch.destroy();
  }
}
// How many visible blocks of the fragment come before the (deleted) item
// with id `at`; null when it is not in the fragment.
function liveBefore(fragment: Y.XmlFragment, at: Y.ID) {
  let index = 0;
  for (let item = fragment._start; item; item = item.right) {
    if (item.id.client === at.client && item.id.clock <= at.clock && at.clock < item.id.clock + item.length) return index;
    if (!item.deleted && item.countable) index += item.length;
  }
  return null;
}
// Whether an update neither contains nor refers to anything of `doc` and
// puts content into the page (a block at the fragment's top level): one
// without any keeps the blank paragraph.
function independentUpdate(doc: Y.Doc, update: Uint8Array) {
  const known = Y.decodeStateVector(Y.encodeStateVector(doc));
  const ours = (id: Y.Item["parent"]) => id instanceof Y.ID && known.has(id.client);
  const { structs, ds } = Y.decodeUpdate(update);
  if (!structs.some((s) => s instanceof Y.Item && Object.is(s.parent, "default"))) return false;
  if ([...ds.clients.keys()].some((client) => known.has(client))) return false;
  return structs.every(
    (s) =>
      !known.has(s.id.client) &&
      !(s instanceof Y.Item && (ours(s.origin) || ours(s.rightOrigin) || ours(s.parent))),
  );
}
export function stateHtml(doc: Y.Doc) {
  return cleanHtml(jsonHtml(yDocToProsemirrorJSON(doc, "default")));
}
export function escaped(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function markdownHtml(text: string) {
  let html = "",
    inCode = false,
    code = "",
    codeLanguage = "",
    codeMeta = "",
    marker = "";
  // Mermaid fences become code blocks showing the diagram (#95); the fence
  // meta keeps line numbers and the like (modules/document-model/code-block-options.ts).
  const renderCode = () =>
    `<pre${importedCodeAttributes(codeLanguage, codeMeta)}><code${codeLanguage ? ` class="language-${escaped(fenceLanguage(codeLanguage))}"` : ""}>${escaped(code)}</code></pre>`;
  for (const line of text.split("\n")) {
    const fence = /^(`{3,}|~{3,})([\w#+.-]*)(?:[ \t]+([^`\n]*?))?\s*$/.exec(line);
    if (
      fence &&
      (!inCode ||
        (!fence[2] &&
          !fence[3] &&
          fence[1][0] === marker[0] &&
          fence[1].length >= marker.length))
    ) {
      if (inCode) {
        html += renderCode();
        code = "";
      } else {
        marker = fence[1];
        codeLanguage = fence[2];
        codeMeta = fence[3] || "";
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code += line + "\n";
      continue;
    }
    let content = escaped(line)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      // Text and address end at the next bracket: one scan per link.
      .replace(/\[([^[\]]+)\]\((https?:\/\/[^()]+)\)/g, '<a href="$2">$1</a>');
    const heading = /^(#{1,3}) (.*)$/.exec(content);
    if (heading) {
      html += `<h${heading[1].length}>${heading[2]}</h${heading[1].length}>`;
    } else if (/^[-*] /.test(content)) {
      html += `<ul><li><p>${content.slice(2)}</p></li></ul>`;
    } else if (/^\d+\. /.test(content)) {
      html += `<ol><li><p>${content.replace(/^\d+\. /, "")}</p></li></ol>`;
    } else if (content.startsWith("&gt; ")) {
      html += `<blockquote><p>${content.slice(5)}</p></blockquote>`;
    } else html += `<p>${content}</p>`;
  }
  if (inCode) html += renderCode();
  return cleanHtml(html);
}
