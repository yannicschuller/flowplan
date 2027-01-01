// A page (or one record) in Confluence's storage format (#221): the XHTML
// Confluence keeps its pages in, for its source editor, the REST API
// (representation "storage") and tools that publish to Confluence. Built on
// the XHTML of the e-book and print view (lib/export-xhtml.ts) with
// Confluence's own forms where it has them: the code macro (language and
// the text as CDATA), info/tip/note/warning macros for callouts, expand for
// toggles, panel for meetings, <ac:task-list> for tasks, <ac:image> with an
// <ri:url> for pictures, tables in a <tbody>. Links and pictures keep
// absolute addresses of this instance.
import { recentConfig, statusColor, statusText, subPagesConfig, tocLevel } from "./page-blocks";
import { blockOnly } from "./page-blocks-text";
import { tabTitle } from "./tabs-commands";
import { tabColorHex, withTabEmoji } from "./tab-look";
import type { Node } from "@tiptap/pm/model";
import { calloutType } from "./document-schema";
import { continuedSuffix, shownStatusOf } from "./task-status";
import { ct } from "./content-locale";
import { documentXhtml, xml } from "./export-xhtml";
import { taskAssigneesText } from "./task-assignee";
import { noteHtml } from "./footnote-format";
import { CALLOUT_MACROS, calloutLabel, codeLanguage, exportText, taskDone, type TextExportContext } from "./export-jira";
import type { Identity } from "./types";
import { offThread, type PoolJobOptions } from "./worker-pool";
import { exportImageSource } from "./image-view";

