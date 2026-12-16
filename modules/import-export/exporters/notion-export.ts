// Export to Notion: the content of a Flowplan workspace archive (Settings →
// Import & export → Export → Workspace as ZIP, modules/import-export/archive.ts)
// written into Notion through its API, below a page the person chose and
// shared with their integration. Meant as the way back to Notion: what goes
// there comes back through the Notion import
// (modules/import-export/importers/notion-api.ts) with the same pages,
// databases, properties, relations and files.
//
// The passes, so that everything a page refers to already exists:
//   1. per space a page, below it the page tree (documents as pages,
//      databases as databases with their plain properties);
//   2. the relation properties, once every database exists;
//   3. the records with their plain values, then their relations;
//   4. the content of pages and records, with their files uploaded
//      (Notion's File Upload API) – links to other pages point at the
//      Notion pages of step 1 and 3.
//
// What Notion cannot hold (formulas, rollups, people, whiteboards, views …)
// is left out or simplified and listed in the report. Nothing is ever
// deleted or changed in Notion apart from what this export created; a run
// that stops halfway leaves what it made below the chosen page.
//
// The token is used for these requests only: never stored or logged.
import { errorText } from "@/modules/platform/error-message";
import { htmlJson } from "@/modules/document-model/document-server";
import { NOTION_API, NOTION_VERSION, notionClient, type NotionClientOptions } from "../importers/notion-api";
import {
  MAX_CHILDREN,
  documentBlocks,
  documentFiles,
  splitChildren,
  type BlockContext,
  type NotionBlock,
  type NotionExportNote,
  type NotionFile,
  documentForNotion,
  type PmNode,
} from "./notion-blocks";
import { propertyPlan, propertyValue, relationValue, type PropertyContext } from "./notion-properties";
import { fileUrls } from "@/modules/shared/file-cells";
import type { archiveSchema } from "../archive";
import { z } from "zod";
import { parsedJson } from "@/modules/shared/json-value";
import type { Field } from "@/modules/shared/types";

export type NotionArchive = z.infer<typeof archiveSchema>;
type ArchivePage = NotionArchive["pages"][number];
type ArchiveRow = NonNullable<ArchivePage["database"]>["rows"][number];
const createdItem = z.object({ id: z.string().min(1) });
const cellJson = parsedJson.optional().catch(undefined);
const appendedBlocks = z.object({ results: z.array(createdItem) });
const uploadError = z.object({ code: z.string().regex(/^[a-z_]{1,40}$/) });
type Properties = Record<string, NonNullable<ReturnType<typeof propertyValue>>>;

export type NotionExportOptions = NotionClientOptions & {
  // Only these spaces (ids); all when empty.
  spaces?: string[];
  // The bytes of an archived file (files/<id> in the ZIP).
  fileData: (fileId: string) => Buffer | undefined;
  progress?: (step: string, done: number, total: number) => void;
};

export type NotionExportNoteEntry = { kind: NotionExportNote; detail: string; page: string };
export type NotionExportResult = {
  root: string;
  pages: number;
  databases: number;
  records: number;
  files: number;
  requests: number;
  notes: NotionExportNoteEntry[];
  // Flowplan id → Notion id of everything created (pages, databases, records).
  ids: Record<string, string>;
};

// Single-part uploads take up to 20 MB, larger files go in parts of 10 MB.
const SINGLE_PART = 20 * 1024 * 1024;
const PART = 10 * 1024 * 1024;
const MAX_NOTE_DETAIL = 300;
const EXPORTED_KINDS = new Set(["document", "database", "journal", "whiteboard", "dashboard", "notebook", "workflow"]);

