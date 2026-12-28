import { replaceAsync } from "@/modules/shared/each-async";
import { inlineToHtml, isFormattedText } from "@/modules/shared/inline-markdown";
import { cleanHtml, escaped } from "@/modules/document-model/document-server";
import { cellText, computedCells, queryRows } from "@/modules/database-model/database";
import { database, publicRows as rows } from "@/modules/databases/database-row";
import { availableLinkedViews, parseLinkedAttributes } from "@/modules/databases/linked-views";
import { publicText } from "./public-value";
import { localeTag, translate, type Locale } from "@/modules/i18n/i18n";
import { publicFieldsOf } from "@/modules/record-access/public-fields";
import type { Page } from "@/modules/shared/types";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { resolveThisRecord, type ThisRecord } from "@/modules/database-model/this-record";

export const MAX_EMBED_ROWS = 100;
const BLOCK =
  /<div\b[^>]*\bdata-linked-database="([0-9a-f-]{36})"[^>]*>[\s\S]*?<\/div>/gi;

// Linked database blocks on public pages show their first view as a table
// when the source database belongs to the same publication. Only public
// properties are shown; other blocks keep their placeholder.
export function withPublicEmbeds(
  published: string,
  original: string,
  token: string,
  pages: Page[],
  // A record's content: the record "Relation = this record" stands for (#649).
  host?: ThisRecord,
  // The reader's clock for dates without their own format (#1276).
  hours?: ClockHours,
  // The visitor's language.
  locale: Locale = "de",
) {
  const t = translate(locale);
  const blocks = new Map<string, Record<string, string>>();
  cleanHtml(original, (tagName, attribs) => {
    if (attribs["data-linked-database"])
      blocks.set(attribs["data-linked-database"], attribs);
    return { tagName, attribs };
  });
  if (!blocks.size) return published;
  const published_ = new Map(pages.map((p) => [p.id, p]));
  return replaceAsync(published, BLOCK, async (match, blockId: string) => {
    const attrs = blocks.get(blockId);
    if (!attrs) return match;
    try {
      const linked = parseLinkedAttributes({
        id: attrs["data-linked-database"],
        source: attrs["data-linked-source"],
        version: attrs["data-linked-version"] || "1",
        views: attrs["data-linked-views"] || "[]",
      });
      const source = published_.get(linked.source);
      if (!source || source.kind !== "database") return match;
      const d = await database(source.id),
        all = await rows(source.id);
      const [view] = availableLinkedViews(linked.views, d.fields, all);
      if (!view) return match;
      const hidden = new Set(view.hiddenFields || []);
      const order = view.fieldOrder || [];
      const isPublic = publicFieldsOf(d.fields);
      const fields = d.fields
        .filter((f) => isPublic(f) && !hidden.has(f.id))
        .sort(
          (a, b) =>
            (order.indexOf(a.id) + 1 || Infinity) -
            (order.indexOf(b.id) + 1 || Infinity),
        );
      const title = d.fields[0];
      const shown = queryRows(
        all.map((r) => ({ ...r, cells: computedCells(r, d.fields) })),
        d.fields,
        resolveThisRecord(view, d.fields, host),
      );
      const link = (rowId: string) =>
        escaped(`/share/${token}/${source.id}?row=${rowId}`);
      const body = shown
        .slice(0, MAX_EMBED_ROWS)
        .map(
          (r) =>
            `<tr>${fields
              .map((f) =>
                f.id === title?.id
                  ? `<td><a href="${link(r.id)}">${escaped(cellText(r.cells[f.id]) || t("Ohne Titel", "Untitled"))}</a></td>`
                  : isFormattedText(f, d.fields)
                    ? `<td>${inlineToHtml(r.cells[f.id])}</td>`
                    : `<td>${escaped(publicText(f, r.cells[f.id], { t, tag: localeTag(locale), hours, fields: d.fields, sprints: d.settings?.sprints }))}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      const more =
        shown.length > MAX_EMBED_ROWS
          ? `<p>${escaped(t(`… und ${shown.length - MAX_EMBED_ROWS} weitere Einträge:`, `… and ${shown.length - MAX_EMBED_ROWS} more records:`))} <a href="${escaped(`/share/${token}/${source.id}`)}">${escaped(source.title)}</a></p>`
          : "";
      // A compact block (#852) shows the table alone: no title line, and
      // the page adds no search field (modules/documents/ui/read-only-document.tsx).
      const compact = attrs["data-linked-compact"] === "true";
      return cleanHtml(
        `<div class="public-embed"${compact ? ` data-linked-compact="true"` : ""}>${compact ? "" : `<p class="public-embed-title"><a href="${escaped(`/share/${token}/${source.id}`)}">${escaped(source.title)}</a> · ${escaped(view.name)}</p>`}<table><thead><tr>${fields
          .map((f) => `<th>${escaped(f.name)}</th>`)
          .join(
            "",
          )}</tr></thead><tbody>${body || `<tr><td colspan="${fields.length || 1}">Keine Einträge</td></tr>`}</tbody></table>${more}</div>`,
        (tagName, attribs) => ({ tagName, attribs }),
      );
    } catch {
      return match;
    }
  });
}
