// Update the full-text index for searches and collections, including the background drain.
import { z } from "zod";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { underProtection } from "@/modules/workspaces/lock-ancestors";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { and, eq, isNull, sql as q } from "drizzle-orm";
import { all, run, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { aiEmbedDirtyTable } from "@/modules/platform/db-schema/ai-embed-dirty";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { fileTextsTable } from "@/modules/files/db-schema/file-texts";
import { filesTable } from "@/modules/platform/db-schema/files";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { searchStateTable } from "@/modules/platform/db-schema/search-state";
import { usersTable } from "@/modules/platform/db-schema/users";
import { searchMetaTable } from "./db-schema/search-meta";
import { addEntry, clearIndex, refreshSearchStats, removeEntry } from "@/modules/platform/search-store";
import { clozeFilled } from "@/modules/document-model/study-cloze";
import { htmlText } from "@/modules/document-model/html-text";
import { ticketId } from "@/modules/database-model/ticket-ids";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import type { Field } from "@/modules/shared/types";
import { footnoteTexts } from "@/modules/document-model/footnotes";
import { pageAliases, recordAliases } from "@/modules/shared/aliases";
import { pageInkSearchText } from "@/modules/notebooks/page-ink-store";
import { parseRecognizedMap } from "@/modules/shared/ink/recognized";
import { pageMetaSearchText } from "@/modules/documents/page-properties-server";
import { inArea, shiftArea } from "@/modules/platform/server-metrics";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { searchReadable, withLiveFileNames } from "@/modules/document-model/file-live-names-server";
import { keepCellSearch } from "@/modules/databases/cell-search";

// Entries per transaction. The background drain yields to the event loop
// between batches, so a large backlog (an import of thousands of records)
// never holds up requests for more than one batch.
const BATCH = 100;

// What a search (or another reader of the index) refreshes itself before
// it runs; the rest is left to the background drain it starts. Two
// batches: what a few edits leave behind, without a request paying for an
// import (#383).
const INLINE_LIMIT = 200;

const IGNORED: Field["type"][] = [
  "relation",
  "person",
  "created_by",
  "updated_by",
  "formula",
  "rollup",
  "sprint",
];

// Aliases share the title column (and its weight), after this separator; a
// query never contains it (control characters are removed).
const ALIAS_SEPARATOR = "\u001f";

const titleColumn = (title: string, aliases: string[]) => [title, ...aliases].join(ALIAS_SEPARATOR);

export const splitTitle = (column: string) => {
  const [title, ...aliases] = column.split(ALIAS_SEPARATOR);
  return { title, aliases };
};

// The text of a document with its footnotes (kept in the markers).
export function documentText(html: string) {
  return [htmlText(html), ...footnoteTexts(html)].join(" ");
}

// Text people see in a cell: nested strings of checklists or files, but no
// identifiers of people or related records.
function cellWords(value: z.JSONType | undefined): string {
  if (value === null || value === undefined || value === false) return "";
  if (Array.isArray(value)) return value.map(cellWords).join(" ");
  if (z.util.isObject(value))
    return Object.entries(value)
      .filter(([key]) => !["id", "fileId", "url"].includes(key))
      .map(([, v]) => cellWords(v))
      .join(" ");
  return value === true ? "" : clozeFilled(String(value));
}

// The space of a page, for isEncryptedPage().
async function spaceOf(pageId: string) {
  const [page] = await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, pageId));
  return page?.space_id == null ? undefined : { space_id: page.space_id };
}

async function indexPage(pageId: string) {
  await removeEntry(pageId, "");
  const p = pagesTable;
  const [page] = await orm
    .select({ title: p.title, aliases: p.aliases, deleted_at: p.deleted_at, kind: p.kind, workspace_id: p.workspace_id, html: documentsTable.html })
    .from(p)
    .leftJoin(documentsTable, eq(documentsTable.page_id, p.id))
    .where(eq(p.id, pageId));
  if (!page || page.deleted_at) return;
  // End-to-end encrypted pages stay out of the index (modules/auth/e2ee-server.ts).
  if (await isEncryptedPage(await spaceOf(pageId))) return;
  // Protected pages and all below them (#950): only the title.
  if (await underProtection(pageId)) return await addEntry(pageId, "", titleColumn(page.title, pageAliases(page)), "");
  await addEntry(
    pageId,
    "",
    titleColumn(page.title, pageAliases(page)),
    // Handwriting: typed text and what the device recognised (notebook
    // sheets, drawing blocks still in the document).
    // Tags and property values (#70) as words of the page.
    // Blocks that name a renamed file: its current name where nobody could
    // be kept from it (#1143, searchReadable).
    [documentText(await withLiveFileNames(page.html || "", { workspaceId: page.workspace_id ?? undefined, readable: searchReadable(pageId) })), await pageInkSearchText(pageId, page.kind ?? "", page.html || ""), await pageMetaSearchText(pageId)].filter(Boolean).join("\n").slice(0, 400000),
  );
}

