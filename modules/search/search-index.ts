import type { z } from "zod";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { archivedPageIds } from "@/modules/document-model/page-archive";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { protectedTreeIds } from "@/modules/page-locks/protected-pages";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { eq, inArray } from "drizzle-orm";
import { all, one, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { entryId, entryIdIn, entryOrder, foldText, MARK_END, MARK_START, snippet, textMatch } from "@/modules/platform/search-store";
import { registerSearchPort } from "@/modules/platform/search-port";
import { personalBoost, personalSignals, titleScore } from "@/modules/document-model/search-visits";
import { cellText } from "@/modules/shared/cell-text";
import { JOURNAL_DAY_SQL } from "@/modules/document-model/journal-day-sql";
import { isGuest, pageRole, workspaceRoles } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { matchedAlias, pageAliases } from "@/modules/shared/aliases";
import { filteredPageIds, visibleScopes, workspaceProperties, workspaceTags } from "@/modules/documents/page-properties-server";
import { parseSearchTokens, tagFilterIds } from "@/modules/document-model/page-properties";
import { taggedRecords } from "@/modules/databases/tag-fields";
import { dateRange, inDateRange, isClassicQuery, isGroup, parseQuery, type DayRange, type ItemType, type QueryNode } from "./collection-query";
import { evaluateQuery } from "./collections";
import { isShortTerm } from "@/modules/ai/chunks";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { splitTitle, refreshSearchIndex } from "./index-maintenance";
export { documentText, ensureSearchIndex, processSearchIndex, drainSearchIndex, refreshSearchIndex, startSearchWorker } from "./index-maintenance";

// Full-text index over page titles, document text, record cells and record
// documents. Triggers (see db.ts) only mark changed pages/rows as dirty; the
// index is refreshed lazily before each search and by a background worker, so
// no write path needs to know about searching.
export const SEARCH_LIMIT = 50;

export { htmlText } from "@/modules/document-model/html-text";
export { JOURNAL_DAY_SQL } from "@/modules/document-model/journal-day-sql";

// At most this many short terms per scan: each one is an instr() over the
// titles and texts of the workspace's index.
const SHORT_TERMS = 4;

// Index entries (pages, records, comments, files) of a workspace that
// contain any of the terms (modules/ai/chunks.ts questionTerms), best first.
// Terms of three characters or more go through the trigram index, ranked by
// BM25; shorter ones (two-character Chinese, Japanese, Korean or Thai
// words, which MATCH cannot find) through a scan like the short search
// above, ranked by how many of them occur (in the title or the text), and follow the index's hits.
// `journalDays`: only journal days and the pages directly below one (a
// notebook of the day), with their files, newest day first – for "the last
// …" questions (modules/ai/ask.ts); only terms of three characters or more.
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
  // Who created the page or record (their name); comments and files have none.
  author?: string;
};
// Order of the hits (#243): the best match (text and the person's own
// visits), the last change or the creation, newest first.
export type SearchSort = "relevance" | "edited" | "created";
// What narrows a search besides its words (the quick search's filters):
// `createdBy` (a user id), `inPage` (a page and everything below it, with
// the records of its databases), `edited` (a date expression of
// modules/database-model/collection-query.ts dateRange: today, -7d, this-year …) and
// `titleOnly` (the words must stand in the title; no comments or files).
export type SearchNarrowing = { createdBy?: string; inPage?: string; edited?: string; titleOnly?: boolean };
// The page and every page below it (the quick search's "In" filter).
async function pageTreeIds(workspaceId: string, rootId: string): Promise<Set<string>> {
  const kids = new Map<string, string[]>();
  for (const p of await all<{ id: string; parent_id: string | null }>("SELECT id,parent_id FROM pages WHERE workspace_id=? AND deleted_at IS NULL", workspaceId))
    if (p.parent_id) kids.set(p.parent_id, [...(kids.get(p.parent_id) ?? []), p.id]);
  const out = new Set([rootId]);
  for (const id of out) for (const kid of kids.get(id) ?? []) out.add(kid);
  return out;
}
// The date range of an `edited` expression in a time zone; null for none (or one that does not parse).
function editedRange(expr: string | undefined, timeZone: string | undefined): DayRange | null {
  if (!expr) return null;
  try {
    return dateRange(expr, new Date(), timeZone || "UTC");
  } catch {
    return dateRange(expr, new Date(), "UTC");
  }
}
// Names of people by id, for the "author" of hits.
async function authorNames(ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => !!id))];
  if (!wanted.length) return new Map();
  return new Map((await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, wanted))).map((u) => [u.id, u.name]));
}
// Stored times ('YYYY-MM-DD HH:MM:SS', UTC) as ISO 8601.
const isoTime = (value: string | null | undefined) =>
  !value ? undefined : /T/.test(value) ? value : `${value.replace(" ", "T")}Z`;
