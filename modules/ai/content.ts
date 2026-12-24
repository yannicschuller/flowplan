// What of a page, record or database view goes into a prompt – loaded on the
// server, after the AI read check (modules/ai/access.ts), never taken from the
// browser. Pages and records come as Markdown (the Markdown export), records
// of a database view as a compact list of their properties.
import { z } from "zod";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, inArray } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { exportMarkdown } from "@/modules/platform/markdown-export-port";
import { computedTypes } from "@/modules/database-model/field-computed";
import { database, rows as databaseRows } from "@/modules/databases/database-row";
import { visibleRows } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import { markdownSymbol } from "@/modules/document-model/task-status";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { aiFilter, requireAiRead } from "./access";
import { aiCompletedSection } from "./journal-completed";

// A page (without its title heading) or one record of a database
// (properties as frontmatter, then the document) as Markdown. A journal day
// gets its list "An diesem Tag erledigt" at the end (#273,
// modules/ai/journal-completed.ts); `zone` is the reader's time zone for it.
export async function aiPageMarkdown(user: Identity, page: Page, rowId?: string | null, options: { zone?: string } = {}) {
  const { body, completed } = await aiPageParts(user, page, rowId, options);
  return [body, completed].filter(Boolean).join("\n\n");
}

// The same in two parts – the document and the list of a journal day – for
// callers that cut the document to a budget and keep the list whole.
export async function aiPageParts(user: Identity, page: Page, rowId?: string | null, options: { zone?: string; maxChars?: number } = {}) {
  const body = await aiDocumentMarkdown(user, page, rowId);
  const completed = rowId ? "" : await aiCompletedSection(user, page, options);
  return { body, completed };
}

async function aiDocumentMarkdown(user: Identity, page: Page, rowId?: string | null) {
  await requireAiRead(user, page.id, rowId);
  const { bytes } = await exportMarkdown(user, {
    pageId: page.id,
    ...(!!rowId && { rowId }),
    format: "markdown",
    includeSubpages: false,
    forAi: true,
  });
  const markdown = Buffer.from(bytes).toString("utf8").trim();
  // A page's title heading goes separately (prompts name it).
  return rowId ? markdown : markdown.replace(/^# [^\n]*(?:\n|$)/, "").trim();
}

// Plain text of stored document HTML (record documents in a database
// summary): blocks on lines of their own.
export function htmlText(html: string) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    // Tasks with their state as in Markdown: [ ] [/] [x] [-] [>] (#201).
    .replace(/<li[^>]*data-checked="(true|false)"[^>]*>/gi, (tag: string, checked: string) => {
      const attr = (name: string) => new RegExp(`${name}="([^"]*)"`, "i").exec(tag)?.[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
      return `\n- [${markdownSymbol({ checked: checked === "true", status: attr("data-status"), symbol: attr("data-symbol") })}] `;
    })
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|h[1-6]|div|blockquote|pre|tr|aside|details)>|<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type DatabaseText = {
  text: string;
  // Records in the prompt / records asked for (the view) / readable for
  // the AI among them.
  included: number;
  total: number;
  readable: number;
};

// Records of a database view: the ids in the view's order (filters and
// sorting as the person sees them), or every visible record. Only records
// the person may see and the AI may read; at most `maxRecords` and about
// `maxChars` characters.
export async function aiDatabaseText(
  user: Identity,
  page: Page,
  rowIds: string[] | undefined,
  limits: { maxRecords: number; maxChars: number; documentChars: number },
): Promise<DatabaseText> {
  await requireAiRead(user, page.id);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const fields = await visibleFields(user, page, (await database(page.id)).fields);
  const visible = await visibleRows(user, page, await databaseRows(page.id));
  const byId = new Map(visible.map((row) => [row.id, row]));
  const asked: Row[] = rowIds ? [...new Set(rowIds)].flatMap((id) => byId.get(id) || []) : visible;
  const readable = (await aiFilter(
    user,
    asked.map((row) => ({ pageId: page.id, rowId: row.id, row })),
  )).map((item) => item.row);
  const members = new Map(
    (await orm
      .select({ id: usersTable.id, name: usersTable.name })
      .from(usersTable)
      .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
      .where(eq(membersTable.workspace_id, page.workspace_id))).map((m) => [m.id, m.name]),
  );
  const titleField = fields[0];
  const shown = fields.filter((field, i) => i > 0 && !computedTypes.includes(field.type) && field.type !== "files" && field.type !== "sprint");
  // Titles of related records – only those the AI may read as well.
  const relationId = z.string().min(1);
  const references: { pageId: string; rowId: string }[] = [];
  for (const row of readable.slice(0, limits.maxRecords))
    for (const field of shown)
      if (field.type === "relation" && field.relationPage)
        for (const value of [row.cells[field.id]].flat()) {
          const id = relationId.safeParse(value);
          if (id.success) references.push({ pageId: field.relationPage, rowId: id.data });
        }
  const relatedTitles = new Map<string, string>();
  for (const ref of await aiFilter(user, references.slice(0, 5000))) {
    if (relatedTitles.has(ref.rowId)) continue;
    const [target] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, ref.rowId), eq(rowsTable.page_id, ref.pageId))).limit(1);
    const [targetFields] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, ref.pageId)).limit(1);
    if (!target || !targetFields) continue;
    const relatedFields: Field[] = JSON.parse(targetFields.fields);
    const first = relatedFields[0];
    relatedTitles.set(ref.rowId, cellText(JSON.parse(target.cells)[first?.id || "title"]) || "–");
  }
  const value = (row: Row, field: Field) => {
    const raw = row.cells[field.id];
    if (raw === null || raw === undefined || raw === "" || raw === "#ACCESS" || (Array.isArray(raw) && !raw.length)) return "";
    if (field.type === "checkbox") return raw ? "yes" : "no";
    if (field.type === "person") return [raw].flat().map((id) => members.get(String(id)) || "").filter(Boolean).join(", ");
    if (field.type === "relation") return [raw].flat().map((id) => relatedTitles.get(String(id)) || "").filter(Boolean).join(", ");
    return cellText(raw).replace(/\s+/g, " ").slice(0, 500);
  };
  const documents = new Map<string, string>();
  const ids = readable.slice(0, limits.maxRecords).map((row) => row.id);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const doc of await orm.select({ row_id: rowDocumentsTable.row_id, html: rowDocumentsTable.html }).from(rowDocumentsTable).where(inArray(rowDocumentsTable.row_id, chunk)))
      documents.set(doc.row_id, doc.html);
  }
  const parts: string[] = [];
  let size = 0;
  for (const row of readable.slice(0, limits.maxRecords)) {
    const lines = [`### ${cellText(row.cells[titleField?.id || "title"]).replace(/\s+/g, " ").trim() || "–"}`];
    for (const field of shown) {
      const text = value(row, field);
      if (text) lines.push(`- ${field.name}: ${text}`);
    }
    const body = htmlText(documents.get(row.id) ?? row.content ?? "");
    if (body) lines.push(body.length > limits.documentChars ? body.slice(0, limits.documentChars) + " …" : body);
    const part = lines.join("\n");
    if (parts.length && size + part.length > limits.maxChars) break;
    parts.push(part);
    size += part.length + 2;
  }
  return { text: parts.join("\n\n"), included: parts.length, total: asked.length, readable: readable.length };
}