async function indexRow(pageId: string, rowId: string, fields: Field[]) {
  await removeEntry(pageId, rowId);
  const r = rowsTable;
  const [row] = await orm
    .select({ cells: r.cells, content: r.content, number: r.number, html: rowDocumentsTable.html, workspace_id: pagesTable.workspace_id })
    .from(r)
    .innerJoin(pagesTable, eq(pagesTable.id, r.page_id))
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, r.id))
    .where(and(eq(r.id, rowId), eq(r.page_id, pageId)));
  if (!row) return;
  const cells: Record<string, z.JSONType> = JSON.parse(row.cells);
  // One index serves everyone: properties with a read rule (and what is
  // derived from them) are not indexed (modules/record-access/field-access.ts).
  const hidden = publicHiddenFieldIds(fields);
  const [titleField, ...rest] = fields.filter((f) => !hidden.has(f.id));
  const title = titleField ? cellWords(cells[titleField.id]) : "";
  // Records of a protected database (#950): only their title.
  if (await underProtection(pageId)) return await addEntry(pageId, rowId, titleColumn(title || "Ohne Titel", recordAliases(fields, cells)), "");
  const values = rest
    // "In Suche einbeziehen" off (#1170): not searched; the title is the
    // record's name and stays.
    .filter((f) => !IGNORED.includes(f.type) && f.type !== "aliases" && f.searchable !== false)
    // Formatted text (#126) as the words people read, without "**" or "\\_".
    .map((f) => (f.type === "id" ? ticketId(f, row.number) : isFormattedText(f, fields) ? clozeFilled(toPlain(cells[f.id])) : cellWords(cells[f.id])))
    .filter(Boolean);
  const stored = row.html ?? row.content ?? "";
  // Blocks that name a renamed file: its current name (#1143).
  const content = stored.startsWith("<") ? await withLiveFileNames(stored, { workspaceId: row.workspace_id ?? undefined, readable: searchReadable(pageId) }) : stored;
  // The record's handwriting (#812): typed and recognised text.
  const ink = content.includes("data-ink-block") ? await pageInkSearchText(pageId, "database", content, rowId) : "";
  await addEntry(
    pageId,
    rowId,
    titleColumn(title || "Ohne Titel", recordAliases(fields, cells)),
    [...values, content.startsWith("<") ? documentText(content) : clozeFilled(content), ...(ink ? [ink] : [])]
      .join(" · ")
      .slice(0, 400000),
  );
}

// A comment's text (page mentions as the titles when written) and the
// names of its attachments (#450).
function withAttachmentNames(entry: { title: string; body: string; rich_body: string | null } | undefined | null) {
  if (!entry) return entry;
  let names: string[] = [];
  try {
    if (entry.rich_body) {
      const rich: { attrs?: { attachments?: { name?: z.JSONType }[] } } = JSON.parse(entry.rich_body);
      names = (rich.attrs?.attachments || []).map((a) => String(a.name || ""));
    }
  } catch {}
  return { title: entry.title, body: [entry.body, ...names].filter(Boolean).join(" · ") };
}

