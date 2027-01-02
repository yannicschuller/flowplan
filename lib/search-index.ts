import { recordTitle } from "./record-title";
import { isEncryptedPage } from "./e2ee-server";
import { archivedPageIds } from "./page-archive";
import { lockedPageIds } from "./journal-extras";
import { protectedTreeIds, underProtection } from "./protected-pages";
import { publicHiddenFieldIds } from "./field-access";
import { hiddenFileIds } from "./row-files";
import { all, inTransaction, lockFor, one, run, sql, transaction } from "./db";
import { afterTransaction, readerThread } from "./db-driver/context";
import { addEntry, clearIndex, entryId, entryIdIn, entryOrder, foldText, refreshSearchStats, removeEntry, snippet, textMatch, wordsMatch } from "./search-store";
import { personalBoost, personalSignals, PHRASE_IN_TEXT, TITLE_WORDS, titleScore } from "./search-visits";
import { searchWords, type SearchWords } from "./search-words";
import { clozeFilled } from "./study-cloze";
import { isGuest, pageRole, workspaceRoles } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { ticketId } from "./ticket-ids";
import { isFormattedText, toPlain } from "./inline-markdown";
import type { Field, Identity, Page } from "./types";
import { footnoteTexts } from "./footnotes";
import { matchedAlias, pageAliases, recordAliases } from "./aliases";
import { pageInkSearchText } from "./page-ink-store";
import { parseRecognizedMap } from "./ink/recognized";
import { filteredPageIds, pageMetaSearchText, visibleScopes, workspaceProperties, workspaceTags } from "./page-properties-server";
import { parseSearchTokens, tagFilterIds } from "./page-properties";
import { taggedRecords } from "./tag-fields";
import { isClassicQuery, parseQuery, type ItemType } from "./collection-query";
import { evaluateQuery } from "./collections";
import { isShortTerm } from "./ai/chunks";
import { inArea, shiftArea } from "./server-metrics";
import { leaderDuty } from "./cluster/leader";
import { moduleOff } from "./instance-modules";
import { searchReadable, withLiveFileNames } from "./file-live-names-server";
import { keepCellSearch } from "./cell-search";
import { keepTextLinks } from "./text-links";
import { keepMarkedPreviews } from "./record-previews";
import { commonLabels, labelsFor, withLinkLabels } from "./link-labels-server";
import { pageLinksIn } from "./link-labels";
import { commentIndexText } from "./comment-extras";
import type { CommentNode } from "./comment-content";

// Full-text index over page titles, document text, record cells and record
// documents. Triggers (see db.ts) only mark changed pages/rows as dirty; the
// index is refreshed lazily before each search and by a background worker, so
// no write path needs to know about searching.
export const SEARCH_LIMIT = 50;
// Entries per transaction, and how long one goes on before it commits: on
// SQLite nobody else gets an answer meanwhile, and entries differ a lot (a
// short record, the text of a long PDF); the commit takes about half as
// long again. The background drain leaves a pause after each batch, so a
// large backlog (an import of thousands of records) holds up a request for
// about one batch. PostgreSQL's round trips leave room for others by
// themselves.
const BATCH = 100;
const batchMs = () => (sql.name === "sqlite" ? 25 : Infinity);
const PAUSE_MS = 10;
// What a search (or another reader of the index) refreshes itself before
// it runs: what a few edits leave behind (INLINE_EDITS) in any case, more
// only for INLINE_MS and up to INLINE_LIMIT entries. The rest is left to
// the background drain it starts, without a request paying for an import
// (#383).
const INLINE_EDITS = 50;
const INLINE_LIMIT = 200;
const INLINE_MS = 100;
const IGNORED: Field["type"][] = [
  "relation",
  "person",
  "created_by",
  "updated_by",
  "formula",
  "rollup",
  "sprint",
  "button",
];

// Aliases share the title column (and its weight), after this separator; a
// query never contains it (control characters are removed).
const ALIAS_SEPARATOR = "\u001f";
const titleColumn = (title: string, aliases: string[]) => [title, ...aliases].join(ALIAS_SEPARATOR);
const splitTitle = (column: string) => {
  const [title, ...aliases] = column.split(ALIAS_SEPARATOR);
  return { title, aliases };
};

// Marks inside a word ("<strong>Pro</strong>jektmappe", "H<sub>2</sub>O")
// leave it whole; every other tag separates words.
const INLINE_TAG = /<\/?(?:a|b|i|u|s|em|strong|span|mark|sub|sup|code)(?:\s[^>]*)?>/gi;
// Clozes of flashcards in Anki's syntax ("{{c1::Zelle::Hinweis}}") count as the
// words they stand for ("Zelle", lib/study-cloze.ts); the editor's mark is a
// span and its text a word already.
export function htmlText(html: string) {
  return clozeFilled(markupText(html));
}
function markupText(html: string) {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(INLINE_TAG, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
// The same text for people to read (preview cards, the document list): a dot
// between two blocks, unless the first ends with a mark of its own, so a
// heading and the text below it do not read as one sentence.
const BLOCK_END = /<\/(?:p|h[1-6]|li|blockquote|pre|td|th|figcaption|summary|dt|dd)>/gi;
const BLOCK = "\u001e";
export function excerptText(html: string) {
  return htmlText(html.replace(BLOCK_END, ` ${BLOCK} `))
    .split(BLOCK)
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((text, part) => (!text ? part : `${text}${/[.!?:;,…。！？：]["'”“’»)]?$/.test(text) ? " " : " · "}${part}`), "");
}
// The text of a document with its footnotes (kept in the markers).
export function documentText(html: string) {
  return [htmlText(html), ...footnoteTexts(html)].join(" ");
}
// Text people see in a cell: nested strings of checklists or files, but no
// identifiers of people or related records.
// A record titled by a person or a linked record.
const ONLY_IDS = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}( [\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})*$/i;
async function liveTitle(user: Identity, pageId: string, rowId: string) {
  const row = await one<{ cells: string; fields: string }>("SELECT r.cells,d.fields FROM rows r JOIN databases d ON d.page_id=r.page_id WHERE r.id=? AND r.page_id=?", rowId, pageId);
  const fields = JSON.parse(row?.fields || "[]") as Field[];
  const hidden = publicHiddenFieldIds(fields);
  const first = fields.find((f) => !hidden.has(f.id));
  return (row && first && (await recordTitle([first], JSON.parse(row.cells), undefined, { reader: user }))) || "Ohne Titel";
}
function cellWords(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  if (Array.isArray(value)) return value.map(cellWords).join(" ");
  if (typeof value === "object")
    return Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !["id", "fileId", "url"].includes(key))
      .map(([, v]) => cellWords(v))
      .join(" ");
  return value === true ? "" : clozeFilled(String(value));
}

