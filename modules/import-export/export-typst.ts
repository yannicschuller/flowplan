// A document as Typst markup, for the PDF the server makes (#1205,
// modules/import-export/export-native-pdf.ts). Walks the ProseMirror tree of the sanitised
// HTML (modules/import-export/export-content.ts) like the XHTML of the e-book and the print
// view (modules/import-export/export-xhtml.ts) and gives every block a Typst form.
//
// Every text of the document goes in as a Typst string (`#"…"`), never as
// markup: nothing a person wrote can become a Typst command, a heading, a
// list or a file access. Pictures are paths in the compiler's memory
// (`context.image`), handed in by the caller only for files the person may
// read, and drawn with `fp-image` (modules/import-export/export-native-pdf.ts), which shows a
// placeholder for one the compiler cannot read; anything else is text or a
// placeholder. Pure apart from the
// helpers it shares with the other exports.
import type { Node } from "@tiptap/pm/model";
import { statusColor, statusText } from "@/modules/document-model/page-blocks";
import { STATUS_HEX, blockOnly } from "@/modules/document-model/page-blocks-text";
import { tabTitle } from "@/modules/document-model/tabs-commands";
import { columnShares, columnWidth } from "@/modules/document-model/column-widths";
import { calloutType } from "@/modules/document-model/document-schema";
import { STATUS_BOX, continuedSuffix, shownStatusOf, taskSymbolOf } from "@/modules/shared/task-status";
import { CALLOUT_COLORS, calloutColor, calloutFill } from "@/modules/document-model/callout-types";
import { citedWorks, formatReference, inlineCitation, parseItemAttribute } from "@/modules/document-model/citations";
import { ct, contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { flowSourceSvg } from "@/modules/document-model/flow-diagram";
import { footnoteText } from "@/modules/document-model/footnotes";
import { documentNode } from "./export-content";
import { captionCounter, captionText } from "@/modules/document-model/block-captions";
import { sanitizeDrawioSvg } from "@/modules/document-model/drawio-svg";
import { citeScope } from "@/modules/shared/meeting-cites";
import { formatTimestamp } from "@/modules/shared/format-timestamp";
import { exportImageSource } from "@/modules/shared/image-view";
import { TAG_MENTION, tagMentionText } from "@/modules/document-model/tag-mention";
import { taskAssigneesText } from "@/modules/document-model/task-assignee";
import { latexToTypst } from "./latex-typst";

export type TypstContext = {
  // The address a link may keep: absolute, "#p-<id>" for a chapter of the
  // same PDF, or null to keep only its text.
  url: (raw: string) => string | null;
  // The path of a picture in the compiler's memory, null when the person
  // may not read it or it is not a picture Typst draws.
  image: (raw: string) => string | null;
  // A picture given as SVG text (diagrams, boards): its path.
  svg: (svg: string) => string;
  // An embedded whiteboard: its picture (path) and the link to the board.
  whiteboard?: (pageId: string) => { title: string; image: string | null; url: string } | null;
  // A linked database: title and link.
  linked?: (source: string) => { title: string; url: string } | null;
  // A drawing block (or notebook sheet): its picture (path) and text.
  ink?: (attrs: { id?: unknown; height?: unknown; paper?: unknown }) => { image: string | null; text: string } | null;
  // The page numbers its captions (Figure 1, Table 1, Listing 1).
  captionNumbers?: boolean;
  // false: formulas as code (the second try when one does not compile).
  math?: boolean;
};

// Emoji (the emoji planes, flags, skin tones, joiners and the emoji
// variation selector): no font of the PDF has them, so they are left out
// rather than shown as empty boxes. Older symbols (© ™ ★ ☑ ↩) stay; the
// fonts have most of them.
const PICTOGRAPHS = /[\u{1F000}-\u{1FAFF}]|\u200D|\uFE0F/gu;
export const plainText = (text: string) => text.replace(PICTOGRAPHS, "");
// A Typst string literal (`literal`: as it is, for texts of Flowplan's own).
const literal = (text: string) => `"${text.replace(/\r\n?/g, "\n").replace(new RegExp(String.raw`[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]`, "g"), "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
export const typstString = (text: string) => literal(plainText(text));
// The text in markup: a string, never interpreted.
export const typstText = (text: string) => (text ? `#${typstString(text)}` : "");
// A colour from "#rrggbb" or "rrggbb" (anything else: null).
export const typstColor = (value: string | null | undefined) => {
  const hex = String(value || "").replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `rgb("#${hex.toLowerCase()}")` : null;
};
// A link: to a chapter of the same PDF (a label) or an address.
const typstLink = (url: string, body: string) =>
  url.startsWith("#p-") && /^#p-[0-9a-f-]{36}$/i.test(url) ? `#link(label(${typstString(url.slice(1))}))[${body}]` : `#link(${typstString(url)})[${body}]`;

const calloutTitle = (type: string) =>
  ({
    note: ct("Hinweis", "Note||callout"),
    tip: ct("Tipp", "Tip"),
    important: ct("Wichtig", "Important"),
    warning: ct("Warnung", "Warning"),
    caution: ct("Achtung", "Caution"),
  })[type] || ct("Hinweis", "Note||callout");
// The colours of the callout types, as in the print view (modules/import-export/export-pdf.ts).
const CALLOUT_LOOK = new Map<string, [string, string]>(Object.entries({
  note: ["1a73e8", "eef3fd"],
  tip: ["188038", "e6f4ea"],
  important: ["8430ce", "f3e8fd"],
  warning: ["b06000", "fef7e0"],
  caution: ["c5221f", "fce8e6"],
} satisfies Record<string, [string, string]>));
const placeholder = (text: string) => `#fp-placeholder[${typstText(text)}]`;
const MAX_IMAGE_WIDTH = 680;

export function documentTypst(html: string, context: TypstContext): string {
  const doc = documentNode(html);
  const math = context.math !== false;
  const cites = citeScope();
  const nextLabel = captionCounter(!!context.captionNumbers, ct);
  const caption = (node: Node) => {
    const label = nextLabel(node),
      text = captionText(node.attrs.caption);
    return text ? (label ? `#strong[${typstText(`${label}:`)}] ` : "") + typstText(text) : "";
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
        `[${formatReference(item, ct)
          .map((part) =>
            /^https?:\/\/\S+$/.test(part.text) ? typstLink(part.text, typstText(part.text)) : part.italic ? `#emph[${typstText(part.text)}]` : typstText(part.text),
          )
          .join("")}]`,
    );
    return `#heading(level: 2, outlined: false)[${typstText(title)}]\n\n` + (items.length ? `#list(${items.join(", ")})` : "");
  };
  const formula = (expression: string, display: boolean) => {
    const converted = math ? latexToTypst(expression) : null;
    if (converted) return display ? `$ ${converted} $` : `$${converted}$`;
    return display ? `#raw(${typstString(expression)}, block: true)` : `#raw(${typstString(expression)})`;
  };

  function inline(node: Node): string {
    const name = node.type.name;
    if (name === "hardBreak") return "#linebreak()";
    if (name === "citation") return typstText(inlineCitation(parseItemAttribute(node.attrs.item), String(node.attrs.locator || ""), ct));
    if (name === "footnote") return `#footnote[${typstText(footnoteText(node.attrs.note))}]`;
    if (name === "mention") return typstText(`@${String(node.attrs.label || "")}`);
    if (name === TAG_MENTION) return typstText(tagMentionText(String(node.attrs.name || "")));
    if (name === "statusBadge") return `#text(weight: "bold", fill: ${typstColor(STATUS_HEX[statusColor(node.attrs.color)]) || "black"})[${typstText(statusText(node.attrs.text))}]`;
    if (name === "meetingCite") return `#super[${typstText(cites.label(node.attrs))}]`;
    if (name === "dateChip") return typstText(node.textContent);
    if (name === "mathInline") return formula(String(node.attrs.expression || ""), false);
    if (!node.isText) {
      let result = "";
      node.forEach((child) => (result += inline(child)));
      return result;
    }
    const code = node.marks.some((mark) => mark.type.name === "code");
    let result = code ? `#raw(${typstString(node.text || "")})` : typstText(node.text || "");
    if (!result) return "";
    for (const mark of node.marks) {
      switch (mark.type.name) {
        case "bold":
          result = `#strong[${result}]`;
          break;
        case "italic":
          result = `#emph[${result}]`;
          break;
        case "underline":
          result = `#underline[${result}]`;
          break;
        case "strike":
          result = `#strike[${result}]`;
          break;
        case "highlight":
          result = `#highlight(fill: ${typstColor(mark.attrs.color) || 'rgb("#fff3a3")'})[${result}]`;
          break;
        case "textColor": {
          const color = typstColor(mark.attrs.color);
          if (color) result = `#text(fill: ${color})[${result}]`;
          break;
        }
        case "superscript":
          result = `#super[${result}]`;
          break;
        case "subscript":
          result = `#sub[${result}]`;
          break;
        case "link": {
          const url = context.url(String(mark.attrs.href || ""));
          if (url) result = typstLink(url, result);
          break;
        }
      }
    }
    return result;
  }
  // Alignment and indent of a paragraph or heading.
  const placed = (node: Node, body: string) => {
    const align = String(node.attrs.textAlign || "");
    let out = body;
    if (align === "center" || align === "right") out = `#align(${align})[${out}]`;
    else if (align === "justify") out = `#par(justify: true)[${out}]`;
    const indent = Math.min(8, Number(node.attrs.indent) || 0);
    if (indent > 0) out = `#pad(left: ${indent * 2}em)[${out}]`;
    return out;
  };
  function children(node: Node) {
    const parts: string[] = [];
    node.forEach((child) => {
      const part = block(child);
      if (part) parts.push(part);
    });
    return parts.join("\n\n");
  }
  function block(node: Node): string {
    if (node.type.name === "meeting") return cites.within(node, () => blockOf(node));
    return blockOf(node);
  }
  const figure = (body: string, label: string, kind?: string) =>
    label ? `#figure(${kind ? `kind: ${kind}, supplement: none, ` : ""}caption: [${label}])[${body}]` : body;
  const listItems = (node: Node) => {
    const items: string[] = [];
    node.forEach((item) => items.push(`[${children(item)}]`));
    return items.join(", ");
  };
  function blockOf(node: Node): string {
    switch (node.type.name) {
      case "paragraph": {
        const body = inline(node);
        // An empty paragraph keeps its space, as on screen.
        return body ? placed(node, body) : "#v(0.6em)";
      }
      case "heading": {
        const level = Math.max(1, Math.min(6, Number(node.attrs.level) || 1));
        return placed(node, `#heading(level: ${level}, outlined: false)[${inline(node)}]`);
      }
      case "horizontalRule":
        return "#fp-rule()";
      case "pageBreak":
        return "#pagebreak(weak: true)";
      case "codeBlock": {
        const language = String(node.attrs.language || "").toLowerCase().replace(/[^a-z0-9+#-]/g, "");
        const code = `#raw(${typstString(node.textContent)}, block: true${language ? `, lang: ${typstString(language)}` : ""})`;
        return figure(code, caption(node), "raw");
      }
      case "mathBlock":
        return formula(String(node.attrs.expression || ""), true);
      case "mermaidBlock":
        return `#raw(${typstString(String(node.attrs.source || ""))}, block: true)`;
      case "functionPlot":
        return placeholder(ct("Funktionsgraph (nur in K-Note)", "Function plot (only in K-Note)"));
      case "flowDiagram": {
        const svg = flowSourceSvg(String(node.attrs.source || ""), { unit: String(node.attrs.unit || ""), locale: localeTag(contentLocale()), t: ct, fixedSize: true });
        return `#fp-picture(${typstString(context.svg(svg))})`;
      }
      case "drawioBlock": {
        const svg = sanitizeDrawioSvg(String(node.attrs.svg || ""));
        return svg ? `#fp-picture(${typstString(context.svg(svg))})` : placeholder(ct("draw.io-Diagramm", "draw.io diagram"));
      }
      case "metricBlock":
        return placeholder(ct("Kennzahl (nur in K-Note)", "Metric (only in K-Note)"));
      case "pageEmbed":
        return placeholder(ct("Eingebettete Seite (nur in K-Note)", "Embedded page (only in K-Note)"));
      case "queryBlock":
        return placeholder(ct("Abfrage (nur in K-Note)", "Query (only in K-Note)"));
      case "tocBlock":
      case "subPages":
      case "recentPages":
        return placeholder(blockOnly(node.type.name));
      case "bibliography":
        return bibliography(String(node.attrs.title || ct("Literaturverzeichnis", "References")));
      case "image": {
        const path = context.image(exportImageSource(node.attrs)),
          alt = String(node.attrs.alt || ""),
          label = caption(node);
        if (!path) return placeholder(`${alt || ct("Bild", "Image")} ${ct("(nicht verfügbar)", "(not available)")}`) + (label ? ` ${label}` : "");
        const width = Number(node.attrs.width);
        const size = Number.isFinite(width) && width > 0 ? `, width: ${Math.min(100, Math.round((width / MAX_IMAGE_WIDTH) * 1000) / 10)}%` : "";
        const below = label || (node.attrs.title ? typstText(String(node.attrs.title)) : "");
        return `#figure(fp-image(${typstString(path)}${size}, alt: ${typstString(alt)})${below ? `, caption: [${below}]` : ""})`;
      }
      case "media": {
        const url = context.url(String(node.attrs.src || "")),
          title = String(node.attrs.title || { audio: "Audio", video: "Video", embed: "Video", pdf: "PDF" }[String(node.attrs.kind)] || ct("Medium", "Media"));
        return url ? typstLink(url, typstText(title)) : placeholder(`${title} ${ct("(nicht verfügbar)", "(not available)")}`);
      }
      case "linkCard": {
        const url = context.url(String(node.attrs.url || ""));
        const title = typstText(String(node.attrs.title || node.attrs.url || ""));
        return (url ? typstLink(url, title) : title) + (node.attrs.description ? typstText(` – ${String(node.attrs.description)}`) : "");
      }
      case "bulletList":
        return placed(node, `#list(${listItems(node)})`);
      case "orderedList": {
        const start = Math.max(1, Math.floor(Number(node.attrs.start) || 1));
        return placed(node, `#enum(start: ${start}, ${listItems(node)})`);
      }
      case "taskList": {
        const items: string[] = [];
        node.forEach((item) => items.push(block(item)));
        return placed(node, `#block[${items.join("\n")}]`);
      }
      case "listItem":
        return children(node);
      case "taskItem": {
        // A continued journal task: the state it shows, then "(→ day)" (#536).
        const status = shownStatusOf(node.attrs),
          box = STATUS_BOX[status] + (taskSymbolOf(node.attrs) ? ` [${taskSymbolOf(node.attrs)}]` : "");
        const people = taskAssigneesText(node.attrs.assignees);
        const extra =
          (people ? ` ${people}` : "") +
          (/^\d{4}-\d{2}-\d{2}$/.test(String(node.attrs.due || "")) ? ` · ${String(node.attrs.due)}` : "") +
          continuedSuffix(node.attrs);
        let first = true;
        const parts: string[] = [];
        node.forEach((child) => {
          if (first && child.type.name === "paragraph") {
            parts.push(inline(child) + (extra ? ` #fp-muted[${typstText(extra.trim())}]` : ""));
            first = false;
          } else parts.push(block(child));
        });
        if (first) parts.unshift(extra ? `#fp-muted[${typstText(extra.trim())}]` : "");
        return `#fp-task(${typstString(status)}, ${literal(box)})[${parts.filter(Boolean).join("\n\n")}]`;
      }
      case "blockquote":
        return placed(node, `#fp-quote[${children(node)}]`);
      case "callout": {
        const type = calloutType(node.attrs.type),
          color = calloutColor(node.attrs.color);
        const [stroke, fill] = color ? [CALLOUT_COLORS[color].slice(1), calloutFill(CALLOUT_COLORS[color])] : CALLOUT_LOOK.get(type) ?? CALLOUT_LOOK.get("note")!;
        return `#fp-callout(${typstColor(stroke)}, ${typstColor(fill)}, ${typstString(calloutTitle(type))})[${children(node)}]`;
      }
      case "toggle":
        return `#fp-box(${typstString(String(node.attrs.title || "Details"))})[${children(node)}]`;
      case "meeting":
        return `#fp-box(${typstString(String(node.attrs.title || ct("Besprechung", "Meeting")))})[${children(node)}]`;
      case "meetingSummary":
      case "meetingAgenda":
      case "meetingTranscript": {
        if (!node.textContent.trim()) return "";
        const label =
          node.type.name === "meetingSummary" ? ct("Zusammenfassung", "Summary") : node.type.name === "meetingAgenda" ? ct("Notizen", "Notes") : ct("Transkript", "Transcript");
        return `#strong[${typstText(label)}]\n\n${children(node)}`;
      }
      case "meetingSegment": {
        const speaker = String(node.attrs.speaker || "");
        return `#raw(${typstString(formatTimestamp(Number(node.attrs.start) || 0))}) ${speaker ? `#strong[${typstText(`${speaker}:`)}] ` : ""}${typstText(node.textContent)}`;
      }
      case "columns": {
        let resized = false;
        node.forEach((column) => (resized ||= columnWidth(column.attrs.width) !== null));
        const shares = resized ? columnShares(node) : [];
        const widths: string[] = [],
          cells: string[] = [];
        node.forEach((column, _offset, index) => {
          widths.push(resized ? `${Math.max(1, Math.round(shares[index]))}fr` : "1fr");
          cells.push(`[${children(column)}]`);
        });
        return `#grid(columns: (${widths.join(", ")},), column-gutter: 1.5em, ${cells.join(", ")})`;
      }
      case "tabs": {
        const tabs: string[] = [];
        node.forEach((tab) => tabs.push(`#fp-tab(${typstString(tabTitle(tab.attrs.title))})[${children(tab)}]`));
        return tabs.join("\n\n");
      }
      case "whiteboardEmbed": {
        const board = context.whiteboard?.(String(node.attrs.pageId || ""));
        if (!board) return placeholder(ct("Whiteboard nicht verfügbar", "Whiteboard not available"));
        const link = typstLink(board.url, typstText(board.title || "Whiteboard"));
        return board.image ? `#figure(fp-image(${typstString(board.image)}, width: 100%), caption: [${link}])` : link;
      }
      case "drawBlock": {
        const ink = context.ink?.(node.attrs);
        if (ink?.image) return `#figure(fp-image(${typstString(ink.image)}, width: 100%)${ink.text ? `, caption: [${typstText(ink.text)}]` : ""})`;
        return ink?.text ? typstText(ink.text) : "";
      }
      case "linkedDatabase": {
        const linked = context.linked?.(String(node.attrs.source || ""));
        return linked
          ? `#fp-muted[${typstText(`${ct("Verknüpfte Datenbank", "Linked database")}: `)}${typstLink(linked.url, typstText(linked.title))}]`
          : placeholder(ct("Verknüpfte Datenbank nicht verfügbar", "Linked database not available"));
      }
      case "table":
        return figure(tableOf(node), caption(node), "table");
      default:
        return children(node);
    }
  }
  function tableOf(node: Node) {
    // The width in columns: the widest row, with its spans.
    let columns = 1;
    node.forEach((row) => {
      let width = 0;
      row.forEach((cell) => (width += Math.max(1, Number(cell.attrs.colspan) || 1)));
      columns = Math.max(columns, width);
    });
    const rows: string[] = [];
    let header = "";
    node.forEach((row, _offset, index) => {
      const cells: string[] = [];
      let allHeads = true;
      row.forEach((cell) => {
        const head = cell.type.name === "tableHeader";
        allHeads &&= head;
        const colspan = Math.max(1, Math.floor(Number(cell.attrs.colspan) || 1)),
          rowspan = Math.max(1, Math.floor(Number(cell.attrs.rowspan) || 1));
        const body = children(cell);
        const content = head ? `[#strong[${body}]]` : `[${body}]`;
        cells.push(colspan > 1 || rowspan > 1 ? `table.cell(colspan: ${colspan}, rowspan: ${rowspan})${content}` : content);
      });
      // A first row of header cells repeats on every page.
      if (index === 0 && allHeads && cells.length) header = `table.header(${cells.join(", ")}), `;
      else rows.push(cells.join(", "));
    });
    return `#fp-table(${columns}, ${header}${rows.filter(Boolean).join(", ")})`;
  }
  let body = children(doc);
  if (cited.length && !bibliographies) body += "\n\n" + bibliography(ct("Literaturverzeichnis", "References"));
  return body;
}