// Comments, text comment messages and attachments are indexed under
// prefixed keys (c:, m:, f:) next to pages and records.
async function indexExtra(pageId: string, key: string) {
  await removeEntry(pageId, key);
  if (await isEncryptedPage(await spaceOf(pageId))) return;
  // Comments and files of protected pages are not searched at all (#950).
  if (await underProtection(pageId)) return;
  const [prefix, id] = [key.slice(0, 1), key.slice(2)];
  const c = commentsTable,
    m = inlineMessagesTable,
    f = filesTable;
  const entry =
    prefix === "c"
      ? withAttachmentNames(
          (
            await orm
              .select({ title: q<string>`'Kommentar von '||coalesce(${usersTable.name},'Unbekannt')`, body: c.body, rich_body: c.rich_body })
              .from(c)
              .leftJoin(usersTable, eq(usersTable.id, c.author_id))
              .where(and(eq(c.id, id), eq(c.page_id, pageId)))
          )[0],
        )
      : prefix === "m"
        ? withAttachmentNames(
            (
              await orm
                .select({ title: q<string>`'Textkommentar von '||coalesce(${m.author_name},'')`, body: m.body, rich_body: m.rich_body })
                .from(m)
                .innerJoin(inlineThreadsTable, eq(inlineThreadsTable.id, m.thread_id))
                .where(and(eq(m.id, id), eq(inlineThreadsTable.page_id, pageId), eq(m.deleted, 0)))
            )[0],
          )
        : (
            await orm
              .select({
                // A file without name or type (fork): still indexed by its text, and no NULL that stops the batch.
                title: q<string>`coalesce(${f.name},'')`,
                body: q<string>`coalesce(${f.name},'')||' '||coalesce(${f.mime},'')||coalesce('\n'||${fileTextsTable.text},'')||coalesce('\n'||nullif(${fileInkTable.text},''),'')`,
              })
              .from(f)
              .leftJoin(fileTextsTable, eq(fileTextsTable.file_id, f.id))
              .leftJoin(fileInkTable, eq(fileInkTable.file_id, f.id))
              .where(and(eq(f.id, id), eq(f.page_id, pageId), isNull(f.deleted_at)))
          )[0];
  if (!entry) return;
  // Handwriting on a PDF the device recognised (JSON: page → text).
  const recognized =
    prefix === "f"
      ? Object.values(parseRecognizedMap((await orm.select({ recognized: fileInkTable.recognized }).from(fileInkTable).where(eq(fileInkTable.file_id, id)))[0]?.recognized)).join("\n")
      : "";
  await addEntry(
    pageId,
    key,
    entry.title.slice(0, 300),
    (recognized ? `${entry.body}\n${recognized}` : entry.body).slice(0, 100000),
  );
}

// Whether a one-time step of the index ran.
const ranOnce = async (key: string) => !!(await orm.select({ key: searchMetaTable.key }).from(searchMetaTable).where(eq(searchMetaTable.key, key))).length;

const markRan = async (key: string) => {
  await orm.insert(searchMetaTable).values({ key });
};

// The INSERT … SELECT statements below stay raw: bulk data steps.
export async function ensureSearchIndex() {
  if (!(await ranOnce("extras"))) {
    await transaction(async () => {
      await run(
        "INSERT INTO search_dirty SELECT page_id,'c:'||id FROM comments WHERE true ON CONFLICT DO NOTHING",
      );
      await run(
        "INSERT INTO search_dirty SELECT t.page_id,'m:'||m.id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE true ON CONFLICT DO NOTHING",
      );
      await run(
        "INSERT INTO search_dirty SELECT page_id,'f:'||id FROM files WHERE page_id IS NOT NULL ON CONFLICT DO NOTHING",
      );
      await markRan("extras");
    });
  }
  if (!(await ranOnce("inline-marks"))) {
    // Once: pages and records indexed while formatting split words
    // ("<strong>Pro</strong>jekt", htmlText) are indexed again.
    await transaction(async () => {
      await run("INSERT INTO search_dirty SELECT id,'' FROM pages WHERE true ON CONFLICT DO NOTHING");
      await run("INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE true ON CONFLICT DO NOTHING");
      await markRan("inline-marks");
    });
  }
  if (!(await orm.select({ id: searchStateTable.id }).from(searchStateTable).where(eq(searchStateTable.id, 1))).length) {
    // A rebuild (a new database, a restore, a migrated or moved instance:
    // search_state emptied) indexes everything again – comments, messages
    // and files too, whose marker (search_meta) came along with the data.
    await transaction(async () => {
      await clearIndex();
      await run("INSERT INTO search_dirty SELECT id,'' FROM pages WHERE true ON CONFLICT DO NOTHING");
      await run("INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE true ON CONFLICT DO NOTHING");
      await run("INSERT INTO search_dirty SELECT page_id,'c:'||id FROM comments WHERE true ON CONFLICT DO NOTHING");
      await run("INSERT INTO search_dirty SELECT t.page_id,'m:'||m.id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE true ON CONFLICT DO NOTHING");
      await run("INSERT INTO search_dirty SELECT page_id,'f:'||id FROM files WHERE page_id IS NOT NULL ON CONFLICT DO NOTHING");
      await orm.insert(searchStateTable).values({ id: 1, built: Date.now() });
    });
  }
}