// Text inside <![CDATA[ … ]]>: only "]]>" ends it, so it is split there.
export const cdata = (text: string) =>
  `<![CDATA[${text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;
const parameter = (name: string, value: string) => `<ac:parameter ac:name="${name}">${xml(value)}</ac:parameter>`;
const macro = (name: string, params: string, body: string) => `<ac:structured-macro ac:name="${name}">${params}${body}</ac:structured-macro>`;
const richBody = (body: string) => `<ac:rich-text-body>${body || "<p></p>"}</ac:rich-text-body>`;
export const codeMacro = (text: string, language: string | null) =>
  macro("code", language ? parameter("language", language) : "", `<ac:plain-text-body>${cdata(text)}</ac:plain-text-body>`);
// The lozenge colours Confluence knows; the others come closest.
const CONFLUENCE_COLOURS: Record<string, string> = { gray: "Grey", blue: "Blue", green: "Green", red: "Red", yellow: "Yellow", orange: "Yellow", purple: "Purple", pink: "Red", teal: "Green" };
const placeholder = (text: string) => `<p><em>${xml(text)}</em></p>`;

export function documentConfluence(html: string, context: TextExportContext): string {
  let taskIds = 0;
  const body = documentXhtml(html, {
    url: context.url,
    image: context.image,
    captionNumbers: context.captionNumbers,
    whiteboard: (pageId) => {
      const board = context.whiteboard?.(pageId);
      return board ? { ...board, image: null } : null;
    },
    linked: context.linked,
    ink: (attrs) => {
      const ink = context.ink?.(attrs);
      return ink ? { image: null, text: ink.text } : null;
    },
    block: (node: Node, render) => {
      switch (node.type.name) {
        case "codeBlock": {
          const label = render.caption(node);
          return codeMacro(node.textContent, codeLanguage(node.attrs.language)) + (label ? `<p><em>${label}</em></p>` : "");
        }
        case "mathBlock":
          return codeMacro(String(node.attrs.expression || ""), null);
        case "mermaidBlock":
        case "flowDiagram":
          return codeMacro(String(node.attrs.source || ""), null);
        case "drawioBlock":
          return placeholder(ct("draw.io-Diagramm (nur in Flowplan)", "draw.io diagram (only in Flowplan)"));
        case "image": {
          const src = context.image(exportImageSource(node.attrs)),
            alt = String(node.attrs.alt || ""),
            label = render.caption(node);
          if (!src) return placeholder(`${alt || ct("Bild", "Image")} ${ct("(nicht verfügbar)", "(not available)")}`);
          const width = /^\d+$/.test(String(node.attrs.width || "")) ? ` ac:width="${node.attrs.width}"` : "";
          const below = label || (node.attrs.title ? xml(String(node.attrs.title)) : "");
          return `<p><ac:image${alt ? ` ac:alt="${xml(alt)}"` : ""}${width}><ri:url ri:value="${xml(src)}" /></ac:image></p>${below ? `<p><em>${below}</em></p>` : ""}`;
        }
        case "callout": {
          const type = calloutType(node.attrs.type);
          return macro(CALLOUT_MACROS[type], type === "important" ? parameter("title", calloutLabel(type)) : "", richBody(render.children(node)));
        }
        case "toggle":
          return macro("expand", parameter("title", String(node.attrs.title || "Details")), richBody(render.children(node)));
        case "meeting":
          return macro("panel", parameter("title", String(node.attrs.title || ct("Besprechung", "Meeting"))), richBody(render.children(node)));
        case "columns": {
          let result = "";
          node.forEach((column) => (result += render.children(column)));
          return result;
        }
        // Tabs (#272): each tab's title as a heading, its content below.
        case "tabs": {
          let result = "";
          node.forEach((tab) => {
            const color = tabColorHex(tab.attrs.color);
            const title = xml(withTabEmoji(tabTitle(tab.attrs.title), tab.attrs.icon));
            result += `<h4>${color ? `<span style="color:${color}">${title}</span>` : title}</h4>${render.children(tab)}`;
          });
          return result;
        }
        // Knowledge-base blocks (#807) as the macros they came from on import.
        case "tocBlock":
          return macro("toc", parameter("maxLevel", String(tocLevel(node.attrs.config))), "");
        case "subPages": {
          const config = subPagesConfig(node.attrs.config);
          return macro("children", parameter("depth", String(config.depth)) + (config.sort === "title" ? parameter("sort", "title") : config.sort === "updated" ? parameter("sort", "modified") : ""), "");
        }
        case "recentPages": {
          const config = recentConfig(node.attrs.config);
          if (config.list) return placeholder(blockOnly(node.type.name, node.attrs.config));
          return macro("recently-updated", parameter("max", String(config.limit)) + (config.scope === "workspace" ? parameter("spaces", "@all") : ""), "");
        }
        case "taskList":
          return `<ac:task-list>${render.children(node)}</ac:task-list>`;
        case "taskItem": {
          // The first paragraph is the task's text, the rest (nested tasks
          // and lists) follows inside its body.
          const taskId = ++taskIds;
          let first = true,
            text = "",
            rest = "";
          node.forEach((child) => {
            if (first && child.type.name === "paragraph") {
              text = render.inline(child);
              first = false;
            } else rest += render.block(child);
          });
          // A continued journal task: the state it shows, then "(→ day)" (#536).
          const status = shownStatusOf(node.attrs);
          if (status === "cancelled") text = `<s>${text}</s>`;
          text += xml(continuedSuffix(node.attrs));
          // The people it is given to (#998), by name.
          const people = taskAssigneesText(node.attrs.assignees);
          if (people) text += ` ${xml(people)}`;
          const due = /^\d{4}-\d{2}-\d{2}$/.test(String(node.attrs.due || "")) ? ` <time datetime="${node.attrs.due}" />` : "";
          return `<ac:task><ac:task-id>${taskId}</ac:task-id><ac:task-status>${taskDone(status) ? "complete" : "incomplete"}</ac:task-status><ac:task-body>${text}${due}${rest}</ac:task-body></ac:task>`;
        }
        case "table": {
          // The caption above the table; the rows in a <tbody>.
          const table = render.fallback(node);
          const match = /^<table>(?:<caption>([\s\S]*?)<\/caption>)?([\s\S]*)<\/table>$/.exec(table);
          return match ? `${match[1] ? `<p><em>${match[1]}</em></p>` : ""}<table><tbody>${match[2]}</tbody></table>` : table;
        }
      }
      return null;
    },
    // A status badge (#807): Confluence's status lozenge.
    inline: (node) =>
      node.type.name === "statusBadge"
        ? macro("status", parameter("colour", CONFLUENCE_COLOURS[statusColor(node.attrs.color)]) + parameter("title", statusText(node.attrs.text)), "")
        : null,
    footnotes: (notes) =>
      `<hr /><p><strong>${xml(ct("Fußnoten", "Footnotes"))}</strong></p><ol>${notes
        .map((note) => `<li>${noteHtml(note, xml)}</li>`)
        .join("")}</ol>`,
  });
  // Confluence keeps no ids, sections or figures of its own: footnote
  // references become plain superscript numbers (the anchors would lead
  // nowhere), wrappers go, highlights become spans. Code (CDATA) stays as
  // it is.
  return (
    body
      .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
      .map((part, index) =>
        index % 2
          ? part
          : part
              .replace(/<sup class="footnote-ref" id="[^"]*"><a href="[^"]*">(\d+)<\/a><\/sup>/g, "<sup>$1</sup>")
              .replace(/<\/?(?:section|figure|aside)\b[^>]*>/g, "")
              .replace(/<figcaption>([\s\S]*?)<\/figcaption>/g, "<p><em>$1</em></p>")
              .replace(/<mark\b([^>]*)>/g, "<span$1>")
              .replace(/<\/mark>/g, "</span>")
              .replace(/<(br|hr)\/>/g, "<$1 />"),
      )
      .join("") + "\n"
  );
}

// In a worker thread (lib/worker-pool.ts), like the Jira export.
export async function exportConfluence(user: Identity, options: { pageId: string; rowId?: string }, job: PoolJobOptions = {}) {
  return await offThread("export.confluence", [user, options], () => confluenceHere(user, options), job);
}
async function confluenceHere(user: Identity, options: { pageId: string; rowId?: string }) {
  return await exportText(
    user,
    options,
    "confluence",
    documentConfluence,
    (title, url) => `<p>Whiteboard: <a href="${xml(url)}">${xml(title)}</a></p>\n`,
  );
}
