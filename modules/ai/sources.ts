// What a page or a record says, as text chunks for the AI ("ask" and the
// semantic index). This module only reads; whether the AI may read a source
// is decided elsewhere (modules/ai/access.ts) – callers check before using it.
import { z } from "zod";
import { mapAsync } from "@/modules/shared/each-async";
import { pageMetaSearchText } from "@/modules/document-model/page-meta-search-text";
import { notebookText } from "@/modules/notebooks/notebook";
import { pageInkSearchText } from "@/modules/notebooks/page-ink-store";
import { parseRecognizedMap } from "@/modules/shared/ink/recognized";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { fileTextsTable } from "@/modules/files/db-schema/file-texts";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { filesTable } from "@/modules/platform/db-schema/files";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { ct } from "@/modules/platform/content-locale";
import { ticketId } from "@/modules/database-model/ticket-ids";
import type { Field, Page, Row } from "@/modules/shared/types";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { racksText } from "@/modules/whiteboards/whiteboard-rack";
import { chunkHtml, chunkPlain, chunkParagraphs } from "@/modules/shared/chunks";
import { htmlText } from "./content";

export type SourceText = {
  pageId: string;
  rowId: string | null;
  title: string;
  // Records: the title of their database.
  pageTitle?: string;
  kind: Exclude<Page["kind"], "notebook"> | "row";
  chunks: string[];
};

// Property types whose value is no text of the record itself: links to
// other records, computed values and files (their text is indexed apart).
export const SKIPPED: Field["type"][] = ["relation", "rollup", "formula", "files", "progress", "time", "sprint", "sla", "last_contact", "next_step"];

const plainValue = (value: Row["cells"][string]) =>
  value === null || Array.isArray(value) || z.util.isObject(value) ? "" : String(value);
// A property value as people read it (persons by name).
export async function cellPlain(
  field: Field,
  value: Row["cells"][string],
  row: Partial<RowData>,
  names: (id: string) => string | Promise<string>,
): Promise<string> {
  switch (field.type) {
    case "id":
      return ticketId(field, row.number);
    case "created_at":
      return String(row.created_at || "").slice(0, 16);
    case "updated_at":
      return String(row.updated_at || "").slice(0, 16);
    case "created_by":
      return row.created_by ? (await names(row.created_by)) : "";
    case "updated_by":
      return row.updated_by ? (await names(row.updated_by)) : "";
    case "checkbox":
      return value === undefined || value === null ? "" : value === true ? "ja" : "nein";
    case "person":
      return (await mapAsync(Array.isArray(value) ? value : value ? [value] : [], async (v) => await names(String(v)))).filter(Boolean).join(", ");
    case "checklist":
      return Array.isArray(value)
        ? value
            .map((item) => {
              if (!Array.isArray(item) && !z.util.isObject(item)) return "";
              const done = "done" in item && item.done;
              const text = "text" in item ? item.text : "";
              return `${done ? "[x]" : "[ ]"} ${String(text ?? "")}`;
            })
            .filter(Boolean)
            .join("; ")
        : "";
  }
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.map(plainValue).filter(Boolean).join(", ");
  return plainValue(value);
}

export function nameLookup() {
  const cache = new Map<string, string>();
  return async (id: string) => {
    if (!cache.has(id)) cache.set(id, (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, id)).limit(1))[0]?.name || "");
    return cache.get(id)!;
  };
}

type RowData = Pick<typeof rowsTable.$inferSelect, "number" | "created_at" | "updated_at" | "created_by" | "updated_by">;

// The properties of a record as "Name: value" lines.
export async function recordLines(fields: Field[], cells: Row["cells"], row: RowData, names = nameLookup()) {
  return (await mapAsync(fields
    .slice(1)
    .filter((f) => !SKIPPED.includes(f.type)), async (f) => {
      const text = await cellPlain(f, cells[f.id], row, names);
      return text ? `${f.name}: ${text.slice(0, 2000)}` : "";
    }))
    .filter(Boolean);
}

export const recordTitle = (fields: Field[], cells: Row["cells"]) => {
  const v = fields[0] ? cells[fields[0].id] : "";
  return (Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v)).slice(0, 300) || ct("Ohne Titel", "Untitled");
};

const fieldsCache = new Map<string, { at: number; fields: Field[] }>();
async function databaseFields(pageId: string): Promise<Field[]> {
  const hit = fieldsCache.get(pageId);
  if (hit && Date.now() - hit.at < 2000) return hit.fields;
  const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const every: Field[] = stored ? JSON.parse(stored.fields) : [];
  // The index is shared by everyone: properties with a read rule (and what
  // is derived from them) never go in (modules/record-access/field-access.ts).
  const hidden = publicHiddenFieldIds(every);
  const fields = every.filter((f) => f.type === "rollup" || !hidden.has(f.id));
  fieldsCache.set(pageId, { at: Date.now(), fields });
  if (fieldsCache.size > 500) fieldsCache.clear();
  return fields;
}

// The text of a page's files as the search index has it (modules/search/search-index.ts):
// PDFs and Office files, images and scanned PDFs read by OCR
// (modules/files/file-text.ts), typed and recognised handwriting on PDFs. Readers of
// the page see these files; database pages are left out (their files
// belong to records with their own access).
export const FILE_TEXT_LIMIT = 20_000;
export async function pageFileText(pageId: string, max = FILE_TEXT_LIMIT): Promise<string> {
  const f = filesTable;
  const files = await orm
    .select({ name: f.name, text: fileTextsTable.text, ink: fileInkTable.text, recognized: fileInkTable.recognized })
    .from(f)
    .leftJoin(fileTextsTable, eq(fileTextsTable.file_id, f.id))
    .leftJoin(fileInkTable, eq(fileInkTable.file_id, f.id))
    .where(and(eq(f.page_id, pageId), isNull(f.deleted_at)))
    .orderBy(asc(f.created_at), asc(f.id));
  const parts: string[] = [];
  let used = 0;
  for (const f of files) {
    const body = [f.text || "", f.ink || "", ...Object.values(parseRecognizedMap(f.recognized))].map((t) => t.trim()).filter(Boolean).join("\n");
    if (!body) continue;
    const part = `${ct("Datei", "File")} „${f.name || ""}“:\n${body}`.slice(0, max - used);
    parts.push(part);
    used += part.length;
    if (used >= max) break;
  }
  return parts.join("\n\n");
}

