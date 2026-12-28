// Query blocks in exports (#808): Markdown, Word, PDF, EPUB, Jira and
// Confluence get the block's current results as a plain list or table,
// worked out at export time for the person exporting (with their rights,
// modules/documents/query-block-server.ts). The stored HTML holds only the block's
// settings; this replaces each block by static HTML the exporters already
// know. The printed page prints what the editor shows.
import { escaped } from "../document-model/document-server";
import { ct } from "@/modules/platform/content-locale";
import { runQueryBlock, type QueryBlockResult, type QueryGroup } from "./query-block-server";
import { normalizeQueryConfig, isPropKey, propName, type QueryBlockConfig } from "../document-model/query-block";
import type { Identity, Page } from "@/modules/shared/types";

const BLOCK = /<div\b[^>]*\bdata-query-block="([^"]*)"[^>]*>[\s\S]*?<\/div>/g;
const unescape = (value: string) =>
  value.replace(/&(quot|amp|lt|gt|#39|#x27|apos);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'", apos: "'" })[e] ?? "");

const columnLabel = (key: string) =>
  isPropKey(key)
    ? propName(key)
    : (new Map([
        ["type", ct("Art", "Type")],
        ["space", ct("Bereich", "Space")],
        ["tags", ct("Tags", "Tags")],
        ["updated", ct("Geändert", "Updated")],
        ["created", ct("Erstellt", "Created")],
        ["creator", ct("Erstellt von", "Created by")],
      ]).get(key) ?? key);
const day = (value: string | null) => (value ? value.slice(0, 10) : "");
const href = (pageId: string, rowId?: string | null) => `/#page=${pageId}${rowId ? `&amp;row=${rowId}` : ""}`;
const groupLabel = (config: QueryBlockConfig, group: QueryGroup) => {
  if (!group.key) return ct("Ohne", "None");
  if (config.mode === "tasks" && config.group === "due")
    return (
      new Map([
        ["overdue", ct("Überfällig", "Overdue")],
        ["today", ct("Heute", "Today")],
        ["upcoming", ct("Demnächst", "Upcoming")],
        ["none", ct("Ohne Datum", "No date")],
      ]).get(group.key) ?? group.key
    );
  return isPropKey(config.group) ? group.label : group.key;
};

// The results as HTML: a heading line, then per group a list or table.
export function queryResultHtml(config: QueryBlockConfig, result: QueryBlockResult) {
  const heading = config.title || (config.mode === "tasks" ? ct("Aufgaben-Abfrage", "Task query") : ct("Abfrage", "Query"));
  let html = `<p><strong>${escaped(heading)}</strong></p>`;
  if (result.mode === "items" && result.missing) return html + `<p><em>${escaped(ct("Sammlung nicht verfügbar", "Collection not available"))}</em></p>`;
  const entries = result.mode === "items" ? result.items : result.tasks;
  if (!entries.length) return html + `<p><em>${escaped(ct("Keine Treffer", "No matches"))}</em></p>`;
  const groups: (QueryGroup | null)[] = result.groups.length ? result.groups : [null];
  for (const group of groups) {
    const inGroup = group ? entries.filter((e) => e.group === group.key) : entries;
    if (!inGroup.length) continue;
    if (group) html += `<p><em>${escaped(groupLabel(config, group))}</em></p>`;
    if (result.mode === "tasks") {
      html +=
        `<ul data-type="taskList">` +
        result.tasks
          .filter((task) => inGroup.includes(task))
          .map((task) => {
            const details = [task.where, task.due ?? "", task.assignees.map((a) => `@${a.name}`).join(", ")].filter(Boolean).join(" · ");
            return `<li data-type="taskItem" data-checked="${task.checked}"><p>${escaped(task.text || ct("Ohne Titel", "Untitled"))}${details ? ` – ${escaped(details)}` : ""}</p></li>`;
          })
          .join("") +
        `</ul>`;
      continue;
    }
    const items = result.items.filter((item) => inGroup.includes(item));
    const cell = (item: (typeof items)[number], key: string) =>
      isPropKey(key)
        ? (item.values[propName(key)] ?? "")
        : key === "type"
          ? item.type
          : key === "space"
            ? item.space
            : key === "tags"
              ? item.tags.join(", ")
              : key === "updated"
                ? day(item.updatedAt)
                : key === "created"
                  ? day(item.createdAt)
                  : key === "creator"
                    ? item.creatorName
                    : "";
    const link = (item: (typeof items)[number]) => `<a href="${href(item.pageId, item.rowId)}">${escaped(item.title || ct("Ohne Titel", "Untitled"))}</a>`;
    if (config.display === "table") {
      html +=
        `<table><tr><th>${escaped(ct("Titel", "Title"))}</th>${config.columns.map((c) => `<th>${escaped(columnLabel(c))}</th>`).join("")}</tr>` +
        items.map((item) => `<tr><td>${link(item)}</td>${config.columns.map((c) => `<td>${escaped(cell(item, c))}</td>`).join("")}</tr>`).join("") +
        `</table>`;
    } else
      html +=
        `<ul>` +
        items
          .map((item) => {
            const details = config.columns.map((c) => cell(item, c)).filter(Boolean).join(" · ");
            return `<li><p>${link(item)}${details ? ` – ${escaped(details)}` : ""}</p></li>`;
          })
          .join("") +
        `</ul>`;
  }
  if (result.more) html += `<p><em>${escaped(ct(`${result.total} Treffer insgesamt`, `${result.total} matches in all`))}</em></p>`;
  return html;
}

// The document's HTML with every query block replaced by its results.
export async function expandQueryBlocks(user: Identity, host: Page, html: string, memo: Map<string, Promise<QueryBlockResult>> = new Map()) {
  if (!html.includes("data-query-block")) return html;
  const found = [...html.matchAll(BLOCK)];
  if (!found.length) return html;
  const parts: string[] = [];
  let last = 0;
  for (const match of found) {
    parts.push(html.slice(last, match.index));
    last = match.index! + match[0].length;
    const config = normalizeQueryConfig(unescape(match[1]));
    try {
      parts.push(queryResultHtml(config, await runQueryBlock(user, host.id, config, { memo })));
    } catch {
      parts.push(`<p><em>${escaped(ct("Abfrage nicht verfügbar", "Query not available"))}</em></p>`);
    }
  }
  parts.push(html.slice(last));
  return parts.join("");
}
