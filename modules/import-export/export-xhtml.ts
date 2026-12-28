// A document as well-formed XHTML, for EPUB chapters and the combined print
// view (modules/import-export/export-pdf.ts). Walks the ProseMirror tree of the sanitised HTML
// (modules/import-export/export-content.ts), so every block gets a plain, self-contained form:
// no scripts, no app classes, pictures where the context allows them.
import { statusColor, statusText } from "@/modules/document-model/page-blocks";
import { STATUS_HEX, blockOnly } from "@/modules/document-model/page-blocks-text";
import { tabTitle } from "@/modules/document-model/tabs-commands";
import { columnShares, columnWidth } from "@/modules/document-model/column-widths";
import type { Node } from "@tiptap/pm/model";
import { creditPieces, type CoverCredit, type CreditPiece } from "@/modules/ui/cover-credit";
import { calloutType } from "@/modules/document-model/document-schema";
import { STATUS_BOX, continuedSuffix, shownStatusOf, taskSymbolOf } from "@/modules/document-model/task-status";
import { CALLOUT_COLORS, calloutColor, calloutFill, calloutIcon } from "@/modules/document-model/callout-types";
import { citedWorks, formatReference, inlineCitation, parseItemAttribute } from "@/modules/document-model/citations";
import { ct, contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { flowSourceSvg } from "@/modules/document-model/flow-diagram";
import { footnoteText } from "@/modules/document-model/footnotes";
import { noteHtml } from "@/modules/document-model/footnote-format";
import { documentNode } from "./export-content";
import { captionCounter, captionText } from "@/modules/document-model/block-captions";
import { sanitizeDrawioSvg } from "@/modules/document-model/drawio-svg";
import { citeScope } from "@/modules/shared/meeting-cites";
import { formatTimestamp } from "@/modules/shared/format-timestamp";
import { exportImageSource } from "@/modules/shared/image-view";
import { TAG_MENTION, tagMentionText } from "@/modules/document-model/tag-mention";
import { taskAssigneesText } from "@/modules/document-model/task-assignee";

export type XhtmlContext = {
  // The address a link may keep (absolute, or relative within the export),
  // null to drop the link and keep its text.
  url: (raw: string) => string | null;
  // The address of a picture in the export, null when it is not available.
  image: (raw: string) => string | null;
  // An embedded whiteboard: its picture (address) and the link to the board.
  whiteboard?: (pageId: string) => { title: string; image: string | null; url: string } | null;
  // A linked database: title and link.
  linked?: (source: string) => { title: string; url: string } | null;
  // A drawing block (or notebook sheet): its picture (address) and text.
  ink?: (attrs: Node["attrs"]) => { image: string | null; text: string } | null;
  // The address of a picture given as SVG text (draw.io diagrams); a data:
  // address without it.
  svg?: (svg: string) => string;
  // Prefix for ids (footnotes), unique per document in a combined file.
  prefix?: string;
  // The page numbers its captions (Figure 1, Table 1, Listing 1).
  captionNumbers?: boolean;
  // A dialect of XHTML (Confluence's storage format, modules/import-export/export-confluence.ts):
  // its own form of a block or inline node, null/undefined for the default.
  block?: (node: Node, render: XhtmlRender) => string | null | undefined;
  inline?: (node: Node, render: XhtmlRender) => string | null | undefined;
  // The list of footnotes at the end, instead of the default section.
  footnotes?: (notes: string[]) => string;
};
// What a dialect's own forms may build on: the default rendering.
export type XhtmlRender = {
  children: (node: Node) => string;
  inline: (node: Node) => string;
  block: (node: Node) => string;
  // The default form of this very node (without the dialect's own).
  fallback: (node: Node) => string;
  // The caption of an image, table or code block as XHTML ("" for none);
  // counts the block, so ask once per block.
  caption: (node: Node) => string;
  // A footnote: its number.
  footnote: (note: string) => number;
};
export const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[^\t\n\r\u0020-\uFFFF]/g, "");
const attr = (name: string, value: string | null | undefined) => (value ? ` ${name}="${xml(value)}"` : "");
// The attribution of a cover from the image library (#831, #1128): "Photo
// by <photographer> on Pexels", "Image by <uploader> on Pixabay" or an
// Openverse work's title, creator and licence (modules/ui/cover-credit.ts), for
// the cover of a chapter (PDF, EPUB).
export function creditHtml(credit: CoverCredit | null | undefined, ct: (de: string, en: string) => string) {
  if (!credit) return "";
  const piece = ({ text, href }: CreditPiece) => (href ? `<a href="${xml(href)}">${xml(text)}</a>` : xml(text));
  return `<span class="cover-credit">${creditPieces(credit, ct).map(piece).join("")}</span>`;
}
const calloutTitle = (type: string) =>
  ({
    note: ct("Hinweis", "Note||callout"),
    tip: ct("Tipp", "Tip"),
    important: ct("Wichtig", "Important"),
    warning: ct("Warnung", "Warning"),
    caution: ct("Achtung", "Caution"),
  })[type] || ct("Hinweis", "Note||callout");