// Text chunks of a page (rowId empty) or of one record, or null when it is
// gone. Whiteboards contribute their title only.
export async function sourceText(pageId: string, rowId?: string | null, names = nameLookup()): Promise<SourceText | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page || page.deleted_at) return null;
  if (!rowId) {
    if (page.kind === "database") {
      const fields = await databaseFields(pageId);
      const records = Number((await orm.select({ n: count() }).from(rowsTable).where(eq(rowsTable.page_id, pageId)))[0]?.n || 0);
      return {
        pageId,
        rowId: null,
        title: page.title,
        kind: "database",
        chunks: [`Datenbank „${page.title}“ mit ${records} Einträgen und den Eigenschaften: ${fields.map((f) => f.name).join(", ")}`],
      };
    }
    // Whiteboards: their racks, devices, ports and cables (#90) as text.
    if (page.kind === "whiteboard") {
      const racks = racksText((await whiteboardSnapshotItems(page)).filter((i) => !i.covered), ct);
      return { pageId, rowId: null, title: page.title, kind: "whiteboard", chunks: racks ? chunkPlain(racks) : [] };
    }
    // Notebooks: the text typed or recognised on their sheets.
    // The text of a PDF imported as sheets comes with its file.
    const files = await pageFileText(page.id);
    const fileChunks = files ? chunkPlain(files) : [];
    // A folder (#1658): the names of its files, then their text.
    if (page.kind === "folder") {
      const inside = await orm
        .select({ name: filesTable.name })
        .from(filesTable)
        .where(and(eq(filesTable.page_id, page.id), eq(filesTable.in_folder, 1), isNull(filesTable.deleted_at)))
        .orderBy(sql`lower(${filesTable.name})`, asc(filesTable.id))
        .limit(1000);
      const list = inside.length ? chunkPlain(`${ct("Dateien in diesem Ordner", "Files in this folder")}:\n${inside.map((f) => `- ${f.name}`).join("\n")}`) : [];
      return { pageId, rowId: null, title: page.title, kind: "document", chunks: [...list, ...fileChunks] };
    }
    if (page.kind === "notebook")
      return { pageId, rowId: null, title: page.title, kind: "document", chunks: [...(await notebookText(page.id)).map((text) => text.slice(0, 4000)), ...fileChunks] };
    const html = (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1))[0]?.html || "";
    // Tags and property values (#70) as one short chunk before the text.
    const meta = (await pageMetaSearchText(pageId)).slice(0, 1000);
    // Drawing blocks still in the document: typed and recognised handwriting.
    const ink = (await pageInkSearchText(pageId, page.kind, html)).slice(0, 20_000);
    return {
      pageId,
      rowId: null,
      title: page.title,
      kind: page.kind,
      chunks: [...(meta ? [meta] : []), ...chunkHtml(html), ...(ink ? chunkPlain(ink) : []), ...fileChunks],
    };
  }
  const r = rowsTable;
  const [row] = await orm
    .select({
      id: r.id,
      page_id: r.page_id,
      cells: r.cells,
      content: r.content,
      number: r.number,
      created_at: r.created_at,
      updated_at: r.updated_at,
      created_by: r.created_by,
      updated_by: r.updated_by,
      html: rowDocumentsTable.html,
    })
    .from(r)
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, r.id))
    .where(and(eq(r.id, rowId), eq(r.page_id, pageId)))
    .limit(1);
  if (!row) return null;
  const fields = await databaseFields(pageId);
  let cells: Row["cells"] = {};
  try {
    cells = JSON.parse(row.cells);
  } catch {}
  const lines = await recordLines(fields, cells, row, names);
  const content = row.html ?? row.content ?? "";
  const body = content.startsWith("<") ? chunkHtml(content) : chunkPlain(content);
  return {
    pageId,
    rowId,
    title: recordTitle(fields, cells),
    pageTitle: page.title,
    kind: "row",
    chunks: [...(lines.length ? chunkParagraphs(lines.map((text) => ({ text }))) : []), ...body],
  };
}

// The record document's plain text (for prompts of AI properties).
export async function recordContent(rowId: string, max = 6000): Promise<string> {
  const [row] = await orm
    .select({ content: rowsTable.content, html: rowDocumentsTable.html })
    .from(rowsTable)
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, rowsTable.id))
    .where(eq(rowsTable.id, rowId))
    .limit(1);
  const content = row?.html ?? row?.content ?? "";
  return (content.startsWith("<") ? htmlText(content) : content.trim()).slice(0, max);
}

// All pages below (and including) a page.
export async function pageSubtree(pageId: string, limit = 5000): Promise<string[]> {
  // Raw: WITH RECURSIVE, which the builder has no form for.
  return (await all<{ id: string }>(
    "WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM pages WHERE id=? UNION ALL SELECT p.id,t.depth+1 FROM pages p JOIN tree t ON p.parent_id=t.id WHERE t.depth<64) SELECT id FROM tree LIMIT ?",
    pageId,
    limit,
  )).map((r) => r.id);
}