// Snippet markers; the client renders text between them highlighted.
export { MARK_START, MARK_END };

export async function searchWorkspace(
  user: Identity,
  workspaceId: string,
  rawQuery: string,
  // excludeDays: "Ohne Journaltage" – no hits on journal days at all.
  // spaceIds: only in these spaces (the shelves of the library, #329).
  // refresh: false – the caller brought the index up to date (a worker
  // thread, which only reads, gets the search after that).
  // archived: also archived pages (#806, modules/document-model/page-archive.ts) – left out by default.
  options: { kind?: SearchKind; spaceId?: string; spaceIds?: readonly string[]; excludeDays?: boolean; timeZone?: string; sort?: SearchSort; refresh?: boolean; archived?: boolean } & SearchNarrowing = {},
): Promise<SearchResult[]> {
  if (options.spaceIds && !options.spaceIds.length) return [];
  // Keep the index current for this request; a large backlog is also
  // drained by the background worker.
  if (options.refresh !== false) await refreshSearchIndex();
  // OR, NOT, parentheses, created_by:, created:, type:, in:, title: (#86,
  // modules/search/collection-query.ts): the pages and records that match, as a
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
  // values (modules/document-model/page-properties.ts); the rest is searched as text.
  // A #name names the tags of that name the person may know, one per
  // space (#136).
  const visibleScope = await visibleScopes(user, workspaceId);
  const tokens = parseSearchTokens(rawQuery.replace(/\p{Cc}/gu, (c) => c.charCodeAt(0) < 32 ? " " : c).slice(0, 400), {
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
    for (const link of await orm
      .select({ page_id: pageTagLinksTable.page_id, tag_id: pageTagLinksTable.tag_id })
      .from(pageTagLinksTable)
      .innerJoin(pageTagsTable, eq(pageTagsTable.id, pageTagLinksTable.tag_id))
      .where(eq(pageTagsTable.workspace_id, workspaceId)))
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
  let scoped = only ? new Set([...only, ...tagged.map((r) => r.pageId)]) : null;
  // "In": the page and what is below it.
  if (options.inPage) {
    const inside = await pageTreeIds(workspaceId, options.inPage);
    scoped = scoped ? new Set([...scoped].filter((id) => inside.has(id))) : inside;
  }
  const edited = editedRange(options.edited, options.timeZone);
  const authors = new Map<SearchResult, { user: string | null; row?: string }>();
  const query = tokens.text.trim().slice(0, 200);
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
          : page.kind === "journal" || page.kind === "dashboard" || page.kind === "notebook" || page.kind === "workflow"
            ? ("document" as const)
            : page.kind;
  // Comments switched off for the instance (#794): no hits in them.
  const commentsOff = await moduleOff("comments");
  const matchesKind = (page: Page, key: string) =>
    (!commentsOff || hitKind(page, key) !== "comment") && (kind === "all" || hitKind(page, key) === kind);
  // Comments on records open the record.
  const recordOf = async (key: string) =>
    key.startsWith("c:")
      ? (await orm.select({ row_id: commentsTable.row_id }).from(commentsTable).where(eq(commentsTable.id, key.slice(2))))[0]?.row_id || undefined
      : key.startsWith("m:")
        ? (
            await orm
              .select({ row_id: inlineThreadsTable.row_id })
              .from(inlineMessagesTable)
              .innerJoin(inlineThreadsTable, eq(inlineThreadsTable.id, inlineMessagesTable.thread_id))
              .where(eq(inlineMessagesTable.id, key.slice(2)))
          )[0]?.row_id || undefined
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
      if (query && !foldText(title).includes(foldText(query)) && !aliases.some((a) => foldText(a).includes(foldText(query)))) return;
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
    const alias = matchedAlias(key ? title : page.title, aliases, query);
    // Narrowed by date and by "title only" (comments and files have no title of their own).
    if (edited && !inDateRange(isoTime(updatedAt ?? page.updated_at), edited, options.timeZone || "UTC")) return;
    if (options.titleOnly && query) {
      if (/^[cmf]:/.test(key)) return;
      const folded = foldText(query);
      if (!foldText(key ? title : page.title).includes(folded) && !aliases.some((a) => foldText(a).includes(folded))) return;
    }
    const day = page.journal_date || null;
    if (day && options.excludeDays) return;
    if (day && days.length >= SEARCH_LIMIT) return;
    const result: SearchResult = {
      id: page.id,
      ...(!!rowId && { rowId }),
      ...(!!key && { pageTitle: page.title }),
      title: key ? title : page.title,
      // Records their own icon (#96, filled in by withIcons); empty: the
      // client's record symbol.
      icon: type === "row" && rowId ? "" : page.icon,
      space_id: page.space_id,
      kind: type,
      ...(key.startsWith("f:") && { fileId: key.slice(2) }),
      snippet,
      ...(!!alias && { alias }),
      ...(!!day && { journalDate: day }),
      ...(!!isoTime(updatedAt ?? page.updated_at) && { updatedAt: isoTime(updatedAt ?? page.updated_at) }),
    };
    (day ? days : results).push(result);
    // Records their own icon, filled in below (one query for all, #383).
    if (type === "row" && rowId) icons.set(result, rowId);
    if (type === "row" && rowId) authors.set(result, { user: null, row: rowId });
    else if (type !== "comment" && type !== "file") authors.set(result, { user: page.created_by ?? null });
    return result;
  };
  const icons = new Map<SearchResult, string>();
  // The icons of the records among the results: one query (#383).
  const withIcons = async (out: SearchResult[]) => {
    const wanted = out.filter((r) => icons.has(r));
    if (!wanted.length) return out;
    const found = new Map(
      (await orm
        .select({ id: rowsTable.id, icon: rowsTable.icon })
        .from(rowsTable)
        .where(inArray(rowsTable.id, [...new Set(wanted.map((r) => icons.get(r)!))]))).map((r) => [r.id, r.icon || ""]),
    );
    for (const r of wanted) r.icon = found.get(icons.get(r)!) || "";
    return out;
  };
  // Who created each hit (names, one query for the records' creators, one for the names).
  const withAuthors = async (out: SearchResult[]) => {
    const rowIds = out.flatMap((r) => (authors.get(r)?.row ? [authors.get(r)!.row!] : []));
    const creators = new Map(
      rowIds.length ? (await orm.select({ id: rowsTable.id, by: rowsTable.created_by }).from(rowsTable).where(inArray(rowsTable.id, [...new Set(rowIds)]))).map((r) => [r.id, r.by]) : [],
    );
    const names = await authorNames(out.map((r) => { const a = authors.get(r); return a?.row ? creators.get(a.row) : a?.user; }));
    for (const r of out) {
      const a = authors.get(r);
      const name = a && names.get((a.row ? creators.get(a.row) : a.user) ?? "");
      if (name) r.author = name;
    }
    return out;
  };
  const decorate = async (out: SearchResult[]) => await withAuthors(await withIcons(out));
  const scope =
    // Drafts of template contents (#461) are not found, not even by their
    // creator (modules/templates/template-drafts.ts).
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
    // Without words, whiteboards are listed when a tag, a person, a page or a date narrows them.
    const narrowedList = !!(options.createdBy || options.inPage || options.edited);
    if (!["all", "document", "database", ...(only ? ["row"] : []), ...(only || narrowedList ? ["whiteboard"] : [])].includes(kind)) return [];
    for (const page of await all<Page>(
      `SELECT p.* FROM pages p WHERE ${scope}${options.createdBy ? " AND p.created_by=?" : ""} ORDER BY p.updated_at DESC LIMIT 500`,
      ...scopeArgs,
      ...(options.createdBy ? [options.createdBy] : []),
    )) {
      if (page.synced || !(await allowed(page)) || !matchesKind(page, "") || (only && !only.has(page.id))) continue;
      await push(page, "", page.title, "");
      if (done()) break;
    }
    // #tag alone: the records with the tag follow the pages.
    if ((kind === "all" || kind === "row") && !options.createdBy && tokens.tags.some((f) => !f.exclude)) {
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
    return await decorate(finish());
  }
  // Trigram matching finds parts of compound words and ignores case and
  // diacritics; shorter queries fall back to a title/body scan.
  const short = [...query].length < 3;
  const match = textMatch([query]);
  const snip = snippet([query], MARK_START, MARK_END);
  // SQLite's LIKE ignores the case of ASCII letters only: a short query (at
  // most two letters, so at most four spellings) is looked up in every mix
  // of lower and upper case, as ILIKE on PostgreSQL finds it.
  // Only for a short query: they double with every letter.
  const spellings = sql.name === "postgres" || !short
    ? [query]
    : [...new Set([...query].reduce((found, c) => {
        const cases = new Set([c, c.toLowerCase(), c.toUpperCase()].filter((v) => [...v].length === 1));
        return found.flatMap((start) => [...cases].map((v) => start + v));
      }, [""]))];
  const anyLike = (column: string) => `(${spellings.map(() => `${sql.ilike(column, "?")} ESCAPE '\\'`).join(" OR ")})`;
  const titleLike = anyLike("s.title");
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
  // Created by: a page's creator, a record's own (comments and files have none here: no hits).
  const byWhere = options.createdBy ? " AND (CASE WHEN s.row_id='' THEN p.created_by ELSE r.created_by END)=?" : "";
  const byArgs = options.createdBy ? [options.createdBy] : [];
  const candidates = await all<Candidate>(
    short
      ? `SELECT s.page_id id,s.row_id,s.title hit_title,NULL hit_rank,${entry} hit_entry,${times} FROM search_index s JOIN pages p ON p.id=s.page_id ${rowJoin}
         WHERE ${scope}${byWhere} AND (${titleLike} OR ${anyLike("s.body")})
         ORDER BY ${dated}(CASE WHEN ${titleLike} THEN 1 ELSE 0 END) DESC,p.updated_at DESC${entryOrder()} LIMIT 1000`
      : `SELECT s.page_id id,s.row_id,s.title hit_title,${match.rank} hit_rank,${entry} hit_entry,${times}
         FROM search_index s JOIN pages p ON p.id=s.page_id ${rowJoin}
         WHERE ${match.where} AND ${scope}${byWhere}
         ORDER BY ${dated}hit_rank,p.updated_at DESC${entryOrder()} LIMIT 1000`,
    ...(short
      ? (() => {
          const like = spellings.map((v) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
          return [...scopeArgs, ...byArgs, ...like, ...like, ...like];
        })()
      : [...match.rankArgs, ...match.whereArgs, ...scopeArgs, ...byArgs]),
  );
  if (sort === "relevance") await rankHits(user, candidates, query);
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
    if (result && !short) snippets.set(result, hit.hit_entry);
    if (done()) break;
  }
  const out = finish();
  // The snippets of the hits returned, from their index entries.
  const wanted = out.filter((r) => snippets.has(r));
  if (wanted.length) {
    const text = new Map(
      (await all<{ hit_entry: string | number; snippet: string }>(
        `SELECT ${entry} hit_entry,${snip.sql} snippet FROM search_index s WHERE ${match.where} AND ${entryIdIn()}`,
        ...snip.args,
        ...match.whereArgs,
        JSON.stringify(wanted.map((r) => snippets.get(r))),
      )).map((r) => [String(r.hit_entry), snip.finish(r.snippet)]),
    );
    for (const r of wanted) {
      const value = text.get(String(snippets.get(r))) ?? "";
      r.snippet = value.includes(MARK_START) ? value : "";
    }
  }
  return await decorate(out);
}

// A candidate of the text search: its index entry, page id (`id`) and times.
type Candidate = { id: string; row_id: string; hit_title: string; hit_rank: number | null; hit_entry: string | number; hit_updated: string | null };
// Pages loaded at once as the loop reaches the candidates.
const PAGE_BATCH = 100;
// The best match first (#243): where the query stands in the title (exact,
// start of the title or a word, inside it – modules/document-model/search-visits.ts
// titleScore), the text relevance relative to the best hit (BM25 of
// modules/platform/search-store.ts, 0 … 1) and the person's own use of the page or
// record (frecency of their visits, own recent edits, favourites; at most
// PERSONAL_MAX). The title tiers are further apart than the text part can
// make up, and the personal part stays below the step from a hit in the
// text to a title that starts with the query: an often visited page passes
// a rarely visited one with a similar match, but text-only hits never pass
// exact or prefix title matches, and an exact title without visits stays
// near the top. Sorted in place, stable (equal scores keep the index's
// order: BM25, then the last change).
async function rankHits(user: Identity, hits: Candidate[], query: string) {
  if (!hits.length) return;
  const signals = await personalSignals(user, hits.map((h) => h.id));
  const folded = foldText(query);
  // BM25 is negative, the best the lowest (FTS5 and modules/platform/search-store.ts).
  const best = Math.min(0, ...hits.map((h) => Number(h.hit_rank) || 0));
  const score = new Map<object, number>();
  for (const hit of hits) {
    const key = hit.row_id;
    const extra = /^[cm]:/.test(key);
    const { title, aliases } = splitTitle(hit.hit_title || "");
    const tier = extra ? 0 : titleScore([title, ...aliases].map(foldText), folded);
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
// (modules/document-model/search-visits.ts), only what they may still read.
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
  const creators = new Map<RecentVisit, string | null>();
  const visits = await all<Page & { v_row: string; v_at: number; cells: string | null; row_icon: string | null; row_updated: string | null; row_by: string | null }>(
    `SELECT p.*,v.row_id v_row,v.last_at v_at,r.cells,r.icon row_icon,r.updated_at row_updated,r.created_by row_by FROM search_visits v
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
        fields.set(v.id, JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, v.id)))[0]?.fields || "[]"));
      // The title as the index has it: the first property without a read rule.
      const list = fields.get(v.id)!;
      const shown = publicHiddenFieldIds(list);
      const titleField = list.find((f) => !shown.has(f.id));
      if (titleField) {
        const cells: Record<string, z.JSONType> = JSON.parse(v.cells || "{}");
        title = cellText(cells[titleField.id]) || "Ohne Titel";
      } else title = "Ohne Titel";
    }
    out.push({
      id: v.id,
      ...(record && { rowId: v.v_row, pageTitle: v.title }),
      title,
      icon: record ? v.row_icon || "" : v.icon,
      space_id: v.space_id,
      kind: type,
      snippet: "",
      ...(!!v.journal_date && { journalDate: v.journal_date }),
      ...(!!isoTime(record ? v.row_updated : v.updated_at) && { updatedAt: isoTime(record ? v.row_updated : v.updated_at) }),
      visitedAt: Number(v.v_at),
    });
    creators.set(out[out.length - 1], record ? v.row_by : v.created_by ?? null);
  }
  const names = await authorNames(creators.values());
  for (const visit of out) {
    const name = names.get(creators.get(visit) ?? "");
    if (name) visit.author = name;
  }
  return out;
}

// A query tree with its text conditions checked against a title: true or
// false, or null when the answer does not depend on the title (the other
// conditions were already checked by the search).
export function titleMatch(node: QueryNode | null, title: string): boolean | null {
  if (!node) return null;
  let out: boolean | null;
  if (isGroup(node)) {
    // null stands for "not about the title": in an OR it may be the branch that matched.
    const parts = node.items.map((item) => titleMatch(item, title));
    const decided = node.type === "and" ? false : true;
    out = parts.includes(decided) ? decided : parts.includes(null) ? null : !decided;
  } else out = node.type === "text" ? title.includes(foldText(node.value)) : null;
  return out === null || !node.not ? out : !out;
}

async function queryResults(
  user: Identity,
  workspaceId: string,
  node: Awaited<ReturnType<typeof parseQuery>>["node"],
  options: { kind?: SearchKind; spaceId?: string; excludeDays?: boolean; timeZone?: string } & SearchNarrowing,
): Promise<SearchResult[]> {
  const kind = options.kind || "all";
  if (kind === "comment" || kind === "file") return [];
  const types: ItemType[] | undefined = kind === "all" ? undefined : [kind === "row" ? "record" : kind];
  const narrowed = !!(options.createdBy || options.inPage || options.edited || options.titleOnly);
  const { items: found } = await evaluateQuery(user, workspaceId, node, {
    types,
    spaceId: options.spaceId,
    timeZone: options.timeZone,
    excludeDays: options.excludeDays,
    // Narrowing happens below: look at more than the first page of matches.
    limit: narrowed ? 500 : SEARCH_LIMIT,
  });
  const inside = options.inPage ? await pageTreeIds(workspaceId, options.inPage) : null;
  const range = editedRange(options.edited, options.timeZone);
  // Title only: each text condition is checked against the title, keeping the query's AND, OR and NOT.
  const items = found
    .filter(
      (item) =>
        (!options.createdBy || item.createdBy === options.createdBy) &&
        (!inside || inside.has(item.pageId)) &&
        (!range || inDateRange(item.updatedAt, range, options.timeZone || "UTC")) &&
        (!options.titleOnly || titleMatch(node, foldText(item.title)) !== false),
    )
    .slice(0, SEARCH_LIMIT);
  return items.map((item) => ({
    id: item.pageId,
    ...(!!item.rowId && { rowId: item.rowId, pageTitle: item.database ?? "" }),
    title: item.title,
    icon: item.icon,
    space_id: item.spaceId,
    kind: item.type === "record" ? "row" : item.type === "database" || item.type === "whiteboard" ? item.type : "document",
    snippet: "",
    ...(!!item.journalDate && { journalDate: item.journalDate }),
    ...(!!isoTime(item.updatedAt) && { updatedAt: isoTime(item.updatedAt) }),
    ...(!!item.creatorName && { author: item.creatorName }),
  }));
}

// The documents module reaches these through the platform slot (modules/platform/search-port.ts).
declare module "@/modules/platform/search-port" {
  interface SearchPort {
    searchWorkspace: typeof import("@/modules/search/search-index").searchWorkspace;
    termMatches: typeof import("@/modules/search/search-index").termMatches;
    refreshSearchIndex: typeof import("@/modules/search/search-index").refreshSearchIndex;
  }
}
registerSearchPort("searchWorkspace", searchWorkspace);
registerSearchPort("termMatches", termMatches);
registerSearchPort("refreshSearchIndex", refreshSearchIndex);