// One index serves everyone: titles of linked pages stay out where not every
// reader of the text may open them.
const indexedHtml = (source: { pageId: string; rowId?: string }, html: string) => withLinkLabels(html, commonLabels(source, { quick: true }), "");
async function indexPage(pageId: string) {
  await removeEntry(pageId, "");
  const page = await one<{ title: string; aliases: string | null; html: string | null; deleted_at: string; kind: string; workspace_id: string }>(
    "SELECT p.title,p.aliases,p.deleted_at,p.kind,p.workspace_id,d.html FROM pages p LEFT JOIN documents d ON d.page_id=p.id WHERE p.id=?",
    pageId,
  );
  if (!page || page.deleted_at) return;
  // End-to-end encrypted pages stay out of the index (lib/e2ee-server.ts).
  if (await isEncryptedPage(await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", pageId))) return;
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
    [documentText(await withLiveFileNames(await indexedHtml({ pageId }, page.html || ""), { workspaceId: page.workspace_id, readable: searchReadable(pageId) })), await pageInkSearchText(pageId, page.kind, page.html || ""), await pageMetaSearchText(pageId)].filter(Boolean).join("\n").slice(0, 400000),
  );
}
async function indexRow(pageId: string, rowId: string, fields: Field[]) {
  await removeEntry(pageId, rowId);
  const row = await one<{ cells: string; content: string; html: string | null; number: number | null; workspace_id: string }>(
    "SELECT r.cells,r.content,r.number,d.html,p.workspace_id FROM rows r JOIN pages p ON p.id=r.page_id LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.id=? AND r.page_id=?",
    rowId,
    pageId,
  );
  if (!row) return;
  const cells = JSON.parse(row.cells) as Record<string, unknown>;
  // One index serves everyone: properties with a read rule (and what is
  // derived from them) are not indexed (lib/field-access.ts).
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
  const content = stored.startsWith("<") ? await withLiveFileNames(await indexedHtml({ pageId, rowId }, stored), { workspaceId: row.workspace_id, readable: searchReadable(pageId) }) : stored;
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

// A comment's text (without the titles of pages it mentions: not every
// reader of the comment may open them) and the
// names of its attachments (#450).
function withAttachmentNames(entry: { title: string; body: string; rich_body: string | null } | undefined | null) {
  if (!entry) return entry;
  let names: string[] = [],
    text = entry.body;
  try {
    const content = entry.rich_body?.includes('"pageMention"') ? (JSON.parse(entry.rich_body) as CommentNode) : null;
    if (content) text = commentIndexText(content);
    names = entry.rich_body ? ((JSON.parse(entry.rich_body) as { attrs?: { attachments?: { name?: string }[] } }).attrs?.attachments || []).map((a) => String(a.name || "")) : [];
  } catch {}
  return { title: entry.title, body: [text, ...names].filter(Boolean).join(" · ") };
}
// Comments, text comment messages and attachments are indexed under
// prefixed keys (c:, m:, f:) next to pages and records.
async function indexExtra(pageId: string, key: string) {
  await removeEntry(pageId, key);
  if (await isEncryptedPage(await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", pageId))) return;
  // Comments and files of protected pages are not searched at all (#950).
  if (await underProtection(pageId)) return;
  const [prefix, id] = [key.slice(0, 1), key.slice(2)];
  const entry =
    prefix === "c"
      ? withAttachmentNames(await one<{ title: string; body: string; rich_body: string | null }>(
          "SELECT 'Kommentar von '||COALESCE(u.name,'Unbekannt') title,c.body,c.rich_body FROM comments c LEFT JOIN users u ON u.id=c.author_id WHERE c.id=? AND c.page_id=?",
          id,
          pageId,
        ))
      : prefix === "m"
        ? withAttachmentNames(await one<{ title: string; body: string; rich_body: string | null }>(
            "SELECT 'Textkommentar von '||m.author_name title,m.body,m.rich_body FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE m.id=? AND t.page_id=? AND m.deleted=0",
            id,
            pageId,
          ))
        : (await one<{ title: string; body: string }>(
            "SELECT f.name title,f.name||' '||f.mime||COALESCE('\n'||t.text,'')||COALESCE('\n'||NULLIF(i.text,''),'') body FROM files f LEFT JOIN file_texts t ON t.file_id=f.id LEFT JOIN file_ink i ON i.file_id=f.id WHERE f.id=? AND f.page_id=? AND f.deleted_at IS NULL",
            id,
            pageId,
          ));
  if (!entry) return;
  // Handwriting on a PDF the device recognised (JSON: page → text).
  const recognized =
    prefix === "f" ? Object.values(parseRecognizedMap((await one<{ recognized: string }>("SELECT recognized FROM file_ink WHERE file_id=?", id))?.recognized)).join("\n") : "";
  await addEntry(
    pageId,
    key,
    entry.title.slice(0, 300),
    (recognized ? `${entry.body}\n${recognized}` : entry.body).slice(0, 100000),
  );
}
// A step that prepares the index once. Several may find it missing at the
// same moment (the first searches beside the background, two processes on
// PostgreSQL): one does it, the others wait and find it done.
async function prepareOnce(missing: () => Promise<boolean>, prepare: () => Promise<void>) {
  if (!(await missing())) return;
  await transaction(async () => {
    await lockFor("flowplan:search-index");
    if (await missing()) await prepare();
  });
}
const withoutMark = (key: string) => async () => !(await one("SELECT 1 FROM search_meta WHERE key=?", key));
export async function ensureSearchIndex() {
  await prepareOnce(withoutMark("extras"), async () => {
    await run(
      "INSERT INTO search_dirty SELECT page_id,'c:'||id FROM comments WHERE true ON CONFLICT DO NOTHING",
    );
    await run(
      "INSERT INTO search_dirty SELECT t.page_id,'m:'||m.id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE true ON CONFLICT DO NOTHING",
    );
    await run(
      "INSERT INTO search_dirty SELECT page_id,'f:'||id FROM files WHERE page_id IS NOT NULL ON CONFLICT DO NOTHING",
    );
    await run("INSERT INTO search_meta(key) VALUES('extras')");
  });
  // Once: pages and records indexed while formatting split words
  // ("<strong>Pro</strong>jekt", htmlText) are indexed again.
  await prepareOnce(withoutMark("inline-marks"), async () => {
    await run("INSERT INTO search_dirty SELECT id,'' FROM pages WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_meta(key) VALUES('inline-marks')");
  });
  // A rebuild (a new database, a restore, a migrated or moved instance:
  // search_state emptied) indexes everything again – comments, messages
  // and files too, whose marker (search_meta) came along with the data.
  await prepareOnce(async () => !(await one("SELECT 1 FROM search_state WHERE id=1")), async () => {
    await clearIndex();
    await run("INSERT INTO search_dirty SELECT id,'' FROM pages WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_dirty SELECT page_id,'c:'||id FROM comments WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_dirty SELECT t.page_id,'m:'||m.id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE true ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_dirty SELECT page_id,'f:'||id FROM files WHERE page_id IS NOT NULL ON CONFLICT DO NOTHING");
    await run("INSERT INTO search_state(id,built) VALUES(1,?)", Date.now());
  });
}
type DirtyEntry = { page_id: string; row_id: string };
// Takes the mark of an entry and indexes it. `fields`: the properties of the
// databases seen in this batch.
async function indexEntry(entry: DirtyEntry, fields: Map<string, Field[]>) {
  // Somebody else (PostgreSQL: another process, a search beside the
  // background) had it meanwhile: not a second entry for the same record.
  if (!(await unmark(entry))) return;
  if (!entry.row_id) await indexPage(entry.page_id);
  else if (/^[cmf]:/.test(entry.row_id))
    await indexExtra(entry.page_id, entry.row_id);
  else {
    if (!fields.has(entry.page_id)) {
      const stored = await one<{ fields: string }>(
        "SELECT fields FROM databases WHERE page_id=?",
        entry.page_id,
      );
      fields.set(entry.page_id, stored ? JSON.parse(stored.fields) : []);
    }
    await indexRow(entry.page_id, entry.row_id, fields.get(entry.page_id)!);
  }
  // Handwriting and file texts (OCR, PDFs) are part of what the AI
  // reads of a page (lib/ai/sources.ts): its meaning search embeds the
  // page again (unchanged chunks keep their vectors).
  if (!entry.row_id || entry.row_id.startsWith("f:"))
    await run("INSERT INTO ai_embed_dirty(page_id,row_id) VALUES(?,'') ON CONFLICT DO NOTHING", entry.page_id);
}
const unmark = async (entry: DirtyEntry) => (await run("DELETE FROM search_dirty WHERE page_id=? AND row_id=?", entry.page_id, entry.row_id)).changes > 0;
// Whether the entry itself cannot be indexed: damaged JSON or a text the
// database refuses. Anything else (a full disk, no connection in time, a
// server going down) would end every entry, and their marks stay.
function entryAtFault(error: unknown) {
  const { code, errcode } = (error ?? {}) as { code?: unknown; errcode?: unknown };
  // SQLITE_TOOBIG and SQLITE_MISMATCH; PostgreSQL's classes "data exception"
  // and "program limit exceeded".
  if (typeof errcode === "number") return [18, 20].includes(errcode & 0xff);
  if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return /^(22|54)/.test(code);
  return [SyntaxError, TypeError, RangeError, URIError].some((kind) => error instanceof kind);
}
// One entry in a transaction of its own. One that cannot be indexed is left
// out until it changes again (a page is found by its title), so that it does
// not keep the others of the instance from the index.
async function indexAlone(entry: DirtyEntry) {
  try {
    await transaction(() => indexEntry(entry, new Map()));
  } catch (error) {
    if (!entryAtFault(error)) throw error;
    console.error(`Search: page ${entry.page_id}${entry.row_id ? `, entry ${entry.row_id}` : ""} cannot be indexed and is left out until it changes:`, error);
    await transaction(async () => {
      if (!(await unmark(entry))) return;
      await removeEntry(entry.page_id, entry.row_id);
      const page = entry.row_id ? undefined : await one<{ title: string; space_id: string }>("SELECT title,space_id FROM pages WHERE id=? AND deleted_at IS NULL", entry.page_id);
      if (page && !(await isEncryptedPage(page))) await addEntry(entry.page_id, "", page.title, "");
    });
  }
}
// Indexes up to `limit` marked entries, or as many as fit into `ms` (at
// least one). `more`: whether some are left.
async function indexBatch(limit: number, ms: number): Promise<{ done: number; more: boolean }> {
  await ensureSearchIndex();
  // PostgreSQL's BM25 statistics, every few minutes (lib/search-store.ts).
  await refreshSearchStats();
  const dirty = await all<DirtyEntry>(
    // In key order: a rebuild fills the index in the same order on both
    // databases (equal ranks keep that order).
    "SELECT page_id,row_id FROM search_dirty ORDER BY page_id,row_id LIMIT ?",
    limit,
  );
  if (!dirty.length) return { done: 0, more: false };
  const started = performance.now();
  // As many entries as fit.
  const upTo = async (index: (entry: DirtyEntry) => Promise<unknown>) => {
    let done = 0;
    for (const entry of dirty) {
      await index(entry);
      done++;
      if (performance.now() - started >= ms) break;
    }
    return done;
  };
  let done: number;
  try {
    const fields = new Map<string, Field[]>();
    done = await transaction(() => upTo((entry) => indexEntry(entry, fields)));
  } catch (error) {
    // A worker thread cannot write at all.
    if (readerThread()) throw error;
    // One of them failed and took the others with it: each by itself.
    done = await upTo(indexAlone);
  }
  const more = done < dirty.length || dirty.length === limit;
  // The last batch of a rebuild counts as well: until the next change the
  // search would rank by the average of the entries before it.
  if (!more) await refreshSearchStats();
  return { done, more };
}
// Returns the number of processed entries; call repeatedly until 0.
export async function processSearchIndex(limit = BATCH) {
  return (await indexBatch(limit, Infinity)).done;
}

// At most this many short terms per scan: each one is an instr() over the
// titles and texts of the workspace's index.
const SHORT_TERMS = 4;

// Index entries (pages, records, comments, files) of a workspace that
// contain any of the terms (lib/ai/chunks.ts questionTerms), best first.
// Terms of three characters or more go through the trigram index, ranked by
// BM25; shorter ones (two-character Chinese, Japanese, Korean or Thai
// words, which MATCH cannot find) through a scan like the short search
// above, ranked by how many of them occur (in the title or the text), and follow the index's hits.
// `journalDays`: only journal days and the pages directly below one (a
// notebook of the day), with their files, newest day first – for "the last
// …" questions (lib/ai/ask.ts); only terms of three characters or more.
export const JOURNAL_DAY_SQL = "COALESCE(p.journal_date,(SELECT d.journal_date FROM pages d WHERE d.id=p.parent_id))";
export async function termMatches(
  workspaceId: string,
  terms: string[],
  options: { spaceId?: string; limit: number; journalDays?: boolean },
): Promise<{ page_id: string; row_id: string }[]> {
  const days = options.journalDays ? ` AND (s.row_id='' OR s.row_id LIKE 'f:%') AND ${JOURNAL_DAY_SQL} IS NOT NULL` : "";
  // Archived pages (#806) are not part of the AI's context.
  const scope = `p.workspace_id=? AND p.deleted_at IS NULL AND p.archived_at IS NULL${options.spaceId ? " AND p.space_id=?" : ""}${days}`;
  const scopeArgs = [workspaceId, ...(options.spaceId ? [options.spaceId] : [])];
  const long = terms.filter((t) => !isShortTerm(t)),
    short = terms.filter(isShortTerm).slice(0, SHORT_TERMS);
  const match = textMatch(long);
  // Equal ranks (entries with the same text, as weekly journal days often
  // have): the newer day, then the newer edit first – not the order of the
  // random ids, which decided before which of them the AI got to read.
  const rows = long.length
    ? (await all<{ page_id: string; row_id: string }>(
        `SELECT s.page_id,s.row_id FROM search_index s JOIN pages p ON p.id=s.page_id
         WHERE ${match.where} AND ${scope}
         ORDER BY ${options.journalDays ? `${JOURNAL_DAY_SQL} DESC,` : ""}${match.rank},COALESCE(${JOURNAL_DAY_SQL},'') DESC,p.updated_at DESC${entryOrder()} LIMIT ${options.limit}`,
        ...match.whereArgs,
        ...scopeArgs,
        ...match.rankArgs,
      ))
    : [];
  if (short.length && rows.length < options.limit && !options.journalDays) {
    const seen = new Set(rows.map((r) => `${r.page_id}:${r.row_id}`));
    // A term in the title counts twice, as in BM25 above.
    const hits = short.map(() => `(CASE WHEN ${sql.instr("s.title", "?")}>0 THEN 2 ELSE 0 END)+(CASE WHEN ${sql.instr("s.body", "?")}>0 THEN 1 ELSE 0 END)`).join("+");
    for (const r of await all<{ page_id: string; row_id: string }>(
      `SELECT page_id,row_id FROM (SELECT s.page_id,s.row_id,${hits} n,p.updated_at FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${scope})
       WHERE n>0 ORDER BY n DESC,updated_at DESC LIMIT ${options.limit}`,
      ...short.flatMap((t) => [t, t]),
      ...scopeArgs,
    )) {
      if (rows.length >= options.limit) break;
      if (!seen.has(`${r.page_id}:${r.row_id}`)) rows.push(r);
    }
  }
  return rows;
}

export type SearchKind =
  "all" | "document" | "database" | "whiteboard" | "row" | "comment" | "file";
export type SearchResult = {
  id: string;
  rowId?: string;
  title: string;
  pageTitle?: string;
  icon: string;
  space_id: string;
  kind: "document" | "database" | "whiteboard" | "row" | "comment" | "file";
  // A file hit: the file (a PDF opens in the side panel from there, #392).
  fileId?: string;
  snippet: string;
  // The alias the query matched when the title did not ("Title · alias").
  alias?: string;
  // A hit on a journal day (its date): ranked after other pages.
  journalDate?: string;
  // When the page or record was last changed (ISO 8601, UTC), #243.
  updatedAt?: string;
};
// Order of the hits (#243): the best match (text and the person's own
// visits), the last change or the creation, newest first.
export type SearchSort = "relevance" | "edited" | "created";
// Stored times ('YYYY-MM-DD HH:MM:SS', UTC) as ISO 8601.
const isoTime = (value: string | null | undefined) =>
  !value ? undefined : /T/.test(value) ? value : `${value.replace(" ", "T")}Z`;
// Snippet markers; the client renders text between them highlighted.
export const MARK_START = "\u0002",
  MARK_END = "\u0003";

export async function searchWorkspace(
  user: Identity,
  workspaceId: string,
  rawQuery: string,
  // excludeDays: "Ohne Journaltage" – no hits on journal days at all.
  // spaceIds: only in these spaces (the shelves of the library, #329).
  // refresh: false – the caller brought the index up to date (a worker
  // thread, which only reads, gets the search after that).
  // archived: also archived pages (#806, lib/page-archive.ts) – left out by default.
  options: { kind?: SearchKind; spaceId?: string; spaceIds?: readonly string[]; excludeDays?: boolean; timeZone?: string; sort?: SearchSort; refresh?: boolean; archived?: boolean } = {},
): Promise<SearchResult[]> {
  if (options.spaceIds && !options.spaceIds.length) return [];
  // Keep the index current for this request; a large backlog is also
  // drained by the background worker.
  if (options.refresh !== false) await refreshSearchIndex();
  // OR, NOT, parentheses, created_by:, created:, type:, in:, title: (#86,
  // lib/collection-query.ts): the pages and records that match, as a
  // collection finds them, latest change first. Queries the search knew
  // before keep their ranking and snippets below.
  const parsed = parseQuery(rawQuery.slice(0, 1000));
  if (!isClassicQuery(parsed.node)) {
    const among = options.spaceIds && new Set(options.spaceIds);
    let results = await queryResults(user, workspaceId, parsed.node, among?.size === 1 ? { ...options, spaceId: options.spaceIds![0] } : options);
    if (!options.archived) {
      const archived = await archivedPageIds(workspaceId);
      if (archived.size) results = results.filter((r) => !archived.has(r.id));
    }
    return among ? results.filter((r) => among.has(r.space_id)) : results;
  }
  // `#tag`, `-#tag` and `name:value` keep the pages with these tags and
  // values (lib/page-properties.ts); the rest is searched as text.
  // A #name names the tags of that name the person may know, one per
  // space (#136).
  const visibleScope = await visibleScopes(user, workspaceId);
  const tokens = parseSearchTokens(rawQuery.replace(/[\u0000-\u001f]/g, " ").slice(0, 400), {
    tags: (await workspaceTags(workspaceId)).filter((t) => visibleScope(t.spaceId)),
    properties: (await workspaceProperties(workspaceId)).filter((p) => visibleScope(p.spaceId)),
  });
  const only = await filteredPageIds(user, workspaceId, tokens);
  // Records carry the tags of their tag-backed properties (#79) and those
  // of their database: #tag finds them, -#tag leaves them out.
  const records = tokens.tags.length ? (await taggedRecords(user, workspaceId)) : [];
  const recordTags = new Map(records.map((r) => [`${r.pageId}:${r.rowId}`, r.tags]));
  const pageTags = new Map<string, Set<string>>();
  if (tokens.tags.length)
    for (const link of await all<{ page_id: string; tag_id: string }>(
      "SELECT l.page_id,l.tag_id FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE t.workspace_id=?",
      workspaceId,
    ))
      (pageTags.get(link.page_id) ?? pageTags.set(link.page_id, new Set()).get(link.page_id)!).add(link.tag_id);
  const recordPasses = (pageId: string, rowId: string) => {
    if (!only) return true;
    if (tokens.properties.length && !only.has(pageId)) return false;
    const own = recordTags.get(`${pageId}:${rowId}`) ?? [];
    return tokens.tags.every((f) => tagFilterIds(f).some((tagId) => own.includes(tagId) || !!pageTags.get(pageId)?.has(tagId)) !== f.exclude);
  };
  const isRecordKey = (key: string) => !!key && !/^[cmf]:/.test(key);
  const tagged = records.filter((r) => recordPasses(r.pageId, r.rowId));
  // Databases whose records may pass, besides the pages that pass.
  const scoped = only ? new Set([...only, ...tagged.map((r) => r.pageId)]) : null;
  const words = searchWords(tokens.text.trim().slice(0, 200));
  const query = words.phrase;
  // Whether titles hold every word (each in one of them).
  const foldedTerms = words.terms.map(foldText);
  const titlesMatch = (titles: string[]) => {
    const folded = titles.map(foldText);
    return foldedTerms.every((term) => folded.some((title) => title.includes(term)));
  };
  const kind = options.kind || "all";
  const roles = new Map<string, boolean>();
  // Journals behind a PIN stay out of the results until unlocked.
  // Protected pages (#950) are found by their title only, locked or not:
  // the index holds nothing else of them.
  // API tokens and MCP find nothing of them, not even the title.
  const locked = await lockedPageIds(user, workspaceId, { titles: !user.apiScope });
  const shielded = await protectedTreeIds(workspaceId);
  // A protected database's records are its content: their titles are found
  // only while this session has the space unlocked.
  const closed = shielded.size && !user.apiScope ? await lockedPageIds(user, workspaceId) : locked;
  // Workflow pages are not for guests (#168).
  const guest = await isGuest(user, workspaceId);
  // The roles of all pages at once (#383): pageRole() answers from them.
  await workspaceRoles(user, workspaceId);
  const allowed = async (page: Page) => {
    if (!roles.has(page.id))
      roles.set(page.id, !locked.has(page.id) && !(guest && page.kind === "workflow") && !!(await pageRole(user, page)));
    return roles.get(page.id)!;
  };
  const hitKind = (page: Page, key: string) =>
    key.startsWith("c:") || key.startsWith("m:")
      ? ("comment" as const)
      : key.startsWith("f:")
        ? ("file" as const)
        : key
          ? ("row" as const)
          : page.kind === "journal" || page.kind === "dashboard" || page.kind === "notebook" || page.kind === "workflow" || page.kind === "folder"
            ? ("document" as const)
            : page.kind;
  // Comments switched off for the instance (#794): no hits in them.
  const commentsOff = await moduleOff("comments");
  const matchesKind = (page: Page, key: string) =>
    (!commentsOff || hitKind(page, key) !== "comment") && (kind === "all" || hitKind(page, key) === kind);
  // Comments on records open the record.
  const recordOf = async (key: string) =>
    key.startsWith("c:")
      ? (await one<{ row_id: string | null }>(
          "SELECT row_id FROM comments WHERE id=?",
          key.slice(2),
        ))?.row_id || undefined
      : key.startsWith("m:")
        ? (await one<{ row_id: string | null }>(
            "SELECT t.row_id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE m.id=?",
            key.slice(2),
          ))?.row_id || undefined
        : key.startsWith("f:")
          ? undefined
          : key || undefined;
  // Journal days come after everything else (a journal has hundreds).
  const results: SearchResult[] = [],
    days: SearchResult[] = [];
  const done = () => results.length >= SEARCH_LIMIT;
  const finish = () => [...results, ...days].slice(0, SEARCH_LIMIT);
  const hidden = new Map<string, Set<string>>(),
    hiddenFiles = new Map<string, Set<string>>();
  const push = async (hit: Page, key: string, column: string, snippet: string, updatedAt?: string | null) => {
    let page = hit;
    let { title, aliases } = splitTitle(column);
    if (!key) aliases = pageAliases(hit);
    // Text of a synced block leads to the page it was created on.
    if (page.synced) {
      const origin = page.parent_id
        ? (await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", page.parent_id))
        : undefined;
      if (!origin || (origin.archived_at && !options.archived) || !(await allowed(origin)) || results.some((r) => r.id === origin.id && !r.rowId)) return;
      page = origin;
      title = origin.title;
      aliases = [];
    }
    // Protected (#950): no comments or files, no snippet, and only a hit
    // in the title – content indexed before the page came under protection
    // (moved below a protected page) is not answered from.
    if (shielded.has(page.id)) {
      if (/^[cmf]:/.test(key)) return;
      if (key && closed.has(page.id)) return;
      snippet = "";
      if (query && !titlesMatch([title, ...aliases])) return;
    }
    // Internal notes of a ticket import (#1285) are not for guests.
    if (guest && key.startsWith("c:") && (await one("SELECT 1 FROM comments WHERE id=? AND internal=1", key.slice(2)))) return;
    const rowId = await recordOf(key),
      type = hitKind(page, key);
    // With tag or property tokens: pages (and their comments and files)
    // that pass, records whose own or database tags pass.
    if (only && (isRecordKey(key) ? !recordPasses(page.id, key) : !only.has(page.id))) return;
    // Records hidden by their own permissions do not appear, nor files
    // used only by them.
    if (rowId && page.kind === "database") {
      if (!hidden.has(page.id)) hidden.set(page.id, await hiddenRowIds(user, page));
      if (hidden.get(page.id)!.has(rowId)) return;
    }
    if (key.startsWith("f:") && page.kind === "database") {
      if (!hiddenFiles.has(page.id)) hiddenFiles.set(page.id, await hiddenFileIds(user, page));
      if (hiddenFiles.get(page.id)!.has(key.slice(2))) return;
    }
    // The index holds ids, never the names of people, who may change or leave.
    if (type === "row" && rowId && ONLY_IDS.test(title)) title = await liveTitle(user, page.id, rowId);
    const shownTitle = key ? title : page.title;
    const alias = titlesMatch([shownTitle])
      ? undefined
      : (matchedAlias(shownTitle, aliases, query) ?? (words.terms.length > 1 ? words.terms.map((term) => matchedAlias(shownTitle, aliases, term)).find(Boolean) : undefined));
    const day = page.journal_date || null;
    if (day && options.excludeDays) return;
    if (day && days.length >= SEARCH_LIMIT) return;
    const result: SearchResult = {
      id: page.id,
      ...(rowId ? { rowId } : {}),
      ...(key ? { pageTitle: page.title } : {}),
      title: key ? title : page.title,
      // Records their own icon (#96, filled in by withIcons); empty: the
      // client's record symbol.
      icon: type === "row" && rowId ? "" : page.icon,
      space_id: page.space_id,
      kind: type,
      ...(key.startsWith("f:") ? { fileId: key.slice(2) } : {}),
      snippet,
      ...(alias ? { alias } : {}),
      ...(day ? { journalDate: day } : {}),
      ...(isoTime(updatedAt ?? page.updated_at) ? { updatedAt: isoTime(updatedAt ?? page.updated_at) } : {}),
    };
    (day ? days : results).push(result);
    // Records their own icon, filled in below (one query for all, #383).
    if (type === "row" && rowId) icons.set(result, rowId);
    return result;
  };
  const icons = new Map<SearchResult, string>();
  // The icons of the records among the results: one query (#383).
  const withIcons = async (out: SearchResult[]) => {
    const wanted = out.filter((r) => icons.has(r));
    if (!wanted.length) return out;
    const found = new Map(
      (await all<{ id: string; icon: string | null }>(
        `SELECT id,icon FROM rows WHERE id IN ${sql.jsonValues()}`,
        JSON.stringify([...new Set(wanted.map((r) => icons.get(r)!))]),
      )).map((r) => [r.id, r.icon || ""]),
    );
    for (const r of wanted) r.icon = found.get(icons.get(r)!) || "";
    return out;
  };
  const scope =
    // Drafts of template contents (#461) are not found, not even by their
    // creator (lib/template-drafts.ts).
    "p.workspace_id=? AND p.deleted_at IS NULL AND p.template_draft IS NULL" +
    // Archived pages (#806) only when asked for.
    (options.archived ? "" : " AND p.archived_at IS NULL") +
    (options.spaceId ? " AND p.space_id=?" : "") +
    (options.spaceIds ? ` AND p.space_id IN ${sql.jsonValues()}` : "") +
    (scoped ? ` AND p.id IN ${sql.jsonValues()}` : "");
  const scopeArgs = [
    workspaceId,
    ...(options.spaceId ? [options.spaceId] : []),
    ...(options.spaceIds ? [JSON.stringify(options.spaceIds)] : []),
    ...(scoped ? [JSON.stringify([...scoped])] : []),
  ];
  if (!query) {
    if (!["all", "document", "database", ...(only ? ["whiteboard", "row"] : [])].includes(kind)) return [];
    for (const page of await all<Page>(
      `SELECT p.* FROM pages p WHERE ${scope} ORDER BY p.updated_at DESC LIMIT 500`,
      ...scopeArgs,
    )) {
      if (page.synced || !(await allowed(page)) || !matchesKind(page, "") || (only && !only.has(page.id))) continue;
      await push(page, "", page.title, "");
      if (done()) break;
    }
    // #tag alone: the records with the tag follow the pages.
    if ((kind === "all" || kind === "row") && tokens.tags.some((f) => !f.exclude)) {
      const databases = new Map<string, Page>();
      for (const r of tagged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
        if (done()) break;
        if (options.spaceId && r.spaceId !== options.spaceId) continue;
        if (options.spaceIds && !options.spaceIds.includes(r.spaceId)) continue;
        if (!databases.has(r.pageId)) databases.set(r.pageId, (await one<Page>("SELECT * FROM pages WHERE id=?", r.pageId))!);
        const page = databases.get(r.pageId)!;
        if (!(await allowed(page))) continue;
        await push(page, r.rowId, r.title || "Ohne Titel", "", r.updatedAt);
      }
    }
    return await withIcons(finish());
  }
  // Every word, in any order (#1608, lib/search-words.ts). Trigram matching
  // finds parts of compound words and ignores case and diacritics; terms of
  // one or two characters are looked up in title and text
  // (lib/search-store.ts wordsMatch).
  const match = wordsMatch(words);
  const snip = match.snippet && snippet(match.snippet.marks, MARK_START, MARK_END, match.snippet.phrase);
  const short = words.terms.every((term) => [...term].length < 3);
  // Sorted by date (#243): the newest of the matches; a record's own times.
  const sort = options.sort || "relevance";
  const dated = sort === "edited" ? "hit_updated DESC," : sort === "created" ? "hit_created DESC," : "";
  const times = "COALESCE(r.updated_at,p.updated_at) hit_updated,COALESCE(r.created_at,p.created_at) hit_created";
  const rowJoin = "LEFT JOIN rows r ON r.id=s.row_id AND r.page_id=s.page_id";
  // The candidates without their pages' columns and without snippets
  // (#383): the index entry (hit_entry) is enough to rank and check them;
  // the pages come in batches as the loop reaches them, the snippets only
  // for the hits that are returned.
  const entry = entryId();
  const candidates = await all<Candidate>(
    `SELECT s.page_id id,s.row_id,s.title hit_title,${match.rank} hit_rank,${match.exact?.sql ?? "0"} hit_exact,${entry} hit_entry,${times}
       FROM search_index s JOIN pages p ON p.id=s.page_id ${rowJoin}
       WHERE ${match.where} AND ${scope}
       ORDER BY ${dated}${match.exact ? "hit_exact DESC," : ""}hit_rank,p.updated_at DESC${entryOrder()} LIMIT 1000`,
    ...match.rankArgs,
    ...(match.exact?.args ?? []),
    ...match.whereArgs,
    ...scopeArgs,
  );
  if (sort === "relevance") await rankHits(user, candidates, words, short);
  const pages = new Map<string, Page>();
  const snippets = new Map<SearchResult, string | number>();
  for (let i = 0; i < candidates.length; i++) {
    if (i % PAGE_BATCH === 0) {
      const ids = [...new Set(candidates.slice(i, i + PAGE_BATCH).map((c) => c.id))].filter((id) => !pages.has(id));
      if (ids.length)
        for (const page of await all<Page>(`SELECT * FROM pages WHERE id IN ${sql.jsonValues()}`, JSON.stringify(ids))) pages.set(page.id, page);
    }
    const hit = candidates[i],
      page = pages.get(hit.id);
    if (!page || !matchesKind(page, hit.row_id) || !(await allowed(page))) continue;
    const result = await push(page, hit.row_id, hit.hit_title, "", hit.hit_updated);
    if (result && snip) snippets.set(result, hit.hit_entry);
    if (done()) break;
  }
  const out = finish();
  // The snippets of the hits returned, from their index entries.
  const wanted = out.filter((r) => snippets.has(r));
  if (wanted.length && snip && match.snippet) {
    const text = new Map(
      (await all<{ hit_entry: string | number; snippet: string }>(
        `SELECT ${entry} hit_entry,${snip.sql} snippet FROM search_index s WHERE ${match.snippet.where} AND ${entryIdIn()}`,
        ...snip.args,
        ...match.snippet.args,
        JSON.stringify(wanted.map((r) => snippets.get(r))),
      )).map((r) => [String(r.hit_entry), snip.finish(r.snippet)]),
    );
    for (const r of wanted) {
      const value = text.get(String(snippets.get(r))) ?? "";
      r.snippet = value.includes(MARK_START) && !(await quotesHiddenTitle(user, r, value)) ? value : "";
    }
  }
  return await withIcons(out);
}

// Whether a snippet repeats a word of a linked page's title this person may
// not read: the text was indexed before the link's target was kept from
// some of its readers.
async function quotesHiddenTitle(user: Identity, hit: SearchResult, snippet: string) {
  const html = hit.rowId
    ? (await one<{ html: string | null }>("SELECT html FROM row_documents WHERE row_id=?", hit.rowId))?.html
    : (await one<{ html: string | null }>("SELECT html FROM documents WHERE page_id=?", hit.id))?.html;
  if (!html?.includes("#page=")) return false;
  const shown = new Set(pageLinksIn(await labelsFor(user, html)).map((link) => link.text));
  const text = foldText(snippet.replaceAll(MARK_START, "").replaceAll(MARK_END, ""));
  return pageLinksIn(html).some((link) => !shown.has(link.text) && foldText(link.text).split(/\s+/).some((word) => word.length > 2 && text.includes(word)));
}

// A candidate of the text search: its index entry, page id (`id`) and times.
type Candidate = { id: string; row_id: string; hit_title: string; hit_rank: number | null; hit_exact: number; hit_entry: string | number; hit_updated: string | null };
// Pages loaded at once as the loop reaches the candidates.
const PAGE_BATCH = 100;
// The best match first (#243): where the query stands in the title (exact,
// start of the title or a word, inside it – lib/search-visits.ts
// titleScore), the text relevance relative to the best hit (BM25 of
// lib/search-store.ts, 0 … 1) and the person's own use of the page or
// record (frecency of their visits, own recent edits, favourites; at most
// PERSONAL_MAX). The title tiers are further apart than the text part can
// make up, and the personal part stays below the step from a hit in the
// text to a title that starts with the query: an often visited page passes
// a rarely visited one with a similar match, but text-only hits never pass
// exact or prefix title matches, and an exact title without visits stays
// near the top. Sorted in place, stable (equal scores keep the index's
// order: BM25, then the last change).
// Several words (#1608) count as the whole text they were typed as; without
// it, titles with every word come before hits in the text, and among those
// the ones that have the words as typed.
async function rankHits(user: Identity, hits: Candidate[], words: SearchWords, short: boolean) {
  if (!hits.length) return;
  const signals = await personalSignals(user, hits.map((h) => h.id));
  const folded = foldText(words.phrase);
  const terms = words.terms.length > 1 ? words.terms.map(foldText) : [];
  // BM25 is negative, the best the lowest (FTS5 and lib/search-store.ts).
  const best = short ? 0 : Math.min(0, ...hits.map((h) => Number(h.hit_rank) || 0));
  const score = new Map<object, number>();
  for (const hit of hits) {
    const key = hit.row_id;
    const extra = /^[cm]:/.test(key);
    const { title, aliases } = splitTitle(hit.hit_title || "");
    const titles = [title, ...aliases].map(foldText);
    const inTitle = extra ? 0 : titleScore(titles, folded);
    const tier =
      inTitle || !terms.length
        ? inTitle
        : (!extra && terms.every((term) => titles.some((x) => x.includes(term))) ? TITLE_WORDS : 0) + (Number(hit.hit_exact) ? PHRASE_IN_TEXT : 0);
    const text = best < 0 ? (Number(hit.hit_rank) || 0) / best : 0;
    // Comments and files count with the page (or record) they belong to.
    const own = personalBoost(signals, hit.id, key && !/^[cmf]:/.test(key) ? key : "");
    score.set(hit, tier + 0.5 * text + own);
  }
  hits.sort((a, b) => score.get(b)! - score.get(a)!);
}

export type RecentVisit = SearchResult & { visitedAt: number };
// The pages and records the person opened last, newest first (#243): the
// quick search with nothing typed. Only their own visits
// (lib/search-visits.ts), only what they may still read.
export async function recentlyVisited(
  user: Identity,
  workspaceId: string,
  options: { kind?: SearchKind; spaceId?: string; limit?: number } = {},
): Promise<RecentVisit[]> {
  const limit = Math.min(50, Math.max(1, options.limit || 20));
  const kind = options.kind || "all";
  if (kind === "comment" || kind === "file") return [];
  const locked = await lockedPageIds(user, workspaceId);
  const guest = await isGuest(user, workspaceId);
  await workspaceRoles(user, workspaceId);
  const roles = new Map<string, boolean>();
  const hidden = new Map<string, Set<string>>();
  const fields = new Map<string, Field[]>();
  const out: RecentVisit[] = [];
  const visits = await all<Page & { v_row: string; v_at: number; cells: string | null; row_icon: string | null; row_updated: string | null }>(
    `SELECT p.*,v.row_id v_row,v.last_at v_at,r.cells,r.icon row_icon,r.updated_at row_updated FROM search_visits v
     JOIN pages p ON p.id=v.page_id LEFT JOIN rows r ON r.id=v.row_id AND r.page_id=v.page_id
     WHERE v.user_id=? AND p.workspace_id=? AND p.deleted_at IS NULL AND p.archived_at IS NULL${options.spaceId ? " AND p.space_id=?" : ""}
     ORDER BY v.last_at DESC LIMIT 200`,
    user.id,
    workspaceId,
    ...(options.spaceId ? [options.spaceId] : []),
  );
  for (const v of visits) {
    if (out.length >= limit) break;
    if (v.synced) continue;
    const record = !!v.v_row;
    // A record that is gone (deleted, in the trash) or of another page.
    if (record && (v.cells === null || v.kind !== "database")) continue;
    const type: SearchResult["kind"] = record
      ? "row"
      : v.kind === "database" || v.kind === "whiteboard"
        ? v.kind
        : "document";
    if (kind !== "all" && kind !== type) continue;
    if (!roles.has(v.id)) roles.set(v.id, !locked.has(v.id) && !(guest && v.kind === "workflow") && !!(await pageRole(user, v)));
    if (!roles.get(v.id)) continue;
    let title = v.title;
    if (record) {
      // Records of end-to-end encrypted spaces: their cells are not plain
      // text (and the search does not know them either).
      if (await isEncryptedPage(v)) continue;
      if (!hidden.has(v.id)) hidden.set(v.id, await hiddenRowIds(user, v));
      if (hidden.get(v.id)!.has(v.v_row)) continue;
      if (!fields.has(v.id))
        fields.set(v.id, JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", v.id))?.fields || "[]"));
      // The title as the index has it: the first property without a read rule.
      const list = fields.get(v.id)!;
      const shown = publicHiddenFieldIds(list);
      const titleField = list.find((f) => !shown.has(f.id));
      title = (titleField ? await recordTitle([titleField], JSON.parse(v.cells || "{}"), undefined, { reader: user }) : "") || "Ohne Titel";
    }
    out.push({
      id: v.id,
      ...(record ? { rowId: v.v_row, pageTitle: v.title } : {}),
      title,
      icon: record ? v.row_icon || "" : v.icon,
      space_id: v.space_id,
      kind: type,
      snippet: "",
      ...(v.journal_date ? { journalDate: v.journal_date } : {}),
      ...(isoTime(record ? v.row_updated : v.updated_at) ? { updatedAt: isoTime(record ? v.row_updated : v.updated_at) } : {}),
      visitedAt: Number(v.v_at),
    });
  }
  return out;
}

async function queryResults(
  user: Identity,
  workspaceId: string,
  node: Awaited<ReturnType<typeof parseQuery>>["node"],
  options: { kind?: SearchKind; spaceId?: string; excludeDays?: boolean; timeZone?: string },
): Promise<SearchResult[]> {
  const kind = options.kind || "all";
  if (kind === "comment" || kind === "file") return [];
  const types: ItemType[] | undefined = kind === "all" ? undefined : [kind === "row" ? "record" : kind];
  const { items } = await evaluateQuery(user, workspaceId, node, {
    types,
    spaceId: options.spaceId,
    timeZone: options.timeZone,
    excludeDays: options.excludeDays,
    limit: SEARCH_LIMIT,
  });
  return items.map((item) => ({
    id: item.pageId,
    ...(item.rowId ? { rowId: item.rowId, pageTitle: item.database ?? "" } : {}),
    title: item.title,
    icon: item.icon,
    space_id: item.spaceId,
    kind: item.type === "record" ? "row" : item.type === "database" || item.type === "whiteboard" ? item.type : "document",
    snippet: "",
    ...(item.journalDate ? { journalDate: item.journalDate } : {}),
    ...(isoTime(item.updatedAt) ? { updatedAt: isoTime(item.updatedAt) } : {}),
  }));
}

const runtime = globalThis as typeof globalThis & {
  flowplanSearchTimer?: ReturnType<typeof setInterval>;
  flowplanSearchDrain?: Promise<void>;
};
// Works through the whole backlog in batches, letting other work run in
// between. One drain at a time; a call during a drain joins it.
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
const pause = () => (sql.name === "sqlite" ? new Promise((resolve) => setTimeout(resolve, PAUSE_MS)) : nextTurn());
export function drainSearchIndex(): Promise<void> {
  if (runtime.flowplanSearchDrain) return runtime.flowplanSearchDrain;
  const drain = (async () => {
    await nextTurn();
    try {
      // Each batch is a span of the CPU per area (lib/server-metrics.ts).
      while ((await inArea("search", () => indexBatch(BATCH, batchMs()))).more) await pause();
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
// few edits leave behind, a large backlog only in part (INLINE_LIMIT,
// INLINE_MS) – the background drain takes over the rest instead of one
// request stalling the server for seconds. If indexing fails, the reader
// gets the index as it is.
export async function refreshSearchIndex() {
  const area = shiftArea("api", "search");
  try {
    const until = performance.now() + INLINE_MS;
    for (let done = 0; done < INLINE_LIMIT; ) {
      const batch = await indexBatch(Math.min(done < INLINE_EDITS ? INLINE_EDITS : BATCH, INLINE_LIMIT - done), batchMs());
      if (!batch.more) return;
      done += batch.done;
      if (done >= INLINE_EDITS && performance.now() >= until) break;
      // The others first; not inside a transaction, which holds SQLite's
      // one connection.
      if (!inTransaction()) await nextTurn();
    }
  } catch (error) {
    // The request thread does a worker's job again (lib/worker-pool.ts).
    if (readerThread()) throw error;
    console.error("Search indexing failed", error);
    return;
  } finally {
    area();
  }
  afterTransaction(drainSearchIndex);
}
export function startSearchWorker() {
  if (runtime.flowplanSearchTimer) return;
  // Cluster mode: the leader only (lib/cluster/leader.ts). The links of
  // changed texts before it (lib/text-links.ts, quick), the cells of large
  // databases (#1170, lib/cell-search.ts) and the previews of imported
  // records (lib/record-previews.ts) after it.
  const tick = () =>
    void leaderDuty("search-index", async () => {
      await keepTextLinks();
      await drainSearchIndex();
      await inArea("search", () => keepCellSearch()).catch((error) => console.error("Database search indexing failed", error));
      await keepMarkedPreviews();
    });
  runtime.flowplanSearchTimer = setInterval(tick, 5000);
  runtime.flowplanSearchTimer.unref();
  tick();
}