// A footnote with its formatting and links (modules/document-model/footnote-format.ts).
const linkified = (text: string) => noteHtml(text, xml);

export function documentXhtml(html: string, context: XhtmlContext): string {
  const doc = documentNode(html);
  const prefix = context.prefix ? `${context.prefix}-` : "";
  const notes: string[] = [];
  const cites = citeScope();
  // Captions of images, tables and code (modules/document-model/block-captions.ts).
  const nextLabel = captionCounter(!!context.captionNumbers, ct);
  const caption = (node: Node) => {
    const label = nextLabel(node),
      text = captionText(node.attrs.caption);
    return text ? (label ? `<span class="caption-label">${xml(label)}:</span> ` : "") + xml(text) : "";
  };
  const cited: { key: string; item: string }[] = [];
  let bibliographies = 0;
  doc.descendants((node) => {
    if (node.type.name === "citation") cited.push({ key: String(node.attrs.key || ""), item: String(node.attrs.item || "") });
    if (node.type.name === "bibliography") bibliographies++;
  });
  const bibliography = (title: string) => {
    const items = citedWorks(cited).map(
      (item) =>
        `<li>${formatReference(item, ct)
          .map((part) =>
            /^https?:\/\/\S+$/.test(part.text)
              ? `<a href="${xml(part.text)}">${xml(part.text)}</a>`
              : part.italic
                ? `<em>${xml(part.text)}</em>`
                : xml(part.text),
          )
          .join("")}</li>`,
    );
    return `<section class="bibliography"><h2>${xml(title)}</h2>${items.length ? `<ul>${items.join("")}</ul>` : ""}</section>`;
  };
  const footnote = (note: string) => {
    notes.push(note);
    return notes.length;
  };
  const render: XhtmlRender = { children: (node) => children(node), inline: (node) => inline(node), block: (node) => block(node), fallback: (node) => defaultBlock(node), caption, footnote };
  function inline(node: Node): string {
    const own = context.inline?.(node, render);
    if (own != null) return own;
    if (node.type.name === "hardBreak") return "<br/>";
    if (node.type.name === "citation")
      return `<span class="citation">${xml(inlineCitation(parseItemAttribute(node.attrs.item), String(node.attrs.locator || ""), ct))}</span>`;
    if (node.type.name === "footnote") {
      notes.push(footnoteText(node.attrs.note));
      const number = notes.length;
      return `<sup class="footnote-ref" id="${prefix}fnref-${number}"><a href="#${prefix}fn-${number}">${number}</a></sup>`;
    }
    if (node.type.name === "mention") return `<span class="mention">@${xml(String(node.attrs.label || ""))}</span>`;
    // A tag in the text (#984): "#Name".
    if (node.type.name === TAG_MENTION) return `<span class="tag-mention">${xml(tagMentionText(String(node.attrs.name || "")))}</span>`;
    // A status badge (#807): its text bold in its colour.
    if (node.type.name === "statusBadge") return `<strong class="status-badge" style="color:#${STATUS_HEX[statusColor(node.attrs.color)]}">${xml(statusText(node.attrs.text))}</strong>`;
    if (node.type.name === "meetingCite") return `<sup class="meeting-cite">${xml(cites.label(node.attrs))}</sup>`;
    // A date chip (#983): its ISO text.
    if (node.type.name === "dateChip") return `<time datetime="${xml(node.textContent)}">${xml(node.textContent)}</time>`;
    if (node.type.name === "mathInline") return `<code class="math">${xml(String(node.attrs.expression || ""))}</code>`;
    if (!node.isText) {
      let result = "";
      node.forEach((child) => (result += inline(child)));
      return result;
    }
    let result = xml(node.text || "");
    for (const mark of node.marks) {
      switch (mark.type.name) {
        case "bold":
          result = `<strong>${result}</strong>`;
          break;
        case "italic":
          result = `<em>${result}</em>`;
          break;
        case "underline":
          result = `<u>${result}</u>`;
          break;
        case "strike":
          result = `<s>${result}</s>`;
          break;
        case "code":
          result = `<code>${result}</code>`;
          break;
        case "highlight":
          result = `<mark${/^#[0-9a-f]{6}$/i.test(String(mark.attrs.color || "")) ? attr("style", `background-color:${mark.attrs.color}`) : ""}>${result}</mark>`;
          break;
        case "textColor":
          if (/^#[0-9a-f]{6}$/i.test(String(mark.attrs.color || ""))) result = `<span style="color:${mark.attrs.color}">${result}</span>`;
          break;
        case "superscript":
          result = `<sup>${result}</sup>`;
          break;
        case "subscript":
          result = `<sub>${result}</sub>`;
          break;
        case "link": {
          const url = context.url(String(mark.attrs.href || ""));
          if (url) result = `<a href="${xml(url)}">${result}</a>`;
          break;
        }
      }
    }
    return result;
  }
  const blockAttrs = (node: Node) => {
    const styles: string[] = [];
    if (node.attrs.textAlign && node.attrs.textAlign !== "left") styles.push(`text-align:${node.attrs.textAlign}`);
    if (Number(node.attrs.indent) > 0) styles.push(`margin-left:${Math.min(8, Number(node.attrs.indent)) * 2}em`);
    return attr("style", styles.join(";")) + (node.attrs.dir && node.attrs.dir !== "ltr" ? attr("dir", String(node.attrs.dir)) : "");
  };
  function children(node: Node) {
    let result = "";
    node.forEach((child) => (result += block(child)));
    return result;
  }
  function block(node: Node): string {
    // Within a meeting block its chips show their segments' times (also
    // where a format writes the block itself, as Confluence does).
    if (node.type.name === "meeting") return cites.within(node, () => ownOrDefault(node));
    return ownOrDefault(node);
  }
  function ownOrDefault(node: Node): string {
    const own = context.block?.(node, render);
    return own != null ? own : defaultBlock(node);
  }
  function defaultBlock(node: Node): string {
    switch (node.type.name) {
      case "paragraph":
        return `<p${blockAttrs(node)}>${inline(node)}</p>`;
      case "heading": {
        const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1));
        return `<h${level}${blockAttrs(node)}>${inline(node)}</h${level}>`;
      }
      case "horizontalRule":
        return "<hr/>";
      // A new page in the combined print view and e-books (#216).
      case "pageBreak":
        return '<div class="page-break"></div>';
      case "codeBlock": {
        const label = caption(node);
        const code = `<pre><code${attr("class", node.attrs.language ? `language-${String(node.attrs.language)}` : "")}>${xml(node.textContent)}</code></pre>`;
        return label ? `<figure class="listing">${code}<figcaption>${label}</figcaption></figure>` : code;
      }
      case "mathBlock":
        return `<pre class="math">${xml(String(node.attrs.expression || ""))}</pre>`;
      case "mermaidBlock":
        return `<pre class="mermaid">${xml(String(node.attrs.source || ""))}</pre>`;
      case "functionPlot":
        return `<p class="placeholder">${xml(ct("Funktionsgraph (nur in K-Note)", "Function plot (only in K-Note)"))}</p>`;
      case "flowDiagram": {
        // A flow diagram (#427) as its picture, like a draw.io diagram.
        const label = ct("Sankey-Diagramm", "Sankey diagram");
        const svg = flowSourceSvg(String(node.attrs.source || ""), { unit: String(node.attrs.unit || ""), locale: localeTag(contentLocale()), t: ct, fixedSize: true });
        const src = context.svg ? context.svg(svg) : `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
        return `<figure class="flow-diagram"><img src="${xml(src)}" alt="${xml(label)}"/></figure>`;
      }
      case "drawioBlock": {
        // The stored picture, cleaned (modules/document-model/drawio-svg.ts), as a data: image.
        const label = ct("draw.io-Diagramm", "draw.io diagram");
        const svg = sanitizeDrawioSvg(String(node.attrs.svg || ""));
        const src = svg ? (context.svg ? context.svg(svg) : `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`) : null;
        return src ? `<figure class="drawio"><img src="${xml(src)}" alt="${xml(label)}"/></figure>` : `<p class="placeholder">${xml(label)}</p>`;
      }
      case "metricBlock":
        return `<p class="placeholder">${xml(ct("Kennzahl (nur in K-Note)", "Metric (only in K-Note)"))}</p>`;
      case "pageEmbed":
        return `<p class="placeholder">${xml(ct("Eingebettete Seite (nur in K-Note)", "Embedded page (only in K-Note)"))}</p>`;
      case "queryBlock":
        return `<p class="placeholder">${xml(ct("Abfrage (nur in K-Note)", "Query (only in K-Note)"))}</p>`;
      case "tocBlock":
      case "subPages":
      case "recentPages":
        return `<p class="placeholder">${xml(blockOnly(node.type.name))}</p>`;
      case "bibliography":
        return bibliography(String(node.attrs.title || ct("Literaturverzeichnis", "References")));
      case "image": {
        const src = context.image(exportImageSource(node.attrs)),
          alt = String(node.attrs.alt || ""),
          label = caption(node);
        if (!src) return `<p class="placeholder">${xml(alt || ct("Bild", "Image"))} ${xml(ct("(nicht verfügbar)", "(not available)"))}${label ? ` – ${label}` : ""}</p>`;
        const width = /^\d+$/.test(String(node.attrs.width || "")) ? ` width="${node.attrs.width}"` : "";
        const below = label || (node.attrs.title ? xml(String(node.attrs.title)) : "");
        return `<figure><img src="${xml(src)}" alt="${xml(alt)}"${width}/>${below ? `<figcaption>${below}</figcaption>` : ""}</figure>`;
      }
      case "media": {
        const url = context.url(String(node.attrs.src || "")),
          title = String(node.attrs.title || { audio: "Audio", video: "Video", embed: "Video", pdf: "PDF" }[String(node.attrs.kind)] || ct("Medium", "Media"));
        return `<p class="media">${url ? `<a href="${xml(url)}">${xml(title)}</a>` : `${xml(title)} ${xml(ct("(nicht verfügbar)", "(not available)"))}`}</p>`;
      }
      case "linkCard": {
        const url = context.url(String(node.attrs.url || ""));
        const title = String(node.attrs.title || node.attrs.url || "");
        return `<p class="link-card">${url ? `<a href="${xml(url)}">${xml(title)}</a>` : xml(title)}${node.attrs.description ? ` – ${xml(String(node.attrs.description))}` : ""}</p>`;
      }
      // An indented list (modules/document-model/list-indent.ts) as an indented paragraph.
      case "bulletList":
        return `<ul${blockAttrs(node)}>${children(node)}</ul>`;
      case "orderedList":
        return `<ol${Number(node.attrs.start) > 1 ? ` start="${Number(node.attrs.start)}"` : ""}${blockAttrs(node)}>${children(node)}</ol>`;
      case "taskList":
        return `<ul class="task-list"${blockAttrs(node)}>${children(node)}</ul>`;
      case "listItem":
        return `<li>${children(node)}</li>`;
      case "taskItem": {
        // A continued journal task: the state it shows, then "(→ day)" (#536).
        const status = shownStatusOf(node.attrs),
          done = status === "done" || status === "cancelled",
          box = STATUS_BOX[status] + (taskSymbolOf(node.attrs) ? ` [${xml(taskSymbolOf(node.attrs)!)}]` : "");
        // The people it is given to (#998), then its due date.
        const people = taskAssigneesText(node.attrs.assignees);
        const due =
          (people ? ` <span class="assignee">${xml(people)}</span>` : "") +
          (/^\d{4}-\d{2}-\d{2}$/.test(String(node.attrs.due || "")) ? ` <span class="due">📅 ${node.attrs.due}</span>` : "") +
          (continuedSuffix(node.attrs) ? ` <span class="continued">${continuedSuffix(node.attrs).trim()}</span>` : "");
        // The box goes in front of the first paragraph's text.
        let first = true,
          body = "";
        node.forEach((child) => {
          if (first && child.type.name === "paragraph") {
            body += `<p${blockAttrs(child)}><span class="task-box">${box}</span> ${inline(child)}${due}</p>`;
            first = false;
          } else body += block(child);
        });
        if (first) body = `<p><span class="task-box">${box}</span>${due}</p>${body}`;
        return `<li class="task${done ? " done" : ""}${status === "done" || status === "open" ? "" : ` ${status}`}">${body}</li>`;
      }
      case "blockquote":
        return `<blockquote${blockAttrs(node)}>${children(node)}</blockquote>`;
      case "callout": {
        const type = calloutType(node.attrs.type),
          icon = calloutIcon(node.attrs.icon),
          color = calloutColor(node.attrs.color);
        // Its own colour as inline style (EPUB readers know no color-mix()).
        const style = color ? ` style="border-color: ${CALLOUT_COLORS[color]}; background: #${calloutFill(CALLOUT_COLORS[color])}"` : "";
        return `<aside class="callout callout-${type}"${style}><p class="callout-title">${xml((icon ? `${icon} ` : "") + calloutTitle(type))}</p>${children(node)}</aside>`;
      }
      case "toggle":
        return `<section class="toggle"><p class="toggle-title">${xml(String(node.attrs.title || "Details"))}</p>${children(node)}</section>`;
      // The meeting block (#199): title and its three parts.
      case "meeting":
        return `<section class="meeting"><p class="meeting-title"><strong>${xml(String(node.attrs.title || ct("Besprechung", "Meeting")))}</strong></p>${children(node)}</section>`;
      case "meetingSummary":
      case "meetingAgenda":
      case "meetingTranscript": {
        const body = children(node);
        if (!node.textContent.trim()) return "";
        const label =
          node.type.name === "meetingSummary" ? ct("Zusammenfassung", "Summary") : node.type.name === "meetingAgenda" ? ct("Notizen", "Notes") : ct("Transkript", "Transcript");
        return `<p class="meeting-part-title"><strong>${xml(label)}</strong></p>${body}`;
      }
      case "meetingSegment": {
        const speaker = String(node.attrs.speaker || "");
        return `<p class="meeting-segment"><code>${formatTimestamp(Number(node.attrs.start) || 0)}</code>${speaker ? ` <strong>${xml(speaker)}:</strong>` : ""} ${xml(node.textContent)}</p>`;
      }
      case "columns": {
        let result = "";
        // Resized columns keep their shares (the print view's flex weights,
        // modules/import-export/export-pdf.ts); the e-book shows them one below the other.
        let resized = false;
        node.forEach((column) => (resized ||= columnWidth(column.attrs.width) !== null));
        const shares = columnShares(node);
        node.forEach(
          (column, _offset, index) =>
            (result += `<div class="column"${resized ? ` data-width="${Math.round(shares[index])}"` : ""}>${children(column)}</div>`),
        );
        return `<div class="columns">${result}</div>`;
      }
      // Tabs (#272): every tab one after another, its title as a heading.
      case "tabs": {
        let result = "";
        node.forEach((tab) => (result += `<section class="tab"><h4 class="tab-title">${xml(tabTitle(tab.attrs.title))}</h4>${children(tab)}</section>`));
        return `<div class="tabs">${result}</div>`;
      }
      case "whiteboardEmbed": {
        const board = context.whiteboard?.(String(node.attrs.pageId || ""));
        if (!board) return `<p class="placeholder">${xml(ct("Whiteboard nicht verfügbar", "Whiteboard not available"))}</p>`;
        const link = `<a href="${xml(board.url)}">${xml(board.title || "Whiteboard")}</a>`;
        return board.image
          ? `<figure class="whiteboard"><img src="${xml(board.image)}" alt="${xml(board.title || "Whiteboard")}"/><figcaption>${link}</figcaption></figure>`
          : `<p class="whiteboard">${link}</p>`;
      }
      case "drawBlock": {
        const ink = context.ink?.(node.attrs);
        const text = ink?.text ? `<figcaption>${xml(ink.text).replace(/\n/g, "<br/>")}</figcaption>` : "";
        return ink?.image
          ? `<figure class="ink-block"><img src="${xml(ink.image)}" alt="${xml(ink.text || ct("Handschrift", "Handwriting"))}"/>${text}</figure>`
          : ink?.text
            ? `<p class="ink-block">${xml(ink.text)}</p>`
            : "";
      }
      case "linkedDatabase": {
        const linked = context.linked?.(String(node.attrs.source || ""));
        return `<p class="linked-database">${
          linked
            ? `${xml(ct("Verknüpfte Datenbank", "Linked database"))}: <a href="${xml(linked.url)}">${xml(linked.title)}</a>`
            : xml(ct("Verknüpfte Datenbank nicht verfügbar", "Linked database not available"))
        }</p>`;
      }
      case "table": {
        const label = caption(node);
        let rows = label ? `<caption>${label}</caption>` : "";
        node.forEach((row) => {
          let cells = "";
          row.forEach((cell) => {
            const tag = cell.type.name === "tableHeader" ? "th" : "td";
            const span =
              (Number(cell.attrs.colspan) > 1 ? ` colspan="${Number(cell.attrs.colspan)}"` : "") +
              (Number(cell.attrs.rowspan) > 1 ? ` rowspan="${Number(cell.attrs.rowspan)}"` : "");
            cells += `<${tag}${span}>${children(cell)}</${tag}>`;
          });
          rows += `<tr>${cells}</tr>`;
        });
        return `<table>${rows}</table>`;
      }
      default:
        return children(node);
    }
  }
  let body = children(doc);
  if (cited.length && !bibliographies) body += bibliography(ct("Literaturverzeichnis", "References"));
  if (notes.length && context.footnotes) body += context.footnotes(notes);
  else if (notes.length)
    body +=
      `<section class="footnotes"><p class="footnotes-title">${xml(ct("Fußnoten", "Footnotes"))}</p><ol>` +
      notes
        .map(
          (note, index) =>
            `<li id="${prefix}fn-${index + 1}">${linkified(note) || " "} <a href="#${prefix}fnref-${index + 1}" class="footnote-back">↩</a></li>`,
        )
        .join("") +
      "</ol></section>";
  return body;
}