export async function exportToNotion(token: string, parentPageId: string, archive: NotionArchive, options: NotionExportOptions): Promise<NotionExportResult> {
  const client = notionClient(token, options);
  const base = (options.base || NOTION_API).replace(/\/$/, "");
  const notes: NotionExportNoteEntry[] = [];
  const ids = new Map<string, string>(); // Flowplan page/record id → Notion id
  const databases = new Map<string, string>(); // Flowplan database page id → Notion database id
  const uploads = new Map<string, string | null>(); // Flowplan file id → Notion file upload id
  const counts = { pages: 0, databases: 0, records: 0, files: 0 };
  let current = "";
  const note = (kind: NotionExportNote, detail: string) => notes.push({ kind, detail: detail.slice(0, MAX_NOTE_DETAIL), page: current });
  const progress = options.progress || (() => {});

  const wanted = new Set(options.spaces || []);
  const spaces = archive.spaces.filter((s) => !wanted.size || wanted.has(s.id));
  const spaceIds = new Set(spaces.map((s) => s.id));
  const pages = archive.pages.filter((p) => !p.deleted_at && spaceIds.has(p.space_id) && EXPORTED_KINDS.has(p.kind));
  const byId = new Map(pages.map((p) => [p.id, p]));
  const filesById = new Map(archive.files.map((f) => [f.id, f]));
  const rowsOf = (page: ArchivePage) => page.database?.rows || [];

  // ---- Files -------------------------------------------------------------
  async function upload(fileId: string): Promise<string | null> {
    if (uploads.has(fileId)) return uploads.get(fileId)!;
    const meta = filesById.get(fileId);
    const data = meta ? options.fileData(fileId) : undefined;
    let id: string | null = null;
    if (meta && data) {
      try {
        id = await sendFile(meta.name, meta.mime || "application/octet-stream", data);
        counts.files++;
      } catch (error) {
        note("file", `${meta.name}: ${errorText(error)}`);
      }
    } else note("file", `missing in the archive: ${fileId}`);
    uploads.set(fileId, id);
    return id;
  }
  async function sendFile(name: string, mime: string, data: Buffer) {
    const parts = data.length > SINGLE_PART ? Math.ceil(data.length / PART) : 1;
    const upload = { filename: name.slice(0, 900), content_type: mime };
    const created = await client.call("POST", "/file_uploads", parts > 1 ? { ...upload, mode: "multi_part", number_of_parts: parts } : upload);
    const { id } = createdItem.parse(created);
    for (let part = 0; part < parts; part++) {
      const chunk = parts > 1 ? data.subarray(part * PART, (part + 1) * PART) : data;
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(chunk)], { type: mime }), name);
      if (parts > 1) form.append("part_number", String(part + 1));
      const response = await fetch(`${base}/file_uploads/${id}/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "notion-version": NOTION_VERSION },
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) {
        const [body] = await Promise.allSettled([response.json()]);
        const code = body.status === "fulfilled" ? uploadError.safeParse(body.value).data?.code : undefined;
        throw new Error(`upload failed: ${response.status}${code ? ` ${code}` : ""}`);
      }
    }
    if (parts > 1) await client.call("POST", `/file_uploads/${id}/complete`, {});
    return id;
  }
  const fileIdOf = (src: string) => /^\/api\/files\/([0-9a-f-]{36})/i.exec(src)?.[1]?.toLowerCase();
  // Uploads before converting, so the conversion can stay synchronous.
  async function prepareFiles(sources: string[]) {
    for (const src of sources) {
      const id = fileIdOf(src);
      if (id) await upload(id);
    }
  }
  const fileFor = (src: string): NotionFile | null => {
    const id = fileIdOf(src);
    if (id) {
      const upload = uploads.get(id);
      return upload ? { type: "file_upload", file_upload: { id: upload } } : null;
    }
    return /^https:\/\//i.test(src) ? { type: "external", external: { url: src } } : null;
  };
  const blockContext: BlockContext = { file: fileFor, page: (id) => ids.get(id) || null, note };
  const propertyContext: PropertyContext = { file: fileFor, record: (id) => ids.get(id) || null, note };

  // ---- Blocks ------------------------------------------------------------
  // Appends blocks below a page or block: 100 at a time, children level by
  // level below the block Notion made.
  async function append(parent: string, items: NotionBlock[]) {
    for (let at = 0; at < items.length; at += MAX_CHILDREN) {
      const batch = items.slice(at, at + MAX_CHILDREN).map(splitChildren);
      let results: z.infer<typeof createdItem>[];
      try {
        const created = await client.call("PATCH", `/blocks/${parent}/children`, { children: batch.map((b) => b.block) });
        results = appendedBlocks.parse(created).results;
      } catch (error) {
        note("block", `append failed: ${errorText(error)}`);
        continue;
      }
      for (let i = 0; i < batch.length; i++) {
        const children = batch[i].children;
        const id = results[i]?.id;
        if (children.length && id) await append(id, children);
      }
    }
  }
  async function writeContent(notionId: string, html: string | undefined) {
    if (!html?.trim()) return;
    let doc: PmNode;
    try {
      doc = documentForNotion.parse(htmlJson(html));
    } catch (error) {
      note("block", `unreadable document: ${errorText(error)}`);
      return;
    }
    await prepareFiles(documentFiles(doc));
    await append(notionId, documentBlocks(doc, blockContext));
  }

  // ---- Pages and databases ----------------------------------------------
  const titleText = (value: string) => [{ type: "text", text: { content: (value || "").slice(0, 2000) } }];
  const icon = (value?: string) => (value && /\p{Extended_Pictographic}/u.test(value) && value.length <= 16 ? { icon: { type: "emoji", emoji: value } } : {});

  async function createPage(parent: string, title: string, pageIcon?: string) {
    const created = await client.call("POST", "/pages", {
      parent: { type: "page_id", page_id: parent },
      properties: { title: { title: titleText(title) } },
      ...icon(pageIcon),
    });
    const { id } = createdItem.parse(created);
    counts.pages++;
    return id;
  }

  // Unique property names per database (Notion compares them as written).
  function propertyNames(fields: Field[]) {
    const taken = new Set<string>();
    return new Map(
      fields.map((field) => {
        const base = (field.name || "Property").trim().slice(0, 100) || "Property";
        let name = base;
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
        taken.add(name.toLowerCase());
        return [field.id, name];
      }),
    );
  }
  const names = new Map<string, Map<string, string>>(); // database page → field id → Notion name

  async function createDatabase(parent: string, page: ArchivePage) {
    const fields = page.database!.fields;
    const fieldNames = propertyNames(fields);
    names.set(page.id, fieldNames);
    const properties: Properties = Object.create(null);
    fields.forEach((field, i) => {
      const plan = propertyPlan(field, i === 0);
      const name = fieldNames.get(field.id)!;
      if (plan.kind === "title") properties[name] = { title: {} };
      else if (plan.kind === "plain") properties[name] = plan.schema;
      else if (plan.kind === "skip") note("property", `${field.name} – ${plan.reason}`);
    });
    const created = await client.call("POST", "/databases", {
      parent: { type: "page_id", page_id: parent },
      title: titleText(page.title),
      is_inline: false,
      properties,
      ...icon(page.icon),
    });
    const { id } = createdItem.parse(created);
    counts.databases++;
    return id;
  }

  // The tree, parents first. A page below a record goes below its Notion
  // page; a page directly below a database (Notion has no such thing) next
  // to the database.
  const children = new Map<string, ArchivePage[]>();
  for (const page of pages) {
    const key = page.parent_row_id || (page.parent_id && byId.has(page.parent_id) ? page.parent_id : `space:${page.space_id}`);
    children.set(key, [...(children.get(key) || []), page]);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position);

  const total = pages.length;
  let done = 0;
  async function placeTree(key: string, notionParent: string) {
    for (const page of children.get(key) || []) {
      current = page.title;
      try {
        const id = page.kind === "database" && page.database ? await createDatabase(notionParent, page) : await createPage(notionParent, page.title, page.icon);
        ids.set(page.id, id);
        if (page.kind === "database" && page.database) databases.set(page.id, id);
        else if (page.kind !== "document" && page.kind !== "journal") note("block", `${page.kind}: only the title and text`);
      } catch (error) {
        note("other", `page not created: ${errorText(error)}`);
        continue;
      }
      progress("pages", ++done, total);
      // Sub-pages of a database sit next to it in Notion.
      await placeTree(page.id, page.kind === "database" ? notionParent : ids.get(page.id)!);
    }
  }
  const root = await createPage(parentPageId, `${archive.workspace.name} (Flowplan ${archive.exportedAt.slice(0, 10)})`, archive.workspace.icon);
  for (const space of spaces) {
    current = space.name;
    const spacePage = await createPage(root, space.name, space.icon);
    ids.set(space.id, spacePage);
    await placeTree(`space:${space.id}`, spacePage);
  }

  // ---- Relations (pass 2) -------------------------------------------------
  for (const [pageId, databaseId] of databases) {
    const page = byId.get(pageId)!;
    current = page.title;
    const properties: Properties = Object.create(null);
    for (const field of page.database!.fields) {
      const plan = propertyPlan(field, false);
      if (plan.kind !== "relation") continue;
      const target = databases.get(plan.target);
      if (!target) {
        note("property", `${field.name} – relation to a database outside the export`);
        continue;
      }
      properties[names.get(pageId)!.get(field.id)!] = { relation: { database_id: target, type: "single_property", single_property: {} } };
    }
    if (Object.keys(properties).length) {
      try {
        await client.call("PATCH", `/databases/${databaseId}`, { properties });
      } catch (error) {
        note("property", `relations not added: ${errorText(error)}`);
      }
    }
  }

  // ---- Records (pass 3) ---------------------------------------------------
  const records: { page: ArchivePage; row: ArchiveRow; id: string }[] = [];
  const allRows = [...databases.keys()].reduce((n, id) => n + rowsOf(byId.get(id)!).length, 0);
  for (const [pageId, databaseId] of databases) {
    const page = byId.get(pageId)!;
    const fields = page.database!.fields;
    const fieldNames = names.get(pageId)!;
    for (const row of [...rowsOf(page)].sort((a, b) => a.position - b.position)) {
      current = `${page.title} / ${String(row.cells[fields[0].id] ?? "").slice(0, 80)}`;
      // Files of the record's cells first.
      for (const field of fields) if (field.type === "files") await prepareFiles(fileUrls(row.cells[field.id]));
      const properties: Properties = Object.create(null);
      fields.forEach((field, i) => {
        const plan = propertyPlan(field, i === 0);
        if (plan.kind !== "title" && plan.kind !== "plain") return;
        const value = propertyValue(field, cellJson.parse(row.cells[field.id]), propertyContext, i === 0);
        if (value !== undefined) properties[fieldNames.get(field.id)!] = value;
      });
      try {
        const created = await client.call("POST", "/pages", { parent: { type: "database_id", database_id: databaseId }, properties, ...icon(row.icon) });
        const { id } = createdItem.parse(created);
        ids.set(row.id, id);
        records.push({ page, row, id });
        counts.records++;
      } catch (error) {
        note("other", `record not created: ${errorText(error)}`);
      }
      progress("records", counts.records, allRows);
    }
  }
  // Pages below a record (#231) now that the records have their Notion pages.
  for (const { row, id } of records) if (children.has(row.id)) await placeTree(row.id, id);
  for (const { page, row, id } of records) {
    const fields = page.database!.fields;
    const properties: Properties = Object.create(null);
    for (const field of fields) {
      const plan = propertyPlan(field, false);
      if (plan.kind !== "relation" || !databases.has(plan.target)) continue;
      const value = row.cells[field.id];
      if (value === undefined || value === null || (Array.isArray(value) && !value.length)) continue;
      properties[names.get(page.id)!.get(field.id)!] = relationValue(cellJson.parse(value), propertyContext);
    }
    if (!Object.keys(properties).length) continue;
    current = page.title;
    try {
      await client.call("PATCH", `/pages/${id}`, { properties });
    } catch (error) {
      note("value", `relations of a record not set: ${errorText(error)}`);
    }
  }

  // ---- Content (pass 4) ---------------------------------------------------
  done = 0;
  const withContent = pages.filter((p) => p.kind !== "database" && ids.has(p.id));
  for (const page of withContent) {
    current = page.title;
    await writeContent(ids.get(page.id)!, page.html);
    progress("content", ++done, withContent.length + records.length);
  }
  for (const { page, row, id } of records) {
    current = page.title;
    await writeContent(id, row.content);
    progress("content", ++done, withContent.length + records.length);
  }

  return { root, ...counts, requests: client.requests(), notes, ids: Object.fromEntries(ids) };
}