// Returns the number of processed entries; call repeatedly until 0.
export async function processSearchIndex(limit = BATCH) {
  await ensureSearchIndex();
  // PostgreSQL's BM25 statistics, every few minutes (modules/platform/search-store.ts).
  await refreshSearchStats();
  // In key order: a rebuild fills the index in the same order on both
  // databases (equal ranks keep that order). Raw: the bound LIMIT keeps
  // each database's answer to a negative limit (PostgreSQL refuses it,
  // SQLite reads all); Drizzle's .limit() drops a negative one.
  const dirty = await all<{ page_id: string; row_id: string }>(
    "SELECT page_id,row_id FROM search_dirty ORDER BY page_id,row_id LIMIT ?",
    limit,
  );
  if (!dirty.length) return 0;
  const d = searchDirtyTable;
  const fields = new Map<string, Field[]>();
  await transaction(async () => {
    for (const entry of dirty) {
      if (!entry.row_id) await indexPage(entry.page_id);
      else if (/^[cmf]:/.test(entry.row_id))
        await indexExtra(entry.page_id, entry.row_id);
      else {
        if (!fields.has(entry.page_id)) {
          const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, entry.page_id));
          fields.set(entry.page_id, stored ? JSON.parse(stored.fields) : []);
        }
        await indexRow(entry.page_id, entry.row_id, fields.get(entry.page_id)!);
      }
      // Handwriting and file texts (OCR, PDFs) are part of what the AI
      // reads of a page (modules/ai/sources.ts): its meaning search embeds the
      // page again (unchanged chunks keep their vectors).
      if (!entry.row_id || entry.row_id.startsWith("f:"))
        await orm.insert(aiEmbedDirtyTable).values({ page_id: entry.page_id, row_id: "" }).onConflictDoNothing();
      await changes(orm.delete(d).where(and(eq(d.page_id, entry.page_id), eq(d.row_id, entry.row_id))));
    }
  });
  return dirty.length;
}

const runtime: typeof globalThis & {
  flowplanSearchTimer?: ReturnType<typeof setInterval>;
  flowplanSearchDrain?: Promise<void>;
} = globalThis;

// Works through the whole backlog in batches, letting other work run in
// between. One drain at a time; a call during a drain joins it.
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

export function drainSearchIndex(): Promise<void> {
  if (runtime.flowplanSearchDrain) return runtime.flowplanSearchDrain;
  const drain = (async () => {
    await nextTurn();
    try {
      // Each batch is a span of the CPU per area (modules/platform/server-metrics.ts).
      while (await inArea("search", () => processSearchIndex())) await nextTurn();
    } catch (error) {
      console.error("Search indexing failed", error);
    }
  })().finally(() => {
    runtime.flowplanSearchDrain = undefined;
  });
  runtime.flowplanSearchDrain = drain;
  return drain;
}

// Brings the index up to date before it is read: right away for what a
// few edits leave behind, a large backlog only in part (INLINE_LIMIT) – the
// background drain takes over the rest instead of one request stalling the
// server for seconds.
export async function refreshSearchIndex() {
  const area = shiftArea("api", "search");
  try {
    for (let done = 0; done < INLINE_LIMIT; ) {
      const n = await processSearchIndex(Math.min(BATCH, INLINE_LIMIT - done));
      if (!n) return;
      done += n;
    }
  } finally {
    area();
  }
  drainSearchIndex().catch((error) => console.error("Search indexing failed", error));
}

export function startSearchWorker() {
  if (runtime.flowplanSearchTimer) return;
  // Cluster mode: the leader only (modules/platform/cluster/leader.ts). The cells of
  // large databases after it (#1170, modules/databases/cell-search.ts).
  const tick = () => {
    leaderDuty("search-index", async () => {
      await drainSearchIndex();
      await inArea("search", () => keepCellSearch()).catch((error) => console.error("Database search indexing failed", error));
    }).catch((error) => console.error("Search indexing failed", error));
  };
  runtime.flowplanSearchTimer = setInterval(tick, 5000);
  runtime.flowplanSearchTimer.unref();
  tick();
}
